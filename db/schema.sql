-- =============================================
-- FOOD WASTE REDISTRIBUTION NETWORK
-- Database Schema, Constraints, Triggers, Views
-- =============================================

-- Create Database
CREATE DATABASE IF NOT EXISTS FoodWasteRedistribution;
USE FoodWasteRedistribution;

-- =============================================
-- DROP EXISTING OBJECTS (for re-initialization)
-- =============================================
DROP TRIGGER IF EXISTS check_quantity;
DROP TRIGGER IF EXISTS log_request;
DROP TRIGGER IF EXISTS update_status;
DROP VIEW IF EXISTS Food_Donation_View;
DROP TABLE IF EXISTS Delivery_Status;
DROP TABLE IF EXISTS Request_Log;
DROP TABLE IF EXISTS Pickup_Request;
DROP TABLE IF EXISTS Food_Item;
DROP TABLE IF EXISTS Volunteer;
DROP TABLE IF EXISTS NGO;
DROP TABLE IF EXISTS Donor;

-- =============================================
-- TABLE CREATION
-- =============================================

-- Donor Table
CREATE TABLE Donor (
    donor_id INT AUTO_INCREMENT PRIMARY KEY,
    donor_name VARCHAR(100) NOT NULL,
    donor_type VARCHAR(50) NOT NULL,
    phone VARCHAR(15),
    address VARCHAR(200),
    city VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT unique_donor_phone UNIQUE(phone)
);

-- NGO Table
CREATE TABLE NGO (
    ngo_id INT AUTO_INCREMENT PRIMARY KEY,
    ngo_name VARCHAR(100) NOT NULL,
    contact_person VARCHAR(100),
    phone VARCHAR(15),
    city VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT unique_ngo_phone UNIQUE(phone)
);

-- Volunteer Table
CREATE TABLE Volunteer (
    volunteer_id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    phone VARCHAR(15),
    vehicle_type VARCHAR(50),
    availability_status ENUM('Available', 'Busy', 'Offline') DEFAULT 'Available',
    ngo_id INT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT unique_vol_phone UNIQUE(phone),
    FOREIGN KEY (ngo_id) REFERENCES NGO(ngo_id) ON DELETE SET NULL
);

-- Food_Item Table
CREATE TABLE Food_Item (
    food_id INT AUTO_INCREMENT PRIMARY KEY,
    donor_id INT NOT NULL,
    food_name VARCHAR(100) NOT NULL,
    quantity INT NOT NULL,
    expiry_time DATETIME NOT NULL,
    pickup_location VARCHAR(200),
    food_type ENUM('Veg', 'Non-Veg') DEFAULT 'Veg',
    status ENUM('Available', 'Requested', 'Picked Up', 'Expired') DEFAULT 'Available',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_quantity CHECK (quantity > 0),
    FOREIGN KEY (donor_id) REFERENCES Donor(donor_id) ON DELETE CASCADE
);

-- Pickup_Request Table
CREATE TABLE Pickup_Request (
    request_id INT AUTO_INCREMENT PRIMARY KEY,
    food_id INT NOT NULL,
    ngo_id INT NOT NULL,
    volunteer_id INT,
    pickup_time DATETIME,
    status ENUM('Pending', 'Assigned', 'Picked Up', 'Delivered', 'Cancelled') DEFAULT 'Pending',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (food_id) REFERENCES Food_Item(food_id) ON DELETE CASCADE,
    FOREIGN KEY (ngo_id) REFERENCES NGO(ngo_id) ON DELETE CASCADE,
    FOREIGN KEY (volunteer_id) REFERENCES Volunteer(volunteer_id) ON DELETE SET NULL
);

-- Delivery_Status Table
CREATE TABLE Delivery_Status (
    delivery_id INT AUTO_INCREMENT PRIMARY KEY,
    request_id INT NOT NULL,
    volunteer_id INT,
    current_status ENUM('In Transit', 'Delivered', 'Failed') DEFAULT 'In Transit',
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    notes TEXT,
    FOREIGN KEY (request_id) REFERENCES Pickup_Request(request_id) ON DELETE CASCADE,
    FOREIGN KEY (volunteer_id) REFERENCES Volunteer(volunteer_id) ON DELETE SET NULL
);

-- Request_Log Table (for trigger logging)
CREATE TABLE Request_Log (
    log_id INT AUTO_INCREMENT PRIMARY KEY,
    request_id INT,
    logged_at DATETIME
);

-- =============================================
-- TRIGGERS
-- =============================================

-- Trigger 1: Prevent negative food quantity (set to 1 if less than 1)
DELIMITER //
CREATE TRIGGER check_quantity
BEFORE INSERT ON Food_Item
FOR EACH ROW
BEGIN
    IF NEW.quantity < 1 THEN
        SET NEW.quantity = 1;
    END IF;
END//
DELIMITER ;

-- Trigger 2: Log pickup request creation
DELIMITER //
CREATE TRIGGER log_request
AFTER INSERT ON Pickup_Request
FOR EACH ROW
BEGIN
    INSERT INTO Request_Log (request_id, logged_at) VALUES (NEW.request_id, NOW());
END//
DELIMITER ;

-- Trigger 3: Auto-uppercase status on update
DELIMITER //
CREATE TRIGGER update_status
BEFORE UPDATE ON Pickup_Request
FOR EACH ROW
BEGIN
    SET NEW.status = NEW.status;
END//
DELIMITER ;

-- =============================================
-- VIEWS
-- =============================================

-- View: Food Donation View (JOIN of Donor + Food_Item)
CREATE VIEW Food_Donation_View AS
SELECT 
    d.donor_name,
    d.donor_type,
    d.city AS donor_city,
    f.food_id,
    f.food_name,
    f.quantity,
    f.food_type,
    f.expiry_time,
    f.pickup_location,
    f.status AS food_status
FROM Donor d
JOIN Food_Item f ON d.donor_id = f.donor_id;

-- =============================================
-- SEED DATA
-- =============================================

-- Insert Donors
INSERT INTO Donor (donor_name, donor_type, phone, address, city) VALUES
('Grand Palace Hotel', 'Hotel', '9876543210', '12 MG Road', 'Chennai'),
('Spice Garden Restaurant', 'Restaurant', '9876543211', '45 Anna Nagar', 'Chennai'),
('Royal Wedding Hall', 'Event Hall', '9876543212', '78 ECR Road', 'Chennai'),
('Taj Catering Services', 'Catering', '9876543213', '23 T Nagar', 'Chennai'),
('Green Leaf Cafe', 'Restaurant', '9876543214', '56 Velachery', 'Chennai'),
('Sunrise Banquet', 'Event Hall', '9876543215', '90 Porur', 'Chennai'),
('Fresh Bites Kitchen', 'Restaurant', '9876543216', '34 Adyar', 'Chennai'),
('Mountain View Resort', 'Hotel', '9876543217', '67 Mahabalipuram Rd', 'Chennai');

-- Insert NGOs
INSERT INTO NGO (ngo_name, contact_person, phone, city) VALUES
('Helping Hands Foundation', 'Rajesh Kumar', '8765432100', 'Chennai'),
('Food For All Trust', 'Priya Sharma', '8765432101', 'Chennai'),
('No Hunger NGO', 'Arun Patel', '8765432102', 'Chennai'),
('Share A Meal', 'Deepa Nair', '8765432103', 'Chennai'),
('Community Kitchen Trust', 'Suresh Rajan', '8765432104', 'Chennai');

-- Insert Volunteers
INSERT INTO Volunteer (name, phone, vehicle_type, availability_status, ngo_id) VALUES
('Rahul Menon', '7654321000', 'Bike', 'Available', 1),
('Karthik Rajan', '7654321001', 'Van', 'Available', 1),
('Sneha Iyer', '7654321002', 'Car', 'Busy', 2),
('Vikram Singh', '7654321003', 'Bike', 'Available', 2),
('Anitha Raj', '7654321004', 'Van', 'Available', 3),
('Manoj Kumar', '7654321005', 'Bike', 'Offline', 3),
('Divya Lakshmi', '7654321006', 'Car', 'Available', 4),
('Ravi Shankar', '7654321007', 'Van', 'Available', 5);

-- Insert Food Items
INSERT INTO Food_Item (donor_id, food_name, quantity, expiry_time, pickup_location, food_type, status) VALUES
(1, 'Rice and Curry', 50, DATE_ADD(NOW(), INTERVAL 6 HOUR), '12 MG Road, Chennai', 'Veg', 'Available'),
(1, 'Biryani', 30, DATE_ADD(NOW(), INTERVAL 4 HOUR), '12 MG Road, Chennai', 'Non-Veg', 'Available'),
(2, 'Chapati and Dal', 40, DATE_ADD(NOW(), INTERVAL 5 HOUR), '45 Anna Nagar, Chennai', 'Veg', 'Available'),
(3, 'Wedding Feast Combo', 100, DATE_ADD(NOW(), INTERVAL 3 HOUR), '78 ECR Road, Chennai', 'Non-Veg', 'Available'),
(4, 'Sandwich Platter', 25, DATE_ADD(NOW(), INTERVAL 8 HOUR), '23 T Nagar, Chennai', 'Veg', 'Available'),
(5, 'Idli Sambar', 60, DATE_ADD(NOW(), INTERVAL 7 HOUR), '56 Velachery, Chennai', 'Veg', 'Available'),
(6, 'Party Snacks', 35, DATE_ADD(NOW(), INTERVAL 2 HOUR), '90 Porur, Chennai', 'Veg', 'Available'),
(7, 'Pasta and Salad', 20, DATE_ADD(NOW(), INTERVAL 10 HOUR), '34 Adyar, Chennai', 'Veg', 'Available'),
(8, 'Dosa Variety', 45, DATE_ADD(NOW(), INTERVAL 6 HOUR), '67 Mahabalipuram Rd, Chennai', 'Veg', 'Available');

-- Insert Pickup Requests
INSERT INTO Pickup_Request (food_id, ngo_id, volunteer_id, pickup_time, status) VALUES
(1, 1, 1, DATE_ADD(NOW(), INTERVAL 1 HOUR), 'Assigned'),
(4, 2, 3, DATE_ADD(NOW(), INTERVAL 2 HOUR), 'Pending'),
(6, 3, 5, DATE_ADD(NOW(), INTERVAL 1 HOUR), 'Assigned'),
(3, 1, 2, DATE_ADD(NOW(), INTERVAL 3 HOUR), 'Delivered');

-- Update food item statuses for requested items
UPDATE Food_Item SET status = 'Requested' WHERE food_id IN (1, 4, 6);
UPDATE Food_Item SET status = 'Picked Up' WHERE food_id = 3;

-- Insert Delivery Status
INSERT INTO Delivery_Status (request_id, volunteer_id, current_status, notes) VALUES
(1, 1, 'In Transit', 'On the way to shelter'),
(4, 2, 'Delivered', 'Delivered to community kitchen'),
(3, 5, 'In Transit', 'Picking up from Velachery');
