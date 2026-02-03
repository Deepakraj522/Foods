-- Food Waste Monitoring System - Database Setup
-- Run this script in MySQL to create the required tables

CREATE DATABASE IF NOT EXISTS food_waste_db;
USE food_waste_db;

-- Students Table
CREATE TABLE IF NOT EXISTS students (
    id INT AUTO_INCREMENT PRIMARY KEY,
    roll_no VARCHAR(20) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    year INT NOT NULL,
    department VARCHAR(50) NOT NULL,
    rfid_uid VARCHAR(50) NOT NULL UNIQUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Waste Logs Table
CREATE TABLE IF NOT EXISTS waste_logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    device_id VARCHAR(50) NOT NULL,
    waste_weight DECIMAL(10,2) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES students(id)
);

-- Fines Table
CREATE TABLE IF NOT EXISTS fines (
    id INT AUTO_INCREMENT PRIMARY KEY,
    waste_log_id INT NOT NULL,
    student_id INT NOT NULL,
    fine_amount DECIMAL(10,2) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (waste_log_id) REFERENCES waste_logs(id),
    FOREIGN KEY (student_id) REFERENCES students(id)
);

-- Indexes for better performance
CREATE INDEX idx_students_rfid ON students(rfid_uid);
CREATE INDEX idx_waste_logs_student ON waste_logs(student_id);
CREATE INDEX idx_waste_logs_date ON waste_logs(created_at);
CREATE INDEX idx_fines_student ON fines(student_id);
