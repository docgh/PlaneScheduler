const pool = require('../config/db');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

async function ensureDefaultAircraftColumn(connection) {
  const [colRows] = await connection.query(
    `SELECT 1
       FROM information_schema.columns
      WHERE table_schema = DATABASE()
        AND table_name = 'users'
        AND column_name = 'default_aircraft_id'
      LIMIT 1`
  );

  if (colRows.length === 0) {
    await connection.query('ALTER TABLE users ADD COLUMN default_aircraft_id INT NULL');
  }

  const [idxRows] = await connection.query(
    `SELECT 1
       FROM information_schema.statistics
      WHERE table_schema = DATABASE()
        AND table_name = 'users'
        AND index_name = 'idx_users_default_aircraft_id'
      LIMIT 1`
  );

  if (idxRows.length === 0) {
    await connection.query('ALTER TABLE users ADD INDEX idx_users_default_aircraft_id (default_aircraft_id)');
  }

  const [fkRows] = await connection.query(
    `SELECT 1
       FROM information_schema.table_constraints
      WHERE table_schema = DATABASE()
        AND table_name = 'users'
        AND constraint_type = 'FOREIGN KEY'
        AND constraint_name = 'fk_users_default_aircraft'
      LIMIT 1`
  );

  if (fkRows.length === 0) {
    await connection.query(
      `ALTER TABLE users
         ADD CONSTRAINT fk_users_default_aircraft
         FOREIGN KEY (default_aircraft_id) REFERENCES aircraft(id) ON DELETE SET NULL`
    );
  }
}

async function ensureReservationFlightDataColumns(connection) {
  const columns = ['landings', 'r_engine_cycles', 'l_engine_cycles'];
  let after = 'end_hobbs';
  for (const col of columns) {
    const [rows] = await connection.query(
      `SELECT 1
         FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'reservations'
          AND column_name = ?
        LIMIT 1`,
      [col]
    );
    if (rows.length === 0) {
      await connection.query(`ALTER TABLE reservations ADD COLUMN ${col} INT NULL AFTER ${after}`);
    }
    after = col;
  }
}

// Hobbs offsets plus base landing / engine cycle counts (pre-reservation tracking)
async function ensureAircraftHobbsOffsetColumns(connection) {
  const columns = [
    ['ho_plane', 'DECIMAL(10,1)'],
    ['ho_e1', 'DECIMAL(10,1)'],
    ['ho_e2', 'DECIMAL(10,1)'],
    ['ho_p1', 'DECIMAL(10,1)'],
    ['ho_p2', 'DECIMAL(10,1)'],
    ['landings', 'INT'],
    ['e1_cycles', 'INT'],
    ['e2_cycles', 'INT'],
  ];
  let after = 'last_hobbs';
  for (const [col, type] of columns) {
    const [rows] = await connection.query(
      `SELECT DATA_TYPE AS dataType
         FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'aircraft'
          AND column_name = ?
        LIMIT 1`,
      [col]
    );
    if (rows.length === 0) {
      await connection.query(`ALTER TABLE aircraft ADD COLUMN ${col} ${type} NOT NULL DEFAULT 0 AFTER ${after}`);
    } else if (type.startsWith('DECIMAL') && rows[0].dataType.toLowerCase() !== 'decimal') {
      // Hobbs offsets were originally INT; widen to allow tenths
      await connection.query(`ALTER TABLE aircraft MODIFY COLUMN ${col} ${type} NOT NULL DEFAULT 0`);
    }
    after = col;
  }
}

async function ensureCaldavItemMappingsTable(connection) {
  await connection.query(
    `CREATE TABLE IF NOT EXISTS caldav_item_mappings (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      href_path VARCHAR(191) NOT NULL,
      reservation_id INT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_caldav_item_user_href (user_id, href_path),
      UNIQUE KEY uq_caldav_item_user_reservation (user_id, reservation_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (reservation_id) REFERENCES reservations(id) ON DELETE CASCADE
    ) ENGINE=InnoDB`
  );
}

// Scheduled maintenance items. Column names match the imported JSSI CSV export.
async function ensureMaintenanceTable(connection) {
  await connection.query(
    `CREATE TABLE IF NOT EXISTS maintenance (
      id INT AUTO_INCREMENT PRIMARY KEY,
      \`Item Code\` DOUBLE,
      \`Position\` VARCHAR(50),
      \`Description\` VARCHAR(250),
      \`Type\` VARCHAR(50),
      \`Interval Months\` INT,
      \`Interval Hours\` INT,
      \`Interval Landings\` INT,
      \`Last Completed Date\` VARCHAR(50),
      \`Last Completed Hours\` INT,
      \`Last Completed Landings\` INT,
      \`Due Next Date\` VARCHAR(50),
      \`Due Next Hours\` INT,
      \`Due Next Landings\` INT,
      \`Status\` VARCHAR(50),
      \`Aircraft\` INT
    ) ENGINE=InnoDB`
  );
}

async function initializeDatabase() {
  const connection = await pool.getConnection();
  try {
    // Read and execute schema
    const schema = fs.readFileSync(
      path.join(__dirname, 'schema.sql'),
      'utf8'
    );

    // Split on semicolons, filter blanks, execute each statement
    const statements = schema
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !s.startsWith('--'));

    for (const stmt of statements) {
      await connection.query(stmt);
    }

    await ensureDefaultAircraftColumn(connection);
    await ensureReservationFlightDataColumns(connection);
    await ensureAircraftHobbsOffsetColumns(connection);
    await ensureCaldavItemMappingsTable(connection);
    await ensureMaintenanceTable(connection);

    console.log('Database initialized successfully');
  } catch (err) {
    // If tables already exist that's fine, just log other errors
    if (err.code !== 'ER_TABLE_EXISTS_ERROR') {
      console.error('Database initialization error:', err.message);
    }
  } finally {
    connection.release();
  }
}

module.exports = { initializeDatabase };
