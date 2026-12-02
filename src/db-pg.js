const crypto = require('crypto');

const PK_TABLES = new Set(['admins', 'markets', 'results']);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS login_throttle (
  ip TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  reset_at BIGINT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS admins (
  id SERIAL PRIMARY KEY,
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
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS markets (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  open_time TEXT NOT NULL DEFAULT '',
  close_time TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  featured INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  badge TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS results (
  id SERIAL PRIMARY KEY,
  market_id INTEGER NOT NULL REFERENCES markets(id) ON DELETE CASCADE,
  result_date TEXT NOT NULL,
  open_panel TEXT NOT NULL DEFAULT '',
  jodi TEXT NOT NULL DEFAULT '',
  close_panel TEXT NOT NULL DEFAULT '',
  is_holiday INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE (market_id, result_date)
);
CREATE INDEX IF NOT EXISTS idx_results_market_date ON results (market_id, result_date DESC);
CREATE INDEX IF NOT EXISTS idx_results_date ON results (result_date DESC);
`;

function toPgPlaceholders(sql) {
  let out = '';
  let n = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'" && !inDouble) {
      if (inSingle && sql[i + 1] === "'") { out += "''"; i++; continue; }
      inSingle = !inSingle;
      out += ch;
      continue;
    }
    if (ch === '"' && !inSingle) { inDouble = !inDouble; out += ch; continue; }
    if (ch === '?' && !inSingle && !inDouble) {
      n += 1;
      out += '$' + n;
      continue;
    }
    out += ch;
  }
  return out;
}

function normalizeSql(sql) {
  let s = sql.trim();
  s = s.replace(/^INSERT\s+OR\s+IGNORE\s+INTO/i, 'INSERT INTO');
  const wasIgnore = /^INSERT\s+OR\s+IGNORE/i.test(sql.trim());
  if (wasIgnore && !/ON CONFLICT/i.test(s)) {
    s = s.replace(/;\s*$/, '');
    s += ' ON CONFLICT DO NOTHING';
  }
  return s;
}

class PgStatement {
  constructor(conn, sql) {
    this.conn = conn;
    this.original = sql;
    const normalized = normalizeSql(sql);
    this.isInsert = /^\s*INSERT\s+INTO/i.test(normalized);
    this.table = (normalized.match(/^\s*INSERT\s+INTO\s+"?(\w+)"?/i) || [])[1] || '';
    this.needsReturning = this.isInsert && !/RETURNING/i.test(normalized) && PK_TABLES.has(this.table);
    this.sql = toPgPlaceholders(normalized);
  }

  async all(...params) {
    const res = await this.conn.query(this.sql, params);
    return res.rows;
  }

  async get(...params) {
    const res = await this.conn.query(this.sql, params);
    return res.rows[0];
  }

  async run(...params) {
    let sql = this.sql;
    if (this.needsReturning) sql = sql.replace(/;\s*$/, '') + ' RETURNING id';
    const res = await this.conn.query(sql, params);
    return {
      changes: res.rowCount || 0,
      lastInsertRowid: res.rows && res.rows[0] ? res.rows[0].id : undefined
    };
  }
}

class PgAdapter {
  constructor(conn, label) {
    this.conn = conn;
    this.label = label;
  }

  prepare(sql) {
    return new PgStatement(this.conn, sql);
  }

  async exec(sql) {
    if (typeof this.conn.exec === 'function') {
      await this.conn.exec(sql);
      return;
    }
    await this.conn.query(sql);
  }

  async init() {
    await this.exec(SCHEMA);
    return this;
  }
}

/**
 * Parse a postgres:// URI ourselves instead of letting pg do it.
 *
 * Supabase generated passwords often contain characters that break WHATWG URL
 * parsing (`%`, `[`, `]`, `#`, spaces). Splitting the string manually means a
 * password never has to be percent-encoded — and if it already is, we decode it.
 */
function parseConnectionString(raw) {
  const value = String(raw || '').trim();
  // greedy on credentials so an unencoded '@' inside the password still parses
  const match = value.match(/^postgres(?:ql)?:\/\/(.*)@([^/@]+)\/(.*)$/i);
  if (!match) {
    throw new Error(
      'DATABASE_URL is not a valid postgres URI. It must look like:\n' +
        '  postgresql://USER:PASSWORD@HOST:PORT/DATABASE'
    );
  }

  const [, credentials, hostPort, tail] = match;

  // user may be the only part before the first colon; password can contain colons
  const colonAt = credentials.indexOf(':');
  const user = colonAt === -1 ? credentials : credentials.slice(0, colonAt);
  let password = colonAt === -1 ? '' : credentials.slice(colonAt + 1);

  const safeDecode = (s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };

  password = safeDecode(password);

  const [host, portRaw] = hostPort.split(':');
  const slashAt = tail.indexOf('?');
  const database = safeDecode(slashAt === -1 ? tail : tail.slice(0, slashAt));
  const query = slashAt === -1 ? '' : tail.slice(slashAt + 1);

  if (!host) throw new Error('DATABASE_URL is missing a host.');
  if (!database) throw new Error('DATABASE_URL is missing a database name (usually "postgres").');

  return {
    host,
    port: Number(portRaw) || 5432,
    user: safeDecode(user),
    password,
    database: database || 'postgres',
    query
  };
}

async function connectPg(connectionString) {
  const { Pool } = require('pg');
  const parts = parseConnectionString(connectionString);

  const pool = new Pool({
    host: parts.host,
    port: parts.port,
    user: parts.user,
    password: parts.password,
    database: parts.database,
    max: Number(process.env.PG_POOL_MAX) || 5,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 15000,
    ssl: /supabase|neon|render\.com|amazonaws/i.test(parts.host) || /sslmode=require/i.test(parts.query)
      ? { rejectUnauthorized: false }
      : undefined
  });

  await pool.query('SELECT 1');
  const conn = {
    query: (sql, params) => pool.query(sql, params),
    exec: async (sql) => {
      const client = await pool.connect();
      try {
        await client.query(sql);
      } finally {
        client.release();
      }
    }
  };
  return new PgAdapter(conn, 'postgres');
}

async function connectPglite(dataDir) {
  let PGlite;
  try {
    ({ PGlite } = require('@electric-sql/pglite'));
  } catch {
    throw new Error(
      'PGlite is not installed. It is a dev-only helper for testing Postgres locally.\n' +
        'Run "npm install" (with dev dependencies) or set DATABASE_URL to a real Postgres/Supabase database.'
    );
  }
  const pglite = dataDir ? new PGlite(dataDir) : new PGlite();
  const conn = {
    query: async (sql, params) => {
      const res = await pglite.query(sql, params && params.length ? params : undefined);
      const rows = Array.isArray(res) ? (res[res.length - 1] || {}).rows || [] : res.rows || [];
      return { rows, rowCount: rows.length };
    },
    exec: (sql) => pglite.exec(sql)
  };
  return new PgAdapter(conn, 'pglite');
}

module.exports = { connectPg, connectPglite, parseConnectionString, SCHEMA, toPgPlaceholders, normalizeSql };
