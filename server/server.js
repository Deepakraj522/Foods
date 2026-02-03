const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const { Parser } = require('json2csv');
const PDFDocument = require('pdfkit');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());

// ============== DATABASE CONNECTION ==============
const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME
});

// ============== BUSINESS RULES ==============
const WASTE_TOLERANCE = 100; // grams
const FINE_PER_50G = 5; // rupees

function calculateFine(wasteWeight) {
  if (wasteWeight <= WASTE_TOLERANCE) return 0;
  const excess = wasteWeight - WASTE_TOLERANCE;
  return Math.ceil(excess / 50) * FINE_PER_50G;
}

// ============== AUTH MIDDLEWARE ==============
function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return res.status(401).json({ error: 'No token provided' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

// ============== ROUTES ==============

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK' });
});

// Login
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;

  if (username === process.env.ADMIN_USERNAME && password === process.env.ADMIN_PASSWORD) {
    const token = jwt.sign({ username, role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '24h' });
    res.json({ success: true, token, username });
  } else {
    res.status(401).json({ error: 'Invalid credentials' });
  }
});

// Verify token
app.get('/api/auth/verify', authenticate, (req, res) => {
  res.json({ success: true, username: req.user.username });
});

// ESP32 sends waste data here (no auth needed)
app.post('/api/waste/log', async (req, res) => {
  try {
    const { rfid_uid, waste_weight, device_id } = req.body;

    // Validate input
    if (!rfid_uid || waste_weight === undefined || !device_id) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Find student by RFID
    const [students] = await pool.query('SELECT * FROM students WHERE rfid_uid = ?', [rfid_uid]);
    if (students.length === 0) {
      return res.status(404).json({ error: 'Student not found' });
    }
    const student = students[0];

    // Insert waste log
    const [wasteResult] = await pool.query(
      'INSERT INTO waste_logs (student_id, device_id, waste_weight) VALUES (?, ?, ?)',
      [student.id, device_id, waste_weight]
    );

    // Check if fine needed
    const fineAmount = calculateFine(waste_weight);
    if (fineAmount > 0) {
      await pool.query(
        'INSERT INTO fines (waste_log_id, student_id, fine_amount) VALUES (?, ?, ?)',
        [wasteResult.insertId, student.id, fineAmount]
      );
    }

    res.json({
      success: true,
      student_name: student.name,
      waste_weight,
      fine_applied: fineAmount > 0,
      fine_amount: fineAmount
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get all waste logs (protected)
app.get('/api/waste/logs', authenticate, async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT w.*, s.name as student_name, s.roll_no, s.department
      FROM waste_logs w
      JOIN students s ON w.student_id = s.id
      ORDER BY w.created_at DESC
    `);
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get all fines (protected)
app.get('/api/fines', authenticate, async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT f.*, s.name as student_name, s.roll_no, s.department, w.waste_weight
      FROM fines f
      JOIN students s ON f.student_id = s.id
      JOIN waste_logs w ON f.waste_log_id = w.id
      ORDER BY f.created_at DESC
    `);
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get all students (protected)
app.get('/api/students', authenticate, async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM students ORDER BY id');
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Dashboard summary (protected)
app.get('/api/dashboard/summary', authenticate, async (req, res) => {
  try {
    const [[{ total_waste_events }]] = await pool.query('SELECT COUNT(*) as total_waste_events FROM waste_logs');
    const [[{ total_waste_weight }]] = await pool.query('SELECT COALESCE(SUM(waste_weight), 0) as total_waste_weight FROM waste_logs');
    const [[{ total_fines }]] = await pool.query('SELECT COUNT(*) as total_fines FROM fines');
    const [[{ total_fine_amount }]] = await pool.query('SELECT COALESCE(SUM(fine_amount), 0) as total_fine_amount FROM fines');
    const [[{ today_events }]] = await pool.query('SELECT COUNT(*) as today_events FROM waste_logs WHERE DATE(created_at) = CURDATE()');

    res.json({
      success: true,
      data: {
        total_waste_events,
        total_waste_weight_kg: (total_waste_weight / 1000).toFixed(2),
        total_fines,
        total_fine_amount,
        today_events
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ============== ANALYTICS ROUTES ==============

// Daily waste trend (last 7 days)
app.get('/api/analytics/daily-trend', authenticate, async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT DATE(created_at) as date, SUM(waste_weight) as total_waste, COUNT(*) as events
      FROM waste_logs
      WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)
      GROUP BY DATE(created_at)
      ORDER BY date ASC
    `);
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Department-wise waste
app.get('/api/analytics/department-waste', authenticate, async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT s.department, SUM(w.waste_weight) as total_waste, COUNT(*) as events
      FROM waste_logs w
      JOIN students s ON w.student_id = s.id
      GROUP BY s.department
      ORDER BY total_waste DESC
    `);
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Top 5 wasters
app.get('/api/analytics/top-wasters', authenticate, async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT s.name, s.roll_no, s.department, SUM(w.waste_weight) as total_waste
      FROM waste_logs w
      JOIN students s ON w.student_id = s.id
      GROUP BY w.student_id
      ORDER BY total_waste DESC
      LIMIT 5
    `);
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Waste distribution (Normal vs Exceeded)
app.get('/api/analytics/waste-distribution', authenticate, async (req, res) => {
  try {
    const [[{ normal }]] = await pool.query('SELECT COUNT(*) as normal FROM waste_logs WHERE waste_weight <= 100');
    const [[{ exceeded }]] = await pool.query('SELECT COUNT(*) as exceeded FROM waste_logs WHERE waste_weight > 100');
    res.json({ success: true, data: { normal, exceeded } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Device/Mess comparison
app.get('/api/analytics/device-comparison', authenticate, async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT device_id, SUM(waste_weight) as total_waste, COUNT(*) as events
      FROM waste_logs
      GROUP BY device_id
      ORDER BY total_waste DESC
    `);
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Monthly fines trend
app.get('/api/analytics/monthly-fines', authenticate, async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT DATE_FORMAT(created_at, '%Y-%m') as month, SUM(fine_amount) as total_fines, COUNT(*) as fine_count
      FROM fines
      WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH)
      GROUP BY DATE_FORMAT(created_at, '%Y-%m')
      ORDER BY month ASC
    `);
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ============== EXPORT ROUTES ==============

// Export Students
app.get('/api/export/students', authenticate, async (req, res) => {
  try {
    const { format } = req.query;
    const [rows] = await pool.query('SELECT id, roll_no, name, year, department, rfid_uid, created_at FROM students ORDER BY id');

    if (format === 'csv') {
      const fields = ['id', 'roll_no', 'name', 'year', 'department', 'rfid_uid', 'created_at'];
      const parser = new Parser({ fields });
      const csv = parser.parse(rows);
      res.header('Content-Type', 'text/csv');
      res.attachment('students_report.csv');
      return res.send(csv);
    }

    if (format === 'pdf') {
      const doc = new PDFDocument({ margin: 30, size: 'A4', layout: 'landscape' });
      res.header('Content-Type', 'application/pdf');
      res.attachment('students_report.pdf');
      doc.pipe(res);

      // Header
      doc.fontSize(18).font('Helvetica-Bold').text('FOOD WASTE MONITORING SYSTEM', { align: 'center' });
      doc.fontSize(14).font('Helvetica').text('Students Report', { align: 'center' });
      doc.fontSize(10).text(`Generated: ${new Date().toLocaleString('en-IN')}`, { align: 'center' });
      doc.moveDown(2);

      // Table Header
      const startX = 30;
      let y = doc.y;
      doc.fontSize(9).font('Helvetica-Bold');
      doc.rect(startX, y, 780, 20).fill('#003366');
      doc.fillColor('#fff');
      doc.text('S.No', startX + 5, y + 5, { width: 40 });
      doc.text('Roll No', startX + 50, y + 5, { width: 80 });
      doc.text('Name', startX + 140, y + 5, { width: 150 });
      doc.text('Year', startX + 300, y + 5, { width: 40 });
      doc.text('Department', startX + 350, y + 5, { width: 120 });
      doc.text('RFID UID', startX + 480, y + 5, { width: 100 });
      doc.text('Registered On', startX + 590, y + 5, { width: 150 });

      // Table Rows
      doc.font('Helvetica').fillColor('#000');
      rows.forEach((row, i) => {
        y += 22;
        if (y > 550) { doc.addPage({ layout: 'landscape' }); y = 30; }
        const bg = i % 2 === 0 ? '#f9f9f9' : '#fff';
        doc.rect(startX, y, 780, 20).fill(bg);
        doc.fillColor('#333');
        doc.text(i + 1, startX + 5, y + 5, { width: 40 });
        doc.text(row.roll_no, startX + 50, y + 5, { width: 80 });
        doc.text(row.name, startX + 140, y + 5, { width: 150 });
        doc.text(row.year.toString(), startX + 300, y + 5, { width: 40 });
        doc.text(row.department, startX + 350, y + 5, { width: 120 });
        doc.text(row.rfid_uid, startX + 480, y + 5, { width: 100 });
        doc.text(new Date(row.created_at).toLocaleDateString('en-IN'), startX + 590, y + 5, { width: 150 });
      });

      doc.end();
      return;
    }

    res.status(400).json({ error: 'Invalid format. Use csv or pdf' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Export failed' });
  }
});

// Export Waste Logs
app.get('/api/export/wastelogs', authenticate, async (req, res) => {
  try {
    const { format } = req.query;
    const [rows] = await pool.query(`
      SELECT w.id, s.roll_no, s.name as student_name, s.department, w.device_id, w.waste_weight,
             CASE WHEN w.waste_weight > 100 THEN 'Exceeded' ELSE 'Normal' END as status, w.created_at
      FROM waste_logs w
      JOIN students s ON w.student_id = s.id
      ORDER BY w.created_at DESC
    `);

    if (format === 'csv') {
      const fields = ['id', 'roll_no', 'student_name', 'department', 'device_id', 'waste_weight', 'status', 'created_at'];
      const parser = new Parser({ fields });
      const csv = parser.parse(rows);
      res.header('Content-Type', 'text/csv');
      res.attachment('waste_logs_report.csv');
      return res.send(csv);
    }

    if (format === 'pdf') {
      const doc = new PDFDocument({ margin: 30, size: 'A4', layout: 'landscape' });
      res.header('Content-Type', 'application/pdf');
      res.attachment('waste_logs_report.pdf');
      doc.pipe(res);

      doc.fontSize(18).font('Helvetica-Bold').text('FOOD WASTE MONITORING SYSTEM', { align: 'center' });
      doc.fontSize(14).font('Helvetica').text('Waste Logs Report', { align: 'center' });
      doc.fontSize(10).text(`Generated: ${new Date().toLocaleString('en-IN')}`, { align: 'center' });
      doc.moveDown(2);

      const startX = 30;
      let y = doc.y;
      doc.fontSize(9).font('Helvetica-Bold');
      doc.rect(startX, y, 780, 20).fill('#003366');
      doc.fillColor('#fff');
      doc.text('S.No', startX + 5, y + 5, { width: 35 });
      doc.text('Roll No', startX + 45, y + 5, { width: 75 });
      doc.text('Student Name', startX + 125, y + 5, { width: 130 });
      doc.text('Department', startX + 265, y + 5, { width: 100 });
      doc.text('Device', startX + 375, y + 5, { width: 70 });
      doc.text('Weight(g)', startX + 455, y + 5, { width: 60 });
      doc.text('Status', startX + 525, y + 5, { width: 70 });
      doc.text('Date & Time', startX + 605, y + 5, { width: 150 });

      doc.font('Helvetica').fillColor('#000');
      rows.forEach((row, i) => {
        y += 22;
        if (y > 550) { doc.addPage({ layout: 'landscape' }); y = 30; }
        const bg = row.waste_weight > 100 ? '#fff0f0' : (i % 2 === 0 ? '#f9f9f9' : '#fff');
        doc.rect(startX, y, 780, 20).fill(bg);
        doc.fillColor('#333');
        doc.text(i + 1, startX + 5, y + 5, { width: 35 });
        doc.text(row.roll_no, startX + 45, y + 5, { width: 75 });
        doc.text(row.student_name, startX + 125, y + 5, { width: 130 });
        doc.text(row.department, startX + 265, y + 5, { width: 100 });
        doc.text(row.device_id, startX + 375, y + 5, { width: 70 });
        doc.fillColor(row.waste_weight > 100 ? '#a00' : '#080');
        doc.text(row.waste_weight.toString(), startX + 455, y + 5, { width: 60 });
        doc.fillColor(row.status === 'Exceeded' ? '#a00' : '#080');
        doc.text(row.status, startX + 525, y + 5, { width: 70 });
        doc.fillColor('#333');
        doc.text(new Date(row.created_at).toLocaleString('en-IN'), startX + 605, y + 5, { width: 150 });
      });

      doc.end();
      return;
    }

    res.status(400).json({ error: 'Invalid format. Use csv or pdf' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Export failed' });
  }
});

// Export Fines
app.get('/api/export/fines', authenticate, async (req, res) => {
  try {
    const { format } = req.query;
    const [rows] = await pool.query(`
      SELECT f.id, f.waste_log_id, s.roll_no, s.name as student_name, s.department, w.waste_weight, f.fine_amount, f.created_at
      FROM fines f
      JOIN students s ON f.student_id = s.id
      JOIN waste_logs w ON f.waste_log_id = w.id
      ORDER BY f.created_at DESC
    `);

    if (format === 'csv') {
      const fields = ['id', 'waste_log_id', 'roll_no', 'student_name', 'department', 'waste_weight', 'fine_amount', 'created_at'];
      const parser = new Parser({ fields });
      const csv = parser.parse(rows);
      res.header('Content-Type', 'text/csv');
      res.attachment('fines_report.csv');
      return res.send(csv);
    }

    if (format === 'pdf') {
      const doc = new PDFDocument({ margin: 30, size: 'A4', layout: 'landscape' });
      res.header('Content-Type', 'application/pdf');
      res.attachment('fines_report.pdf');
      doc.pipe(res);

      doc.fontSize(18).font('Helvetica-Bold').text('FOOD WASTE MONITORING SYSTEM', { align: 'center' });
      doc.fontSize(14).font('Helvetica').text('Fines Report', { align: 'center' });
      doc.fontSize(10).text(`Generated: ${new Date().toLocaleString('en-IN')}`, { align: 'center' });
      doc.moveDown(2);

      // Summary
      const totalFines = rows.reduce((sum, r) => sum + parseFloat(r.fine_amount), 0);
      doc.fontSize(11).font('Helvetica-Bold').text(`Total Fines: Rs. ${totalFines}   |   Total Records: ${rows.length}`, { align: 'center' });
      doc.moveDown(1);

      const startX = 30;
      let y = doc.y;
      doc.fontSize(9).font('Helvetica-Bold');
      doc.rect(startX, y, 780, 20).fill('#003366');
      doc.fillColor('#fff');
      doc.text('S.No', startX + 5, y + 5, { width: 35 });
      doc.text('Fine ID', startX + 45, y + 5, { width: 50 });
      doc.text('Log ID', startX + 100, y + 5, { width: 50 });
      doc.text('Roll No', startX + 155, y + 5, { width: 80 });
      doc.text('Student Name', startX + 245, y + 5, { width: 140 });
      doc.text('Department', startX + 395, y + 5, { width: 100 });
      doc.text('Waste(g)', startX + 505, y + 5, { width: 60 });
      doc.text('Fine (Rs.)', startX + 575, y + 5, { width: 60 });
      doc.text('Issued On', startX + 645, y + 5, { width: 120 });

      doc.font('Helvetica').fillColor('#000');
      rows.forEach((row, i) => {
        y += 22;
        if (y > 550) { doc.addPage({ layout: 'landscape' }); y = 30; }
        const bg = i % 2 === 0 ? '#f9f9f9' : '#fff';
        doc.rect(startX, y, 780, 20).fill(bg);
        doc.fillColor('#333');
        doc.text(i + 1, startX + 5, y + 5, { width: 35 });
        doc.text(row.id.toString(), startX + 45, y + 5, { width: 50 });
        doc.text(row.waste_log_id.toString(), startX + 100, y + 5, { width: 50 });
        doc.text(row.roll_no, startX + 155, y + 5, { width: 80 });
        doc.text(row.student_name, startX + 245, y + 5, { width: 140 });
        doc.text(row.department, startX + 395, y + 5, { width: 100 });
        doc.text(row.waste_weight.toString(), startX + 505, y + 5, { width: 60 });
        doc.fillColor('#a00').font('Helvetica-Bold');
        doc.text(`Rs. ${row.fine_amount}`, startX + 575, y + 5, { width: 60 });
        doc.fillColor('#333').font('Helvetica');
        doc.text(new Date(row.created_at).toLocaleDateString('en-IN'), startX + 645, y + 5, { width: 120 });
      });

      doc.end();
      return;
    }

    res.status(400).json({ error: 'Invalid format. Use csv or pdf' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Export failed' });
  }
});

// ============== START SERVER ==============
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
