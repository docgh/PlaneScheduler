const router = require('express').Router();
const pool = require('../config/db');
const { AIRCRAFT_WITH_TOTALS_SQL } = require('./aircraft');
const { ensureAdmin } = require('../middleware/auth');

// An item counts as "due soon" when it is within any of these limits
const DUE_SOON_DAYS = 90;
const DUE_SOON_HOURS = 25;
const DUE_SOON_LANDINGS = 50;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// "M/D/YYYY" (as stored in the maintenance table) -> local-midnight Date, or null
function parseUsDate(value) {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(value || '');
  if (!m) return null;
  const d = new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
  // Reject dates that roll over, e.g. 2/30
  return d.getMonth() === Number(m[1]) - 1 && d.getDate() === Number(m[2]) ? d : null;
}

function formatUsDate(d) {
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
}

// Date + months, rounded to the last day of that month (the JSSI convention)
function addMonthsEndOfMonth(d, months) {
  return new Date(d.getFullYear(), d.getMonth() + months + 1, 0);
}

// Due hours / landings of 0 or NULL mean "no limit" in the source data
function positiveOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Ascending, with missing values sorted last
function compareNullable(a, b) {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

const LANDINGS_STATUS_WITHIN = 200;

// Status shown for items with no stored Status, in the JSSI report's terms.
// Not saved; items with no due limit at all get none.
function deriveStatus(state, daysLeft, hoursLeft, landingsLeft) {
  if (state === 'none') return '';
  if (landingsLeft !== null && landingsLeft <= LANDINGS_STATUS_WITHIN) {
    return landingsLeft < 0
      ? `${Math.abs(landingsLeft)} landings overdue`
      : `${landingsLeft} landings remaining`;
  }
  if (state === 'overdue' || state === 'due-soon') return '25 hr / 90 day';
  if ((daysLeft !== null && daysLeft <= 365) || (hoursLeft !== null && hoursLeft < 100)) return '100 hr / 12 mo';
  return 'Projected';
}

function buildItem(row, times, landings, today) {
  const dueDate = parseUsDate(row['Due Next Date']);
  const dueHours = positiveOrNull(row['Due Next Hours']);
  const dueLandings = positiveOrNull(row['Due Next Landings']);

  const daysLeft = dueDate ? Math.round((dueDate - today) / MS_PER_DAY) : null;
  // Due Next Hours is always stated in airframe hours, whatever the position
  const hoursLeft = dueHours !== null ? Math.round((dueHours - times.plane) * 10) / 10 : null;
  const landingsLeft = dueLandings !== null ? dueLandings - landings : null;
  const onCondition = /on\s*condition/i.test(row.Status || '');

  let state = 'none';
  if (daysLeft !== null || hoursLeft !== null || landingsLeft !== null) {
    if ((daysLeft !== null && daysLeft < 0) || (hoursLeft !== null && hoursLeft < 0) || (landingsLeft !== null && landingsLeft < 0)) {
      state = 'overdue';
      // "On Condition" items have no hard limit; flag them without calling them overdue
      if (onCondition) state = 'on-condition';
    } else if (
      (daysLeft !== null && daysLeft <= DUE_SOON_DAYS) ||
      (hoursLeft !== null && hoursLeft <= DUE_SOON_HOURS) ||
      (landingsLeft !== null && landingsLeft <= DUE_SOON_LANDINGS)
    ) {
      state = 'due-soon';
    } else {
      state = 'ok';
    }
  }

  const storedStatus = (row.Status || '').trim();
  const derivedStatus = storedStatus ? '' : deriveStatus(state, daysLeft, hoursLeft, landingsLeft);
  // Sort groups: 0 = computed status (other than Projected); 1 = no status,
  // a stored status (e.g. "On Demand") or Projected; 2 = On Condition, last of all
  const sortGroup = onCondition ? 2 : derivedStatus && derivedStatus !== 'Projected' ? 0 : 1;

  const code = Number(row['Item Code']);
  return {
    id: row.id,
    raw: row, // all stored column values, for the admin edit dialog
    itemCode: Number.isFinite(code) ? String(Math.trunc(code)).padStart(6, '0') : '',
    position: row.Position || '',
    description: row.Description,
    type: row.Type || '',
    intervalMonths: row['Interval Months'],
    intervalHours: row['Interval Hours'],
    intervalLandings: row['Interval Landings'],
    lastDate: row['Last Completed Date'] || '',
    lastHours: row['Last Completed Hours'],
    lastLandings: row['Last Completed Landings'],
    status: storedStatus || derivedStatus,
    statusDerived: !!derivedStatus,
    dueDate,
    dueDateText: dueDate ? row['Due Next Date'].trim() : '',
    dueHours,
    dueLandings,
    daysLeft,
    hoursLeft,
    landingsLeft,
    onCondition,
    sortGroup,
    state,
  };
}

// GET /maintenance — scheduled maintenance status for one aircraft
router.get('/', async (req, res) => {
  try {
    const [aircraftList] = await pool.query(`${AIRCRAFT_WITH_TOTALS_SQL} ORDER BY a.tail_number`);

    let aircraftId = parseInt(req.query.aircraft_id, 10);
    if (!aircraftList.some((a) => a.id === aircraftId)) {
      const [[u]] = await pool.query('SELECT default_aircraft_id FROM users WHERE id = ?', [req.user.id]);
      aircraftId = u && u.default_aircraft_id;
    }
    const aircraft =
      aircraftList.find((a) => a.id === aircraftId) || aircraftList[0] || null;

    let items = [];
    let times = null;
    let landings = null;
    if (aircraft) {
      const hobbs = Number(aircraft.last_hobbs) || 0;
      times = {
        plane: hobbs + Number(aircraft.ho_plane || 0),
        e1: hobbs + Number(aircraft.ho_e1 || 0),
        e2: hobbs + Number(aircraft.ho_e2 || 0),
      };
      landings = Number(aircraft.total_landings) || 0;

      const [rows] = await pool.query('SELECT * FROM maintenance WHERE Aircraft = ?', [aircraft.id]);

      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      items = rows.map((r) => buildItem(r, times, landings, today));
      items.sort(
        (a, b) =>
          a.sortGroup - b.sortGroup ||
          compareNullable(a.dueDate ? a.dueDate.getTime() : null, b.dueDate ? b.dueDate.getTime() : null) ||
          compareNullable(a.dueHours, b.dueHours) ||
          compareNullable(a.dueLandings, b.dueLandings)
      );
    }

    const counts = { overdue: 0, 'due-soon': 0, ok: 0, 'on-condition': 0, none: 0 };
    items.forEach((i) => { counts[i.state] += 1; });

    res.render('maintenance', {
      aircraftList,
      aircraft,
      times,
      landings,
      items,
      counts,
      thresholds: { days: DUE_SOON_DAYS, hours: DUE_SOON_HOURS, landings: DUE_SOON_LANDINGS },
    });
  } catch (err) {
    console.error(err);
    req.flash('error', 'Failed to load maintenance items');
    res.redirect('/');
  }
});

// ---- JSON API for admins: /api/maintenance ----

const apiRouter = require('express').Router();

// GET /api/maintenance/overdue?aircraft_id= — aircraft with overdue items
// (excluding "On Condition" items). Returns [{ aircraft_id, tail_number, overdue }].
apiRouter.get('/overdue', async (req, res) => {
  try {
    let sql = AIRCRAFT_WITH_TOTALS_SQL;
    const params = [];
    if (req.query.aircraft_id) {
      sql += ' WHERE a.id = ?';
      params.push(parseInt(req.query.aircraft_id, 10) || 0);
    }
    sql += ' ORDER BY a.tail_number';
    const [aircraftList] = await pool.query(sql, params);
    if (aircraftList.length === 0) return res.json([]);

    const [rows] = await pool.query('SELECT * FROM maintenance WHERE Aircraft IN (?)', [
      aircraftList.map((a) => a.id),
    ]);

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const result = [];
    for (const ac of aircraftList) {
      const hobbs = Number(ac.last_hobbs) || 0;
      const times = { plane: hobbs + Number(ac.ho_plane || 0) };
      const landings = Number(ac.total_landings) || 0;
      const overdue = rows
        .filter((r) => Number(r.Aircraft) === ac.id)
        .filter((r) => buildItem(r, times, landings, today).state === 'overdue').length;
      if (overdue > 0) result.push({ aircraft_id: ac.id, tail_number: ac.tail_number, overdue });
    }
    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to check maintenance' });
  }
});

// Editable columns: [column, kind, required, max length for text]
const MAINT_FIELDS = [
  ['Item Code', 'number', true],
  ['Position', 'text', false, 50],
  ['Description', 'text', true, 250],
  ['Type', 'text', true, 50],
  ['Interval Months', 'int', false],
  ['Interval Hours', 'int', false],
  ['Interval Landings', 'int', false],
  ['Last Completed Date', 'date', false],
  ['Last Completed Hours', 'int', false],
  ['Last Completed Landings', 'int', false],
  ['Due Next Date', 'date', false],
  ['Due Next Hours', 'int', false],
  ['Due Next Landings', 'int', false],
  ['Status', 'text', false, 50],
  ['Aircraft', 'int', true],
];

// Validate a request body into column values. Returns { values } or { error }.
function parseMaintBody(body) {
  const values = [];
  for (const [col, kind, required, maxLen] of MAINT_FIELDS) {
    const raw = body[col];
    const s = raw === undefined || raw === null ? '' : String(raw).trim();
    if (s === '') {
      if (required) return { error: `${col} is required` };
      values.push(kind === 'text' || kind === 'date' ? '' : null);
      continue;
    }
    if (kind === 'text') {
      if (s.length > maxLen) return { error: `${col} must be at most ${maxLen} characters` };
      values.push(s);
    } else if (kind === 'date') {
      // Stored as M/D/YYYY, matching the imported data
      const d = parseUsDate(s);
      if (!d) return { error: `${col} must be a date (M/D/YYYY)` };
      values.push(`${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`);
    } else if (kind === 'int') {
      if (!/^-?\d+$/.test(s)) return { error: `${col} must be a whole number` };
      values.push(parseInt(s, 10));
    } else {
      const n = Number(s);
      if (!Number.isFinite(n)) return { error: `${col} must be a number` };
      values.push(n);
    }
  }
  return { values };
}

async function aircraftExists(values) {
  const aircraftId = values[MAINT_FIELDS.findIndex(([c]) => c === 'Aircraft')];
  const [rows] = await pool.query('SELECT id FROM aircraft WHERE id = ?', [aircraftId]);
  return rows.length > 0;
}

const MAINT_COLUMN_LIST = MAINT_FIELDS.map(([c]) => `\`${c}\``).join(', ');

// POST /api/maintenance — add an item
apiRouter.post('/', ensureAdmin, async (req, res) => {
  const parsed = parseMaintBody(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  try {
    if (!(await aircraftExists(parsed.values))) return res.status(400).json({ error: 'Unknown aircraft' });
    const [result] = await pool.query(
      `INSERT INTO maintenance (${MAINT_COLUMN_LIST}) VALUES (${MAINT_FIELDS.map(() => '?').join(', ')})`,
      parsed.values
    );
    res.status(201).json({ id: result.insertId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to add maintenance item' });
  }
});

// PUT /api/maintenance/:id — edit an item
apiRouter.put('/:id', ensureAdmin, async (req, res) => {
  const parsed = parseMaintBody(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  try {
    if (!(await aircraftExists(parsed.values))) return res.status(400).json({ error: 'Unknown aircraft' });
    const [result] = await pool.query(
      `UPDATE maintenance SET ${MAINT_FIELDS.map(([c]) => `\`${c}\` = ?`).join(', ')} WHERE id = ?`,
      [...parsed.values, req.params.id]
    );
    if (result.affectedRows === 0) return res.status(404).json({ error: 'Maintenance item not found' });
    res.json({ message: 'Maintenance item updated' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update maintenance item' });
  }
});

// POST /api/maintenance/complete — record maintenance done on several items.
// Body: { ids: [..], date: "M/D/YYYY", hours, landings }
// Sets Last Completed to the given values and moves Due Next on by each
// item's interval from those values. Where an item has no interval for a
// measure (months / hours / landings), its Due Next for that measure is kept.
apiRouter.post('/complete', ensureAdmin, async (req, res) => {
  const { ids, date, hours, landings } = req.body;

  const itemIds = Array.isArray(ids) ? ids.map((v) => parseInt(v, 10)) : [];
  if (itemIds.length === 0 || itemIds.some((v) => !Number.isInteger(v) || v <= 0)) {
    return res.status(400).json({ error: 'Select at least one maintenance item' });
  }
  const doneDate = parseUsDate(date);
  if (!doneDate) {
    return res.status(400).json({ error: 'Date must be a valid date (M/D/YYYY)' });
  }
  if (!/^\d+$/.test(String(hours ?? '').trim())) {
    return res.status(400).json({ error: 'Airframe hours must be a whole number' });
  }
  if (!/^\d+$/.test(String(landings ?? '').trim())) {
    return res.status(400).json({ error: 'Landings must be a whole number' });
  }
  const doneHours = parseInt(hours, 10);
  const doneLandings = parseInt(landings, 10);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT * FROM maintenance WHERE id IN (?) FOR UPDATE', [itemIds]);
    if (rows.length !== new Set(itemIds).size) {
      await conn.rollback();
      return res.status(404).json({ error: 'One or more maintenance items no longer exist' });
    }

    for (const r of rows) {
      const months = positiveOrNull(r['Interval Months']);
      const ivHours = positiveOrNull(r['Interval Hours']);
      const ivLandings = positiveOrNull(r['Interval Landings']);
      await conn.query(
        `UPDATE maintenance
            SET \`Last Completed Date\` = ?, \`Last Completed Hours\` = ?, \`Last Completed Landings\` = ?,
                \`Due Next Date\` = ?, \`Due Next Hours\` = ?, \`Due Next Landings\` = ?
          WHERE id = ?`,
        [
          formatUsDate(doneDate), doneHours, doneLandings,
          months !== null ? formatUsDate(addMonthsEndOfMonth(doneDate, months)) : r['Due Next Date'],
          ivHours !== null ? doneHours + ivHours : r['Due Next Hours'],
          ivLandings !== null ? doneLandings + ivLandings : r['Due Next Landings'],
          r.id,
        ]
      );
    }
    await conn.commit();
    res.json({ message: `${rows.length} maintenance item(s) updated`, updated: rows.length });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error(err);
    res.status(500).json({ error: 'Failed to record maintenance' });
  } finally {
    conn.release();
  }
});

// DELETE /api/maintenance/:id — remove an item
apiRouter.delete('/:id', ensureAdmin, async (req, res) => {
  try {
    const [result] = await pool.query('DELETE FROM maintenance WHERE id = ?', [req.params.id]);
    if (result.affectedRows === 0) return res.status(404).json({ error: 'Maintenance item not found' });
    res.json({ message: 'Maintenance item deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete maintenance item' });
  }
});

module.exports = router;
module.exports.api = apiRouter;
