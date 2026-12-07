const express = require('express');
const router = express.Router();
const { getDb } = require('../database');
const u = require('../util');
const auth = require('../auth');
const cache = require('../cache');

const db = getDb();

// Any successful admin write can change what the public pages show, so the
// rendered-data cache is dropped once per request rather than at every call site.
// A result change also pings IndexNow so Bing recrawls the charts promptly.
const indexnowNotify = require('../indexnow-notify');
const RESULT_PATHS = /^\/results/;

router.use((req, res, next) => {
  if (req.method !== 'POST') return next();
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    cache.clear();
    if (RESULT_PATHS.test(req.path)) indexnowNotify.schedule(db);
  });
  next();
});

const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password123', '12345678', '123456789', '1234567890',
  'qwerty123', 'admin123', 'admin1234', 'letmein1', 'welcome1', 'iloveyou1',
  'abc12345', '1q2w3e4r', 'passw0rd', 'matka123', 'satta123', 'india123'
]);

function uniqueSlug(base, ignoreId) {
  return uniqueSlugAsync(base, ignoreId);
}

async function uniqueSlugAsync(base, ignoreId) {
  const root = u.slugify(base);
  let candidate = root;
  let n = 1;
  for (;;) {
    const row = await db.prepare('SELECT id FROM markets WHERE slug = ?').get(candidate);
    if (!row || Number(row.id) === Number(ignoreId)) return candidate;
    n += 1;
    candidate = root + '-' + n;
  }
}

async function allMarkets() {
  return db.prepare('SELECT * FROM markets ORDER BY sort_order ASC, name ASC').all();
}

// Two-stage reveal (owner's rule):
//   At opening time the owner publishes the open panel and the FIRST jodi digit,
//   which is the open panel's digit sum. The close panel stays secret.
//   At closing time the owner adds the close panel and the SECOND jodi digit,
//   which is the close panel's digit sum.
// So the open panel is always present, the close panel may be absent, and the
// jodi may be one digit (mid-reveal) or two digits (complete).
async function validateResult(body) {
  const errors = [];
  const marketId = Number(body.market_id || 0);
  const market = await db.prepare('SELECT * FROM markets WHERE id = ?').get(marketId);
  if (!market) errors.push('Pick a valid market.');

  const date = String(body.result_date || '').trim();
  if (!u.isDate(date)) errors.push('Pick a valid date.');

  const holiday = body.is_holiday === '1' || body.is_holiday === 'on';
  const open = String(body.open_panel || '').trim();
  let jodi = String(body.jodi || '').trim();
  const close = String(body.close_panel || '').trim();

  if (holiday) {
    return { errors, market, date, holiday, open: '', jodi: '', close: '' };
  }

  if (!open && !close) {
    errors.push('Enter at least the open panel (3 digits).');
  }
  if (open && !u.isPanel(open)) errors.push('Open panel must be exactly 3 digits (e.g. 128).');
  if (close && !u.isPanel(close)) errors.push('Close panel must be exactly 3 digits (e.g. 127).');
  if (!open && close) errors.push('Enter the open panel first.');
  if (jodi && jodi.length > 2) errors.push('Jodi can be at most 2 digits.');
  if (jodi && !/^\d+$/.test(jodi)) errors.push('Jodi must contain digits only.');

  // Auto-compute: first digit from the open panel, second from the close panel.
  // Partial values are written back into the single jodi field, so a mid-reveal
  // row simply holds one digit and the public page shows "4?".
  const autoFirst = u.jodiFirstFromOpen(open);
  const autoSecond = u.jodiSecondFromClose(close);

  if (body.auto_jodi === '1') {
    const first = autoFirst;
    const second = close ? autoSecond : '';
    jodi = first && second ? first + second : first || '';
  } else if (jodi.length === 1) {
    // The owner typed only the first digit; keep it as-is until the close panel
    // is entered and the second digit is supplied.
    jodi = jodi;
  }

  // Guard the two halves against the panels they are derived from, so a typo
  // cannot publish a jodi that contradicts the panna.
  if (jodi.length === 1 && jodi !== autoFirst) {
    errors.push(`First jodi digit must be ${autoFirst}, because the open panel ${open} sums to ${autoFirst}.`);
  }
  if (jodi.length === 2) {
    const want = autoFirst + (close ? autoSecond : '');
    if (close && jodi !== want) {
      errors.push(`Jodi must be ${want} for panels ${open} and ${close}.`);
    }
    if (!close && jodi[0] !== autoFirst) {
      errors.push(`First jodi digit must be ${autoFirst}.`);
    }
  }

  return { errors, market, date, holiday, open, jodi, close };
}

function validateMarket(body) {
  const errors = [];
  const name = String(body.name || '').trim();
  if (!name) errors.push('Market name is required.');
  if (name.length > 60) errors.push('Market name is too long (max 60 characters).');
  const open_time = String(body.open_time || '').trim().slice(0, 20);
  const close_time = String(body.close_time || '').trim().slice(0, 20);
  const badge = String(body.badge || '').trim().slice(0, 14);
  let sort_order = Number(body.sort_order || 0);
  if (!Number.isFinite(sort_order)) sort_order = 0;
  return {
    errors,
    data: {
      name,
      open_time,
      close_time,
      badge,
      sort_order: Math.trunc(sort_order),
      featured: body.featured ? 1 : 0,
      active: body.active ? 1 : 0
    }
  };
}

router.get('/login', (req, res) => {
  if (req.admin) return res.redirect('/admin');
  res.render('admin/login', { title: 'Admin Login', error: null });
});

router.post('/login', async (req, res, next) => {
 try {
  const ip = req.ip || 'unknown';
  if (!(await auth.loginAllowed(ip, db))) {
    return res.status(429).render('admin/login', {
      title: 'Admin Login',
      error: 'Too many attempts. Wait 10 minutes and try again.'
    });
  }
  const username = String(req.body.username || '').trim().slice(0, 60);
  const password = String(req.body.password || '');
  const user = await db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
  const ok = user && u.verifyPassword(password, user.password_hash);
  if (!ok) {
    if (!user) u.hashPassword(password);
    await auth.noteLoginFail(ip, db);
    return res.status(401).render('admin/login', {
      title: 'Admin Login',
      error: 'Wrong username or password.'
    });
  }
  await auth.resetLoginFails(ip, db);
  const { token } = await auth.createSessionAsync(db, user.id);
  auth.setSessionCookie(req, res, token);
  res.redirect('/admin');
 } catch (err) { next(err); }
});

router.post('/logout', auth.requireAuth, auth.csrfCheck, async (req, res, next) => {
 try {
  await auth.destroySession(db, req.sessionToken);
  auth.clearSessionCookie(res);
  res.redirect('/admin/login');
 } catch (err) { next(err); }
});

router.use(auth.requireAuth);

router.use(async (req, res, next) => {
  try {
    if (req.admin.must_change_password && !['/settings', '/password', '/logout'].includes(req.path)) {
      await auth.setFlash(db, req.sessionToken, 'err', 'You are still using the initial password. Set a new password before using the panel.');
      return res.redirect('/admin/settings');
    }
    next();
  } catch (err) { next(err); }
});

router.use(auth.csrfCheck);

async function requireSuper(req, res, next) {
  try {
    if (!req.admin.is_super) {
      await auth.setFlash(db, req.sessionToken, 'err', 'Only the super admin can manage admin accounts.');
      return res.redirect('/admin');
    }
    next();
  } catch (err) {
    next(err);
  }
}

router.get('/', async (req, res, next) => {
 try {
  const today = u.todayIST();
  const todays = await db.prepare(
    `SELECT r.*, m.name AS market_name FROM results r
     JOIN markets m ON m.id = r.market_id
     WHERE r.result_date = ?
     ORDER BY m.sort_order ASC, m.name ASC`
  ).all(today);
  const byMarket = new Map(todays.map((r) => [r.market_id, r]));
  const markets = (await allMarkets()).map((m) => {
    const r = byMarket.get(m.id) || null;
    return { ...m, today: r, status: u.resultStatus(r), display: u.fmtResult(r) };
  });
  const totals = {
    markets: (await db.prepare('SELECT COUNT(*) AS c FROM markets').get()).c,
    results: (await db.prepare('SELECT COUNT(*) AS c FROM results').get()).c,
    pending: markets.filter((m) => m.active && m.status !== 'complete' && m.status !== 'holiday').length
  };
  res.render('admin/dashboard', {
    title: 'Dashboard',
    active: 'dashboard',
    markets,
    today,
    todayLong: u.longDateIST(),
    totals
  });
 } catch (err) { next(err); }
});

router.post('/results/save', async (req, res, next) => {
 try {
  const id = Number(req.body.id || 0);
  const redirectTo = req.body.redirect === 'dashboard' ? '/admin' : '/admin/results';
  const v = await validateResult(req.body);

  if (v.errors.length) {
    return res.status(400).render('admin/result_form', {
      title: id ? 'Edit Result' : 'Add Result',
      active: 'results',
      markets: await allMarkets(),
      errors: v.errors,
      result: {
        id,
        market_id: Number(req.body.market_id || 0),
        result_date: String(req.body.result_date || ''),
        open_panel: String(req.body.open_panel || ''),
        jodi: String(req.body.jodi || ''),
        close_panel: String(req.body.close_panel || ''),
        is_holiday: req.body.is_holiday ? 1 : 0
      }
    });
  }

  const now = Date.now();
  try {
    if (id) {
      const existing = await db.prepare('SELECT id FROM results WHERE id = ?').get(id);
      if (!existing) return res.status(404).render('404', { title: 'Result not found' });
      await db.prepare(
        `UPDATE results SET market_id = ?, result_date = ?, open_panel = ?, jodi = ?, close_panel = ?, is_holiday = ?, updated_at = ?
         WHERE id = ?`
      ).run(v.market.id, v.date, v.open, v.jodi, v.close, v.holiday ? 1 : 0, now, id);
      await auth.setFlash(db, req.sessionToken, 'ok', 'Result updated.');
    } else {
      await db.prepare(
        `INSERT INTO results (market_id, result_date, open_panel, jodi, close_panel, is_holiday, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(market_id, result_date) DO UPDATE SET
           open_panel = excluded.open_panel, jodi = excluded.jodi, close_panel = excluded.close_panel,
           is_holiday = excluded.is_holiday, updated_at = excluded.updated_at`
      ).run(v.market.id, v.date, v.open, v.jodi, v.close, v.holiday ? 1 : 0, now, now);
      await auth.setFlash(db, req.sessionToken, 'ok', `Result saved for ${v.market.name} on ${u.fmtShort(v.date)}.`);
    }
  } catch (err) {
    if (String(err.message).includes('UNIQUE') || String(err.message).includes('duplicate key')) {
      return res.status(400).render('admin/result_form', {
        title: id ? 'Edit Result' : 'Add Result',
        active: 'results',
        markets: await allMarkets(),
        errors: ['A result for that market and date already exists.'],
        result: {
          id,
          market_id: Number(req.body.market_id || 0),
          result_date: String(req.body.result_date || ''),
          open_panel: String(req.body.open_panel || ''),
          jodi: String(req.body.jodi || ''),
          close_panel: String(req.body.close_panel || ''),
          is_holiday: req.body.is_holiday ? 1 : 0
        }
      });
    }
    throw err;
  }

  res.redirect(redirectTo);
 } catch (err) { next(err); }
});

router.get('/results', async (req, res, next) => {
 try {
  const marketId = Number(req.query.market || 0);
  const month = String(req.query.month || '').trim();
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const perPage = 100;

  const where = [];
  const params = [];
  if (marketId) {
    where.push('r.market_id = ?');
    params.push(marketId);
  }
  if (/^\d{4}-\d{2}$/.test(month)) {
    where.push('substr(r.result_date, 1, 7) = ?');
    params.push(month);
  }
  const whereSql = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const total = Number((await db.prepare('SELECT COUNT(*) AS c FROM results r' + whereSql).get(...params)).c);
  const pages = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(page, pages);
  const rows = await db.prepare(
    `SELECT r.*, m.name AS market_name FROM results r
     JOIN markets m ON m.id = r.market_id${whereSql}
     ORDER BY r.result_date DESC, m.sort_order ASC, m.name ASC
     LIMIT ? OFFSET ?`
  ).all(...params, perPage, (safePage - 1) * perPage);

  res.render('admin/results', {
    title: 'Results',
    active: 'results',
    markets: await allMarkets(),
    rows: rows.map((r) => ({ ...r, updatedText: u.fmtDateTimeIST(r.updated_at) })),
    marketId,
    month,
    page: safePage,
    pages,
    total
  });
 } catch (err) { next(err); }
});

router.get('/results/new', async (req, res, next) => {
 try {
  res.render('admin/result_form', {
    title: 'Add Result',
    active: 'results',
    markets: await allMarkets(),
    errors: [],
    result: {
      id: 0,
      market_id: Number(req.query.market || 0),
      result_date: u.isDate(req.query.date) ? req.query.date : u.todayIST(),
      open_panel: '',
      jodi: '',
      close_panel: '',
      is_holiday: 0
    }
  });
 } catch (err) { next(err); }
});

router.get('/results/:id/edit', async (req, res, next) => {
 try {
  const result = await db.prepare('SELECT * FROM results WHERE id = ?').get(Number(req.params.id));
  if (!result) return res.status(404).render('404', { title: 'Result not found' });
  res.render('admin/result_form', {
    title: 'Edit Result',
    active: 'results',
    markets: await allMarkets(),
    errors: [],
    result
  });
 } catch (err) { next(err); }
});

router.post('/results/:id/delete', async (req, res, next) => {
 try {
  await db.prepare('DELETE FROM results WHERE id = ?').run(Number(req.params.id));
  await auth.setFlash(db, req.sessionToken, 'ok', 'Result deleted.');
  const back = String(req.body.back || '');
  res.redirect(back.startsWith('/admin') ? back : '/admin/results');
 } catch (err) { next(err); }
});

router.get('/markets', async (req, res, next) => {
 try {
  const rows = await db.prepare(
    `SELECT m.*, (SELECT COUNT(*) FROM results r WHERE r.market_id = m.id) AS result_count
     FROM markets m ORDER BY m.sort_order ASC, m.name ASC`
  ).all();
  res.render('admin/markets', { title: 'Markets', active: 'markets', markets: rows });
 } catch (err) { next(err); }
});

router.get('/markets/new', (req, res) => {
  res.render('admin/market_form', {
    title: 'Add Market',
    active: 'markets',
    errors: [],
    market: { id: 0, name: '', slug: '', open_time: '', close_time: '', sort_order: 0, featured: 0, active: 1, badge: '' }
  });
});

router.get('/markets/:id/edit', async (req, res, next) => {
 try {
  const market = await db.prepare('SELECT * FROM markets WHERE id = ?').get(Number(req.params.id));
  if (!market) return res.status(404).render('404', { title: 'Market not found' });
  res.render('admin/market_form', { title: 'Edit Market', active: 'markets', errors: [], market });
 } catch (err) { next(err); }
});

router.post('/markets/save', async (req, res, next) => {
 try {
  const id = Number(req.body.id || 0);
  const v = validateMarket(req.body);
  const values = {
    id,
    name: String(req.body.name || ''),
    slug: String(req.body.slug || ''),
    open_time: String(req.body.open_time || ''),
    close_time: String(req.body.close_time || ''),
    badge: String(req.body.badge || ''),
    sort_order: Number(req.body.sort_order || 0) || 0,
    featured: req.body.featured ? 1 : 0,
    active: req.body.active ? 1 : 0
  };

  if (v.errors.length) {
    return res.status(400).render('admin/market_form', {
      title: id ? 'Edit Market' : 'Add Market',
      active: 'markets',
      errors: v.errors,
      market: values
    });
  }

  const slug = await uniqueSlugAsync(req.body.slug || v.data.name, id);
  if (id) {
    await db.prepare(
      'UPDATE markets SET name = ?, slug = ?, open_time = ?, close_time = ?, badge = ?, sort_order = ?, featured = ?, active = ? WHERE id = ?'
    ).run(v.data.name, slug, v.data.open_time, v.data.close_time, v.data.badge, v.data.sort_order, v.data.featured, v.data.active, id);
    await auth.setFlash(db, req.sessionToken, 'ok', 'Market updated.');
  } else {
    const count = Number((await db.prepare('SELECT COUNT(*) AS c FROM markets').get()).c);
    const newBadge = v.data.badge || (count > 0 ? 'NEW' : '');
    await db.prepare(
      'INSERT INTO markets (name, slug, open_time, close_time, badge, sort_order, featured, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(v.data.name, slug, v.data.open_time, v.data.close_time, newBadge, v.data.sort_order, v.data.featured, v.data.active);
    await auth.setFlash(db, req.sessionToken, 'ok', `Market added${newBadge ? ' with a "' + newBadge + '" badge' : ''} — it is live on the site now.`);
  }
  res.redirect('/admin/markets');
 } catch (err) { next(err); }
});

router.post('/markets/:id/delete', async (req, res, next) => {
 try {
  await db.prepare('DELETE FROM markets WHERE id = ?').run(Number(req.params.id));
  await auth.setFlash(db, req.sessionToken, 'ok', 'Market and all its results deleted.');
  res.redirect('/admin/markets');
 } catch (err) { next(err); }
});

router.get('/import', (req, res) => {
  res.render('admin/import', { title: 'Import CSV', active: 'import' });
});

router.post('/import', async (req, res, next) => {
 try {
  const text = String(req.body.csv || '').trim();
  if (!text) {
    await auth.setFlash(db, req.sessionToken, 'err', 'Paste some CSV data or choose a file first.');
    return res.redirect('/admin/import');
  }

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const errors = [];
  const marketCache = new Map();
  let created = 0;
  let updated = 0;
  const now = Date.now();

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const delim = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
    const cols = line.split(delim).map((c) => c.trim());
    if (index === 0 && /market/i.test(cols[0] || '') && /date/i.test(cols[1] || '')) continue;
    if (cols.length < 4) {
      errors.push(`Line ${index + 1}: expected market, date, open, jodi, close`);
      continue;
    }
    const [marketName, dateRaw, openRaw, jodiRaw, closeRaw] = cols;
    const date = u.parseFlexibleDate(dateRaw);
    if (!marketName || !date) {
      errors.push(`Line ${index + 1}: bad market name or date "${dateRaw}"`);
      continue;
    }

    const holiday = [openRaw, jodiRaw, closeRaw].every(
      (v) => !v || v === '*' || /^h(oliday)?$/i.test(v)
    );
    let open = '';
    let jodi = '';
    let close = '';
    if (!holiday) {
      open = (openRaw || '').replace(/\s+/g, '');
      jodi = (jodiRaw || '').replace(/\s+/g, '');
      close = (closeRaw || '').replace(/\s+/g, '');
      if (/^\d{1,3}$/.test(open)) open = open.padStart(3, '0');
      if (/^\d{1,2}$/.test(jodi)) jodi = jodi.padStart(2, '0');
      if (/^\d{1,3}$/.test(close)) close = close.padStart(3, '0');
      if (!u.isPanel(open) || !u.isJodi(jodi) || !u.isPanel(close)) {
        errors.push(`Line ${index + 1}: panels must be 3 digits and jodi 2 digits`);
        continue;
      }
    }

    let market = marketCache.get(marketName.toLowerCase());
    if (!market) {
      market = await db.prepare('SELECT * FROM markets WHERE lower(name) = lower(?) OR slug = ?')
        .get(marketName, u.slugify(marketName));
      if (!market) {
        const slug = await uniqueSlugAsync(marketName, 0);
        const info = await db.prepare(
          'INSERT INTO markets (name, slug, open_time, close_time, sort_order, featured, active) VALUES (?, ?, ?, ?, ?, 0, 1)'
        ).run(marketName, slug, '', '', 0);
        market = await db.prepare('SELECT * FROM markets WHERE id = ?').get(Number(info.lastInsertRowid));
      }
      marketCache.set(marketName.toLowerCase(), market);
    }

    const existed = await db.prepare('SELECT id FROM results WHERE market_id = ? AND result_date = ?')
      .get(market.id, date);
    await db.prepare(
      `INSERT INTO results (market_id, result_date, open_panel, jodi, close_panel, is_holiday, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(market_id, result_date) DO UPDATE SET
         open_panel = excluded.open_panel, jodi = excluded.jodi, close_panel = excluded.close_panel,
         is_holiday = excluded.is_holiday, updated_at = excluded.updated_at`
    ).run(market.id, date, open, jodi, close, holiday ? 1 : 0, now, now);
    if (existed) updated += 1;
    else created += 1;
  }

  let message = `Import finished: ${created} new results, ${updated} updated.`;
  if (errors.length) {
    message += `\n${errors.length} line(s) skipped:\n` + errors.slice(0, 25).join('\n');
    if (errors.length > 25) message += `\n...and ${errors.length - 25} more.`;
  }
  await auth.setFlash(db, req.sessionToken, errors.length ? 'err' : 'ok', message);
  res.redirect('/admin/import');
 } catch (err) { next(err); }
});

router.get('/settings', (req, res) => {
  res.render('admin/settings', { title: 'Settings', active: 'settings' });
});

router.post('/settings', async (req, res, next) => {
 try {
  const siteName = String(req.body.site_name || '').trim();
  const tagline = String(req.body.tagline || '').trim();
  const welcomeText = String(req.body.welcome_text || '').trim().slice(0, 160);
  const seoKeywords = String(req.body.seo_keywords || '').trim().slice(0, 2000);
  const disclaimerText = String(req.body.disclaimer_text || '').trim().slice(0, 4000);
  let welcomeImage = String(req.body.welcome_image || '').trim();
  const siteUrl = String(req.body.site_url || '').trim().replace(/\/+$/, '').slice(0, 120);
  const whatsapp = String(req.body.whatsapp_url || '').trim();
  const whatsappNumbersRaw = String(req.body.whatsapp_numbers || '').trim();
  const errors = [];
  if (!siteName) errors.push('Site name is required.');
  if (siteUrl && !/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(siteUrl)) {
    errors.push('Live website address must look like https://example.com');
  }
  if (siteName.length > 40) errors.push('Site name is too long (max 40 characters).');
  if (tagline.length > 120) errors.push('Tagline is too long (max 120 characters).');
  if (whatsapp && !/^https?:\/\/\S+$/i.test(whatsapp)) errors.push('WhatsApp link must start with http:// or https://');

  // Validate every number the owner typed; keep the accepted ones on one line
  // each so the stored value stays easy to read.
  const wa = require('../whatsapp');
  const waEntries = wa.parseWhatsappEntries(whatsappNumbersRaw);
  const waRejected = whatsappNumbersRaw
    .split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean)
    .filter((entry) => !waEntries.some((e) => e.raw === entry));
  if (waRejected.length) {
    errors.push(`These WhatsApp numbers look wrong (need 10-15 digits): ${waRejected.join(', ')}`);
  }
  const whatsappNumbers = waEntries.filter((e) => e.kind === 'number').map((e) => e.raw).join('\n');
  if (req.body.remove_welcome_image) welcomeImage = '';
  if (
    welcomeImage &&
    !/^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(welcomeImage) &&
    !/^\/[\w./-]+$/.test(welcomeImage)
  ) {
    errors.push('Welcome photo could not be read. Upload a PNG or JPG image.');
  }
  if (welcomeImage.length > 900000) errors.push('Welcome photo is too large — use an image under 600 KB.');

  if (errors.length) {
    await auth.setFlash(db, req.sessionToken, 'err', errors.join(' '));
    return res.redirect('/admin/settings');
  }

  const updates = [
    [siteName, 'site_name'],
    [tagline, 'tagline'],
    [welcomeText, 'welcome_text'],
    [welcomeImage, 'welcome_image'],
    [seoKeywords, 'seo_keywords'],
    [disclaimerText, 'disclaimer_text'],
    [siteUrl, 'site_url'],
    [whatsapp, 'whatsapp_url'],
    [whatsappNumbers, 'whatsapp_numbers']
  ];
  for (const [value, key] of updates) {
    await db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(value, key);
  }
  require('../settings-store').invalidateSettings();
  await auth.setFlash(db, req.sessionToken, 'ok', 'Settings saved.');
  res.redirect('/admin/settings');
 } catch (err) { next(err); }
});

router.post('/password', async (req, res, next) => {
 try {
  const current = String(req.body.current_password || '');
  const next = String(req.body.new_password || '');
  const confirm = String(req.body.confirm_password || '');
  const user = await db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin.id);

  const fail = async (msg) => {
    await auth.setFlash(db, req.sessionToken, 'err', msg);
    return res.redirect('/admin/settings');
  };

  if (!u.verifyPassword(current, user.password_hash)) return fail('Current password is wrong.');
  if (next.length < 8) return fail('New password must be at least 8 characters.');
  if (next === current) return fail('New password must be different from the current one.');
  if (COMMON_PASSWORDS.has(next.toLowerCase())) return fail('That password is too common. Choose something unique.');
  if (next !== confirm) return fail('New password and confirmation do not match.');

  await db.prepare('UPDATE admins SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(u.hashPassword(next), req.admin.id);
  await db.prepare("UPDATE settings SET value = '0' WHERE key = 'must_change_password'").run();
  await auth.destroyOtherSessions(db, req.admin.id, req.sessionToken);
  await auth.setFlash(db, req.sessionToken, 'ok', 'Password changed. You are all set.');
  res.redirect('/admin/settings');
 } catch (err) { next(err); }
});

router.get('/admins', requireSuper, async (req, res, next) => {
 try {
  const admins = await db.prepare(
    'SELECT id, username, is_super, must_change_password FROM admins ORDER BY is_super DESC, username ASC'
  ).all();
  res.render('admin/admins', { title: 'Admin Accounts', active: 'admins', admins });
 } catch (err) { next(err); }
});

router.get('/admins/new', requireSuper, (req, res) => {
  res.render('admin/admin_form', {
    title: 'Add Admin',
    active: 'admins',
    errors: [],
    account: { id: 0, username: '', is_super: 0 }
  });
});

router.get('/admins/:id/edit', requireSuper, async (req, res, next) => {
 try {
  const account = await db.prepare('SELECT id, username, is_super FROM admins WHERE id = ?').get(Number(req.params.id));
  if (!account) return res.status(404).render('404', { title: 'Admin not found' });
  res.render('admin/admin_form', { title: 'Edit Admin', active: 'admins', errors: [], account });
 } catch (err) { next(err); }
});

router.post('/admins/save', requireSuper, async (req, res, next) => {
 try {
  const id = Number(req.body.id || 0);
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  let isSuper = req.body.is_super ? 1 : 0;
  const errors = [];

  if (!/^[A-Za-z0-9@._-]{3,40}$/.test(username)) {
    errors.push('Username must be 3-40 characters (letters, numbers, @ . _ -).');
  }
  if (!id && password.length < 8) errors.push('Password must be at least 8 characters.');
  if (id && password && password.length < 8) errors.push('New password must be at least 8 characters.');
  if (id === req.admin.id) isSuper = 1;

  const duplicate = await db.prepare('SELECT id FROM admins WHERE username = ?').get(username);
  if (duplicate && Number(duplicate.id) !== id) errors.push('That username is already taken.');

  const account = id ? await db.prepare('SELECT * FROM admins WHERE id = ?').get(id) : null;
  if (id && !account) return res.status(404).render('404', { title: 'Admin not found' });

  if (errors.length) {
    return res.status(400).render('admin/admin_form', {
      title: id ? 'Edit Admin' : 'Add Admin',
      active: 'admins',
      errors,
      account: { id, username, is_super: isSuper }
    });
  }

  if (id) {
    if (password) {
      await db.prepare('UPDATE admins SET username = ?, password_hash = ?, is_super = ? WHERE id = ?')
        .run(username, u.hashPassword(password), isSuper, id);
      await auth.destroyOtherSessions(db, id, '');
    } else {
      await db.prepare('UPDATE admins SET username = ?, is_super = ? WHERE id = ?').run(username, isSuper, id);
    }
    await auth.setFlash(db, req.sessionToken, 'ok', 'Admin account updated.');
  } else {
    await db.prepare('INSERT INTO admins (username, password_hash, is_super, must_change_password) VALUES (?, ?, ?, 0)')
      .run(username, u.hashPassword(password), isSuper);
    await auth.setFlash(db, req.sessionToken, 'ok', 'Admin account created.');
  }
  res.redirect('/admin/admins');
 } catch (err) { next(err); }
});

router.post('/admins/:id/delete', requireSuper, async (req, res, next) => {
 try {
  const id = Number(req.params.id);
  if (id === req.admin.id) {
    await auth.setFlash(db, req.sessionToken, 'err', 'You cannot delete the account you are logged in with.');
    return res.redirect('/admin/admins');
  }
  await db.prepare('DELETE FROM admins WHERE id = ?').run(id);
  await auth.setFlash(db, req.sessionToken, 'ok', 'Admin account deleted.');
  res.redirect('/admin/admins');
 } catch (err) { next(err); }
});

module.exports = router;
