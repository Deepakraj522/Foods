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

// All college departments with short codes
const ALL_DEPARTMENTS = [
  { code: 'CSE', full: 'B.E. Computer Science and Engineering' },
  { code: 'CSE-CS', full: 'B.E. Computer Science and Engineering – Cyber Security' },
  { code: 'CSE-AIML', full: 'B.E. Computer Science and Engineering – AI & ML' },
  { code: 'ECE', full: 'B.E. Electronics and Communication Engineering' },
  { code: 'ECE-ACT', full: 'B.E. Electronics and Communication – ACT' },
  { code: 'EE-VLSI', full: 'B.E. Electronics Engineering – VLSI' },
  { code: 'BME', full: 'B.E. Biomedical Engineering' },
  { code: 'EEE', full: 'B.E. Electrical and Electronics Engineering' },
  { code: 'MECH-T', full: 'B.E. Mechatronics' },
  { code: 'MECH', full: 'B.E. Mechanical Engineering' },
  { code: 'CIVIL', full: 'B.E. Civil Engineering' },
  { code: 'IT', full: 'B.Tech Information Technology' },
  { code: 'AIDS', full: 'B.Tech. AI & Data Science' },
  { code: 'CSBS', full: 'B.Tech. Computer Science & Business Systems' }
];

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

// Get all departments
app.get('/api/departments', authenticate, (req, res) => {
  res.json({ success: true, data: ALL_DEPARTMENTS });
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
    `);

    // Map full names to short codes and include all departments
    const wasteMap = {};
    rows.forEach(r => {
      const dept = ALL_DEPARTMENTS.find(d => d.full === r.department || d.code === r.department);
      const code = dept ? dept.code : r.department;
      wasteMap[code] = (wasteMap[code] || 0) + Number(r.total_waste);
    });

    // Return all departments with waste (0 if no data)
    const data = ALL_DEPARTMENTS.map(d => ({
      department: d.code,
      full_name: d.full,
      total_waste: wasteMap[d.code] || 0
    }));

    res.json({ success: true, data });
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

// ============== COMPREHENSIVE REPORT EXPORT ==============
app.get('/api/export/full-report', authenticate, async (req, res) => {
  try {
    // Fetch all data
    const [[{ total_students }]] = await pool.query('SELECT COUNT(*) as total_students FROM students');
    const [[{ total_waste_events }]] = await pool.query('SELECT COUNT(*) as total_waste_events FROM waste_logs');
    const [[{ total_waste_weight }]] = await pool.query('SELECT COALESCE(SUM(waste_weight), 0) as total_waste_weight FROM waste_logs');
    const [[{ total_fines }]] = await pool.query('SELECT COUNT(*) as total_fines FROM fines');
    const [[{ total_fine_amount }]] = await pool.query('SELECT COALESCE(SUM(fine_amount), 0) as total_fine_amount FROM fines');
    const [[{ today_events }]] = await pool.query('SELECT COUNT(*) as today_events FROM waste_logs WHERE DATE(created_at) = CURDATE()');
    const [[{ normal }]] = await pool.query('SELECT COUNT(*) as normal FROM waste_logs WHERE waste_weight <= 100');
    const [[{ exceeded }]] = await pool.query('SELECT COUNT(*) as exceeded FROM waste_logs WHERE waste_weight > 100');

    const [deptWaste] = await pool.query(`
      SELECT s.department, SUM(w.waste_weight) as total_waste, COUNT(*) as events
      FROM waste_logs w JOIN students s ON w.student_id = s.id
      GROUP BY s.department ORDER BY total_waste DESC
    `);

    const [topWasters] = await pool.query(`
      SELECT s.name, s.roll_no, s.department, SUM(w.waste_weight) as total_waste
      FROM waste_logs w JOIN students s ON w.student_id = s.id
      GROUP BY w.student_id ORDER BY total_waste DESC LIMIT 10
    `);

    const [deviceData] = await pool.query(`
      SELECT device_id, SUM(waste_weight) as total_waste, COUNT(*) as events
      FROM waste_logs GROUP BY device_id
    `);

    const [recentLogs] = await pool.query(`
      SELECT w.id, s.name, s.roll_no, s.department, w.device_id, w.waste_weight, w.created_at
      FROM waste_logs w JOIN students s ON w.student_id = s.id
      ORDER BY w.created_at DESC LIMIT 20
    `);

    // Analytics data
    const [dailyTrend] = await pool.query(`
      SELECT DATE(created_at) as date, SUM(waste_weight) as total_waste, COUNT(*) as events
      FROM waste_logs
      WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)
      GROUP BY DATE(created_at)
      ORDER BY date ASC
    `);

    const [monthlyFines] = await pool.query(`
      SELECT DATE_FORMAT(created_at, '%Y-%m') as month, SUM(fine_amount) as total_fines, COUNT(*) as fine_count
      FROM fines
      WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH)
      GROUP BY DATE_FORMAT(created_at, '%Y-%m')
      ORDER BY month ASC
    `);

    // Generate PDF
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    res.header('Content-Type', 'application/pdf');
    res.attachment('Food_Waste_Full_Report.pdf');
    doc.pipe(res);

    // ===== PAGE 1: SUMMARY =====
    // Header
    doc.rect(0, 0, 612, 80).fill('#003366');
    doc.fillColor('#fff').fontSize(22).font('Helvetica-Bold');
    doc.text('FOOD WASTE MONITORING SYSTEM', 40, 25);
    doc.fontSize(12).font('Helvetica').text('Comprehensive Report - College Mess Management', 40, 52);

    doc.fillColor('#333').fontSize(10);
    doc.text(`Generated: ${new Date().toLocaleString('en-IN')}`, 40, 95);
    doc.moveDown(2);

    // Summary Stats Section
    doc.fontSize(14).font('Helvetica-Bold').fillColor('#003366').text('SUMMARY STATISTICS', 40, 120);
    doc.moveTo(40, 138).lineTo(555, 138).strokeColor('#003366').lineWidth(2).stroke();

    const statsY = 150;
    const boxWidth = 165;
    const boxHeight = 60;

    // Helper function to draw stat box
    const drawStatBox = (x, y, bgColor, borderColor, value, label) => {
      doc.save();
      doc.rect(x, y, boxWidth, boxHeight).fill(bgColor);
      doc.rect(x, y, boxWidth, boxHeight).strokeColor(borderColor).lineWidth(2).stroke();
      doc.restore();
      doc.fillColor('#1a1a2e').fontSize(24).font('Helvetica-Bold');
      doc.text(value, x + 10, y + 12, { width: boxWidth - 20 });
      doc.fillColor('#555').fontSize(9).font('Helvetica');
      doc.text(label, x + 10, y + 40, { width: boxWidth - 20 });
    };

    // Row 1
    drawStatBox(40, statsY, '#e3f2fd', '#2196f3', total_students.toString(), 'REGISTERED STUDENTS');
    drawStatBox(215, statsY, '#e8f5e9', '#4caf50', total_waste_events.toString(), 'WASTE EVENTS');
    drawStatBox(390, statsY, '#fffde7', '#ffc107', `${(total_waste_weight / 1000).toFixed(2)} Kg`, 'TOTAL WASTE');

    // Row 2
    const statsY2 = statsY + 70;
    drawStatBox(40, statsY2, '#ffebee', '#f44336', `Rs. ${total_fine_amount}`, 'FINES COLLECTED');
    drawStatBox(215, statsY2, '#f3e5f5', '#9c27b0', total_fines.toString(), 'FINES ISSUED');
    drawStatBox(390, statsY2, '#e0f7fa', '#00bcd4', today_events.toString(), "TODAY'S EVENTS");

    // Waste Distribution
    let y = statsY2 + 90;
    doc.fontSize(14).font('Helvetica-Bold').fillColor('#003366').text('WASTE STATUS DISTRIBUTION', 40, y);
    doc.moveTo(40, y + 18).lineTo(555, y + 18).stroke();
    y += 30;
    doc.fontSize(11).font('Helvetica').fillColor('#333');
    doc.text(`Normal (≤100g): ${normal} events (${total_waste_events > 0 ? ((normal/total_waste_events)*100).toFixed(1) : 0}%)`, 60, y);
    doc.text(`Exceeded (>100g): ${exceeded} events (${total_waste_events > 0 ? ((exceeded/total_waste_events)*100).toFixed(1) : 0}%)`, 300, y);

    // Department-wise Waste
    y += 40;
    doc.fontSize(14).font('Helvetica-Bold').fillColor('#003366').text('DEPARTMENT-WISE WASTE', 40, y);
    doc.moveTo(40, y + 18).lineTo(555, y + 18).stroke();
    y += 30;

    doc.fontSize(9).font('Helvetica-Bold');
    doc.rect(40, y, 515, 18).fill('#003366');
    doc.fillColor('#fff');
    doc.text('Department', 50, y + 5, { width: 200 });
    doc.text('Total Waste (g)', 260, y + 5, { width: 100 });
    doc.text('Events', 380, y + 5, { width: 80 });

    doc.font('Helvetica').fillColor('#333');
    deptWaste.forEach((d, i) => {
      y += 20;
      const bg = i % 2 === 0 ? '#f9f9f9' : '#fff';
      doc.rect(40, y, 515, 18).fill(bg);
      doc.fillColor('#333');
      doc.text(d.department, 50, y + 5, { width: 200 });
      doc.text(d.total_waste.toString(), 260, y + 5, { width: 100 });
      doc.text(d.events.toString(), 380, y + 5, { width: 80 });
    });

    // ===== PAGE 2: TOP WASTERS & DEVICE DATA =====
    doc.addPage();

    // Header on page 2
    doc.rect(0, 0, 612, 50).fill('#003366');
    doc.fillColor('#fff').fontSize(16).font('Helvetica-Bold');
    doc.text('FOOD WASTE MONITORING SYSTEM - Analytics Report', 40, 18);

    // Top Waste Contributors
    y = 70;
    doc.fontSize(14).font('Helvetica-Bold').fillColor('#003366').text('TOP 10 WASTE CONTRIBUTORS', 40, y);
    doc.moveTo(40, y + 18).lineTo(555, y + 18).strokeColor('#003366').stroke();
    y += 30;

    doc.fontSize(9).font('Helvetica-Bold');
    doc.rect(40, y, 515, 18).fill('#dc3545');
    doc.fillColor('#fff');
    doc.text('Rank', 50, y + 5, { width: 40 });
    doc.text('Name', 100, y + 5, { width: 150 });
    doc.text('Roll No', 260, y + 5, { width: 100 });
    doc.text('Department', 370, y + 5, { width: 100 });
    doc.text('Total Waste (g)', 480, y + 5, { width: 80 });

    doc.font('Helvetica').fillColor('#333');
    topWasters.forEach((t, i) => {
      y += 20;
      const bg = i % 2 === 0 ? '#fff0f0' : '#fff';
      doc.rect(40, y, 515, 18).fill(bg);
      doc.fillColor('#333');
      doc.text((i + 1).toString(), 50, y + 5, { width: 40 });
      doc.text(t.name, 100, y + 5, { width: 150 });
      doc.text(t.roll_no, 260, y + 5, { width: 100 });
      doc.text(t.department, 370, y + 5, { width: 100 });
      doc.fillColor('#a00').font('Helvetica-Bold');
      doc.text(t.total_waste.toString(), 480, y + 5, { width: 80 });
      doc.fillColor('#333').font('Helvetica');
    });

    // Device/Mess Comparison
    y += 40;
    doc.fontSize(14).font('Helvetica-Bold').fillColor('#003366').text('MESS/DEVICE COMPARISON', 40, y);
    doc.moveTo(40, y + 18).lineTo(555, y + 18).stroke();
    y += 30;

    doc.fontSize(9).font('Helvetica-Bold');
    doc.rect(40, y, 300, 18).fill('#003366');
    doc.fillColor('#fff');
    doc.text('Device/Mess ID', 50, y + 5, { width: 100 });
    doc.text('Total Waste (g)', 160, y + 5, { width: 100 });
    doc.text('Events', 270, y + 5, { width: 60 });

    doc.font('Helvetica').fillColor('#333');
    deviceData.forEach((d, i) => {
      y += 20;
      const bg = i % 2 === 0 ? '#f9f9f9' : '#fff';
      doc.rect(40, y, 300, 18).fill(bg);
      doc.fillColor('#333');
      doc.text(d.device_id, 50, y + 5, { width: 100 });
      doc.text(d.total_waste.toString(), 160, y + 5, { width: 100 });
      doc.text(d.events.toString(), 270, y + 5, { width: 60 });
    });

    // Recent Waste Logs
    y += 50;
    doc.fontSize(14).font('Helvetica-Bold').fillColor('#003366').text('RECENT WASTE LOGS (Last 20)', 40, y);
    doc.moveTo(40, y + 18).lineTo(555, y + 18).stroke();
    y += 30;

    doc.fontSize(8).font('Helvetica-Bold');
    doc.rect(40, y, 515, 16).fill('#003366');
    doc.fillColor('#fff');
    doc.text('ID', 45, y + 4, { width: 30 });
    doc.text('Student', 80, y + 4, { width: 100 });
    doc.text('Roll No', 185, y + 4, { width: 70 });
    doc.text('Dept', 260, y + 4, { width: 70 });
    doc.text('Device', 335, y + 4, { width: 50 });
    doc.text('Weight(g)', 390, y + 4, { width: 50 });
    doc.text('Date', 450, y + 4, { width: 100 });

    doc.font('Helvetica').fillColor('#333');
    recentLogs.forEach((log, i) => {
      y += 16;
      if (y > 750) { doc.addPage(); y = 50; }
      const bg = log.waste_weight > 100 ? '#fff0f0' : (i % 2 === 0 ? '#f9f9f9' : '#fff');
      doc.rect(40, y, 515, 16).fill(bg);
      doc.fillColor('#333');
      doc.text(log.id.toString(), 45, y + 4, { width: 30 });
      doc.text(log.name, 80, y + 4, { width: 100 });
      doc.text(log.roll_no, 185, y + 4, { width: 70 });
      doc.text(log.department, 260, y + 4, { width: 70 });
      doc.text(log.device_id, 335, y + 4, { width: 50 });
      doc.fillColor(log.waste_weight > 100 ? '#a00' : '#080');
      doc.text(log.waste_weight.toString(), 390, y + 4, { width: 50 });
      doc.fillColor('#333');
      doc.text(new Date(log.created_at).toLocaleDateString('en-IN'), 450, y + 4, { width: 100 });
    });

    // ===== PAGE 3: ANALYTICS =====
    doc.addPage();

    // Header
    doc.rect(0, 0, 612, 50).fill('#003366');
    doc.fillColor('#fff').fontSize(16).font('Helvetica-Bold');
    doc.text('FOOD WASTE MONITORING SYSTEM - Analytics Data', 40, 18);

    // Daily Waste Trend (Last 7 Days)
    y = 70;
    doc.fontSize(14).font('Helvetica-Bold').fillColor('#003366').text('DAILY WASTE TREND (Last 7 Days)', 40, y);
    doc.moveTo(40, y + 18).lineTo(555, y + 18).strokeColor('#003366').stroke();
    y += 30;

    doc.fontSize(9).font('Helvetica-Bold');
    doc.rect(40, y, 400, 18).fill('#003366');
    doc.fillColor('#fff');
    doc.text('Date', 50, y + 5, { width: 150 });
    doc.text('Total Waste (g)', 210, y + 5, { width: 100 });
    doc.text('No. of Events', 330, y + 5, { width: 100 });

    doc.font('Helvetica').fillColor('#333');
    if (dailyTrend.length === 0) {
      y += 20;
      doc.rect(40, y, 400, 18).fill('#f9f9f9');
      doc.text('No data available for last 7 days', 50, y + 5, { width: 380 });
    } else {
      dailyTrend.forEach((d, i) => {
        y += 20;
        const bg = i % 2 === 0 ? '#f9f9f9' : '#fff';
        doc.rect(40, y, 400, 18).fill(bg);
        doc.fillColor('#333');
        doc.text(new Date(d.date).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }), 50, y + 5, { width: 150 });
        doc.text(d.total_waste.toString(), 210, y + 5, { width: 100 });
        doc.text(d.events.toString(), 330, y + 5, { width: 100 });
      });
    }

    // Monthly Fines Trend
    y += 50;
    doc.fontSize(14).font('Helvetica-Bold').fillColor('#003366').text('MONTHLY FINES TREND (Last 6 Months)', 40, y);
    doc.moveTo(40, y + 18).lineTo(555, y + 18).stroke();
    y += 30;

    doc.fontSize(9).font('Helvetica-Bold');
    doc.rect(40, y, 400, 18).fill('#28a745');
    doc.fillColor('#fff');
    doc.text('Month', 50, y + 5, { width: 150 });
    doc.text('Total Fines (Rs.)', 210, y + 5, { width: 100 });
    doc.text('No. of Fines', 330, y + 5, { width: 100 });

    doc.font('Helvetica').fillColor('#333');
    if (monthlyFines.length === 0) {
      y += 20;
      doc.rect(40, y, 400, 18).fill('#f9f9f9');
      doc.text('No fines data available', 50, y + 5, { width: 380 });
    } else {
      monthlyFines.forEach((m, i) => {
        y += 20;
        const bg = i % 2 === 0 ? '#e8f5e9' : '#fff';
        doc.rect(40, y, 400, 18).fill(bg);
        doc.fillColor('#333');
        doc.text(m.month, 50, y + 5, { width: 150 });
        doc.fillColor('#28a745').font('Helvetica-Bold');
        doc.text(`Rs. ${m.total_fines}`, 210, y + 5, { width: 100 });
        doc.fillColor('#333').font('Helvetica');
        doc.text(m.fine_count.toString(), 330, y + 5, { width: 100 });
      });
    }

    // Summary Box
    y += 60;
    doc.rect(40, y, 515, 80).fill('#f8f9fa').stroke('#003366');
    doc.fontSize(12).font('Helvetica-Bold').fillColor('#003366').text('REPORT SUMMARY', 50, y + 10);
    doc.fontSize(10).font('Helvetica').fillColor('#333');
    doc.text(`Total Students Registered: ${total_students}`, 50, y + 30);
    doc.text(`Total Waste Events: ${total_waste_events}`, 50, y + 45);
    doc.text(`Total Waste Generated: ${(total_waste_weight / 1000).toFixed(2)} Kg`, 50, y + 60);
    doc.text(`Total Fines Collected: Rs. ${total_fine_amount}`, 300, y + 30);
    doc.text(`Fines Issued: ${total_fines}`, 300, y + 45);
    doc.text(`Compliance Rate: ${total_waste_events > 0 ? ((normal/total_waste_events)*100).toFixed(1) : 0}%`, 300, y + 60);

    // Footer
    doc.fontSize(9).fillColor('#666');
    doc.text('Food Waste Monitoring System | College Mess Management', 40, 770, { align: 'center', width: 515 });

    doc.end();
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
