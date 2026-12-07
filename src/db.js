const fs = require('fs');
const path = require('path');
const { hashPassword } = require('./util');

// Loaded lazily: this module is bundled into the serverless function, where
// node:sqlite is unavailable. Requiring it at the top level would crash the
// bundle on load even when Postgres is the active engine.
function loadSqlite() {
  return require('node:sqlite').DatabaseSync;
}

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'site.db');

let db = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS login_throttle (
  ip TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  reset_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  is_super INTEGER NOT NULL DEFAULT 0,
  must_change_password INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  flash TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS markets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  open_time TEXT NOT NULL DEFAULT '',
  close_time TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  featured INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  market_id INTEGER NOT NULL REFERENCES markets(id) ON DELETE CASCADE,
  result_date TEXT NOT NULL,
  open_panel TEXT NOT NULL DEFAULT '',
  jodi TEXT NOT NULL DEFAULT '',
  close_panel TEXT NOT NULL DEFAULT '',
  is_holiday INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (market_id, result_date)
);
CREATE INDEX IF NOT EXISTS idx_results_market_date ON results (market_id, result_date DESC);
CREATE INDEX IF NOT EXISTS idx_results_date ON results (result_date DESC);
`;

function migrate(db) {
  const cols = db.prepare('PRAGMA table_info(admins)').all().map((c) => c.name);
  if (!cols.includes('is_super')) {
    db.exec('ALTER TABLE admins ADD COLUMN is_super INTEGER NOT NULL DEFAULT 0');
  }
  if (!cols.includes('must_change_password')) {
    db.exec('ALTER TABLE admins ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 1');
  }
  const marketCols = db.prepare('PRAGMA table_info(markets)').all().map((c) => c.name);
  if (!marketCols.includes('badge')) {
    db.exec("ALTER TABLE markets ADD COLUMN badge TEXT NOT NULL DEFAULT ''");
  }
}

function initDb() {
  if (db) return db;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const DatabaseSync = loadSqlite();
  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  migrate(db);

  const defaults = {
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
  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries(defaults)) insertSetting.run(key, value);

  const hasAdmin = db.prepare('SELECT COUNT(*) AS c FROM admins').get().c;
  if (!hasAdmin) {
    db.prepare('INSERT INTO admins (username, password_hash, is_super, must_change_password) VALUES (?, ?, 0, 1)')
      .run('admin', hashPassword('admin123'));
  }

  const mustChange = db.prepare("SELECT value FROM settings WHERE key = 'must_change_password'").get();
  if (mustChange && mustChange.value === '1') {
    db.prepare('UPDATE admins SET must_change_password = 1 WHERE is_super = 0 AND must_change_password = 0').run();
  }

  const superAdmin = db.prepare('SELECT id FROM admins WHERE is_super = 1 LIMIT 1').get();
  if (!superAdmin) {
    const envUser = process.env.SUPER_ADMIN_USER;
    const envPass = process.env.SUPER_ADMIN_PASSWORD;

    if (envUser && envPass) {
      const existing = db.prepare('SELECT id FROM admins WHERE username = ?').get(envUser);
      if (existing) {
        db.prepare('UPDATE admins SET is_super = 1, must_change_password = 0 WHERE id = ?').run(existing.id);
      } else {
        db.prepare('INSERT INTO admins (username, password_hash, is_super, must_change_password) VALUES (?, ?, 1, 0)')
          .run(envUser, hashPassword(envPass));
      }
    } else {
      const generatedPassword = require('crypto').randomBytes(12).toString('base64url');
      db.prepare('INSERT INTO admins (username, password_hash, is_super, must_change_password) VALUES (?, ?, 1, 0)')
        .run('superadmin', hashPassword(generatedPassword));
      console.log('──────────────────────────────────────────────');
      console.log('SUPER ADMIN CREATED (shown once — save it now)');
      console.log('  username: superadmin');
      console.log('  password: ' + generatedPassword);
      console.log('Change it after logging in. Restart the server to hide this.');
      console.log('──────────────────────────────────────────────');
    }
  }

  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  return db;
}

function getDb() {
  if (!db) throw new Error('Database not initialized. Call initDb() first.');
  return db;
}

module.exports = { initDb, getDb, DB_PATH };
