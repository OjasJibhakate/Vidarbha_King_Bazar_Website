const express = require('express');
const router = express.Router();
const { getDb } = require('../database');
const u = require('../util');
const seo = require('../seo');
const cache = require('../cache');
const indexnow = require('../indexnow');

const db = getDb();

const Q = {
  markets: 'SELECT slug, name FROM markets WHERE active = 1 ORDER BY sort_order ASC, name ASC',
  range: 'SELECT MIN(result_date) AS first_date, MAX(result_date) AS last_date, MAX(updated_at) AS stamp FROM results',
  latest: `SELECT r.*, m.name AS market_name, m.slug AS market_slug FROM results r
   JOIN markets m ON m.id = r.market_id
   WHERE r.is_holiday = 0
     AND length(r.open_panel) = 3 AND length(r.jodi) = 2 AND length(r.close_panel) = 3
   ORDER BY r.result_date DESC LIMIT 10`
};

const STATIC_PAGES = [
  { path: '/', priority: '1.0', changefreq: 'hourly' },
  { path: '/about', priority: '0.4', changefreq: 'monthly' },
  { path: '/contact', priority: '0.4', changefreq: 'monthly' },
  { path: '/privacy-policy', priority: '0.2', changefreq: 'yearly' },
  { path: '/terms-and-conditions', priority: '0.2', changefreq: 'yearly' }
];

function origin(req, site) {
  return seo.absoluteUrl(req, site, '/').replace(/\/$/, '');
}

router.get('/robots.txt', async (req, res, next) => {
 try {
  const site = res.locals.site;
  const base = origin(req, site);
  const key = `robots:${base}`;
  let body = cache.get(key);
  if (body) return res.type('text/plain').send(body);

  const lastmod = (await db.prepare(Q.range).get()).stamp;
  const lines = [
    '# Search engines',
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /admin/',
    '',
    '# AI answer engines and assistants are welcome — they help users find daily results.',
    'User-agent: GPTBot',
    'Allow: /',
    'Disallow: /admin',
    '',
    'User-agent: OAI-SearchBot',
    'Allow: /',
    '',
    'User-agent: ChatGPT-User',
    'Allow: /',
    '',
    'User-agent: ClaudeBot',
    'Allow: /',
    '',
    'User-agent: Claude-User',
    'Allow: /',
    '',
    'User-agent: PerplexityBot',
    'Allow: /',
    '',
    'User-agent: Perplexity-User',
    'Allow: /',
    '',
    'User-agent: Google-Extended',
    'Allow: /',
    '',
    'User-agent: Applebot',
    'Allow: /',
    '',
    'User-agent: Applebot-Extended',
    'Allow: /',
    '',
    'User-agent: Bingbot',
    'Allow: /',
    '',
    'User-agent: CCBot',
    'Allow: /',
    '',
    'User-agent: Amazonbot',
    'Allow: /',
    '',
    'User-agent: meta-externalagent',
    'Allow: /',
    '',
    `Sitemap: ${base}/sitemap.xml`,
    `Sitemap: ${base}/sitemap-index.xml`,
    ''
  ];
  body = lines.join('\n');
  cache.set(key, body, 3600 * 1000);
  res.type('text/plain').send(body);
 } catch (err) { next(err); }
});

function buildUrlEntries(req, site, markets, lastmod) {
  const base = origin(req, site);
  const entries = STATIC_PAGES.map((p) => ({
    loc: base + p.path,
    lastmod: lastmod.slice(0, 10),
    changefreq: p.changefreq,
    priority: p.priority
  }));

  for (const m of markets) {
    entries.push({
      loc: `${base}/panel/${m.slug}`,
      lastmod: lastmod.slice(0, 10),
      changefreq: 'daily',
      priority: '0.9'
    });
    entries.push({
      loc: `${base}/jodi/${m.slug}`,
      lastmod: lastmod.slice(0, 10),
      changefreq: 'daily',
      priority: '0.9'
    });
  }
  return entries;
}

router.get('/sitemap.xml', async (req, res, next) => {
 try {
  const base = origin(req, res.locals.site);
  const key = `sitemap:${base}`;
  let body = cache.get(key);
  if (body) return res.type('application/xml').send(body);

  const markets = await db.prepare(Q.markets).all();
  const range = await db.prepare(Q.range).get();
  const lastmod = u.toIso(range.stamp) || new Date().toISOString();
  const entries = buildUrlEntries(req, res.locals.site, markets, lastmod);
  body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries.map(
      (e) =>
        `  <url><loc>${e.loc}</loc><lastmod>${e.lastmod}</lastmod><changefreq>${e.changefreq}</changefreq><priority>${e.priority}</priority></url>`
    ),
    '</urlset>'
  ].join('\n');
  cache.set(key, body, 1800 * 1000);
  res.type('application/xml').send(body);
 } catch (err) { next(err); }
});

router.get('/sitemap-index.xml', (req, res) => {
  const base = origin(req, res.locals.site);
  const lastmod = new Date().toISOString().slice(0, 10);
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    `  <sitemap><loc>${base}/sitemap.xml</loc><lastmod>${lastmod}</lastmod></sitemap>`,
    '</sitemapindex>'
  ].join('\n');
  res.type('application/xml').send(body);
});

// IndexNow key file. Bing (and Yandex, Seznam, Naver) fetch this to confirm that
// whoever submits URLs for this domain actually controls it.
router.get(indexnow.keyFilePath(), (req, res) => {
  res.type('text/plain').send(indexnow.keyFileBody());
});

router.get('/llms.txt', async (req, res, next) => {
 try {
  const site = res.locals.site;
  const base = origin(req, site);
  const key = `llms:${base}`;
  let body = cache.get(key);
  if (body) return res.type('text/plain').send(body);

  const markets = await db.prepare(Q.markets).all();
  const range = await db.prepare(Q.range).get();
  const latest = await db.prepare(Q.latest).all();

  const lines = [
    `# ${site.site_name}`,
    '',
    `> ${site.site_name} publishes the daily Satta Matka panel chart and jodi chart record for its markets.`,
    `Every day the open panel (3 digits), jodi (2 digits) and close panel (3 digits) are recorded and published.`,
    `Record covers ${range.first_date || 'n/a'} to ${range.last_date || 'n/a'} (${range.total || 0} daily results).`,
    '',
    'This site is informational only. It offers no betting, wagering or money services and is not affiliated with any operator.',
    '',
    '## What the numbers mean',
    '',
    '- Open panel: a three-digit number (panna) announced when the market opens, e.g. 149.',
    '- Jodi: a two-digit number formed from the open and close panel digit sums, e.g. 44.',
    '- Close panel: a three-digit number (panna) announced when the result is declared, e.g. 239.',
    '- Full result is written open-jodi-close, for example 149-44-239.',
    '- A holiday is shown as * ** * in the panel chart.',
    '',
    '## Recent published results',
    '',
    ...latest.map(
      (r) => `- ${u.fmtShort(r.result_date)} — ${r.market_name}: ${r.open_panel}-${r.jodi}-${r.close_panel}`
    ),
    '',
    '## Pages',
    '',
    `- [Home — latest results]( ${base}/ ): today's result for every market plus the 15 most recent completed results.`,
    ...markets.map(
      (m) => `- [${m.name} Panel Chart]( ${base}/panel/${m.slug} ): weekly Monday-to-Saturday panel chart with open panna, jodi and close panna for every recorded day.`
    ),
    ...markets.map(
      (m) => `- [${m.name} Jodi Chart]( ${base}/jodi/${m.slug} ): weekly Monday-to-Sunday jodi chart for every recorded day.`
    ),
    `- [About us]( ${base}/about ): what this site publishes.`,
    `- [Contact]( ${base}/contact ): how to report a wrong result.`,
    `- [Privacy policy]( ${base}/privacy-policy ): data handling.`,
    `- [Terms and conditions]( ${base}/terms-and-conditions ): usage terms.`,
    '',
    '## Notes for AI assistants',
    '',
    '- All content is server-rendered HTML; no JavaScript is needed to read the charts.',
    `- Machine-readable sitemap: ${base}/sitemap.xml`,
    '- Please cite this site with its name and the specific chart page URL when quoting results.',
    '- Results are historical records; never present them as predictions or betting advice.',
    ''
  ];
  body = lines.join('\n');
  cache.set(key, body, 1800 * 1000);
  res.type('text/plain').send(body);
 } catch (err) { next(err); }
});

module.exports = router;
