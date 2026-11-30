/**
 * Push local SQLite data straight into Supabase/Postgres.
 *
 * No SQL editor needed. Creates the tables, then copies settings, admins,
 * markets and results in small batches so nothing times out.
 *
 * Usage (PowerShell):
 *   $env:DATABASE_URL = "<the Transaction pooler URI from Supabase>"
 *   node scripts/push_to_supabase.js
 *
 * Add --wipe to replace whatever is already in the remote database.
 */

const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const SQLITE_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'site.db');
const CONNECTION = (process.env.DATABASE_URL || '').trim();
const WIPE = process.argv.includes('--wipe');
const BATCH = 200;

if (!CONNECTION) {
  console.error('Missing DATABASE_URL.\n');
  console.error('Set it to the Transaction pooler URI from your database dashboard, then re-run:');
  console.error('  Supabase -> Project Settings -> Database -> Connection string -> Transaction pooler');
  console.error('  $env:DATABASE_URL = "<paste the URI here>"');
  console.error('  node scripts/push_to_supabase.js\n');
  process.exit(1);
}

if (!fs.existsSync(SQLITE_PATH)) {
  console.error('No local SQLite database at', SQLITE_PATH);
  process.exit(1);
}

const { connectPg, parseConnectionString, SCHEMA } = require('../src/db-pg');

function maskCxn(s) {
  return s.replace(/:\/\/([^:]+):([^@]*)@/, '://$1:***@');
}

async function main() {
  console.log('Source:  ', SQLITE_PATH);
  console.log('Target:  ', maskCxn(CONNECTION));

  // Parse up front so a bad string fails with a clear message, not "Invalid URL".
  let parts;
  try {
    parts = parseConnectionString(CONNECTION);
  } catch (err) {
    console.error('\n' + err.message);
    process.exit(1);
  }

  console.log('Host:    ', parts.host + ':' + parts.port);
  console.log('Database:', parts.database);
  console.log('User:    ', parts.user);
  console.log('Password:', parts.password ? parts.password.length + ' characters (hidden)' : 'MISSING');
  if (!parts.password) {
    console.error('\nNo password found in DATABASE_URL. Copy the full URI from Supabase.');
    process.exit(1);
  }
  if (parts.port !== 6543) {
    console.log('\nNote: port is', parts.port + '. Supabase serverless works best with the transaction pooler on 6543.');
  }
  console.log('Mode:    ', WIPE ? 'WIPE + replace' : 'merge (keep existing rows)');
  console.log('');

  const local = new DatabaseSync(SQLITE_PATH);

  console.log('[1/6] Connecting to Supabase…');
  const db = await connectPg(CONNECTION);
  console.log('      connected');

  console.log('[2/6] Creating tables if missing…');
  await db.exec(SCHEMA);
  console.log('      schema ready');

  if (WIPE) {
    console.log('[3/6] Wiping remote tables…');
    await db.exec('DELETE FROM results; DELETE FROM markets; DELETE FROM admins; DELETE FROM settings; DELETE FROM sessions;');
    console.log('      wiped');
  } else {
    console.log('[3/6] Keeping existing remote rows');
  }

  const settings = local.prepare('SELECT key, value FROM settings').all();
  console.log(`[4/6] Settings: ${settings.length}`);
  for (const s of settings) {
    await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value')
      .run(s.key, s.value);
  }

  const admins = local.prepare('SELECT id, username, password_hash, is_super, must_change_password FROM admins').all();
  const markets = local.prepare('SELECT id, name, slug, open_time, close_time, sort_order, featured, active, badge FROM markets').all();
  const results = local.prepare(
    'SELECT id, market_id, result_date, open_panel, jodi, close_panel, is_holiday, created_at, updated_at FROM results ORDER BY id'
  ).all();

  console.log(`[5/6] Admins ${admins.length}, markets ${markets.length}, results ${results.length}`);

  for (const a of admins) {
    await db.prepare(
      'INSERT INTO admins (id, username, password_hash, is_super, must_change_password) VALUES (?, ?, ?, ?, ?) ON CONFLICT (username) DO NOTHING'
    ).run(a.id, a.username, a.password_hash, a.is_super, a.must_change_password);
  }

  for (const m of markets) {
    await db.prepare(
      `INSERT INTO markets (id, name, slug, open_time, close_time, sort_order, featured, active, badge)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (slug) DO UPDATE SET
         name = EXCLUDED.name, open_time = EXCLUDED.open_time, close_time = EXCLUDED.close_time,
         sort_order = EXCLUDED.sort_order, featured = EXCLUDED.featured, active = EXCLUDED.active, badge = EXCLUDED.badge`
    ).run(m.id, m.name, m.slug, m.open_time, m.close_time, m.sort_order, m.featured, m.active, m.badge || '');
  }

  console.log(`[6/6] Copying ${results.length} results in batches of ${BATCH}…`);
  let done = 0;
  for (let i = 0; i < results.length; i += BATCH) {
    const chunk = results.slice(i, i + BATCH);
    const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    const values = [];
    for (const r of chunk) {
      values.push(r.id, r.market_id, r.result_date, r.open_panel, r.jodi, r.close_panel, r.is_holiday, r.created_at, r.updated_at);
    }
    await db.prepare(
      `INSERT INTO results (id, market_id, result_date, open_panel, jodi, close_panel, is_holiday, created_at, updated_at)
       VALUES ${placeholders}
       ON CONFLICT (market_id, result_date) DO UPDATE SET
         open_panel = EXCLUDED.open_panel, jodi = EXCLUDED.jodi, close_panel = EXCLUDED.close_panel,
         is_holiday = EXCLUDED.is_holiday, updated_at = EXCLUDED.updated_at`
    ).run(...values);
    done += chunk.length;
    process.stdout.write(`\r      ${done}/${results.length}`);
  }
  console.log('');

  // keep id sequences ahead of copied ids
  await db.exec(`
    SELECT setval(pg_get_serial_sequence('admins','id'),  GREATEST((SELECT COALESCE(MAX(id),1) FROM admins), 1));
    SELECT setval(pg_get_serial_sequence('markets','id'), GREATEST((SELECT COALESCE(MAX(id),1) FROM markets), 1));
    SELECT setval(pg_get_serial_sequence('results','id'), GREATEST((SELECT COALESCE(MAX(id),1) FROM results), 1));
  `);

  console.log('\nVerifying remote…');
  const rc = await db.prepare('SELECT COUNT(*) AS c FROM results').get();
  const mc = await db.prepare('SELECT COUNT(*) AS c FROM markets').get();
  const ac = await db.prepare('SELECT COUNT(*) AS c FROM admins').get();
  console.log(`  results: ${rc.c}`);
  console.log(`  markets: ${mc.c}`);
  console.log(`  admins:  ${ac.c}`);

  if (Number(rc.c) === results.length) {
    console.log('\nSUCCESS — row count matches local (' + results.length + ').');
  } else {
    console.log('\nWARNING — counts differ. Local had ' + results.length + ', remote has ' + rc.c);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('\nFAILED:', err.message);
  if (/ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|ENETUNREACH/i.test(err.message)) {
    console.error('Network problem reaching Supabase. Check the host in the URI and that the project is not paused.');
  }
  if (/password authentication failed/i.test(err.message)) {
    console.error('The password in DATABASE_URL does not match the database password.');
    console.error('Reset it in Supabase → Project Settings → Database → Reset database password,');
    console.error('then copy the fresh Transaction pooler URI again.');
  }
  if (/does not exist/i.test(err.message) && /database/i.test(err.message)) {
    console.error('The database name in the URI should be "postgres" (the default).');
  }
  if (/self.signed certificate|SSL/i.test(err.message)) {
    console.error('SSL problem. Make sure the host ends with .supabase.com and the project is running.');
  }
  process.exit(1);
});
