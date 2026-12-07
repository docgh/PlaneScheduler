const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const pool = require('../config/db');
const { notifyNewReservation } = require('../services/email');

router.use(express.text({ type: ['text/calendar', 'application/ics', 'application/icalendar'], limit: '1mb' }));
router.use(express.text({ type: ['application/xml', 'text/xml', 'application/dav+xml'], limit: '1mb' }));

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toIcalLocal(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';

  const pad = (n) => String(n).padStart(2, '0');
  const yyyy = d.getFullYear();
  const mm = pad(d.getMonth() + 1);
  const dd = pad(d.getDate());
  const hh = pad(d.getHours());
  const min = pad(d.getMinutes());
  const ss = pad(d.getSeconds());
  return `${yyyy}${mm}${dd}T${hh}${min}${ss}`;
}

function unfoldPath(path) {
  if (!path) return '/';
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

function localIsoWithSeconds(date) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function parseIcsDateTime(rawValue) {
  const value = String(rawValue || '').trim();
  if (!value) return null;

  const floating = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/);
  if (floating) {
    const [, y, m, d, hh, mm, ss] = floating;
    return `${y}-${m}-${d}T${hh}:${mm}:${ss}`;
  }

  const utc = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (utc) {
    const [, y, m, d, hh, mm, ss] = utc;
    const utcDate = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss)));
    return localIsoWithSeconds(utcDate);
  }

  const parsed = new Date(value);
  return localIsoWithSeconds(parsed);
}

function unescapeIcsText(value) {
  return String(value || '')
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function parseCalendarData(ics) {
  const text = String(ics || '');
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  let inEvent = false;
  const data = {};
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.toUpperCase() === 'BEGIN:VEVENT') {
      inEvent = true;
      continue;
    }
    if (trimmed.toUpperCase() === 'END:VEVENT') break;
    if (!inEvent) continue;

    const sep = trimmed.indexOf(':');
    if (sep === -1) continue;

    const keyWithParams = trimmed.slice(0, sep).toUpperCase();
    const value = trimmed.slice(sep + 1);
    const key = keyWithParams.split(';')[0];
    if (!(key in data)) data[key] = value;
  }

  const start = parseIcsDateTime(data.DTSTART);
  const end = parseIcsDateTime(data.DTEND);
  if (!start || !end) {
    throw new Error('VEVENT must include DTSTART and DTEND');
  }

  let title = 'Personal';
  const explicitType = (data['X-PLANESCHEDULER-TYPE'] || '').trim();
  if (['Personal', 'Shared', 'Maintenance'].includes(explicitType)) {
    title = explicitType;
  } else {
    const summary = (data.SUMMARY || '').toLowerCase();
    if (summary.includes('maintenance')) title = 'Maintenance';
    else if (summary.includes('shared')) title = 'Shared';
  }

  const notes = unescapeIcsText(data.DESCRIPTION || '');
  return { start_time: start, end_time: end, title, notes };
}

function parseReservationIdFromPath(path, username) {
  const prefix = `/calendars/${username}/reservations/`;
  if (!path.startsWith(prefix)) return null;
  const name = path.slice(prefix.length);
  const match = name.match(/^reservation-(\d+)\.ics$/i);
  if (!match) return null;
  return parseInt(match[1], 10);
}

function defaultItemPathForReservation(username, reservationId) {
  return `/calendars/${username}/reservations/reservation-${reservationId}.ics`;
}

function caldavUidForReservation(reservationId) {
  const domain = process.env.CALDAV_UID_DOMAIN || 'planescheduler.local';
  return `reservation-${reservationId}@${domain}`;
}

function caldavItemEtag(row) {
  const payload = [
    row.id,
    row.aircraft_id,
    row.user_id,
    row.title,
    row.start_time,
    row.end_time,
    row.notes || '',
    row.completed_at || '',
    row.start_hobbs ?? '',
    row.end_hobbs ?? '',
    row.href_path || '',
    row.created_at || '',
  ].join('|');
  return `"caldav-${crypto.createHash('sha1').update(payload).digest('hex')}"`;
}

function syncStateFromRows(rows, username) {
  const entries = rows.map((row) => {
    const hrefPath = row.href_path || defaultItemPathForReservation(username, row.id);
    return { hrefPath, etag: caldavItemEtag(row) };
  }).sort((a, b) => a.hrefPath.localeCompare(b.hrefPath));
  return entries;
}

function encodeSyncToken(entries) {
  const json = JSON.stringify(entries);
  const b64 = Buffer.from(json, 'utf8').toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  return `urn:psync:${b64}`;
}

function decodeSyncToken(token) {
  const prefix = 'urn:psync:';
  if (!token || !String(token).startsWith(prefix)) return null;

  const encoded = String(token).slice(prefix.length);
  if (!encoded) return null;

  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);

  try {
    const parsed = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    if (!Array.isArray(parsed)) return null;
    const map = new Map();
    parsed.forEach((entry) => {
      if (!entry || typeof entry.hrefPath !== 'string' || typeof entry.etag !== 'string') return;
      map.set(entry.hrefPath, entry.etag);
    });
    return map;
  } catch (_err) {
    return null;
  }
}

function parseSyncTokenFromBody(body) {
  const text = String(body || '');
  const cdataMatch = text.match(/<(?:[a-z0-9_-]+:)?sync-token[^>]*>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/(?:[a-z0-9_-]+:)?sync-token>/i);
  if (cdataMatch) return cdataMatch[1].trim();

  const match = text.match(/<(?:[a-z0-9_-]+:)?sync-token[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?sync-token>/i);
  if (!match) return null;

  const raw = match[1].trim();
  if (!raw) return null;

  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function isSyncCollectionReport(body) {
  return /<(?:[a-z0-9_-]+:)?sync-collection\b/i.test(String(body || ''));
}

function isCalendarQueryReport(body) {
  return /<(?:[a-z0-9_-]+:)?calendar-query\b/i.test(String(body || ''));
}

function isCalendarMultigetReport(body) {
  return /<(?:[a-z0-9_-]+:)?calendar-multiget\b/i.test(String(body || ''));
}

function supportedReportSetXml() {
  return `
    <d:supported-report-set>
      <d:supported-report><d:report><cal:calendar-query/></d:report></d:supported-report>
      <d:supported-report><d:report><cal:calendar-multiget/></d:report></d:supported-report>
      <d:supported-report><d:report><d:sync-collection/></d:report></d:supported-report>
    </d:supported-report-set>`;
}

function parseRequestedPropsFromReportBody(body) {
  const text = String(body || '');
  const wantsEtag = /<(?:[a-z0-9_-]+:)?getetag\b/i.test(text);
  const wantsCalendarData = /<(?:[a-z0-9_-]+:)?calendar-data\b/i.test(text);

  if (!wantsEtag && !wantsCalendarData) {
    return { includeEtag: true, includeCalendarData: true };
  }

  return {
    includeEtag: wantsEtag,
    includeCalendarData: wantsCalendarData,
  };
}

function parseCompactDateTimeForRange(value) {
  const v = String(value || '').trim();
  if (!v) return null;

  const dateOnly = v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) {
    const [, y, m, d] = dateOnly;
    return new Date(Number(y), Number(m) - 1, Number(d), 0, 0, 0, 0);
  }

  const utc = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (utc) {
    const [, y, m, d, hh, mm, ss] = utc;
    return new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss)));
  }

  const floating = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/);
  if (floating) {
    const [, y, m, d, hh, mm, ss] = floating;
    return new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss), 0);
  }

  const parsed = new Date(v);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseTimeRangeFromCalendarQuery(body) {
  const text = String(body || '');
  const match = text.match(/<(?:[a-z0-9_-]+:)?time-range\b([^>]*)\/?>(?:\s*<\/(?:[a-z0-9_-]+:)?time-range>)?/i);
  if (!match) return null;

  const attrs = match[1] || '';
  const startMatch = attrs.match(/\bstart\s*=\s*"([^"]+)"/i);
  const endMatch = attrs.match(/\bend\s*=\s*"([^"]+)"/i);

  const start = startMatch ? parseCompactDateTimeForRange(startMatch[1]) : null;
  const end = endMatch ? parseCompactDateTimeForRange(endMatch[1]) : null;

  return { start, end };
}

function rowIntersectsTimeRange(row, range) {
  if (!range || (!range.start && !range.end)) return true;
  const eventStart = new Date(row.start_time);
  const eventEnd = new Date(row.end_time);
  if (Number.isNaN(eventStart.getTime()) || Number.isNaN(eventEnd.getTime())) return false;

  if (range.start && eventEnd <= range.start) return false;
  if (range.end && eventStart >= range.end) return false;
  return true;
}

function normalizeReportHrefToItemPath(hrefValue, rootPath, username) {
  let raw = String(hrefValue || '').trim();
  if (!raw) return null;

  try {
    if (/^https?:\/\//i.test(raw)) {
      raw = new URL(raw).pathname || '';
    }
  } catch (_err) {
    return null;
  }

  raw = unfoldPath(raw);

  if (raw.startsWith(rootPath + '/')) {
    raw = raw.slice(rootPath.length);
  }

  if (!isCalendarItemPath(raw, username)) return null;
  return raw;
}

function parseRequestedItemHrefsFromReportBody(body, rootPath, username) {
  const text = String(body || '');
  const matches = text.match(/<(?:[a-z0-9_-]+:)?href[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?href>/ig) || [];
  const uniquePaths = new Set();

  matches.forEach((entry) => {
    const valueMatch = entry.match(/>([\s\S]*?)<\//);
    if (!valueMatch) return;
    const unescaped = valueMatch[1]
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .trim();
    const normalized = normalizeReportHrefToItemPath(unescaped, rootPath, username);
    if (normalized) uniquePaths.add(normalized);
  });

  return Array.from(uniquePaths);
}

function parseSyncTokenFromIfHeader(ifHeaderValue) {
  const text = String(ifHeaderValue || '');
  if (!text) return null;

  // Common DAV form: If: </path/> (<urn:...>)
  const urnInAngles = text.match(/<\s*(urn:[^>\s]+)\s*>/i);
  if (urnInAngles) return urnInAngles[1].trim();

  const urnInParens = text.match(/\(\s*"?(urn:[^)"\s]+)"?\s*\)/i);
  if (urnInParens) return urnInParens[1].trim();

  return null;
}

function extractRequestedSyncToken(req) {
  const bodyToken = parseSyncTokenFromBody(req.body);
  if (bodyToken) return bodyToken;

  const headerToken = typeof req.headers['sync-token'] === 'string'
    ? req.headers['sync-token'].trim()
    : null;
  if (headerToken) return headerToken;

  const ifHeaderToken = parseSyncTokenFromIfHeader(req.headers.if);
  if (ifHeaderToken) return ifHeaderToken;

  return null;
}

function syncTokenInvalidResponse(res, currentSyncToken) {
  const body = `
    <d:error xmlns:d="DAV:">
      <d:valid-sync-token>${escapeXml(currentSyncToken)}</d:valid-sync-token>
    </d:error>`;
  return res.status(403).type('application/xml; charset=utf-8').send(body);
}

function buildEventCalendarData(row) {
  const summaryWho = (row.title === 'Maintenance' || row.title === 'Shared') ? row.title : row.username;
  const stampSource = row.created_at || row.start_time;
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//PlaneScheduler//Reservations//EN',
    'BEGIN:VEVENT',
    `UID:${caldavUidForReservation(row.id)}`,
    `DTSTAMP:${toIcalLocal(stampSource)}`,
    `DTSTART:${toIcalLocal(row.start_time)}`,
    `DTEND:${toIcalLocal(row.end_time)}`,
    `SUMMARY:${row.tail_number} - ${summaryWho}`,
    `DESCRIPTION:${(row.notes || '').replace(/\r?\n/g, '\\n')}`,
    'END:VEVENT',
    'END:VCALENDAR',
    ''
  ].join('\r\n');
}

function isCalendarItemPath(path, username) {
  const prefix = `/calendars/${username}/reservations/`;
  if (!path.startsWith(prefix)) return false;
  const name = path.slice(prefix.length);
  return /\.ics$/i.test(name) && name.length > 4;
}

function parseDestinationPath(destinationHeader) {
  if (!destinationHeader) return null;
  try {
    if (destinationHeader.startsWith('/')) {
      return unfoldPath(destinationHeader.split('?')[0]);
    }
    const url = new URL(destinationHeader);
    return unfoldPath(url.pathname);
  } catch (_err) {
    return null;
  }
}

async function getReservationById(id) {
  const [rows] = await pool.query(
    `SELECT r.*, DATE_FORMAT(r.start_time, '%Y-%m-%dT%H:%i:%s') AS start_time,
            DATE_FORMAT(r.end_time, '%Y-%m-%dT%H:%i:%s') AS end_time,
            DATE_FORMAT(r.completed_at, '%Y-%m-%dT%H:%i:%s') AS completed_at,
            DATE_FORMAT(r.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at,
            m.href_path
       FROM reservations r
       LEFT JOIN caldav_item_mappings m ON m.reservation_id = r.id
      WHERE r.id = ?
      LIMIT 1`,
    [id]
  );
  return rows[0] || null;
}

async function setCaldavItemMapping(userId, hrefPath, reservationId) {
  await pool.query(
    'DELETE FROM caldav_item_mappings WHERE user_id = ? AND (href_path = ? OR reservation_id = ?)',
    [userId, hrefPath, reservationId]
  );
  await pool.query(
    'INSERT INTO caldav_item_mappings (user_id, href_path, reservation_id) VALUES (?, ?, ?)',
    [userId, hrefPath, reservationId]
  );
}

async function clearCaldavItemMappingByPath(userId, hrefPath) {
  await pool.query(
    'DELETE FROM caldav_item_mappings WHERE user_id = ? AND href_path = ?',
    [userId, hrefPath]
  );
}

async function getMappedReservationId(userId, hrefPath) {
  const [rows] = await pool.query(
    'SELECT reservation_id FROM caldav_item_mappings WHERE user_id = ? AND href_path = ? LIMIT 1',
    [userId, hrefPath]
  );
  return rows.length ? rows[0].reservation_id : null;
}

async function resolveReservationForItemPath(userId, username, hrefPath) {
  const mappedReservationId = await getMappedReservationId(userId, hrefPath);
  if (mappedReservationId != null) {
    const reservation = await getReservationById(mappedReservationId);
    if (reservation) {
      return reservation;
    }
    await clearCaldavItemMappingByPath(userId, hrefPath);
  }

  const reservationIdFromName = parseReservationIdFromPath(hrefPath, username);
  if (reservationIdFromName == null) return null;

  const reservation = await getReservationById(reservationIdFromName);
  if (!reservation) return null;

  await setCaldavItemMapping(userId, hrefPath, reservation.id);
  return reservation;
}

function canModifyReservation(user, reservation) {
  return user.privileges === 'admin' || reservation.user_id === user.id;
}

async function checkConflict(aircraftId, startTime, endTime, excludeId) {
  let query = `SELECT id FROM reservations WHERE aircraft_id = ? AND start_time < ? AND end_time > ?`;
  const params = [aircraftId, endTime, startTime];
  if (excludeId != null) {
    query += ' AND id != ?';
    params.push(excludeId);
  }
  const [rows] = await pool.query(query, params);
  return rows.length > 0;
}

async function getEffectiveDefaultAircraftId(userId) {
  const [userRows] = await pool.query('SELECT default_aircraft_id FROM users WHERE id = ?', [userId]);
  if (!userRows.length) return null;

  const configured = userRows[0].default_aircraft_id;
  if (configured != null) {
    const [existsRows] = await pool.query('SELECT id FROM aircraft WHERE id = ? LIMIT 1', [configured]);
    if (existsRows.length > 0) return configured;
    await pool.query('UPDATE users SET default_aircraft_id = NULL WHERE id = ?', [userId]);
  }

  const [aircraftRows] = await pool.query('SELECT id FROM aircraft ORDER BY tail_number LIMIT 2');
  if (aircraftRows.length === 1) {
    const onlyId = aircraftRows[0].id;
    await pool.query('UPDATE users SET default_aircraft_id = ? WHERE id = ?', [onlyId, userId]);
    return onlyId;
  }

  return null;
}

function unauthorized(res) {
  res.set('WWW-Authenticate', 'Basic realm="PlaneScheduler CalDAV", charset="UTF-8"');
  return res.status(401).send('Authentication required');
}

async function authenticateCaldav(req, res, next) {
  try {
    if (req.isAuthenticated && req.isAuthenticated()) {
      return next();
    }

    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Basic ')) {
      return unauthorized(res);
    }

    const encoded = auth.slice('Basic '.length).trim();
    let decoded;
    try {
      decoded = Buffer.from(encoded, 'base64').toString('utf8');
    } catch (_err) {
      return unauthorized(res);
    }

    const splitAt = decoded.indexOf(':');
    if (splitAt < 1) {
      return unauthorized(res);
    }

    const username = decoded.slice(0, splitAt);
    const password = decoded.slice(splitAt + 1);

    const [rows] = await pool.query(
      'SELECT id, username, email, privileges, password FROM users WHERE username = ?',
      [username]
    );

    if (!rows.length) {
      return unauthorized(res);
    }

    const user = rows[0];
    if (user.privileges === 'pending') {
      return unauthorized(res);
    }

    const match = await bcrypt.compare(password, user.password);
    if (!match) {
      return unauthorized(res);
    }

    req.user = {
      id: user.id,
      username: user.username,
      email: user.email,
      privileges: user.privileges,
    };
    return next();
  } catch (err) {
    console.error('CalDAV auth error:', err);
    return res.status(500).send('Authentication failed');
  }
}

async function getReservationRows(userId) {
  const [rows] = await pool.query(
    `SELECT r.id, r.aircraft_id, r.user_id, r.title,
            DATE_FORMAT(r.start_time, '%Y-%m-%dT%H:%i:%s') AS start_time,
            DATE_FORMAT(r.end_time, '%Y-%m-%dT%H:%i:%s') AS end_time,
            r.notes,
            DATE_FORMAT(r.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at,
            m.href_path,
            a.tail_number, a.make, a.model,
            u.username
       FROM reservations r
       LEFT JOIN caldav_item_mappings m ON m.reservation_id = r.id AND m.user_id = ?
       JOIN aircraft a ON r.aircraft_id = a.id
       JOIN users u ON r.user_id = u.id
      ORDER BY r.start_time ASC, r.id ASC`,
    [userId]
  );
  return rows;
}

async function notifySubscribedUsersForNewReservation(reservation, bookedBy) {
  try {
    const [acRows] = await pool.query('SELECT * FROM aircraft WHERE id = ?', [reservation.aircraft_id]);
    if (!acRows.length) return;
    // Non-blocking in caller; failures here should never fail the CalDAV write.
    notifyNewReservation(reservation, acRows[0], bookedBy);
  } catch (err) {
    console.error('CalDAV reservation notification lookup error:', err.message || err);
  }
}

function writablePrivilegeXml() {
  return `
    <d:current-user-privilege-set>
      <d:privilege><d:read/></d:privilege>
      <d:privilege><d:write/></d:privilege>
      <d:privilege><d:write-content/></d:privilege>
      <d:privilege><d:write-properties/></d:privilege>
      <d:privilege><d:bind/></d:privilege>
      <d:privilege><d:unbind/></d:privilege>
    </d:current-user-privilege-set>`;
}

function buildCalendarIcs(rows, host) {
  const lines = [
    'BEGIN:VCALENDAR',
    'PRODID:-//PlaneScheduler//Reservations//EN',
    'VERSION:2.0',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:PlaneScheduler Reservations',
  ];

  rows.forEach((row) => {
    const summaryWho = (row.title === 'Maintenance' || row.title === 'Shared') ? row.title : row.username;
    const stampSource = row.created_at || row.start_time;
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${caldavUidForReservation(row.id)}`);
    lines.push(`DTSTAMP:${toIcalLocal(stampSource)}`);
    lines.push(`DTSTART:${toIcalLocal(row.start_time)}`);
    lines.push(`DTEND:${toIcalLocal(row.end_time)}`);
    lines.push(`SUMMARY:${row.tail_number} - ${summaryWho}`);
    lines.push(`DESCRIPTION:${(row.notes || '').replace(/\r?\n/g, '\\n')}`);
    lines.push(`X-PLANESCHEDULER-TYPE:${row.title}`);
    lines.push(`X-PLANESCHEDULER-AIRCRAFT-ID:${row.aircraft_id}`);
    lines.push(`ORGANIZER;CN=${row.username}:MAILTO:no-reply@${host}`);
    lines.push('END:VEVENT');
  });

  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

function multistatus(body) {
  return `<?xml version="1.0" encoding="utf-8"?>\n<d:multistatus xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/" xmlns:cal="urn:ietf:params:xml:ns:caldav">${body}</d:multistatus>`;
}

router.use(authenticateCaldav);

router.use((req, res, next) => {
  res.set('DAV', '1, calendar-access');
  res.set('MS-Author-Via', 'DAV');
  res.set('Allow', 'OPTIONS, PROPFIND, PROPPATCH, REPORT, GET, HEAD, PUT, DELETE, MOVE, COPY');
  next();
});

router.all('*', async (req, res) => {
  const method = (req.method || '').toUpperCase();
  const rootPath = '/caldav';
  const path = unfoldPath(req.path);
  const username = req.user.username;
  const principalPath = `${rootPath}/principals/${username}`;
  const calendarPath = `${rootPath}/calendars/${username}/reservations`;

  const collectionPath = '/calendars/' + username + '/reservations';
  const isItemPath = isCalendarItemPath(path, username);

  if (method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (method === 'PROPPATCH') {
    if (path !== collectionPath) {
      return res.status(405).send('PROPPATCH is only supported on the calendar collection');
    }

    const body = `
      <d:response>
        <d:href>${escapeXml(calendarPath + '/')}</d:href>
        <d:propstat>
          <d:prop>
            <d:displayname>Reservations</d:displayname>
          </d:prop>
          <d:status>HTTP/1.1 200 OK</d:status>
        </d:propstat>
      </d:response>`;
    return res.status(207).type('application/xml; charset=utf-8').send(multistatus(body));
  }

  if (method === 'PUT') {
    if (!isItemPath) {
      return res.status(405).send('PUT must target a calendar item (.ics)');
    }

    try {
      const parsed = parseCalendarData(req.body || '');
      if (new Date(parsed.end_time) <= new Date(parsed.start_time)) {
        return res.status(400).send('DTEND must be after DTSTART');
      }

      const existing = await resolveReservationForItemPath(req.user.id, username, path);
      if (existing) {
        if (!canModifyReservation(req.user, existing)) {
          return res.status(403).send('Not authorized');
        }
        if (existing.completed_at && req.user.privileges !== 'admin') {
          return res.status(400).send('Cannot edit a completed reservation');
        }

        const hasConflict = await checkConflict(existing.aircraft_id, parsed.start_time, parsed.end_time, existing.id);
        if (hasConflict) {
          return res.status(409).send('Time slot conflicts with an existing reservation');
        }

        await pool.query(
          `UPDATE reservations
              SET title = ?, start_time = ?, end_time = ?, notes = ?
            WHERE id = ?`,
          [parsed.title, parsed.start_time, parsed.end_time, parsed.notes || null, existing.id]
        );

        await setCaldavItemMapping(req.user.id, path, existing.id);
        res.set('ETag', caldavItemEtag(existing));
        return res.status(204).end();
      }

      const aircraftId = await getEffectiveDefaultAircraftId(req.user.id);
      if (!aircraftId) {
        return res.status(400).send('No default aircraft set for user');
      }

      const hasConflict = await checkConflict(aircraftId, parsed.start_time, parsed.end_time, null);
      if (hasConflict) {
        return res.status(409).send('Time slot conflicts with an existing reservation');
      }

      const [result] = await pool.query(
        `INSERT INTO reservations (aircraft_id, user_id, title, start_time, end_time, notes)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [aircraftId, req.user.id, parsed.title, parsed.start_time, parsed.end_time, parsed.notes || null]
      );

      notifySubscribedUsersForNewReservation(
        {
          id: result.insertId,
          aircraft_id: aircraftId,
          title: parsed.title,
          start_time: parsed.start_time,
          end_time: parsed.end_time,
          notes: parsed.notes || null,
        },
        req.user.username
      );

      await setCaldavItemMapping(req.user.id, path, result.insertId);
      const location = `${rootPath}${path}`;
      res.set('Location', location);
      const createdRow = await getReservationById(result.insertId);
      res.set('ETag', caldavItemEtag(createdRow));
      return res.status(201).end();
    } catch (err) {
      console.error('CalDAV PUT error:', err);
      return res.status(400).send(err.message || 'Invalid calendar data');
    }
  }

  if (method === 'DELETE') {
    if (!isItemPath) {
      return res.status(405).send('DELETE must target a calendar item (.ics)');
    }

    try {
      const existing = await resolveReservationForItemPath(req.user.id, username, path);
      if (!existing) return res.status(404).send('Not found');
      if (!canModifyReservation(req.user, existing)) {
        return res.status(403).send('Not authorized');
      }

      await clearCaldavItemMappingByPath(req.user.id, path);
      await pool.query('DELETE FROM reservations WHERE id = ?', [existing.id]);
      return res.status(204).end();
    } catch (err) {
      console.error('CalDAV DELETE error:', err);
      return res.status(500).send('Failed to delete calendar item');
    }
  }

  if (method === 'COPY' || method === 'MOVE') {
    if (!isItemPath) {
      return res.status(405).send(`${method} must target a calendar item (.ics)`);
    }

    const destinationPath = parseDestinationPath(req.get('Destination'));
    if (!destinationPath) return res.status(400).send('Destination header is required');

    if (!isCalendarItemPath(destinationPath, username)) {
      return res.status(400).send('Destination must be a calendar item (.ics) in your calendar');
    }
    try {
      const source = await resolveReservationForItemPath(req.user.id, username, path);
      if (!source) return res.status(404).send('Source not found');
      if (!canModifyReservation(req.user, source)) {
        return res.status(403).send('Not authorized');
      }
      if (source.completed_at && req.user.privileges !== 'admin') {
        return res.status(400).send('Cannot move/copy a completed reservation');
      }

      const overwrite = (req.get('Overwrite') || 'T').toUpperCase() !== 'F';
      const destination = await resolveReservationForItemPath(req.user.id, username, destinationPath);

      if (destination) {
        if (!overwrite) return res.status(412).send('Destination exists');
        if (!canModifyReservation(req.user, destination)) {
          return res.status(403).send('Not authorized for destination');
        }
        if (destination.completed_at && req.user.privileges !== 'admin') {
          return res.status(400).send('Cannot overwrite a completed reservation');
        }

        const hasConflict = await checkConflict(destination.aircraft_id, source.start_time, source.end_time, destination.id);
        if (hasConflict) return res.status(409).send('Destination conflict with existing reservation');

        await pool.query(
          `UPDATE reservations
              SET title = ?, start_time = ?, end_time = ?, notes = ?
            WHERE id = ?`,
          [source.title, source.start_time, source.end_time, source.notes || null, destination.id]
        );
        await setCaldavItemMapping(req.user.id, destinationPath, destination.id);

        if (method === 'MOVE' && destination.id !== source.id) {
          await clearCaldavItemMappingByPath(req.user.id, path);
          await pool.query('DELETE FROM reservations WHERE id = ?', [source.id]);
        }

        return res.status(204).end();
      }

      if (method === 'MOVE') {
        await setCaldavItemMapping(req.user.id, destinationPath, source.id);
        await clearCaldavItemMappingByPath(req.user.id, path);
        return res.status(201).set('Location', `${rootPath}${destinationPath}`).end();
      }

      const hasConflict = await checkConflict(source.aircraft_id, source.start_time, source.end_time, null);
      if (hasConflict) return res.status(409).send('Destination conflict with existing reservation');

      const [insertResult] = await pool.query(
        `INSERT INTO reservations (aircraft_id, user_id, title, start_time, end_time, notes)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [source.aircraft_id, req.user.id, source.title, source.start_time, source.end_time, source.notes || null]
      );

      notifySubscribedUsersForNewReservation(
        {
          id: insertResult.insertId,
          aircraft_id: source.aircraft_id,
          title: source.title,
          start_time: source.start_time,
          end_time: source.end_time,
          notes: source.notes || null,
        },
        req.user.username
      );

      await setCaldavItemMapping(req.user.id, destinationPath, insertResult.insertId);
      res.set('Location', `${rootPath}${destinationPath}`);
      return res.status(201).end();
    } catch (err) {
      console.error(`CalDAV ${method} error:`, err);
      return res.status(500).send(`Failed to ${method.toLowerCase()} calendar item`);
    }
  }

  if (method === 'GET' || method === 'HEAD') {
    if (path !== collectionPath && !isItemPath) {
      return res.status(404).send('Not found');
    }

    try {
      let ics;
      if (isItemPath) {
        const itemReservation = await resolveReservationForItemPath(req.user.id, username, path);
        if (!itemReservation) return res.status(404).send('Not found');

        const [rows] = await pool.query(
          `SELECT r.id, r.aircraft_id, r.user_id, r.title,
                  DATE_FORMAT(r.start_time, '%Y-%m-%dT%H:%i:%s') AS start_time,
                  DATE_FORMAT(r.end_time, '%Y-%m-%dT%H:%i:%s') AS end_time,
                  r.notes,
                  DATE_FORMAT(r.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at,
                  a.tail_number, a.make, a.model,
                  u.username
             FROM reservations r
             JOIN aircraft a ON r.aircraft_id = a.id
             JOIN users u ON r.user_id = u.id
            WHERE r.id = ?`,
          [itemReservation.id]
        );
        if (!rows.length) return res.status(404).send('Not found');
        ics = buildCalendarIcs(rows, req.get('host'));
      } else {
        const rows = await getReservationRows(req.user.id);
        ics = buildCalendarIcs(rows, req.get('host'));
      }
      res.set('Content-Type', 'text/calendar; charset=utf-8');
      if (isItemPath) {
        const mappedReservationId = await getMappedReservationId(req.user.id, path);
        if (mappedReservationId != null) {
          const itemRow = await getReservationById(mappedReservationId);
          if (itemRow) res.set('ETag', caldavItemEtag(itemRow));
        }
      }
      if (method === 'HEAD') return res.status(200).end();
      return res.status(200).send(ics);
    } catch (err) {
      console.error('CalDAV GET error:', err);
      return res.status(500).send('Failed to build calendar');
    }
  }

  if (method === 'PROPFIND') {
    const depth = req.get('Depth') || '0';

    if (path === '/' || path === '') {
      const body = `
        <d:response>
          <d:href>${escapeXml(rootPath + '/')}</d:href>
          <d:propstat>
            <d:prop>
              <d:current-user-principal>
                <d:href>${escapeXml(principalPath + '/')}</d:href>
              </d:current-user-principal>
              <d:resourcetype><d:collection/></d:resourcetype>
              ${writablePrivilegeXml()}
            </d:prop>
            <d:status>HTTP/1.1 200 OK</d:status>
          </d:propstat>
        </d:response>`;
      return res.status(207).type('application/xml; charset=utf-8').send(multistatus(body));
    }

    if (path === '/principals/' + username) {
      const body = `
        <d:response>
          <d:href>${escapeXml(principalPath + '/')}</d:href>
          <d:propstat>
            <d:prop>
              <d:displayname>${escapeXml(username)}</d:displayname>
              <cal:calendar-home-set>
                <d:href>${escapeXml(rootPath + '/calendars/' + username + '/')}</d:href>
              </cal:calendar-home-set>
              <d:resourcetype><d:principal/></d:resourcetype>
              ${writablePrivilegeXml()}
            </d:prop>
            <d:status>HTTP/1.1 200 OK</d:status>
          </d:propstat>
        </d:response>`;
      return res.status(207).type('application/xml; charset=utf-8').send(multistatus(body));
    }

    if (path === '/calendars/' + username || (path === '/calendars/' + username + '/reservations' && depth === '1')) {
      const body = `
        <d:response>
          <d:href>${escapeXml(rootPath + '/calendars/' + username + '/')}</d:href>
          <d:propstat>
            <d:prop>
              <d:resourcetype><d:collection/><cal:calendar/></d:resourcetype>
              <d:displayname>Reservations</d:displayname>
              ${writablePrivilegeXml()}
            </d:prop>
            <d:status>HTTP/1.1 200 OK</d:status>
          </d:propstat>
        </d:response>
        <d:response>
          <d:href>${escapeXml(calendarPath + '/')}</d:href>
          <d:propstat>
            <d:prop>
              <d:resourcetype><d:collection/><cal:calendar/></d:resourcetype>
              <d:displayname>Reservations</d:displayname>
              <cal:supported-calendar-component-set>
                <cal:comp name="VEVENT"/>
              </cal:supported-calendar-component-set>
              ${writablePrivilegeXml()}
            </d:prop>
            <d:status>HTTP/1.1 200 OK</d:status>
          </d:propstat>
        </d:response>`;
      return res.status(207).type('application/xml; charset=utf-8').send(multistatus(body));
    }

    if (path === '/calendars/' + username + '/reservations') {
      const rows = await getReservationRows(req.user.id);
      const syncToken = encodeSyncToken(syncStateFromRows(rows, username));

      if (depth === '1') {
        const itemResponses = rows.map((row) => {
          const itemPath = row.href_path || defaultItemPathForReservation(username, row.id);
          return `
        <d:response>
          <d:href>${escapeXml(rootPath + itemPath)}</d:href>
          <d:propstat>
            <d:prop>
              <d:getetag>${caldavItemEtag(row)}</d:getetag>
              <d:getcontenttype>text/calendar; charset=utf-8</d:getcontenttype>
              <d:resourcetype/>
            </d:prop>
            <d:status>HTTP/1.1 200 OK</d:status>
          </d:propstat>
        </d:response>`;
        }).join('');

        const body = `
        <d:response>
          <d:href>${escapeXml(calendarPath + '/')}</d:href>
          <d:propstat>
            <d:prop>
              <d:resourcetype><d:collection/><cal:calendar/></d:resourcetype>
              <d:displayname>Reservations</d:displayname>
              <cal:supported-calendar-component-set>
                <cal:comp name="VEVENT"/>
              </cal:supported-calendar-component-set>
              ${supportedReportSetXml()}
              <d:sync-token>${escapeXml(syncToken)}</d:sync-token>
              ${writablePrivilegeXml()}
            </d:prop>
            <d:status>HTTP/1.1 200 OK</d:status>
          </d:propstat>
        </d:response>${itemResponses}`;
        return res.status(207).type('application/xml; charset=utf-8').send(multistatus(body));
      }

      const body = `
        <d:response>
          <d:href>${escapeXml(calendarPath + '/')}</d:href>
          <d:propstat>
            <d:prop>
              <d:resourcetype><d:collection/><cal:calendar/></d:resourcetype>
              <d:displayname>Reservations</d:displayname>
              <cal:supported-calendar-component-set>
                <cal:comp name="VEVENT"/>
              </cal:supported-calendar-component-set>
              ${supportedReportSetXml()}
              <d:sync-token>${escapeXml(syncToken)}</d:sync-token>
              ${writablePrivilegeXml()}
            </d:prop>
            <d:status>HTTP/1.1 200 OK</d:status>
          </d:propstat>
        </d:response>`;
      return res.status(207).type('application/xml; charset=utf-8').send(multistatus(body));
    }

    return res.status(404).send('Not found');
  }

  if (method === 'REPORT') {
    if (path !== collectionPath) {
      return res.status(404).send('Not found');
    }

    try {
      const rows = await getReservationRows(req.user.id);
      const syncEntries = syncStateFromRows(rows, username);
      const currentSyncToken = encodeSyncToken(syncEntries);
      const currentByHref = new Map();
      rows.forEach((row) => {
        const hrefPath = row.href_path || defaultItemPathForReservation(username, row.id);
        currentByHref.set(hrefPath, row);
      });

      if (isSyncCollectionReport(req.body)) {
        const requestedToken = extractRequestedSyncToken(req);
        const previousMap = decodeSyncToken(requestedToken);
        const hasRequestedToken = typeof requestedToken === 'string' && requestedToken.length > 0;

        if (previousMap) {
          const deltaResponses = [];

          for (const [hrefPath, row] of currentByHref.entries()) {
            const nextEtag = caldavItemEtag(row);
            const previousEtag = previousMap.get(hrefPath);
            if (previousEtag === nextEtag) continue;

            deltaResponses.push(`
          <d:response>
            <d:href>${escapeXml(rootPath + hrefPath)}</d:href>
            <d:propstat>
              <d:prop>
                <d:getetag>${nextEtag}</d:getetag>
                <cal:calendar-data>${escapeXml(buildEventCalendarData(row))}</cal:calendar-data>
              </d:prop>
              <d:status>HTTP/1.1 200 OK</d:status>
            </d:propstat>
          </d:response>`);
          }

          for (const [oldHrefPath] of previousMap.entries()) {
            if (currentByHref.has(oldHrefPath)) continue;
            deltaResponses.push(`
          <d:response>
            <d:href>${escapeXml(rootPath + oldHrefPath)}</d:href>
            <d:status>HTTP/1.1 404 Not Found</d:status>
          </d:response>`);
          }

          const body = `
        <d:response>
          <d:href>${escapeXml(calendarPath + '/')}</d:href>
          <d:propstat>
            <d:prop>
              <d:sync-token>${escapeXml(currentSyncToken)}</d:sync-token>
            </d:prop>
            <d:status>HTTP/1.1 200 OK</d:status>
          </d:propstat>
        </d:response>${deltaResponses.join('')}`;

          return res.status(207).type('application/xml; charset=utf-8').send(multistatus(body));
        }

        if (hasRequestedToken) {
          // Never fall back to a full listing for a malformed/expired sync token.
          // Clients can treat that as mass "added" items and duplicate local entries.
          return syncTokenInvalidResponse(res, currentSyncToken);
        }
      }

      const requestedProps = parseRequestedPropsFromReportBody(req.body);
      const responseForRow = (row, itemPath) => {
        const eventIcs = buildEventCalendarData(row);
        const etag = caldavItemEtag(row);
        const props = [];

        if (requestedProps.includeEtag) {
          props.push(`<d:getetag>${etag}</d:getetag>`);
        }

        if (requestedProps.includeCalendarData) {
          props.push(`<cal:calendar-data>${escapeXml(eventIcs)}</cal:calendar-data>`);
        }

        const propXml = props.join('');
        return `
          <d:response>
            <d:href>${escapeXml(rootPath + itemPath)}</d:href>
            <d:propstat>
              <d:prop>${propXml}</d:prop>
              <d:status>HTTP/1.1 200 OK</d:status>
            </d:propstat>
          </d:response>`;
      };

      if (isCalendarMultigetReport(req.body)) {
        const requestedPaths = parseRequestedItemHrefsFromReportBody(req.body, rootPath, username);
        const responses = [];

        requestedPaths.forEach((itemPath) => {
          const row = currentByHref.get(itemPath);
          if (!row) {
            responses.push(`
          <d:response>
            <d:href>${escapeXml(rootPath + itemPath)}</d:href>
            <d:status>HTTP/1.1 404 Not Found</d:status>
          </d:response>`);
            return;
          }

          responses.push(responseForRow(row, itemPath));
        });

        return res.status(207).type('application/xml; charset=utf-8').send(multistatus(responses.join('')));
      }

      if (isCalendarQueryReport(req.body)) {
        const range = parseTimeRangeFromCalendarQuery(req.body);
        const events = rows
          .filter((row) => rowIntersectsTimeRange(row, range))
          .map((row) => {
            const itemPath = row.href_path || defaultItemPathForReservation(username, row.id);
            return responseForRow(row, itemPath);
          })
          .join('');

        return res.status(207).type('application/xml; charset=utf-8').send(multistatus(events));
      }

      const events = rows.map((row) => {
        const itemPath = row.href_path || defaultItemPathForReservation(username, row.id);
        return responseForRow(row, itemPath);
      }).join('');
      const body = `
        <d:response>
          <d:href>${escapeXml(calendarPath + '/')}</d:href>
          <d:propstat>
            <d:prop>
              <d:sync-token>${escapeXml(currentSyncToken)}</d:sync-token>
            </d:prop>
            <d:status>HTTP/1.1 200 OK</d:status>
          </d:propstat>
        </d:response>${events}`;

      return res.status(207).type('application/xml; charset=utf-8').send(multistatus(body));
    } catch (err) {
      console.error('CalDAV REPORT error:', err);
      return res.status(500).send('Failed to build report');
    }
  }

  return res.status(405).send('Method not allowed');
});

module.exports = router;
