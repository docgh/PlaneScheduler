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
    await ensureCaldavItemMappingsTable(connection);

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
