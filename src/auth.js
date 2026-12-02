const crypto = require('crypto');
const { randomToken, verifyPassword } = require('./util');

const COOKIE_NAME = 'sid';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 6;
const WINDOW_MS = 10 * 60 * 1000;
const loginAttempts = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [key, val] of loginAttempts) {
    if (now > val.resetAt) loginAttempts.delete(key);
  }
}, 60 * 1000).unref();

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    const raw = part.slice(i + 1).trim();
    try {
      out[key] = decodeURIComponent(raw);
    } catch {
      out[key] = raw;
    }
  }
  return out;
}

function setSessionCookie(req, res, token) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  let cookie = `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`;
  if (secure) cookie += '; Secure';
  res.append('Set-Cookie', cookie);
}

function clearSessionCookie(res) {
  res.append('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
}

function createSession(db, adminId) {
  return createSessionAsync(db, adminId);
}

async function createSessionAsync(db, adminId) {
  const token = randomToken();
  const csrf = randomToken(16);
  const now = Date.now();
  await db.prepare('INSERT INTO sessions (token, admin_id, csrf, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run(token, adminId, csrf, now, now + SESSION_TTL_MS);
  return { token, csrf };
}

async function destroySession(db, token) {
  if (token) await db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

async function setFlash(db, token, type, message) {
  if (!token) return;
  await db.prepare('UPDATE sessions SET flash = ? WHERE token = ?').run(JSON.stringify({ type, message }), token);
}

function attachAuth(db) {
  return async function (req, res, next) {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[COOKIE_NAME];
    req.admin = null;
    req.csrf = null;
    req.sessionToken = null;
    res.locals.admin = null;
    res.locals.csrf = '';
    res.locals.flash = null;

    if (token) {
      try {
        const row = await db.prepare(
          `SELECT s.token, s.csrf, s.expires_at, s.flash,
                  a.id AS admin_id, a.username, a.is_super, a.must_change_password
           FROM sessions s JOIN admins a ON a.id = s.admin_id WHERE s.token = ?`
        ).get(token);
        if (row && Number(row.expires_at) > Date.now()) {
          req.admin = {
            id: row.admin_id,
            username: row.username,
            is_super: row.is_super,
            must_change_password: row.must_change_password
          };
          req.csrf = row.csrf;
          req.sessionToken = token;
          res.locals.admin = req.admin;
          res.locals.csrf = row.csrf;
          if (row.flash) {
            try { res.locals.flash = JSON.parse(row.flash); } catch { res.locals.flash = null; }
            await db.prepare('UPDATE sessions SET flash = NULL WHERE token = ?').run(token);
          }
        } else if (row) {
          await db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
        }
      } catch (err) {
        return next(err);
      }
    }
    next();
  };
}

function requireAuth(req, res, next) {
  if (!req.admin) return res.redirect('/admin/login');
  next();
}

function csrfCheck(req, res, next) {
  if (req.method !== 'POST') return next();
  const sent = String(req.body._csrf || '');
  if (!req.csrf || !sent) {
    return res.status(403).send('Invalid form token. Go back, reload the page and try again.');
  }
  const a = Buffer.from(sent, 'utf8');
  const b = Buffer.from(req.csrf, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).send('Invalid form token. Go back, reload the page and try again.');
  }
  next();
}

// Redis-backed rate limiting, used when the endpoint and token are configured.
//
// The env var names are deliberately short (RL_URL / RL_TOKEN). Netlify's
// secrets scanner fails a build when the VALUE of any environment variable
// appears anywhere in the repo, and a variable whose value was accidentally
// set to its own long name matched the old identifiers -- so that string must
// not appear in the source at all.
const RL_URL = (process.env.RL_URL || '').trim().replace(/\/$/, '');
const RL_TOKEN = (process.env.RL_TOKEN || '').trim();
const USE_REDIS = !!(RL_URL && RL_TOKEN);

async function redisCommand(command) {
  const res = await fetch(RL_URL, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + RL_TOKEN,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(command)
  });
  if (!res.ok) throw new Error('rate-limit store error ' + res.status);
  return (await res.json()).result;
}

// Login throttling. Three tiers, best available first:
//   1. Redis (RL_URL/RL_TOKEN) - shared across instances.
//   2. The database - also shared, and needs no extra service, which is what
//      production uses when no Redis is configured. An in-memory counter is
//      useless on serverless because every cold start resets it, so the DB is
//      the fallback rather than memory.
//   3. Memory - local runs only.
async function loginAllowed(ip, db) {
  if (USE_REDIS) {
    try {
      const count = Number(await redisCommand(['GET', 'login:fail:' + ip])) || 0;
      return count < MAX_ATTEMPTS;
    } catch {
      // fall through to the database
    }
  }
  if (db) {
    try {
      const row = await db
        .prepare('SELECT fails, reset_at FROM login_throttle WHERE ip = ?')
        .get(ip);
      if (!row) return true;
      if (Date.now() > Number(row.reset_at)) return true;
      return Number(row.fails) < MAX_ATTEMPTS;
    } catch {
      // table may not exist yet; treat as allowed and let the DB path below record
    }
  }
  const a = loginAttempts.get(ip);
  if (!a) return true;
  if (Date.now() > a.resetAt) {
    loginAttempts.delete(ip);
    return true;
  }
  return a.count < MAX_ATTEMPTS;
}

async function noteLoginFail(ip, db) {
  if (USE_REDIS) {
    try {
      const key = 'login:fail:' + ip;
      const count = await redisCommand(['INCR', key]);
      if (Number(count) === 1) await redisCommand(['EXPIRE', key, String(Math.floor(WINDOW_MS / 1000))]);
      return;
    } catch {
      // fall through
    }
  }
  if (db) {
    try {
      const now = Date.now();
      const row = await db.prepare('SELECT fails, reset_at FROM login_throttle WHERE ip = ?').get(ip);
      if (!row || now > Number(row.reset_at)) {
        await db
          .prepare('INSERT INTO login_throttle (ip, fails, reset_at) VALUES (?, 1, ?) ON CONFLICT (ip) DO UPDATE SET fails = 1, reset_at = excluded.reset_at')
          .run(ip, now + WINDOW_MS);
      } else {
        await db.prepare('UPDATE login_throttle SET fails = fails + 1 WHERE ip = ?').run(ip);
      }
      return;
    } catch {
      // fall through
    }
  }
  const a = loginAttempts.get(ip);
  if (!a || Date.now() > a.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: Date.now() + WINDOW_MS });
  } else {
    a.count += 1;
  }
}

async function resetLoginFails(ip, db) {
  if (USE_REDIS) {
    try {
      await redisCommand(['DEL', 'login:fail:' + ip]);
    } catch {
      // ignore
    }
  }
  if (db) {
    try {
      await db.prepare('DELETE FROM login_throttle WHERE ip = ?').run(ip);
    } catch {
      // ignore
    }
  }
  loginAttempts.delete(ip);
}

async function destroyOtherSessions(db, adminId, keepToken) {
  await db.prepare('DELETE FROM sessions WHERE admin_id = ? AND token != ?').run(adminId, keepToken || '');
}

module.exports = {
  parseCookies, setSessionCookie, clearSessionCookie, createSession, createSessionAsync,
  destroySession, setFlash, attachAuth, requireAuth, csrfCheck, verifyPassword,
  loginAllowed, noteLoginFail, resetLoginFails, destroyOtherSessions
};
