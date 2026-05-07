require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const session = require('express-session');
const { pool, poolNoDb } = require('./db/connection');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Session middleware
app.use(session({
  secret: 'fwrn-secret-key-2025',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 24 * 60 * 60 * 1000 }
}));

// Make user available to all templates
app.use((req, res, next) => {
  res.locals.success = null;
  res.locals.error = null;
  res.locals.user = req.session.user || null;
  next();
});

// =============================================
// DATABASE SETUP ROUTE
// =============================================
app.get('/setup', async (req, res) => {
  const conn = await poolNoDb.getConnection();
  try {
    // Step 1: Create database
    await conn.query('CREATE DATABASE IF NOT EXISTS FoodWasteRedistribution');
    await conn.query('USE FoodWasteRedistribution');

    // Step 2: Drop existing objects
    await conn.query('DROP TRIGGER IF EXISTS check_quantity');
    await conn.query('DROP TRIGGER IF EXISTS log_request');
    await conn.query('DROP TRIGGER IF EXISTS update_status');
    await conn.query('DROP VIEW IF EXISTS Food_Donation_View');
    await conn.query('DROP TABLE IF EXISTS Delivery_Status');
    await conn.query('DROP TABLE IF EXISTS Request_Log');
    await conn.query('DROP TABLE IF EXISTS Users');
    await conn.query('DROP TABLE IF EXISTS Pickup_Request');
    await conn.query('DROP TABLE IF EXISTS Food_Item');
    await conn.query('DROP TABLE IF EXISTS Volunteer');
    await conn.query('DROP TABLE IF EXISTS NGO');
    await conn.query('DROP TABLE IF EXISTS Donor');

    // Step 3: Create tables
    await conn.query(`CREATE TABLE Donor (
      donor_id INT AUTO_INCREMENT PRIMARY KEY,
      donor_name VARCHAR(100) NOT NULL,
      donor_type VARCHAR(50) NOT NULL,
      phone VARCHAR(15),
      address VARCHAR(200),
      city VARCHAR(50),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT unique_donor_phone UNIQUE(phone)
    )`);

    await conn.query(`CREATE TABLE NGO (
      ngo_id INT AUTO_INCREMENT PRIMARY KEY,
      ngo_name VARCHAR(100) NOT NULL,
      contact_person VARCHAR(100),
      phone VARCHAR(15),
      city VARCHAR(50),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT unique_ngo_phone UNIQUE(phone)
    )`);

    await conn.query(`CREATE TABLE Volunteer (
      volunteer_id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      phone VARCHAR(15),
      vehicle_type VARCHAR(50),
      availability_status ENUM('Available', 'Busy', 'Offline') DEFAULT 'Available',
      ngo_id INT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT unique_vol_phone UNIQUE(phone),
      FOREIGN KEY (ngo_id) REFERENCES NGO(ngo_id) ON DELETE SET NULL
    )`);

    await conn.query(`CREATE TABLE Food_Item (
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
    )`);

    await conn.query(`CREATE TABLE Pickup_Request (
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
    )`);

    await conn.query(`CREATE TABLE Delivery_Status (
      delivery_id INT AUTO_INCREMENT PRIMARY KEY,
      request_id INT NOT NULL,
      volunteer_id INT,
      current_status ENUM('In Transit', 'Delivered', 'Failed') DEFAULT 'In Transit',
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      notes TEXT,
      FOREIGN KEY (request_id) REFERENCES Pickup_Request(request_id) ON DELETE CASCADE,
      FOREIGN KEY (volunteer_id) REFERENCES Volunteer(volunteer_id) ON DELETE SET NULL
    )`);

    await conn.query(`CREATE TABLE Request_Log (
      log_id INT AUTO_INCREMENT PRIMARY KEY,
      request_id INT,
      logged_at DATETIME
    )`);

    // Users table for login/signup
    await conn.query(`CREATE TABLE Users (
      user_id INT AUTO_INCREMENT PRIMARY KEY,
      login_id VARCHAR(50) NOT NULL UNIQUE,
      password VARCHAR(255) NOT NULL,
      full_name VARCHAR(100) NOT NULL,
      email VARCHAR(100),
      user_type ENUM('donor', 'ngo', 'volunteer') NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);

    // Seed a default admin/demo user
    await conn.query(`INSERT INTO Users (login_id, password, full_name, email, user_type) VALUES
      ('admin', 'admin123', 'Admin User', 'admin@fwrn.com', 'donor'),
      ('ngo_user', 'ngo123', 'NGO Manager', 'ngo@fwrn.com', 'ngo'),
      ('volunteer1', 'vol123', 'Volunteer User', 'vol@fwrn.com', 'volunteer')`);

    // Step 4: Triggers (no DELIMITER needed with mysql2)
    await conn.query(`CREATE TRIGGER check_quantity
      BEFORE INSERT ON Food_Item
      FOR EACH ROW
      BEGIN
        IF NEW.quantity < 1 THEN SET NEW.quantity = 1; END IF;
      END`);

    await conn.query(`CREATE TRIGGER log_request
      AFTER INSERT ON Pickup_Request
      FOR EACH ROW
      BEGIN
        INSERT INTO Request_Log (request_id, logged_at) VALUES (NEW.request_id, NOW());
      END`);

    await conn.query(`CREATE TRIGGER update_status
      BEFORE UPDATE ON Pickup_Request
      FOR EACH ROW
      BEGIN
        SET NEW.status = NEW.status;
      END`);

    // Step 5: View
    await conn.query(`CREATE VIEW Food_Donation_View AS
      SELECT d.donor_name, d.donor_type, d.city AS donor_city,
             f.food_id, f.food_name, f.quantity, f.food_type,
             f.expiry_time, f.pickup_location, f.status AS food_status
      FROM Donor d JOIN Food_Item f ON d.donor_id = f.donor_id`);

    // Step 6: Seed data
    await conn.query(`INSERT INTO Donor (donor_name, donor_type, phone, address, city) VALUES
      ('Grand Palace Hotel', 'Hotel', '9876543210', '12 MG Road', 'Chennai'),
      ('Spice Garden Restaurant', 'Restaurant', '9876543211', '45 Anna Nagar', 'Chennai'),
      ('Royal Wedding Hall', 'Event Hall', '9876543212', '78 ECR Road', 'Chennai'),
      ('Taj Catering Services', 'Catering', '9876543213', '23 T Nagar', 'Chennai'),
      ('Green Leaf Cafe', 'Restaurant', '9876543214', '56 Velachery', 'Chennai'),
      ('Sunrise Banquet', 'Event Hall', '9876543215', '90 Porur', 'Chennai'),
      ('Fresh Bites Kitchen', 'Restaurant', '9876543216', '34 Adyar', 'Chennai'),
      ('Mountain View Resort', 'Hotel', '9876543217', '67 Mahabalipuram Rd', 'Chennai')`);

    await conn.query(`INSERT INTO NGO (ngo_name, contact_person, phone, city) VALUES
      ('Helping Hands Foundation', 'Rajesh Kumar', '8765432100', 'Chennai'),
      ('Food For All Trust', 'Priya Sharma', '8765432101', 'Chennai'),
      ('No Hunger NGO', 'Arun Patel', '8765432102', 'Chennai'),
      ('Share A Meal', 'Deepa Nair', '8765432103', 'Chennai'),
      ('Community Kitchen Trust', 'Suresh Rajan', '8765432104', 'Chennai')`);

    await conn.query(`INSERT INTO Volunteer (name, phone, vehicle_type, availability_status, ngo_id) VALUES
      ('Rahul Menon', '7654321000', 'Bike', 'Available', 1),
      ('Karthik Rajan', '7654321001', 'Van', 'Available', 1),
      ('Sneha Iyer', '7654321002', 'Car', 'Busy', 2),
      ('Vikram Singh', '7654321003', 'Bike', 'Available', 2),
      ('Anitha Raj', '7654321004', 'Van', 'Available', 3),
      ('Manoj Kumar', '7654321005', 'Bike', 'Offline', 3),
      ('Divya Lakshmi', '7654321006', 'Car', 'Available', 4),
      ('Ravi Shankar', '7654321007', 'Van', 'Available', 5)`);

    await conn.query(`INSERT INTO Food_Item (donor_id, food_name, quantity, expiry_time, pickup_location, food_type, status) VALUES
      (1, 'Rice and Curry', 50, DATE_ADD(NOW(), INTERVAL 6 HOUR), '12 MG Road, Chennai', 'Veg', 'Available'),
      (1, 'Biryani', 30, DATE_ADD(NOW(), INTERVAL 4 HOUR), '12 MG Road, Chennai', 'Non-Veg', 'Available'),
      (2, 'Chapati and Dal', 40, DATE_ADD(NOW(), INTERVAL 5 HOUR), '45 Anna Nagar, Chennai', 'Veg', 'Available'),
      (3, 'Wedding Feast Combo', 100, DATE_ADD(NOW(), INTERVAL 3 HOUR), '78 ECR Road, Chennai', 'Non-Veg', 'Available'),
      (4, 'Sandwich Platter', 25, DATE_ADD(NOW(), INTERVAL 8 HOUR), '23 T Nagar, Chennai', 'Veg', 'Available'),
      (5, 'Idli Sambar', 60, DATE_ADD(NOW(), INTERVAL 7 HOUR), '56 Velachery, Chennai', 'Veg', 'Available'),
      (6, 'Party Snacks', 35, DATE_ADD(NOW(), INTERVAL 2 HOUR), '90 Porur, Chennai', 'Veg', 'Available'),
      (7, 'Pasta and Salad', 20, DATE_ADD(NOW(), INTERVAL 10 HOUR), '34 Adyar, Chennai', 'Veg', 'Available'),
      (8, 'Dosa Variety', 45, DATE_ADD(NOW(), INTERVAL 6 HOUR), '67 Mahabalipuram Rd, Chennai', 'Veg', 'Available')`);

    await conn.query(`INSERT INTO Pickup_Request (food_id, ngo_id, volunteer_id, pickup_time, status) VALUES
      (1, 1, 1, DATE_ADD(NOW(), INTERVAL 1 HOUR), 'Assigned'),
      (4, 2, 3, DATE_ADD(NOW(), INTERVAL 2 HOUR), 'Pending'),
      (6, 3, 5, DATE_ADD(NOW(), INTERVAL 1 HOUR), 'Assigned'),
      (3, 1, 2, DATE_ADD(NOW(), INTERVAL 3 HOUR), 'Delivered')`);

    await conn.query("UPDATE Food_Item SET status = 'Requested' WHERE food_id IN (1, 4, 6)");
    await conn.query("UPDATE Food_Item SET status = 'Picked Up' WHERE food_id = 3");

    await conn.query(`INSERT INTO Delivery_Status (request_id, volunteer_id, current_status, notes) VALUES
      (1, 1, 'In Transit', 'On the way to shelter'),
      (4, 2, 'Delivered', 'Delivered to community kitchen'),
      (3, 5, 'In Transit', 'Picking up from Velachery')`);

    conn.release();
    res.redirect('/?success=Database initialized successfully! All tables, triggers, views, and seed data created.');
  } catch (error) {
    conn.release();
    console.error('Setup error:', error);
    res.redirect('/?error=Setup failed: ' + encodeURIComponent(error.message));
  }
});

// =============================================
// DASHBOARD ROUTE
// =============================================
app.get('/', async (req, res) => {
  try {
    const success = req.query.success || null;
    const error = req.query.error || null;
    
    // Aggregate queries for dashboard
    const [donorCount] = await pool.query('SELECT COUNT(*) AS count FROM Donor');
    const [ngoCount] = await pool.query('SELECT COUNT(*) AS count FROM NGO');
    const [volunteerCount] = await pool.query('SELECT COUNT(*) AS count FROM Volunteer');
    const [foodCount] = await pool.query('SELECT COUNT(*) AS count FROM Food_Item');
    const [totalFood] = await pool.query('SELECT COALESCE(SUM(quantity), 0) AS total FROM Food_Item');
    const [availableFood] = await pool.query("SELECT COUNT(*) AS count FROM Food_Item WHERE status = 'Available'");
    const [pendingRequests] = await pool.query("SELECT COUNT(*) AS count FROM Pickup_Request WHERE status = 'Pending'");
    const [deliveredCount] = await pool.query("SELECT COUNT(*) AS count FROM Pickup_Request WHERE status = 'Delivered'");
    const [maxFood] = await pool.query('SELECT COALESCE(MAX(quantity), 0) AS max_qty FROM Food_Item');
    const [avgFood] = await pool.query('SELECT COALESCE(ROUND(AVG(quantity), 1), 0) AS avg_qty FROM Food_Item');
    
    // Recent food items
    const [recentFood] = await pool.query(`
      SELECT f.*, d.donor_name 
      FROM Food_Item f 
      JOIN Donor d ON f.donor_id = d.donor_id 
      ORDER BY f.created_at DESC 
      LIMIT 5
    `);
    
    // Recent requests
    const [recentRequests] = await pool.query(`
      SELECT pr.*, f.food_name, n.ngo_name, v.name AS volunteer_name
      FROM Pickup_Request pr
      JOIN Food_Item f ON pr.food_id = f.food_id
      JOIN NGO n ON pr.ngo_id = n.ngo_id
      LEFT JOIN Volunteer v ON pr.volunteer_id = v.volunteer_id
      ORDER BY pr.created_at DESC
      LIMIT 5
    `);
    
    res.render('dashboard', {
      stats: {
        donors: donorCount[0].count,
        ngos: ngoCount[0].count,
        volunteers: volunteerCount[0].count,
        foodItems: foodCount[0].count,
        totalQuantity: totalFood[0].total,
        availableFood: availableFood[0].count,
        pendingRequests: pendingRequests[0].count,
        delivered: deliveredCount[0].count,
        maxQuantity: maxFood[0].max_qty,
        avgQuantity: avgFood[0].avg_qty
      },
      recentFood,
      recentRequests,
      success,
      error,
      page: 'dashboard'
    });
  } catch (error) {
    console.error('Dashboard error:', error);
    res.render('dashboard', {
      stats: { donors: 0, ngos: 0, volunteers: 0, foodItems: 0, totalQuantity: 0, availableFood: 0, pendingRequests: 0, delivered: 0, maxQuantity: 0, avgQuantity: 0 },
      recentFood: [],
      recentRequests: [],
      success: null,
      error: 'Database not initialized. <a href="/setup" style="color: #60a5fa;">Click here to setup</a>.',
      page: 'dashboard'
    });
  }
});

// =============================================
// DONOR ROUTES
// =============================================
app.get('/donors', async (req, res) => {
  try {
    const [donors] = await pool.query('SELECT * FROM Donor ORDER BY created_at DESC');
    const success = req.query.success || null;
    const error = req.query.error || null;
    res.render('donors', { donors, success, error, page: 'donors' });
  } catch (error) {
    res.render('donors', { donors: [], success: null, error: error.message, page: 'donors' });
  }
});

app.post('/donors', async (req, res) => {
  try {
    const { donor_name, donor_type, phone, address, city } = req.body;
    await pool.query(
      'INSERT INTO Donor (donor_name, donor_type, phone, address, city) VALUES (?, ?, ?, ?, ?)',
      [donor_name, donor_type, phone, address, city]
    );
    res.redirect('/donors?success=Donor added successfully!');
  } catch (error) {
    res.redirect('/donors?error=' + encodeURIComponent(error.message));
  }
});

app.post('/donors/delete/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM Donor WHERE donor_id = ?', [req.params.id]);
    res.redirect('/donors?success=Donor deleted successfully!');
  } catch (error) {
    res.redirect('/donors?error=' + encodeURIComponent(error.message));
  }
});

// =============================================
// NGO ROUTES
// =============================================
app.get('/ngos', async (req, res) => {
  try {
    const [ngos] = await pool.query('SELECT * FROM NGO ORDER BY created_at DESC');
    const success = req.query.success || null;
    const error = req.query.error || null;
    res.render('ngos', { ngos, success, error, page: 'ngos' });
  } catch (error) {
    res.render('ngos', { ngos: [], success: null, error: error.message, page: 'ngos' });
  }
});

app.post('/ngos', async (req, res) => {
  try {
    const { ngo_name, contact_person, phone, city } = req.body;
    await pool.query(
      'INSERT INTO NGO (ngo_name, contact_person, phone, city) VALUES (?, ?, ?, ?)',
      [ngo_name, contact_person, phone, city]
    );
    res.redirect('/ngos?success=NGO added successfully!');
  } catch (error) {
    res.redirect('/ngos?error=' + encodeURIComponent(error.message));
  }
});

app.post('/ngos/delete/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM NGO WHERE ngo_id = ?', [req.params.id]);
    res.redirect('/ngos?success=NGO deleted successfully!');
  } catch (error) {
    res.redirect('/ngos?error=' + encodeURIComponent(error.message));
  }
});

// =============================================
// VOLUNTEER ROUTES
// =============================================
app.get('/volunteers', async (req, res) => {
  try {
    const [volunteers] = await pool.query(`
      SELECT v.*, n.ngo_name 
      FROM Volunteer v 
      LEFT JOIN NGO n ON v.ngo_id = n.ngo_id 
      ORDER BY v.created_at DESC
    `);
    const [ngos] = await pool.query('SELECT * FROM NGO ORDER BY ngo_name');
    const success = req.query.success || null;
    const error = req.query.error || null;
    res.render('volunteers', { volunteers, ngos, success, error, page: 'volunteers' });
  } catch (error) {
    res.render('volunteers', { volunteers: [], ngos: [], success: null, error: error.message, page: 'volunteers' });
  }
});

app.post('/volunteers', async (req, res) => {
  try {
    const { name, phone, vehicle_type, availability_status, ngo_id } = req.body;
    await pool.query(
      'INSERT INTO Volunteer (name, phone, vehicle_type, availability_status, ngo_id) VALUES (?, ?, ?, ?, ?)',
      [name, phone, vehicle_type, availability_status, ngo_id || null]
    );
    res.redirect('/volunteers?success=Volunteer added successfully!');
  } catch (error) {
    res.redirect('/volunteers?error=' + encodeURIComponent(error.message));
  }
});

app.post('/volunteers/delete/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM Volunteer WHERE volunteer_id = ?', [req.params.id]);
    res.redirect('/volunteers?success=Volunteer deleted successfully!');
  } catch (error) {
    res.redirect('/volunteers?error=' + encodeURIComponent(error.message));
  }
});

// =============================================
// FOOD ITEM ROUTES
// =============================================
app.get('/food', async (req, res) => {
  try {
    const [food] = await pool.query(`
      SELECT f.*, d.donor_name 
      FROM Food_Item f 
      JOIN Donor d ON f.donor_id = d.donor_id 
      ORDER BY f.created_at DESC
    `);
    const [donors] = await pool.query('SELECT * FROM Donor ORDER BY donor_name');
    const success = req.query.success || null;
    const error = req.query.error || null;
    res.render('food', { food, donors, success, error, page: 'food' });
  } catch (error) {
    res.render('food', { food: [], donors: [], success: null, error: error.message, page: 'food' });
  }
});

app.post('/food', async (req, res) => {
  try {
    const { donor_id, food_name, quantity, expiry_time, pickup_location, food_type } = req.body;
    await pool.query(
      'INSERT INTO Food_Item (donor_id, food_name, quantity, expiry_time, pickup_location, food_type) VALUES (?, ?, ?, ?, ?, ?)',
      [donor_id, food_name, quantity, expiry_time, pickup_location, food_type]
    );
    res.redirect('/food?success=Food item added successfully!');
  } catch (error) {
    res.redirect('/food?error=' + encodeURIComponent(error.message));
  }
});

app.post('/food/delete/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM Food_Item WHERE food_id = ?', [req.params.id]);
    res.redirect('/food?success=Food item deleted successfully!');
  } catch (error) {
    res.redirect('/food?error=' + encodeURIComponent(error.message));
  }
});

// =============================================
// PICKUP REQUEST ROUTES
// =============================================
app.get('/requests', async (req, res) => {
  try {
    const [requests] = await pool.query(`
      SELECT pr.*, f.food_name, f.quantity, f.pickup_location, f.food_type,
             n.ngo_name, v.name AS volunteer_name
      FROM Pickup_Request pr
      JOIN Food_Item f ON pr.food_id = f.food_id
      JOIN NGO n ON pr.ngo_id = n.ngo_id
      LEFT JOIN Volunteer v ON pr.volunteer_id = v.volunteer_id
      ORDER BY pr.created_at DESC
    `);
    const [availableFood] = await pool.query(`
      SELECT f.*, d.donor_name 
      FROM Food_Item f 
      JOIN Donor d ON f.donor_id = d.donor_id 
      WHERE f.status = 'Available'
      ORDER BY f.expiry_time ASC
    `);
    const [ngos] = await pool.query('SELECT * FROM NGO ORDER BY ngo_name');
    const [volunteers] = await pool.query("SELECT * FROM Volunteer WHERE availability_status = 'Available' ORDER BY name");
    const success = req.query.success || null;
    const error = req.query.error || null;
    res.render('requests', { requests, availableFood, ngos, volunteers, success, error, page: 'requests' });
  } catch (error) {
    res.render('requests', { requests: [], availableFood: [], ngos: [], volunteers: [], success: null, error: error.message, page: 'requests' });
  }
});

app.post('/requests', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { food_id, ngo_id, volunteer_id, pickup_time } = req.body;
    
    // Transaction: create request + update food status
    await conn.beginTransaction();
    
    await conn.query(
      'INSERT INTO Pickup_Request (food_id, ngo_id, volunteer_id, pickup_time, status) VALUES (?, ?, ?, ?, ?)',
      [food_id, ngo_id, volunteer_id || null, pickup_time, volunteer_id ? 'Assigned' : 'Pending']
    );
    
    // Update food item status
    await conn.query(
      "UPDATE Food_Item SET status = 'Requested' WHERE food_id = ?",
      [food_id]
    );
    
    // If volunteer assigned, update volunteer status
    if (volunteer_id) {
      await conn.query(
        "UPDATE Volunteer SET availability_status = 'Busy' WHERE volunteer_id = ?",
        [volunteer_id]
      );
    }
    
    await conn.commit();
    conn.release();
    res.redirect('/requests?success=Pickup request created successfully!');
  } catch (error) {
    await conn.rollback();
    conn.release();
    res.redirect('/requests?error=' + encodeURIComponent(error.message));
  }
});

// Update request status
app.post('/requests/:id/status', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { status, volunteer_id } = req.body;
    const requestId = req.params.id;
    
    await conn.beginTransaction();
    
    // Update request status
    if (volunteer_id) {
      await conn.query(
        'UPDATE Pickup_Request SET status = ?, volunteer_id = ? WHERE request_id = ?',
        [status, volunteer_id, requestId]
      );
    } else {
      await conn.query(
        'UPDATE Pickup_Request SET status = ? WHERE request_id = ?',
        [status, requestId]
      );
    }
    
    // Get the food_id for this request
    const [reqData] = await conn.query(
      'SELECT food_id, volunteer_id FROM Pickup_Request WHERE request_id = ?',
      [requestId]
    );
    
    if (reqData.length > 0) {
      if (status === 'Delivered') {
        await conn.query(
          "UPDATE Food_Item SET status = 'Picked Up' WHERE food_id = ?",
          [reqData[0].food_id]
        );
        // Create delivery status record
        await conn.query(
          "INSERT INTO Delivery_Status (request_id, volunteer_id, current_status, notes) VALUES (?, ?, 'Delivered', 'Successfully delivered')",
          [requestId, reqData[0].volunteer_id]
        );
        // Free volunteer
        if (reqData[0].volunteer_id) {
          await conn.query(
            "UPDATE Volunteer SET availability_status = 'Available' WHERE volunteer_id = ?",
            [reqData[0].volunteer_id]
          );
        }
      } else if (status === 'Assigned' && volunteer_id) {
        await conn.query(
          "UPDATE Volunteer SET availability_status = 'Busy' WHERE volunteer_id = ?",
          [volunteer_id]
        );
        // Create delivery status record
        await conn.query(
          "INSERT INTO Delivery_Status (request_id, volunteer_id, current_status, notes) VALUES (?, ?, 'In Transit', 'Volunteer assigned and en route')",
          [requestId, volunteer_id]
        );
      } else if (status === 'Cancelled') {
        await conn.query(
          "UPDATE Food_Item SET status = 'Available' WHERE food_id = ?",
          [reqData[0].food_id]
        );
        if (reqData[0].volunteer_id) {
          await conn.query(
            "UPDATE Volunteer SET availability_status = 'Available' WHERE volunteer_id = ?",
            [reqData[0].volunteer_id]
          );
        }
      }
    }
    
    await conn.commit();
    conn.release();
    res.redirect('/requests?success=Request status updated to ' + status + '!');
  } catch (error) {
    await conn.rollback();
    conn.release();
    res.redirect('/requests?error=' + encodeURIComponent(error.message));
  }
});

// =============================================
// DELIVERY STATUS ROUTES
// =============================================
app.get('/deliveries', async (req, res) => {
  try {
    const [deliveries] = await pool.query(`
      SELECT ds.*, pr.status AS request_status, f.food_name, f.quantity,
             n.ngo_name, v.name AS volunteer_name
      FROM Delivery_Status ds
      JOIN Pickup_Request pr ON ds.request_id = pr.request_id
      JOIN Food_Item f ON pr.food_id = f.food_id
      JOIN NGO n ON pr.ngo_id = n.ngo_id
      LEFT JOIN Volunteer v ON ds.volunteer_id = v.volunteer_id
      ORDER BY ds.updated_at DESC
    `);
    const success = req.query.success || null;
    const error = req.query.error || null;
    res.render('deliveries', { deliveries, success, error, page: 'deliveries' });
  } catch (error) {
    res.render('deliveries', { deliveries: [], success: null, error: error.message, page: 'deliveries' });
  }
});

// =============================================
// USER DASHBOARD ROUTE
// =============================================
app.get('/users', async (req, res) => {
  try {
    // Donors with their food donation stats (LEFT JOIN + aggregate subquery)
    const [donors] = await pool.query(`
      SELECT d.*,
             COALESCE(fs.food_count, 0) AS food_count,
             COALESCE(fs.total_qty, 0) AS total_qty
      FROM Donor d
      LEFT JOIN (
        SELECT donor_id, COUNT(*) AS food_count, SUM(quantity) AS total_qty
        FROM Food_Item GROUP BY donor_id
      ) fs ON d.donor_id = fs.donor_id
      ORDER BY total_qty DESC
    `);

    // NGOs with request stats
    const [ngos] = await pool.query(`
      SELECT n.*,
             COALESCE(rs.request_count, 0) AS request_count,
             COALESCE(rs.delivered_count, 0) AS delivered_count
      FROM NGO n
      LEFT JOIN (
        SELECT ngo_id,
               COUNT(*) AS request_count,
               SUM(CASE WHEN status = 'Delivered' THEN 1 ELSE 0 END) AS delivered_count
        FROM Pickup_Request GROUP BY ngo_id
      ) rs ON n.ngo_id = rs.ngo_id
      ORDER BY request_count DESC
    `);

    // Volunteers with pickup stats
    const [volunteers] = await pool.query(`
      SELECT v.*, ng.ngo_name,
             COALESCE(ps.pickup_count, 0) AS pickup_count
      FROM Volunteer v
      LEFT JOIN NGO ng ON v.ngo_id = ng.ngo_id
      LEFT JOIN (
        SELECT volunteer_id, COUNT(*) AS pickup_count
        FROM Pickup_Request WHERE volunteer_id IS NOT NULL GROUP BY volunteer_id
      ) ps ON v.volunteer_id = ps.volunteer_id
      ORDER BY pickup_count DESC
    `);

    const success = req.query.success || null;
    const error = req.query.error || null;
    res.render('users', { donors, ngos, volunteers, success, error, page: 'users' });
  } catch (error) {
    res.render('users', { donors: [], ngos: [], volunteers: [], success: null, error: error.message, page: 'users' });
  }
});

// =============================================
// AUTH ROUTES (Login / Sign Up / Logout)
// =============================================
app.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/users');
  const success = req.query.success || null;
  const error = req.query.error || null;
  res.render('login', { success, error, page: 'login' });
});

app.post('/login', async (req, res) => {
  try {
    const { login_id, password } = req.body;
    const [users] = await pool.query(
      'SELECT * FROM Users WHERE login_id = ? AND password = ?',
      [login_id, password]
    );
    if (users.length === 0) {
      return res.redirect('/login?error=' + encodeURIComponent('Invalid login ID or password.'));
    }
    req.session.user = {
      user_id: users[0].user_id,
      login_id: users[0].login_id,
      full_name: users[0].full_name,
      email: users[0].email,
      user_type: users[0].user_type
    };
    res.redirect('/users?success=Welcome back, ' + encodeURIComponent(users[0].full_name) + '!');
  } catch (error) {
    res.redirect('/login?error=' + encodeURIComponent(error.message));
  }
});

app.get('/signup', (req, res) => {
  if (req.session.user) return res.redirect('/users');
  const success = req.query.success || null;
  const error = req.query.error || null;
  res.render('signup', { success, error, page: 'signup' });
});

app.post('/signup', async (req, res) => {
  try {
    const { full_name, user_type, email, login_id, password, confirm_password } = req.body;
    if (password !== confirm_password) {
      return res.redirect('/signup?error=' + encodeURIComponent('Passwords do not match.'));
    }
    // Check if login_id already exists
    const [existing] = await pool.query('SELECT user_id FROM Users WHERE login_id = ?', [login_id]);
    if (existing.length > 0) {
      return res.redirect('/signup?error=' + encodeURIComponent('Login ID already taken. Choose a different one.'));
    }
    await pool.query(
      'INSERT INTO Users (login_id, password, full_name, email, user_type) VALUES (?, ?, ?, ?, ?)',
      [login_id, password, full_name, email || null, user_type]
    );
    res.redirect('/login?success=' + encodeURIComponent('Account created! Please sign in.'));
  } catch (error) {
    res.redirect('/signup?error=' + encodeURIComponent(error.message));
  }
});

app.get('/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/?success=Logged out successfully.');
});

// =============================================
// START SERVER
// =============================================
app.listen(PORT, () => {
  console.log(`\n🍽️  Food Waste Redistribution Network`);
  console.log(`   Server running at http://localhost:${PORT}`);
  console.log(`   Setup database: http://localhost:${PORT}/setup\n`);
});
