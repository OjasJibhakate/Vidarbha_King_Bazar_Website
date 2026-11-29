const http = require('http');
const PORT = 3200;

function req(method, path, opts = {}) {
  return new Promise((resolve) => {
    const data = opts.body ? new URLSearchParams(opts.body).toString() : null;
    const headers = { ...(opts.headers || {}) };
    if (data) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      headers['Content-Length'] = Buffer.byteLength(data);
    }
    if (opts.cookie) headers.Cookie = opts.cookie;
    const r = http.request({ host: 'localhost', port: PORT, path, method, headers }, (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => resolve({ status: res.statusCode, body: b, headers: res.headers }));
    });
    if (data) r.write(data);
    r.end();
  });
}

const csrfOf = (h) => (h.match(/name="_csrf" value="([^"]+)"/) || [])[1];
const out = [];
const chk = (n, p, d) => { out.push({ n, p }); console.log(`${p ? 'PASS' : '*** FAIL ***'}  ${n}${d !== undefined ? ' — ' + d : ''}`); };

(async () => {
  console.log('=== POSTGRES ADMIN WRITE TEST ===\n');

  const login = await req('POST', '/admin/login', { body: { username: 'pgtest', password: 'PgTestPass123' } });
  chk('login succeeds', login.status === 302, 'status ' + login.status);
  const cookie = (login.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');

  const dash = await req('GET', '/admin', { cookie });
  chk('dashboard loads', dash.status === 200);
  const token = csrfOf(dash.body);
  chk('csrf token rendered', !!token);
  const marketId = (dash.body.match(/name="market_id" value="(\d+)"/) || [])[1];
  chk('market id present', !!marketId, marketId);

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

  const s1 = await req('POST', '/admin/results/save', {
    cookie,
    body: { _csrf: token, redirect: 'dashboard', market_id: marketId, result_date: today, open_panel: '149', jodi: '', close_panel: '239' }
  });
  chk('STEP1 save open+close (no jodi)', s1.status === 302, 'status ' + s1.status);

  const p1 = await req('GET', '/');
  chk('public shows "coming soon"', p1.body.includes('Result coming soon'));
  chk('public hides jodi', p1.body.includes('hiddenjodi'));

  const d2 = await req('GET', '/admin', { cookie });
  const t2 = csrfOf(d2.body);
  chk('step1 card shows "Waiting for jodi"', d2.body.includes('Waiting for jodi'));
  const rid = (d2.body.match(/name="id" value="(\d+)"/) || [])[1];

  const s2 = await req('POST', '/admin/results/save', {
    cookie,
    body: { _csrf: t2, redirect: 'dashboard', market_id: marketId, result_date: today, id: rid, open_panel: '149', jodi: '44', close_panel: '239' }
  });
  chk('STEP2 save with jodi', s2.status === 302);

  const p2 = await req('GET', '/');
  chk('public reveals full result', /149.{0,30}44.{0,30}239/.test(p2.body));
  chk('coming soon gone', !p2.body.includes('Result coming soon'));

  // auto jodi
  const d3 = await req('GET', '/admin', { cookie });
  const t3 = csrfOf(d3.body);
  const rid3 = (d3.body.match(/name="id" value="(\d+)"/) || [])[1];
  await req('POST', '/admin/results/save', {
    cookie,
    body: { _csrf: t3, redirect: 'dashboard', market_id: marketId, result_date: today, id: rid3, open_panel: '149', jodi: '', close_panel: '239', auto_jodi: '1' }
  });
  const p3 = await req('GET', '/');
  chk('auto-jodi computed 44 from 149+239', /149.{0,30}44.{0,30}239/.test(p3.body));

  // settings + cache invalidation
  const sp = await req('GET', '/admin/settings', { cookie });
  const t4 = csrfOf(sp.body);
  await req('POST', '/admin/settings', {
    cookie,
    body: { _csrf: t4, site_name: 'PG TEST NAME', tagline: 'TEST TAGLINE', seo_keywords: 'k', disclaimer_text: 'd', site_url: '', whatsapp_url: '', welcome_text: 'w', welcome_image: '' }
  });
  const p4 = await req('GET', '/');
  chk('settings save invalidates cache', p4.body.includes('PG TEST NAME'));

  // restore
  await req('POST', '/admin/settings', {
    cookie,
    body: {
      _csrf: t4, site_name: 'VIDARBHA KING BAZAR', tagline: 'WORLD ME SABSE FAST SATTA MATKA RESULT',
      seo_keywords: 'vidarbha king bazar, satta matka, matka result, satta matka result, matka chart, panel chart, jodi chart, satta king, matka boss, kalyan matka, matka result live, satta matka live, satta bazar, matka guessing, dp boss, satta matka fast result, matka result today, satta matka guessing, matka chart record',
      disclaimer_text: 'Visiting this site and browsing it is strictly recommended at your own risk. Every information available here is only according to informational purpose and based on astrology and number calculations.',
      site_url: '', whatsapp_url: '', welcome_text: '!! Welcome To VIDARBHA KING BAZAR !! Satta Matka Fast Result', welcome_image: ''
    }
  });
  const restored = await req('GET', '/');
  chk('site name restored', restored.body.includes('VIDARBHA KING BAZAR'));

  // delete test result via admin
  const d5 = await req('GET', '/admin/results', { cookie });
  const t5 = csrfOf(d5.body);
  if (rid3) {
    const del = await req('POST', `/admin/results/${rid3}/delete`, { cookie, body: { _csrf: t5, back: '/admin/results' } });
    chk('delete result works', del.status === 302);
  }

  const fails = out.filter((x) => !x.p);
  console.log(`\n=== ${out.length - fails.length}/${out.length} PASSED ===`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
