const axios = require('axios');

const API = 'http://localhost:5000/api';

// Sample waste log data (simulating ESP32)
const testData = [
  { rfid_uid: 'A1B2C3D4', waste_weight: 50, device_id: 'MESS_01' },   // No fine (under 100g)
  { rfid_uid: 'A1B2C3D4', waste_weight: 150, device_id: 'MESS_01' },  // Fine! (over 100g)
  { rfid_uid: 'E5F6G7H8', waste_weight: 80, device_id: 'MESS_01' },   // No fine
  { rfid_uid: 'I9J0K1L2', waste_weight: 200, device_id: 'MESS_02' },  // Fine!
];

async function runTests() {
  console.log('Testing Waste Log API...\n');

  for (const data of testData) {
    try {
      const res = await axios.post(`${API}/waste/log`, data);
      console.log(`RFID: ${data.rfid_uid}`);
      console.log(`  Student: ${res.data.student_name}`);
      console.log(`  Waste: ${data.waste_weight}g`);
      console.log(`  Fine Applied: ${res.data.fine_applied ? 'YES - Rs.' + res.data.fine_amount : 'NO'}`);
      console.log('');
    } catch (err) {
      console.log(`RFID: ${data.rfid_uid} - ERROR: ${err.response?.data?.error || err.message}\n`);
    }
  }

  console.log('Testing complete! Check the dashboard.');
}

runTests();
