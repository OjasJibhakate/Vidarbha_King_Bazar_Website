const crypto = require('crypto');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return salt + ':' + hash;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const expected = Buffer.from(hash, 'hex');
  const candidate = crypto.scryptSync(password, salt, 64);
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

function todayIST() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
}

function longDateIST() {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  }).format(new Date());
}

/**
 * Format a stored timestamp for display in IST.
 *
 * Timestamps are BIGINT columns: SQLite returns a number, the pg driver returns
 * a *string*, and Intl.DateTimeFormat.format() throws a RangeError on an invalid
 * date. Coerce first and fall back to a dash so a bad row can never 500 a page.
 */
function fmtDateTimeIST(ts) {
  if (ts === null || ts === undefined || ts === '') return '—';
  const ms = Number(ts);
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true
  }).format(d);
}

function fmtShort(dateStr) {
  const [y, m, d] = dateStr.split('-');
  return `${d}-${m}-${y}`;
}

/**
 * Convert a stored timestamp to an ISO string, safely.
 *
 * Timestamps are BIGINT columns. SQLite hands back a number, but the `pg`
 * driver returns BIGINT as a *string*, and `new Date("1796080809734")` is an
 * invalid date -- .toISOString() then throws a RangeError. Coercing to a number
 * first makes both engines behave the same.
 */
function toIso(ts) {
  if (ts === null || ts === undefined || ts === '') return undefined;
  const ms = Number(ts);
  if (!Number.isFinite(ms)) return undefined;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function isDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return false;
  const d = new Date(dateStr + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === dateStr;
}

function parseFlexibleDate(value) {
  const s = String(value || '').trim();
  if (isDate(s)) return s;
  const m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})$/);
  if (m) {
    const ds = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return isDate(ds) ? ds : null;
  }
  return null;
}

function weekdayMon0(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z');
  return (d.getUTCDay() + 6) % 7;
}

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function mondayOf(dateStr) {
  return addDays(dateStr, -weekdayMon0(dateStr));
}

function buildWeeks(results, dayCount = 6) {
  const byWeek = new Map();
  for (const r of results) {
    const idx = weekdayMon0(r.result_date);
    if (idx >= dayCount) continue;
    const start = mondayOf(r.result_date);
    if (!byWeek.has(start)) {
      byWeek.set(start, { start, end: addDays(start, dayCount - 1), days: new Array(dayCount).fill(null) });
    }
    byWeek.get(start).days[idx] = r;
  }
  return [...byWeek.values()].sort((a, b) => (a.start < b.start ? -1 : 1));
}

function slugify(text) {
  const s = String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return s || 'market';
}

function isPanel(v) {
  return /^\d{3}$/.test(v || '');
}

function isJodi(v) {
  return /^\d{2}$/.test(v || '');
}

function panelSum(panel) {
  if (!isPanel(panel)) return null;
  return panel.split('').reduce((a, c) => a + Number(c), 0) % 10;
}

// The jodi is revealed in two halves. The first digit is derived from the open
// panel at opening time; the second comes from the close panel at closing time.
function jodiFirstFromOpen(open) {
  const s = panelSum(open);
  return s === null ? '' : String(s);
}

function jodiSecondFromClose(close) {
  const s = panelSum(close);
  return s === null ? '' : String(s);
}

function jodiFromPanels(open, close) {
  const a = jodiFirstFromOpen(open);
  const b = jodiSecondFromClose(close);
  return a && b ? a + b : '';
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function isComplete(r) {
  return !!r && !r.is_holiday && isPanel(r.open_panel) && isJodi(r.jodi) && isPanel(r.close_panel);
}

// Reveal states:
//   open-only      open panel entered, first jodi digit may be known
//   awaiting-jodi  both panels entered, jodi still hidden (legacy path)
//   complete       open-jodi-close all published
// Option A: at 11:30pm the close panel is still secret, so a row with an open
// panel and no close panel is mid-reveal, not finished.
function resultStatus(r) {
  if (!r) return 'none';
  if (r.is_holiday) return 'holiday';
  if (isComplete(r)) return 'complete';
  if (isPanel(r.open_panel) && isPanel(r.close_panel)) return 'awaiting-jodi';
  if (isPanel(r.open_panel)) return 'open-only';
  return 'none';
}

// Renders the published numbers. Anything not yet revealed shows as "?".
// A one-digit jodi is a mid-reveal row: the first digit is public, the second
// is withheld until the close panel is entered.
function fmtResult(r) {
  if (!r) return '';
  if (r.is_holiday) return 'Market Closed';
  const pad = (v, n) => (v && v.length === n ? v : '?'.repeat(n));
  const jodiShown = r.jodi && r.jodi.length ? r.jodi.padEnd(2, '?') : '??';
  return `${pad(r.open_panel, 3)}-${jodiShown}-${pad(r.close_panel, 3)}`;
}

module.exports = {
  hashPassword, verifyPassword, randomToken, todayIST, longDateIST, fmtDateTimeIST, fmtShort, toIso,
  isDate, parseFlexibleDate, weekdayMon0, addDays, mondayOf, buildWeeks, slugify,
  isPanel, isJodi, panelSum, jodiFirstFromOpen, jodiSecondFromClose, jodiFromPanels,
  isComplete, resultStatus, fmtResult, MONTHS
};
