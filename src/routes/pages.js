const path = require('path');
const router = require('express').Router();
const pool = require('../config/db');
const { ensureAuthenticated, ensureAdminOrMaintainer } = require('../middleware/auth');

// Login page
router.get('/login', (req, res) => {
  if (req.isAuthenticated()) return res.redirect('/');
  const loginImage = process.env.LOGIN_IMAGE || '/pics/login.jpg';
  res.render('login', { loginImage });
});

// Register page
router.get('/register', (req, res) => {
  if (req.isAuthenticated()) return res.redirect('/');
  res.render('register');
});

// Dashboard (main page)
router.get('/', ensureAuthenticated, (req, res) => {
  res.render('dashboard');
});

// Settings page
router.get('/settings', ensureAuthenticated, (req, res) => {
  const forwardedProto = (req.get('x-forwarded-proto') || '').split(',')[0].trim();
  const forwardedHost = (req.get('x-forwarded-host') || '').split(',')[0].trim();
  const detectedProtocol = forwardedProto || req.protocol;
  const protocol = detectedProtocol === 'http' ? 'https' : detectedProtocol;
  const host = forwardedHost || req.get('host');
  const username = encodeURIComponent(req.user.username);
  const caldavUrl = `${protocol}://${host}/caldav/calendars/${username}/reservations`;
  res.render('settings', { caldavUrl });
});

// Admin page
router.get('/admin', ensureAdminOrMaintainer, (req, res) => {
  res.render('admin');
});

// Printable flight log: GET /admin/flight-log?aircraft_id=&start=YYYY-MM-DD&end=YYYY-MM-DD
router.get('/admin/flight-log', ensureAdminOrMaintainer, async (req, res) => {
  const { aircraft_id, start, end } = req.query;
  const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

  if (!aircraft_id || !/^\d+$/.test(String(aircraft_id)) || !isDate(start) || !isDate(end)) {
    return res.status(400).send('Aircraft, start date and end date are required.');
  }
  if (end < start) {
    return res.status(400).send('End date must be on or after start date.');
  }

  try {
    const [acRows] = await pool.query(
      'SELECT id, tail_number, make, model, year FROM aircraft WHERE id = ?',
      [aircraft_id]
    );
    if (acRows.length === 0) {
      return res.status(404).send('Aircraft not found.');
    }

    // Engine 1 = left engine, Engine 2 = right engine (matches aircraft totals)
    const [flights] = await pool.query(
      `SELECT DATE_FORMAT(r.start_time, '%Y-%m-%d %H:%i') AS start_time,
              DATE_FORMAT(r.end_time, '%Y-%m-%d %H:%i') AS end_time,
              r.landings, r.l_engine_cycles AS e1_cycles, r.r_engine_cycles AS e2_cycles,
              r.end_hobbs,
              CASE WHEN r.title = 'Maintenance' THEN 'Maint' ELSE u.username END AS username
       FROM reservations r
       JOIN users u ON r.user_id = u.id
       WHERE r.completed_at IS NOT NULL
         AND r.aircraft_id = ?
         AND r.start_time >= ? AND r.end_time <= ?
       ORDER BY r.start_time`,
      [aircraft_id, start, `${end} 23:59:59`]
    );

    const sum = (key) => flights.reduce((t, f) => t + (Number(f[key]) || 0), 0);
    const totals = { landings: sum('landings'), e1_cycles: sum('e1_cycles'), e2_cycles: sum('e2_cycles') };

    res.render('flight-log', {
      aircraft: acRows[0],
      flights,
      totals,
      start,
      end,
      generatedAt: new Date().toLocaleString(),
    });
  } catch (err) {
    console.error(err);
    res.status(500).send('Failed to generate flight log.');
  }
});

// Performance tool (public)
router.get('/perf', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'tools', 'E90_Runway_Analysis.html'));
});

module.exports = router;
