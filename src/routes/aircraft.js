const router = require('express').Router();
const { body, validationResult } = require('express-validator');
const pool = require('../config/db');
const { ensureAdmin } = require('../middleware/auth');

// Hobbs offsets: added to the Hobbs reading to get actual airframe/engine/prop times
const HOBBS_OFFSET_FIELDS = ['ho_plane', 'ho_e1', 'ho_e2', 'ho_p1', 'ho_p2'];
// Base landing / engine cycle counts from before reservation tracking began
const BASE_COUNT_FIELDS = ['landings', 'e1_cycles', 'e2_cycles'];
// Numeric fields on the aircraft table that the admin form edits, in column order
const EXTRA_INT_FIELDS = [...HOBBS_OFFSET_FIELDS, ...BASE_COUNT_FIELDS];
const extraIntValidators = [
  ...HOBBS_OFFSET_FIELDS.map((f) =>
    body(f).optional({ nullable: true, checkFalsy: true }).isFloat().withMessage(`Invalid ${f} offset`)
  ),
  ...BASE_COUNT_FIELDS.map((f) =>
    body(f).optional({ nullable: true, checkFalsy: true }).isInt({ min: 0 }).withMessage(`Invalid ${f} count`)
  ),
];
function extraIntValues(reqBody) {
  return EXTRA_INT_FIELDS.map((f) =>
    HOBBS_OFFSET_FIELDS.includes(f)
      ? Math.round((parseFloat(reqBody[f]) || 0) * 10) / 10 // offsets: tenths
      : parseInt(reqBody[f], 10) || 0
  );
}

// Aircraft rows plus total landings / engine cycles (base + completed reservations).
// Engine 1 = left engine, engine 2 = right engine.
const AIRCRAFT_WITH_TOTALS_SQL = `
  SELECT a.*,
         a.landings  + COALESCE(t.landings, 0)  AS total_landings,
         a.e1_cycles + COALESCE(t.e1_cycles, 0) AS total_e1_cycles,
         a.e2_cycles + COALESCE(t.e2_cycles, 0) AS total_e2_cycles
    FROM aircraft a
    LEFT JOIN (
      SELECT aircraft_id,
             SUM(landings)        AS landings,
             SUM(l_engine_cycles) AS e1_cycles,
             SUM(r_engine_cycles) AS e2_cycles
        FROM reservations
       WHERE completed_at IS NOT NULL
       GROUP BY aircraft_id
    ) t ON t.aircraft_id = a.id`;

// GET /api/aircraft — list all aircraft
router.get('/', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `${AIRCRAFT_WITH_TOTALS_SQL} ORDER BY a.tail_number`
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch aircraft' });
  }
});

// GET /api/aircraft/:id
router.get('/:id', async (req, res) => {
  try {
    const [rows] = await pool.query(`${AIRCRAFT_WITH_TOTALS_SQL} WHERE a.id = ?`, [
      req.params.id,
    ]);
    if (rows.length === 0)
      return res.status(404).json({ error: 'Aircraft not found' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch aircraft' });
  }
});

// POST /api/aircraft — add new aircraft (admin only)
router.post(
  '/',
  ensureAdmin,
  [
    body('tail_number').trim().notEmpty().withMessage('Tail number is required'),
    body('make').trim().notEmpty().withMessage('Make is required'),
    body('model').trim().notEmpty().withMessage('Model is required'),
    body('year').optional({ nullable: true }).isInt({ min: 1900, max: 2100 }).withMessage('Invalid year'),
    body('last_hobbs').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Invalid Hobbs value'),
    ...extraIntValidators,
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    try {
      const { tail_number, make, model, year, last_hobbs } = req.body;
      const extras = extraIntValues(req.body);

      const [existing] = await pool.query(
        'SELECT id FROM aircraft WHERE tail_number = ?',
        [tail_number]
      );
      if (existing.length > 0) {
        return res.status(409).json({ error: 'Tail number already exists' });
      }

      const [result] = await pool.query(
        `INSERT INTO aircraft (tail_number, make, model, year, last_hobbs, ${EXTRA_INT_FIELDS.join(', ')})
         VALUES (?, ?, ?, ?, ?, ${EXTRA_INT_FIELDS.map(() => '?').join(', ')})`,
        [tail_number, make, model, year || null, last_hobbs || 0, ...extras]
      );

      res.status(201).json({
        id: result.insertId,
        tail_number,
        make,
        model,
        year: year || null,
        last_hobbs: last_hobbs || 0,
        ...Object.fromEntries(EXTRA_INT_FIELDS.map((f, i) => [f, extras[i]])),
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to add aircraft' });
    }
  }
);

// PUT /api/aircraft/:id — edit aircraft (admin only)
router.put(
  '/:id',
  ensureAdmin,
  [
    body('tail_number').trim().notEmpty().withMessage('Tail number is required'),
    body('make').trim().notEmpty().withMessage('Make is required'),
    body('model').trim().notEmpty().withMessage('Model is required'),
    body('year').optional({ nullable: true }).isInt({ min: 1900, max: 2100 }).withMessage('Invalid year'),
    body('last_hobbs').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Invalid Hobbs value'),
    ...extraIntValidators,
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    try {
      const { tail_number, make, model, year, last_hobbs } = req.body;
      const extras = extraIntValues(req.body);

      const [rows] = await pool.query('SELECT id FROM aircraft WHERE id = ?', [req.params.id]);
      if (rows.length === 0) {
        return res.status(404).json({ error: 'Aircraft not found' });
      }

      // Check for duplicate tail number on a different aircraft
      const [dup] = await pool.query(
        'SELECT id FROM aircraft WHERE tail_number = ? AND id != ?',
        [tail_number, req.params.id]
      );
      if (dup.length > 0) {
        return res.status(409).json({ error: 'Tail number already in use by another aircraft' });
      }

      await pool.query(
        `UPDATE aircraft
           SET tail_number = ?, make = ?, model = ?, year = ?, last_hobbs = ?,
               ${EXTRA_INT_FIELDS.map((f) => `${f} = ?`).join(', ')}
         WHERE id = ?`,
        [tail_number, make, model, year || null, last_hobbs != null ? last_hobbs : 0, ...extras, req.params.id]
      );

      res.json({ message: 'Aircraft updated' });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to update aircraft' });
    }
  }
);

// DELETE /api/aircraft/:id — remove aircraft (admin only)
router.delete('/:id', ensureAdmin, async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT id FROM aircraft WHERE id = ?', [req.params.id]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Aircraft not found' });
    }

    await pool.query('DELETE FROM aircraft WHERE id = ?', [req.params.id]);
    res.json({ message: 'Aircraft deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete aircraft' });
  }
});

module.exports = router;
module.exports.AIRCRAFT_WITH_TOTALS_SQL = AIRCRAFT_WITH_TOTALS_SQL;
