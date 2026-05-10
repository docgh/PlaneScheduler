const router = require('express').Router();
const pool = require('../config/db');

async function getAircraftIds(limit = 2) {
  const [rows] = await pool.query('SELECT id FROM aircraft ORDER BY tail_number LIMIT ?', [limit]);
  return rows.map((r) => r.id);
}

async function normalizeDefaultAircraft(userId) {
  const [userRows] = await pool.query(
    'SELECT default_aircraft_id FROM users WHERE id = ?',
    [userId]
  );

  if (userRows.length === 0) {
    throw new Error('User not found');
  }

  const currentDefault = userRows[0].default_aircraft_id;
  const aircraftIds = await getAircraftIds(2);

  // If there is exactly one aircraft in the system, force that as default.
  if (aircraftIds.length === 1) {
    const onlyId = aircraftIds[0];
    if (currentDefault !== onlyId) {
      await pool.query('UPDATE users SET default_aircraft_id = ? WHERE id = ?', [onlyId, userId]);
    }
    return onlyId;
  }

  if (currentDefault == null) return null;

  const [existsRows] = await pool.query('SELECT id FROM aircraft WHERE id = ? LIMIT 1', [currentDefault]);
  if (existsRows.length === 0) {
    await pool.query('UPDATE users SET default_aircraft_id = NULL WHERE id = ?', [userId]);
    return null;
  }

  return currentDefault;
}

// GET /api/settings
router.get('/', async (req, res) => {
  try {
    const defaultAircraftId = await normalizeDefaultAircraft(req.user.id);
    res.json({ default_aircraft_id: defaultAircraftId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch settings' });
  }
});

// PATCH /api/settings/default-aircraft
router.patch('/default-aircraft', async (req, res) => {
  try {
    const aircraftIds = await getAircraftIds(2);

    // If there is only one aircraft, always persist that aircraft as default.
    if (aircraftIds.length === 1) {
      const onlyId = aircraftIds[0];
      await pool.query('UPDATE users SET default_aircraft_id = ? WHERE id = ?', [onlyId, req.user.id]);
      return res.json({ default_aircraft_id: onlyId });
    }

    const { default_aircraft_id } = req.body;

    if (default_aircraft_id == null || default_aircraft_id === '') {
      await pool.query('UPDATE users SET default_aircraft_id = NULL WHERE id = ?', [req.user.id]);
      return res.json({ default_aircraft_id: null });
    }

    const parsedId = parseInt(default_aircraft_id, 10);
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      return res.status(400).json({ error: 'default_aircraft_id must be a positive integer or null' });
    }

    const [existsRows] = await pool.query('SELECT id FROM aircraft WHERE id = ? LIMIT 1', [parsedId]);
    if (existsRows.length === 0) {
      return res.status(400).json({ error: 'Selected aircraft does not exist' });
    }

    await pool.query('UPDATE users SET default_aircraft_id = ? WHERE id = ?', [parsedId, req.user.id]);
    return res.json({ default_aircraft_id: parsedId });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Failed to update default aircraft' });
  }
});

module.exports = router;
