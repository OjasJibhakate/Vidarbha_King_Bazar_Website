const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { hashPassword } = require('./util');

const DATA_DIR = path.join(__dirname, '..', 'data');
const SQLITE_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'site.db');

let adapter = null;
let engine = 'sqlite';

const DEFAULTS = {
  site_name: 'VIDARBHA KING BAZAR',
  tagline: 'WORLD ME SABSE FAST SATTA MATKA RESULT',
  welcome_text: '!! Welcome To VIDARBHA KING BAZAR !! Satta Matka Fast Result',
  welcome_image: '',
  whatsapp_url: '',
  whatsapp_numbers: '',
  site_url: '',
  seo_keywords: 'vidarbha king bazar, satta matka, matka result, satta matka result, matka chart, panel chart, jodi chart, satta king, matka boss, kalyan matka, matka result live, satta matka live, satta bazar, matka guessing, dp boss, satta matka fast result, matka result today, satta matka guessing, matka chart record',
  disclaimer_text: 'Visiting this site and browsing it is strictly recommended at your own risk. Every information available here is only according to informational purpose and based on astrology and number calculations. We are not associated or affiliated with any illegal Matka business. We make sure we follow all rules and regulations of the regions where you are accessing the website. There are also chances that the website may be banned in your area and after that if you are using it, you are solely dependable and responsible for any damage, loss or legal action taken. If you are the one who does not like our disclaimer it is advised that you leave our website immediately. Copying of any information/contents posted on the website is strictly prohibited and against the law.',
  must_change_password: '1'
};

function sqliteAdapter(db) {
  return {
    prepare: (sql) => {
      const stmt = db.prepare(sql);
      return {
        all: (...p) => Promise.resolve(stmt.all(...p)),
        get: (...p) => Promise.resolve(stmt.get(...p)),
        run: (...p) => Promise.resolve(stmt.run(...p))
      };
    },
    exec: (sql) => Promise.resolve(db.exec(sql)),
    raw: db
  };
}

async function bootstrapCommon(db, isPg) {
  for (const [key, value] of Object.entries(DEFAULTS)) {
    if (isPg) {
      await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING').run(key, value);
    } else {
      await db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(key, value);
    }
  }

  const adminCount = await db.prepare('SELECT COUNT(*) AS c FROM admins').get();
  if (!Number(adminCount.c)) {
    await db.prepare('INSERT INTO admins (username, password_hash, is_super, must_change_password) VALUES (?, ?, 0, 1)')
      .run('admin', hashPassword('admin123'));
  }

  const mustChange = await db.prepare("SELECT value FROM settings WHERE key = 'must_change_password'").get();
  if (mustChange && mustChange.value === '1') {
    await db.prepare('UPDATE admins SET must_change_password = 1 WHERE is_super = 0 AND must_change_password = 0').run();
  }

  const superAdmin = await db.prepare('SELECT id FROM admins WHERE is_super = 1 LIMIT 1').get();
  if (!superAdmin) {
    const envUser = process.env.SUPER_ADMIN_USER;
    const envPass = process.env.SUPER_ADMIN_PASSWORD;
    if (envUser && envPass) {
      const existing = await db.prepare('SELECT id FROM admins WHERE username = ?').get(envUser);
      if (existing) await db.prepare('UPDATE admins SET is_super = 1, must_change_password = 0 WHERE id = ?').run(existing.id);
      else await db.prepare('INSERT INTO admins (username, password_hash, is_super, must_change_password) VALUES (?, ?, 1, 0)').run(envUser, hashPassword(envPass));
    } else {
      const generated = crypto.randomBytes(12).toString('base64url');
      await db.prepare('INSERT INTO admins (username, password_hash, is_super, must_change_password) VALUES (?, ?, 1, 0)').run('superadmin', hashPassword(generated));
      console.log('──────────────────────────────────────────────');
      console.log('SUPER ADMIN CREATED (shown once — save it now)');
      console.log('  username: superadmin');
      console.log('  password: ' + generated);
      console.log('──────────────────────────────────────────────');
    }
  }

  await db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}

async function initDb() {
  if (adapter) return adapter;

  const connectionString = (process.env.DATABASE_URL || process.env.SUPABASE_DB_URL || '').trim();
  const runningAsFunction = process.env.RUN_AS_FUNCTION === '1';

  if (connectionString) {
    const { connectPg } = require('./db-pg');
    adapter = await connectPg(connectionString);
    engine = 'postgres';
    await adapter.init();
    await bootstrapCommon(adapter, true);
    return adapter;
  }

  if (String(process.env.USE_PGLITE || '').trim() === '1') {
    const { connectPglite } = require('./db-pg');
    const dir = path.join(DATA_DIR, 'pgdata');
    fs.mkdirSync(DATA_DIR, { recursive: true });
    adapter = await connectPglite(dir);
    engine = 'pglite';
    await adapter.init();
    await bootstrapCommon(adapter, true);
    return adapter;
  }

  // Serverless has no writable disk and its bundle cannot load node:sqlite, so
  // falling through would surface as a confusing "Cannot find module 'sqlite'".
  // Fail with the actual cause instead.
  if (runningAsFunction) {
    throw new Error(
      'DATABASE_URL is not set. This app runs on Postgres in production - ' +
        'add DATABASE_URL (the Supabase transaction pooler URI, port 6543) to the ' +
        'Netlify environment variables and redeploy.'
    );
  }

  const { DatabaseSync } = require('node:sqlite');
  const { initDb: initSqlite } = require('./db');
  const raw = initSqlite();
  adapter = sqliteAdapter(raw);
  engine = 'sqlite';
  return adapter;
}

function getDb() {
  if (!adapter) throw new Error('Database not initialised. await initDb() first.');
  return adapter;
}

function getEngine() {
  return engine;
}

module.exports = { initDb, getDb, getEngine, DEFAULTS, SQLITE_PATH };
