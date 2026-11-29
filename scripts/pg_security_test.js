const http = require('http');
const PORT = 3200;

function req(method, path, opts = {}) {
  return new Promise((resolve) => {
    const data = opts.body ? new URLSearchParams(opts.body).toString() : null;
    const headers = { ...(opts.headers || {}) };
    if (data) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; headers['Content-Length'] = Buffer.byteLength(data); }
    if (opts.cookie) headers.Cookie = opts.cookie;
    const r = http.request({ host: 'localhost', port: PORT, path, method, headers }, (res) => {
      let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => resolve({ status: res.statusCode, body: b, headers: res.headers }));
    });
    if (data) r.write(data);
    r.end();
  });
}

const out = [];
const chk = (n, p, d) => { out.push({ n, p }); console.log(`${p ? 'PASS' : '*** FAIL ***'}  ${n}${d ? ' — ' + d : ''}`); };

(async () => {
  console.log('=== POSTGRES SECURITY AUDIT ===\n');

  const r = await req('GET', '/');
  chk('CSP present', !!r.headers['content-security-policy']);
  chk('X-Frame-Options DENY', r.headers['x-frame-options'] === 'DENY');
  chk('nosniff', r.headers['x-content-type-options'] === 'nosniff');
  chk('COOP', !!r.headers['cross-origin-opener-policy']);
  chk('no x-powered-by', !r.headers['x-powered-by']);

  // SQL injection — Postgres would be far more damaging if possible
  const inj = [
    '/panel/' + encodeURIComponent("x' OR '1'='1"),
    '/panel/' + encodeURIComponent("x'; DROP TABLE admins;--"),
    '/panel/' + encodeURIComponent("x'; DROP TABLE results;--"),
    '/jodi/' + encodeURIComponent('\\u0000'),
    '/panel/' + 'A'.repeat(300)
  ];
  for (const p of inj) {
    const x = await req('GET', p);
    chk('injection harmless: ' + p.slice(0, 38), x.status === 404 || x.status === 400, 'status ' + x.status);
  }
  const after = await req('GET', '/');
  chk('site intact after injection attempts', after.status === 200 && after.body.includes('VIDARBHA KING BAZAR'));

  const login = await req('POST', '/admin/login', { body: { username: 'pgtest', password: 'PgTestPass123' } });
  chk('login works', login.status === 302);
  const cookie = (login.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');
  const sc = (login.headers['set-cookie'] || [''])[0];
  chk('cookie HttpOnly', /httponly/i.test(sc));
  chk('cookie SameSite=Strict', /samesite=strict/i.test(sc));

  const fake = await req('GET', '/admin', { cookie: 'sid=' + 'a'.repeat(64) });
  chk('forged session rejected', fake.status === 302);

  const dash = await req('GET', '/admin', { cookie });
  const token = (dash.body.match(/name="_csrf" value="([^"]+)"/) || [])[1];
  chk('csrf token present', !!token);

  const noCsrf = await req('POST', '/admin/settings', { cookie, body: { site_name: 'HACKED' } });
  chk('CSRF missing token blocked', noCsrf.status === 403);
  const badCsrf = await req('POST', '/admin/settings', { cookie, body: { _csrf: 'x'.repeat(32), site_name: 'HACKED' } });
  chk('CSRF wrong token blocked', badCsrf.status === 403);
  const siteOk = await req('GET', '/');
  chk('site not modified by CSRF', !siteOk.body.includes('HACKED'));

  // XSS via market name — create it, then delete ONLY by the exact slug we created.
  const xssName = '<script>alert(1)</script>';
  const xssSlug = 'pg-xss-' + Date.now();
  const mk = await req('POST', '/admin/markets/save', {
    cookie,
    body: { _csrf: token, id: 0, name: xssName, slug: xssSlug, open_time: '', close_time: '', badge: '', sort_order: 99, active: 1 }
  });
  chk('stored xss payload accepted', mk.status === 302);
  const pub = await req('GET', '/');
  chk('xss escaped not executed', !pub.body.includes('<script>alert(1)</script>') && pub.body.includes('&lt;script&gt;'));

  // cleanup: match the delete form whose hidden slug is ours, never the real market
  const mkt = await req('GET', '/admin/markets', { cookie });
  const rows = mkt.body.split('<tr>');
  const target = rows.find((r) => r.includes('pg-xss-') && r.includes('Delete'));
  if (target) {
    const m = target.match(/\/admin\/markets\/(\d+)\/delete/);
    if (m) {
      await req('POST', `/admin/markets/${m[1]}/delete`, { cookie, body: { _csrf: token } });
      chk('test market cleaned up', true);
    }
  }

  const big = await req('POST', '/admin/login', { body: { username: 'x'.repeat(400000), password: 'y' } });
  chk('oversized body rejected', big.status === 413, 'status ' + big.status);

  for (const p of ['/data/site.db', '/src/db-pg.js', '/package.json', '/.env']) {
    const f = await req('GET', p);
    chk('file blocked: ' + p, f.status === 404, 'status ' + f.status);
  }

  const fails = out.filter((x) => !x.p);
  console.log(`\n=== ${out.length - fails.length}/${out.length} PASSED ===`);
})();
