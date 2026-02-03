const fs = require('fs');
const mysql = require('mysql2/promise');
const axios = require('axios');
require('dotenv').config();

const API = 'http://localhost:5000/api';

async function loadData() {
  // Step 1: Read the JSON file
  console.log('Reading sample-data.json...\n');
  const jsonData = JSON.parse(fs.readFileSync('./sample-data.json', 'utf8'));

  // Step 2: Connect to MySQL and insert students
  console.log('Connecting to MySQL...');
  const pool = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
  });

  // Insert students from JSON
  console.log('\n--- INSERTING STUDENTS FROM JSON ---\n');
  for (const student of jsonData.students) {
    try {
      await pool.query(
        'INSERT INTO students (roll_no, name, year, department, rfid_uid) VALUES (?, ?, ?, ?, ?)',
        [student.roll_no, student.name, student.year, student.department, student.rfid_uid]
      );
      console.log(`Added: ${student.name} (${student.roll_no}) - RFID: ${student.rfid_uid}`);
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') {
        console.log(`Skipped: ${student.name} (already exists)`);
      } else {
        console.log(`Error: ${err.message}`);
      }
    }
  }

  // Step 3: Send waste logs via API (simulating ESP32)
  console.log('\n--- SENDING WASTE LOGS VIA API ---\n');
  for (const log of jsonData.waste_logs) {
    try {
      const res = await axios.post(`${API}/waste/log`, log);
      console.log(`RFID: ${log.rfid_uid} | Waste: ${log.waste_weight}g | Student: ${res.data.student_name}`);
      if (res.data.fine_applied) {
        console.log(`  -> FINE APPLIED: Rs. ${res.data.fine_amount}`);
      }
    } catch (err) {
      console.log(`Error for ${log.rfid_uid}: ${err.response?.data?.error || err.message}`);
    }
  }

  console.log('\n--- DONE! ---');
  console.log('Refresh your dashboard to see the data.\n');

  await pool.end();
}

loadData();
