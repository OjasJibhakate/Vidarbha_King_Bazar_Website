/**
 * Rebuild the local copy of a market from the live panel chart.
 *
 * The chart is the authoritative view of what the site publishes, so pulling from
 * it needs no database credentials and cannot disagree with what visitors see.
 *
 * Usage:
 *   node scripts/pull_from_live.js --dry-run
 *   node scripts/pull_from_live.js
 */
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const LOCAL_DB = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'site.db');
const BASE = 'https://vidarbhakingbazar.com';
const DRY_RUN = process.argv.includes('--dry-run');

const MARKETS = [
  { slug: 'vidarbha-king-bazar', label: 'NIGHT' },
  { slug: 'vidarbha-king-bazar-day', label: 'DAY' }
];

const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };

// The date column renders as e.g. "30-11-2026 to 05-12-2026".
function parseWeekRange(text) {
  const m = text.match(/(\d{2})-(\d{2})-(\d{4})/);
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function addDays(iso, n) {
  const [y, mo, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

// Splits the tbody into <tr> blocks and returns date + the six day cells.
function parseChart(html) {
  const body = html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>'));
  const rows = [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1]);

  const out = [];
  for (const row of rows) {
    const dateCell = (row.match(/<td class="datecol">([\s\S]*?)<\/td>/) || [])[1];
    if (!dateCell) continue;
    const weekStart = parseWeekRange(dateCell.replace(/<[^>]+>/g, ' '));
    if (!weekStart) continue;

    // every remaining <td> is one day, Monday first
    const dayCells = [...row.matchAll(/<td>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    for (let d = 0; d < 6; d++) {
      const cell = dayCells[d];
      if (cell === undefined) continue;
      const date = addDays(weekStart, d);

      if (/class="holi"/.test(cell)) {
        out.push({ date, holiday: true });
        continue;
      }

      const pannas = [...cell.matchAll(/<div class="panna[^"]*">([\s\S]*?)<\/div>/g)].map((p) =>
        [...p[1].matchAll(/<span>([^<]*)<\/span>/g)].map((s) => s[1].trim()).join('')
      );
      const jodi = (cell.match(/<div class="jodinum[^"]*">([^<]*)</) || [])[1];

      if (!pannas.length) continue;

      const open = pannas[0] || '';
      const close = pannas[1] || '';
      out.push({
        date,
        holiday: false,
        open: /^\d{3}$/.test(open) ? open : '',
        jodi: (jodi || '').replace('?', '').trim(),
        close: /^\d{3}$/.test(close) ? close : ''
      });
    }
  }
  return out;
}

async function pull(slug, label) {
  const res = await fetch(`${BASE}/panel/${slug}`, { cache: 'no-store' });
  if (res.status !== 200) throw new Error(`${label}: HTTP ${res.status}`);
  const html = await res.text();
  const rows = parseChart(html);

  const results = rows.filter((r) => !r.holiday && /^\d{3}$/.test(r.open));
  const holidays = rows.filter((r) => r.holiday);
  console.log(`\n${label} (${slug})`);
  console.log(`  cells parsed : ${rows.length}`);
  console.log(`  results      : ${results.length}`);
  console.log(`  holidays     : ${holidays.length}`);
  console.log(`  range        : ${rows[0] && rows[0].date} .. ${rows[rows.length - 1] && rows[rows.length - 1].date}`);

  // sanity: no duplicates, all dates valid
  const dates = rows.map((r) => r.date);
  const dupes = dates.filter((d, i) => dates.indexOf(d) !== i);
  if (dupes.length) console.log(`  WARNING duplicate dates: ${[...new Set(dupes)].slice(0, 5).join(', ')}`);
  const badDates = dates.filter((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d));
  if (badDates.length) console.log(`  WARNING ${badDates.length} malformed dates`);

  const incomplete = rows.filter((r) => !r.holiday && r.open && r.close && r.jodi.length !== 2);
  if (incomplete.length) {
    console.log(`  note: ${incomplete.length} row(s) with a partial jodi (mid-reveal rows):`);
    incomplete.slice(0, 5).forEach((r) => console.log(`     ${r.date} ${r.open}-${r.jodi}-${r.close}`));
  }

  return rows;
}

(async () => {
  console.log(`Mode: ${DRY_RUN ? 'DRY RUN (no writes)' : 'APPLY'}`);
  console.log(`Local: ${LOCAL_DB}`);

  const db = new DatabaseSync(LOCAL_DB);
  let totalWritten = 0;

  for (const { slug, label } of MARKETS) {
    const rows = await pull(slug, label);

    const market = db.prepare('SELECT * FROM markets WHERE slug = ?').get(slug);
    if (!market) {
      console.log(`  !! no local market with slug ${slug} — skipping writes`);
      continue;
    }

    const before = db.prepare('SELECT COUNT(*) c FROM results WHERE market_id = ?').get(market.id).c;
    console.log(`  local before : ${before} rows`);

    if (DRY_RUN) continue;

    const now = Date.now();
    let inserted = 0;
    let updated = 0;

    const seen = new Set();
    for (const r of rows) {
      seen.add(r.date);
      const existing = db.prepare('SELECT id FROM results WHERE market_id = ? AND result_date = ?').get(market.id, r.date);
      const vals = r.holiday
        ? ['', '', '', 1]
        : [r.open || '', r.jodi || '', r.close || '', 0];

      if (existing) {
        db.prepare('UPDATE results SET open_panel = ?, jodi = ?, close_panel = ?, is_holiday = ?, updated_at = ? WHERE id = ?')
          .run(vals[0], vals[1], vals[2], vals[3], now, existing.id);
        updated++;
      } else {
        db.prepare('INSERT INTO results (market_id, result_date, open_panel, jodi, close_panel, is_holiday, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
          .run(market.id, r.date, vals[0], vals[1], vals[2], vals[3], now, now);
        inserted++;
      }
    }

    // Anything local that the live chart does not render is left untouched
    // rather than deleted. Sunday rows and any row hidden from the chart would
    // otherwise disappear, and a pull should never destroy data.
    const liveDates = new Set(rows.map((r) => r.date));
    const localAll = db.prepare('SELECT result_date FROM results WHERE market_id = ?').all(market.id);
    const localOnly = localAll.filter((r) => !liveDates.has(r.result_date));
    if (localOnly.length) {
      console.log(`  kept locally : ${localOnly.length} row(s) not shown on the live chart`);
      localOnly.slice(0, 5).forEach((r) => console.log(`     ${r.result_date}`));
    }

    const after = db.prepare('SELECT COUNT(*) c FROM results WHERE market_id = ?').get(market.id).c;
    const holis = db.prepare('SELECT COUNT(*) c FROM results WHERE market_id = ? AND is_holiday = 1').get(market.id).c;
    console.log(`  wrote        : ${inserted} inserted, ${updated} updated`);
    console.log(`  local after  : ${after} rows (${holis} holidays)`);
    console.log(`  matches live : ${after === rows.length ? 'YES' : 'NO — live has ' + rows.length}`);
    totalWritten += after;
  }

  console.log(`\nDone. Local total: ${totalWritten} rows across ${MARKETS.length} markets.`);
})().catch((err) => {
  console.error('FAILED:', err.message);
  process.exit(1);
});
