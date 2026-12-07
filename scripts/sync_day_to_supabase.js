/**
 * Push the DAY market and its results to Supabase, without touching anything
 * already live.
 *
 * Safe to run repeatedly:
 *  - the DAY market is created only if its slug is missing, otherwise its
 *    name/times/badge are refreshed
 *  - the NIGHT market is renamed for display only (slug untouched, so existing
 *    links keep working)
 *  - results are upserted on (market_id, result_date), so a re-run updates
 *    rather than duplicates
 *  - no existing result is deleted, so data the client entered stays put
 *
 * Usage (PowerShell):
 *   $env:DATABASE_URL = "<Supabase transaction pooler URI>"
 *   node scripts/sync_day_to_supabase.js --dry-run     # report only
 *   node scripts/sync_day_to_supabase.js               # apply
 */
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const LOCAL_DB = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'site.db');
const CONNECTION = (process.env.DATABASE_URL || '').trim();
const DRY_RUN = process.argv.includes('--dry-run');
const BATCH = 200;

const DAY = {
  name: 'VIDARBHA KING BAZAR DAY',
  slug: 'vidarbha-king-bazar-day',
  open_time: '2:30 pm',
  close_time: '3:30 pm',
  sort_order: 0,
  featured: 1,
  active: 1,
  badge: ''
};
const NIGHT_SLUG = 'vidarbha-king-bazar';
const NIGHT_NAME = 'VIDARBHA KING BAZAR NIGHT';

if (!CONNECTION) {
  console.error('Missing DATABASE_URL.\n');
  console.error('PowerShell:');
  console.error('  $env:DATABASE_URL = "<Supabase transaction pooler URI>"');
  console.error('  node scripts/sync_day_to_supabase.js --dry-run');
  process.exit(1);
}

if (!fs.existsSync(LOCAL_DB)) {
  console.error('No local database at', LOCAL_DB);
  process.exit(1);
}

const { connectPg, parseConnectionString } = require('../src/db-pg');

function mask(s) {
  return s.replace(/:\/\/([^:]+):([^@]*)@/, '://$1:***@');
}

async function main() {
  console.log('Local   :', LOCAL_DB);
  console.log('Remote  :', mask(CONNECTION));
  console.log('Mode    :', DRY_RUN ? 'DRY RUN (no writes)' : 'APPLY');
  console.log('');

  const local = new DatabaseSync(LOCAL_DB);
  const localDay = local.prepare('SELECT * FROM markets WHERE slug = ?').get(DAY.slug);
  if (!localDay) {
    console.error('The local database has no DAY market. Run scripts/import_day.js first.');
    process.exit(1);
  }
  const localRows = local
    .prepare('SELECT result_date, open_panel, jodi, close_panel, is_holiday, created_at, updated_at FROM results WHERE market_id = ? ORDER BY result_date')
    .all(localDay.id);
  console.log(`Local DAY results: ${localRows.length}`);

  const db = await connectPg(CONNECTION);
  console.log('Connected to Supabase\n');

  // Guard: if rows were ever inserted with explicit ids, the SERIAL sequence can
  // lag behind MAX(id) and the next insert would fail with a duplicate key.
  if (!DRY_RUN) {
    try {
      await db.exec(`
        SELECT setval(pg_get_serial_sequence('markets','id'), GREATEST((SELECT COALESCE(MAX(id),1) FROM markets), 1));
        SELECT setval(pg_get_serial_sequence('results','id'), GREATEST((SELECT COALESCE(MAX(id),1) FROM results), 1));
      `);
      console.log('[0] sequences aligned with max ids');
    } catch (e) {
      console.log('[0] sequence check skipped:', e.message);
    }
  }

  // --- 1. DAY market ---
  let remoteDay = await db.prepare('SELECT * FROM markets WHERE slug = ?').get(DAY.slug);
  if (remoteDay) {
    console.log(`[1] DAY market exists (id ${remoteDay.id}) — refreshing name and times`);
    if (!DRY_RUN) {
      await db.prepare('UPDATE markets SET name = ?, open_time = ?, close_time = ?, badge = ? WHERE id = ?')
        .run(DAY.name, DAY.open_time, DAY.close_time, DAY.badge, remoteDay.id);
    }
  } else {
    console.log('[1] DAY market missing — it will be created');
    if (!DRY_RUN) {
      await db.prepare(
        'INSERT INTO markets (name, slug, open_time, close_time, sort_order, featured, active, badge) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(DAY.name, DAY.slug, DAY.open_time, DAY.close_time, DAY.sort_order, DAY.featured, DAY.active, DAY.badge);
      remoteDay = await db.prepare('SELECT * FROM markets WHERE slug = ?').get(DAY.slug);
      console.log('    created with id', remoteDay.id);
      // The insert supplies no explicit id, so the SERIAL default is used. If the
      // sequence had drifted behind MAX(id) the insert would have failed above.
    }
  }

  // --- 2. rename the NIGHT market for display only ---
  const remoteNight = await db.prepare('SELECT * FROM markets WHERE slug = ?').get(NIGHT_SLUG);
  if (remoteNight && remoteNight.name !== NIGHT_NAME) {
    console.log(`[2] NIGHT market (id ${remoteNight.id}) will be renamed to "${NIGHT_NAME}" — slug unchanged`);
    if (!DRY_RUN) {
      await db.prepare('UPDATE markets SET name = ? WHERE id = ?').run(NIGHT_NAME, remoteNight.id);
    }
  } else if (remoteNight) {
    console.log('[2] NIGHT market already named correctly');
  } else {
    console.log('[2] WARNING: no NIGHT market found at slug', NIGHT_SLUG);
  }

  if (DRY_RUN || !remoteDay) {
    console.log('\nDry run finished. Re-run without --dry-run to apply.');
    return;
  }

  // --- 3. results ---
  console.log(`\n[3] Upserting ${localRows.length} results into market ${remoteDay.id}`);

  let done = 0;
  let holidays = 0;
  for (let i = 0; i < localRows.length; i += BATCH) {
    const chunk = localRows.slice(i, i + BATCH);
    const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    const values = [];
    for (const r of chunk) {
      if (Number(r.is_holiday) === 1) holidays++;
      values.push(
        remoteDay.id, r.result_date, r.open_panel || '', r.jodi || '', r.close_panel || '',
        Number(r.is_holiday) || 0, Number(r.created_at) || Date.now(), Number(r.updated_at) || Date.now()
      );
    }
    await db.prepare(
      `INSERT INTO results (market_id, result_date, open_panel, jodi, close_panel, is_holiday, created_at, updated_at)
       VALUES ${placeholders}
       ON CONFLICT (market_id, result_date) DO UPDATE SET
         open_panel = EXCLUDED.open_panel,
         jodi = EXCLUDED.jodi,
         close_panel = EXCLUDED.close_panel,
         is_holiday = EXCLUDED.is_holiday,
         updated_at = EXCLUDED.updated_at`
    ).run(...values);
    done += chunk.length;
    process.stdout.write(`\r    ${done}/${localRows.length}`);
  }
  console.log('');

  // --- 4. verify ---
  console.log('\n[4] Verifying');
  const dayCount = await db.prepare('SELECT COUNT(*) AS c FROM results WHERE market_id = ?').get(remoteDay.id);
  const nightCount = await db.prepare("SELECT COUNT(*) AS c FROM results r JOIN markets m ON m.id = r.market_id WHERE m.slug = ?").get(NIGHT_SLUG);
  console.log('    DAY   results:', dayCount.c, dayCount.c === localRows.length ? '(matches local)' : `(local has ${localRows.length})`);
  console.log('    NIGHT results:', nightCount.c, '(untouched)');
  console.log('    holidays in DAY set:', holidays);

  const markets = await db.prepare('SELECT id, name, slug, open_time, close_time, badge FROM markets ORDER BY sort_order').all();
  console.log('\n[5] Remote markets');
  markets.forEach((m) => console.log(`    ${m.id}  ${String(m.name).padEnd(24)} ${String(m.slug).padEnd(26)} ${m.open_time}-${m.close_time} badge="${m.badge || ''}"`));
}

main().catch((err) => {
  console.error('\nFAILED:', err.message);
  if (/password authentication/i.test(err.message)) {
    console.error('The DATABASE_URL password is wrong. Re-copy the transaction pooler URI.');
  }
  if (/ENOTFOUND|ETIMEDOUT/i.test(err.message)) {
    console.error('Could not reach Supabase. Check the host in DATABASE_URL.');
  }
  process.exit(1);
});
