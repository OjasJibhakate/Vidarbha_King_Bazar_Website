const path = require('path');
const fs = require('fs');
const { initDb, getDb, getEngine } = require('../src/database');
const u = require('../src/util');

const DATE_RE = /^(\d{2})\/(\d{2})\/(\d{4})$/;

function readLines(file) {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.trim());
}

function findWeeks(file, tokensPerCell) {
  const lines = readLines(file);
  const weeks = [];
  let i = 0;
  while (i < lines.length) {
    const m = lines[i].match(DATE_RE);
    if (!m || lines[i + 1] !== 'to' || !DATE_RE.test(lines[i + 2] || '')) { i += 1; continue; }
    const start = `${m[3]}-${m[2]}-${m[1]}`;
    const count = 6 * tokensPerCell;
    const tokens = lines.slice(i + 3, i + 3 + count);
    if (tokens.length < count) break;
    const valid = tokens.every((t) => /^\d{1,3}$/.test(t) || /^\*+$/.test(t));
    if (!valid) { i += 1; continue; }
    weeks.push({ start, tokens });
    i += 3 + count;
  }
  return weeks;
}

function parsePanel(file) {
  const rows = [];
  for (const week of findWeeks(file, 7)) {
    for (let d = 0; d < 6; d++) {
      const cell = week.tokens.slice(d * 7, d * 7 + 7);
      const date = u.addDays(week.start, d);
      if (cell.every((t) => /^\*+$/.test(t))) rows.push({ date, holiday: true });
      else if (cell.every((t) => /^\d{1,3}$/.test(t))) {
        rows.push({
          date,
          holiday: false,
          open: cell[0] + cell[1] + cell[2],
          jodi: cell[3].padStart(2, '0'),
          close: cell[4] + cell[5] + cell[6]
        });
      } else throw new Error(`Mixed cell for ${date}: ${cell.join(',')}`);
    }
  }
  return rows;
}

function parseJodi(file) {
  const map = new Map();
  for (const week of findWeeks(file, 1)) {
    for (let d = 0; d < 6; d++) {
      const date = u.addDays(week.start, d);
      map.set(date, /^\*+$/.test(week.tokens[d]) ? '**' : week.tokens[d].padStart(2, '0'));
    }
  }
  return map;
}

async function main() {
  const panelFile = process.argv[2] || path.join(__dirname, '..', 'data', 'panel_text.txt');
  const jodiFile = process.argv[3] || path.join(__dirname, '..', 'data', 'jodi_text.txt');

  const db = await initDb();
  const panelRows = parsePanel(panelFile);
  const jodiMap = parseJodi(jodiFile);

  let mismatches = 0;
  for (const row of panelRows) {
    const expected = row.holiday ? '**' : row.jodi;
    if (jodiMap.get(row.date) !== expected) mismatches += 1;
  }

  console.log(`Engine: ${getEngine()}`);
  console.log(`Panel rows parsed: ${panelRows.length}`);
  console.log(`Jodi mismatches vs panel PDF: ${mismatches}`);

  const name = 'VIDARBHA KING BAZAR';
  const slug = 'vidarbha-king-bazar';
  let market = await db.prepare('SELECT * FROM markets WHERE slug = ?').get(slug);
  if (!market) {
    const info = await db.prepare(
      'INSERT INTO markets (name, slug, open_time, close_time, sort_order, featured, active) VALUES (?, ?, ?, ?, ?, ?, 1)'
    ).run(name, slug, '', '', 1, 1);
    market = await db.prepare('SELECT * FROM markets WHERE id = ?').get(Number(info.lastInsertRowid));
  }

  const now = Date.now();
  for (const row of panelRows) {
    await db.prepare(
      `INSERT INTO results (market_id, result_date, open_panel, jodi, close_panel, is_holiday, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(market_id, result_date) DO UPDATE SET
         open_panel = excluded.open_panel, jodi = excluded.jodi, close_panel = excluded.close_panel,
         is_holiday = excluded.is_holiday, updated_at = excluded.updated_at`
    ).run(
      market.id, row.date,
      row.holiday ? '' : row.open,
      row.holiday ? '' : row.jodi,
      row.holiday ? '' : row.close,
      row.holiday ? 1 : 0, now, now
    );
  }

  const total = Number((await db.prepare('SELECT COUNT(*) AS c FROM results WHERE market_id = ?').get(market.id)).c);
  const range = await db.prepare('SELECT MIN(result_date) AS a, MAX(result_date) AS b FROM results WHERE market_id = ?').get(market.id);
  console.log(`Imported ${panelRows.length} rows for ${name}.`);
  console.log(`DB now has ${total} results (${range.a} to ${range.b}).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
