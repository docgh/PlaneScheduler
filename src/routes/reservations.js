const router = require('express').Router();
const { body, validationResult } = require('express-validator');
const pool = require('../config/db');
const { notifyNewReservation } = require('../services/email');

// Parse landings / engine cycle counts from a request body.
// Blank engine cycles default to the number of landings.
// Returns { values: { landings, r_engine_cycles, l_engine_cycles } } or { error }.
function parseFlightCounts(body, { requireLandings = false } = {}) {
  const isBlank = (v) => v === undefined || v === null || String(v).trim() === '';
  const parse = (v, label) => {
    if (isBlank(v)) return { value: null };
    const s = String(v).trim();
    if (!/^\d+$/.test(s)) return { error: `${label} must be a non-negative whole number` };
    return { value: parseInt(s, 10) };
  };

  const landings = parse(body.landings, 'Landings');
  if (landings.error) return { error: landings.error };
  if (requireLandings && landings.value === null) return { error: 'Landings is required' };

  const right = parse(body.r_engine_cycles, 'R engine cycles');
  if (right.error) return { error: right.error };
  const left = parse(body.l_engine_cycles, 'L engine cycles');
  if (left.error) return { error: left.error };

  return {
    values: {
      landings: landings.value,
      r_engine_cycles: right.value ?? landings.value,
      l_engine_cycles: left.value ?? landings.value,
    },
  };
}

// GET /api/reservations/usage-csv?aircraft_id=&start=&end=
router.get('/usage-csv', async (req, res) => {
  try {
    // Only admin or maintainer
    if (req.user.privileges !== 'admin' && req.user.privileges !== 'maintainer') {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const { aircraft_id, start, end } = req.query;
    if (!start || !end) {
      return res.status(400).json({ error: 'Start and end dates are required' });
    }

    let query = `
      SELECT r.id, a.tail_number, a.make, a.model, u.username, r.title AS type,
             r.start_time, r.end_time, r.start_hobbs, r.end_hobbs,
             (r.end_hobbs - r.start_hobbs) AS hobbs_used,
             r.landings, r.r_engine_cycles, r.l_engine_cycles, r.completed_at, r.notes
      FROM reservations r
      JOIN aircraft a ON r.aircraft_id = a.id
      JOIN users u ON r.user_id = u.id
      WHERE r.completed_at IS NOT NULL
        AND r.start_time >= ? AND r.end_time <= ?
    `;
    const params = [start, end];

    if (aircraft_id) {
      query += ' AND r.aircraft_id = ?';
      params.push(aircraft_id);
    }

    query += ' ORDER BY r.start_time';
    const [rows] = await pool.query(query, params);

    // Build CSV
    function sanitizeCsvCell(val) {
      const s = String(val ?? '');
      if (/^[=+\-@\t\r]/.test(s)) return "'" + s;
      return s;
    }

    const headers = ['ID', 'Tail Number', 'User', 'Type', 'Start', 'End', 'Hobbs Start', 'Hobbs End', 'Hobbs Used', 'Landings', 'R Engine Cycles', 'L Engine Cycles', 'Completed', 'Notes'];
    const csvRows = [headers.join(',')];
    rows.forEach(r => {
      const line = [
        r.id,
        `"${sanitizeCsvCell(r.tail_number)}"`,
        `"${sanitizeCsvCell(r.username)}"`,
        `"${sanitizeCsvCell(r.type)}"`,
        `"${new Date(r.start_time).toISOString()}"`,
        `"${new Date(r.end_time).toISOString()}"`,
        r.start_hobbs ?? '',
        r.end_hobbs ?? '',
        r.hobbs_used ?? '',
        r.landings ?? '',
        r.r_engine_cycles ?? '',
        r.l_engine_cycles ?? '',
        `"${new Date(r.completed_at).toISOString()}"`,
        `"${sanitizeCsvCell((r.notes || '')).replace(/"/g, '""')}"`,
      ];
      csvRows.push(line.join(','));
    });

    const csv = csvRows.join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="usage-report.csv"');
    res.send(csv);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to generate report' });
  }
});

// GET /api/reservations?aircraft_id=&start=&end=
router.get('/', async (req, res) => {
  try {
    const { aircraft_id, start, end } = req.query;
    let query = `
      SELECT r.id, r.aircraft_id, r.user_id, r.title,
             DATE_FORMAT(r.start_time, '%Y-%m-%dT%H:%i:%s') AS start_time,
             DATE_FORMAT(r.end_time, '%Y-%m-%dT%H:%i:%s') AS end_time,
             r.notes, r.start_hobbs, r.end_hobbs,
             r.landings, r.r_engine_cycles, r.l_engine_cycles,
             DATE_FORMAT(r.completed_at, '%Y-%m-%dT%H:%i:%s') AS completed_at,
             DATE_FORMAT(r.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at,
             a.tail_number, a.make, a.model, a.last_hobbs, u.username
      FROM reservations r
      JOIN aircraft a ON r.aircraft_id = a.id
      JOIN users u ON r.user_id = u.id
      WHERE 1=1
    `;
    const params = [];

    if (aircraft_id) {
      query += ' AND r.aircraft_id = ?';
      params.push(aircraft_id);
    }
    if (start) {
      query += ' AND r.end_time >= ?';
      params.push(start);
    }
    if (end) {
      query += ' AND r.start_time <= ?';
      params.push(end);
    }

    query += ' ORDER BY r.start_time';
    const [rows] = await pool.query(query, params);
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch reservations' });
  }
});

// POST /api/reservations
router.post(
  '/',
  [
    body('aircraft_id').isInt().withMessage('Aircraft is required'),
    body('title').isIn(['Personal', 'Shared', 'Maintenance']).withMessage('Type must be Personal, Shared, or Maintenance'),
    body('start_time').isISO8601().withMessage('Valid start time required'),
    body('end_time').isISO8601().withMessage('Valid end time required'),
    body('user_id').optional().isInt().withMessage('User ID must be an integer'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    try {
      const { aircraft_id, title, start_time, end_time, notes, user_id } = req.body;

      // Only admins can assign reservations to other users
      let assignedUserId = req.user.id;
      if (user_id && user_id !== req.user.id) {
        if (req.user.privileges !== 'admin') {
          return res.status(403).json({ error: 'Only admins can assign reservations to other users' });
        }
        assignedUserId = user_id;
      }

      // Check for overlapping reservations
      const [conflicts] = await pool.query(
        `SELECT id FROM reservations
         WHERE aircraft_id = ? AND start_time < ? AND end_time > ?`,
        [aircraft_id, end_time, start_time]
      );
      if (conflicts.length > 0) {
        return res
          .status(409)
          .json({ error: 'Time slot conflicts with an existing reservation' });
      }

      const [result] = await pool.query(
        `INSERT INTO reservations (aircraft_id, user_id, title, start_time, end_time, notes)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [aircraft_id, assignedUserId, title, start_time, end_time, notes || null]
      );

      const reservation = {
        id: result.insertId,
        aircraft_id,
        title,
        start_time,
        end_time,
        notes,
      };

      // Fetch aircraft for email
      const [acRows] = await pool.query(
        'SELECT * FROM aircraft WHERE id = ?',
        [aircraft_id]
      );

      // Send notification (non-blocking)
      notifyNewReservation(reservation, acRows[0], req.user.username);

      res.status(201).json(reservation);
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to create reservation' });
    }
  }
);

// POST /api/reservations/:id/complete
router.post('/:id/complete', async (req, res) => {
  try {
    const { start_hobbs, end_hobbs } = req.body;

    if (start_hobbs == null || end_hobbs == null) {
      return res.status(400).json({ error: 'Hobbs start and end are required' });
    }
    if (isNaN(Number(start_hobbs)) || isNaN(Number(end_hobbs))) {
      return res.status(400).json({ error: 'Hobbs values must be numbers' });
    }
    if (Number(end_hobbs) < Number(start_hobbs)) {
      return res.status(400).json({ error: 'Hobbs end must be >= Hobbs start' });
    }

    const counts = parseFlightCounts(req.body, { requireLandings: true });
    if (counts.error) {
      return res.status(400).json({ error: counts.error });
    }
    const { landings, r_engine_cycles, l_engine_cycles } = counts.values;

    const [rows] = await pool.query(
      'SELECT * FROM reservations WHERE id = ?',
      [req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Reservation not found' });
    }

    const reservation = rows[0];

    // Only owner, admin, or maintainer can complete
    if (reservation.user_id !== req.user.id
        && req.user.privileges !== 'admin'
        && req.user.privileges !== 'maintainer') {
      return res.status(403).json({ error: 'Not authorized to complete this reservation' });
    }

    if (reservation.completed_at) {
      return res.status(400).json({ error: 'Reservation already completed' });
    }

    // Update reservation with hobbs, landings, engine cycles and completed timestamp
    await pool.query(
      `UPDATE reservations
       SET start_hobbs = ?, end_hobbs = ?, landings = ?, r_engine_cycles = ?, l_engine_cycles = ?,
           completed_at = NOW()
       WHERE id = ?`,
      [start_hobbs, end_hobbs, landings, r_engine_cycles, l_engine_cycles, req.params.id]
    );

    // Update aircraft lastHobbs
    await pool.query(
      'UPDATE aircraft SET last_hobbs = ? WHERE id = ?',
      [end_hobbs, reservation.aircraft_id]
    );

    res.json({
      message: 'Reservation completed',
      start_hobbs, end_hobbs, landings, r_engine_cycles, l_engine_cycles,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to complete reservation' });
  }
});

// PUT /api/reservations/:id
router.put(
  '/:id',
  [
    body('aircraft_id').isInt().withMessage('Aircraft is required'),
    body('title').isIn(['Personal', 'Shared', 'Maintenance']).withMessage('Type must be Personal, Shared, or Maintenance'),
    body('start_time').isISO8601().withMessage('Valid start time required'),
    body('end_time').isISO8601().withMessage('Valid end time required'),
    body('user_id').optional().isInt().withMessage('User ID must be an integer'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    try {
      const [rows] = await pool.query('SELECT * FROM reservations WHERE id = ?', [req.params.id]);
      if (rows.length === 0) return res.status(404).json({ error: 'Reservation not found' });

      const reservation = rows[0];
      // Only owner or admin can edit
      if (reservation.user_id !== req.user.id && req.user.privileges !== 'admin') {
        return res.status(403).json({ error: 'Not authorized' });
      }

      // Non-admins cannot edit completed reservations
      if (reservation.completed_at && req.user.privileges !== 'admin') {
        return res.status(400).json({ error: 'Cannot edit a completed reservation' });
      }

      const { aircraft_id, title, start_time, end_time, notes, user_id, start_hobbs, end_hobbs } = req.body;

      // Only admins can reassign reservations to other users
      let assignedUserId = reservation.user_id;
      if (user_id && user_id !== reservation.user_id) {
        if (req.user.privileges !== 'admin') {
          return res.status(403).json({ error: 'Only admins can reassign reservations to other users' });
        }
        assignedUserId = user_id;
      }

      // Check for overlapping reservations (exclude this one)
      const [conflicts] = await pool.query(
        `SELECT id FROM reservations
         WHERE aircraft_id = ? AND start_time < ? AND end_time > ? AND id != ?`,
        [aircraft_id, end_time, start_time, req.params.id]
      );
      if (conflicts.length > 0) {
        return res.status(409).json({ error: 'Time slot conflicts with an existing reservation' });
      }

      // If admin is editing a completed reservation, allow hobbs / landings / cycles updates
      if (reservation.completed_at && req.user.privileges === 'admin') {
        let counts = null;
        if ('landings' in req.body || 'r_engine_cycles' in req.body || 'l_engine_cycles' in req.body) {
          counts = parseFlightCounts(req.body);
          if (counts.error) {
            return res.status(400).json({ error: counts.error });
          }
        }
        if (start_hobbs != null && end_hobbs != null) {
          if (isNaN(Number(start_hobbs)) || isNaN(Number(end_hobbs))) {
            return res.status(400).json({ error: 'Hobbs values must be numbers' });
          }
          if (Number(end_hobbs) < Number(start_hobbs)) {
            return res.status(400).json({ error: 'Hobbs end must be >= Hobbs start' });
          }
          await pool.query(
            `UPDATE reservations SET aircraft_id = ?, user_id = ?, title = ?, start_time = ?, end_time = ?, notes = ?, start_hobbs = ?, end_hobbs = ? WHERE id = ?`,
            [aircraft_id, assignedUserId, title, start_time, end_time, notes || null, start_hobbs, end_hobbs, req.params.id]
          );
          // Update aircraft lastHobbs only if it moves forward, so editing an
          // older reservation doesn't roll the aircraft's Hobbs back
          await pool.query(
            'UPDATE aircraft SET last_hobbs = ? WHERE id = ? AND last_hobbs <= ?',
            [end_hobbs, reservation.aircraft_id, end_hobbs]
          );
        } else {
          await pool.query(
            `UPDATE reservations SET aircraft_id = ?, user_id = ?, title = ?, start_time = ?, end_time = ?, notes = ? WHERE id = ?`,
            [aircraft_id, assignedUserId, title, start_time, end_time, notes || null, req.params.id]
          );
        }
        if (counts) {
          const { landings, r_engine_cycles, l_engine_cycles } = counts.values;
          await pool.query(
            'UPDATE reservations SET landings = ?, r_engine_cycles = ?, l_engine_cycles = ? WHERE id = ?',
            [landings, r_engine_cycles, l_engine_cycles, req.params.id]
          );
        }
      } else {
        await pool.query(
          `UPDATE reservations SET aircraft_id = ?, user_id = ?, title = ?, start_time = ?, end_time = ?, notes = ? WHERE id = ?`,
          [aircraft_id, assignedUserId, title, start_time, end_time, notes || null, req.params.id]
        );
      }

      res.json({ id: parseInt(req.params.id), aircraft_id, user_id: assignedUserId, title, start_time, end_time, notes });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to update reservation' });
    }
  }
);

// POST /api/reservations/:id/uncomplete (admin only)
router.post('/:id/uncomplete', async (req, res) => {
  try {
    if (req.user.privileges !== 'admin') {
      return res.status(403).json({ error: 'Admin privileges required' });
    }

    const [rows] = await pool.query('SELECT * FROM reservations WHERE id = ?', [req.params.id]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Reservation not found' });
    }

    const reservation = rows[0];
    if (!reservation.completed_at) {
      return res.status(400).json({ error: 'Reservation is not completed' });
    }

    await pool.query(
      `UPDATE reservations
       SET start_hobbs = NULL, end_hobbs = NULL, landings = NULL, r_engine_cycles = NULL,
           l_engine_cycles = NULL, completed_at = NULL
       WHERE id = ?`,
      [req.params.id]
    );

    res.json({ message: 'Reservation completion status removed' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to uncomplete reservation' });
  }
});

// DELETE /api/reservations/:id
router.delete('/:id', async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT * FROM reservations WHERE id = ?',
      [req.params.id]
    );
    if (rows.length === 0)
      return res.status(404).json({ error: 'Reservation not found' });

    // Only the owner or admin can delete
    if (rows[0].user_id !== req.user.id && req.user.privileges !== 'admin') {
      return res.status(403).json({ error: 'Not authorized' });
    }

    await pool.query('DELETE FROM reservations WHERE id = ?', [req.params.id]);
    res.json({ message: 'Reservation deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete reservation' });
  }
});

module.exports = router;
