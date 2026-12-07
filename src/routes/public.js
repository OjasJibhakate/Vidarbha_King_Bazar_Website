const express = require('express');
const router = express.Router();
const { getDb } = require('../database');
const u = require('../util');
const seo = require('../seo');
const cache = require('../cache');

const db = getDb();

const Q = {
  activeMarkets: 'SELECT * FROM markets WHERE active = 1 ORDER BY sort_order ASC, name ASC',
  latestResult: 'SELECT * FROM results WHERE market_id = ? AND is_holiday = 0 ORDER BY result_date DESC LIMIT 1',
  todayResult: 'SELECT * FROM results WHERE market_id = ? AND result_date = ?',
  marketBySlug: 'SELECT * FROM markets WHERE slug = ?',
  allResults: 'SELECT * FROM results WHERE market_id = ? ORDER BY result_date ASC',
  latestRows: `SELECT r.*, m.name AS market_name, m.slug AS market_slug,
     m.open_time AS open_time, m.close_time AS close_time
   FROM results r
   JOIN markets m ON m.id = r.market_id
   WHERE r.is_holiday = 0 AND m.active = 1
     AND length(r.open_panel) = 3 AND length(r.jodi) = 2 AND length(r.close_panel) = 3
   ORDER BY r.result_date DESC, m.sort_order ASC, m.name ASC
   LIMIT 15`,
  marketRange: 'SELECT MIN(result_date) AS first_date, MAX(result_date) AS last_date, COUNT(*) AS total FROM results WHERE market_id = ?',
  siteRange: 'SELECT MIN(result_date) AS first_date, MAX(result_date) AS last_date, COUNT(*) AS total, MAX(updated_at) AS stamp FROM results',
  // One round trip for every market's today row plus its latest finished row.
  // Replaces a per-market loop that cost 2 queries per market on every request.
  // Written with a correlated subquery rather than LATERAL so it runs on both
  // Postgres and SQLite (local development).
  marketsWithLatest: `SELECT m.*,
      t.id AS t_id, t.result_date AS t_date, t.open_panel AS t_open, t.jodi AS t_jodi,
      t.close_panel AS t_close, t.is_holiday AS t_holiday,
      l.id AS l_id, l.result_date AS l_date, l.open_panel AS l_open, l.jodi AS l_jodi,
      l.close_panel AS l_close, l.is_holiday AS l_holiday
    FROM markets m
    LEFT JOIN results t ON t.market_id = m.id AND t.result_date = ?
    LEFT JOIN results l ON l.market_id = m.id AND l.is_holiday = 0
      AND l.result_date = (
        SELECT MAX(r2.result_date) FROM results r2
        WHERE r2.market_id = m.id AND r2.is_holiday = 0
      )
    WHERE m.active = 1
    ORDER BY m.sort_order ASC, m.name ASC`
};

// Row shape the templates expect, built from the joined columns above.
function pickToday(row) {
  if (!row || row.t_id === null || row.t_id === undefined) return null;
  return {
    id: row.t_id, result_date: row.t_date, open_panel: row.t_open,
    jodi: row.t_jodi, close_panel: row.t_close, is_holiday: row.t_holiday
  };
}

function pickLatest(row) {
  if (!row || row.l_id === null || row.l_id === undefined) return null;
  return {
    id: row.l_id, result_date: row.l_date, open_panel: row.l_open,
    jodi: row.l_jodi, close_panel: row.l_close, is_holiday: row.l_holiday
  };
}

// Jodis that are shown in red. The owner supplies this list; every other jodi
// stays black. Grouped by the open-digit family they belong to:
//   1  11 66 16 61      6  66 11 16 61
//   2  22 77 27 72      7  77 22 27 72
//   3  33 88 38 83      8  88 33 38 83
//   4  44 99 94 49      9  99 44 94 49
//   5  55 00 50 05      0  00 55 50 05
const RED_JODIS = new Set([
  '11', '66', '16', '61',
  '22', '77', '27', '72',
  '33', '88', '38', '83',
  '44', '99', '94', '49',
  '55', '00', '50', '05'
]);

function jodiRed(result) {
  return RED_JODIS.has(String(result.jodi || ''));
}

function baseContext(req, site) {
  return {
    baseUrl: seo.absoluteUrl(req, site, '/').replace(/\/$/, ''),
    siteName: seo.siteName(site),
    whatsapp: site.whatsapp_url || '',
    logoUrl: site.welcome_image ? seo.absoluteUrl(req, site, site.welcome_image) : ''
  };
}

// Everything the owner entered, in the order it should appear: plain numbers
// first (they open a chat directly), then any channel links.
function whatsappTargets(site) {
  const wa = require('../whatsapp');
  const numbers = wa.parseWhatsappEntries(site.whatsapp_numbers || '');
  const links = site.whatsapp_url
    ? [{ href: site.whatsapp_url, label: 'WhatsApp channel', kind: 'link' }]
    : [];
  return [...numbers, ...links];
}

// Google truncates around 60 characters for titles and 155 for descriptions.
// Cutting at a word boundary keeps the snippet readable instead of ending
// mid-word.
function clampText(value, max) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const boundary = cut.lastIndexOf(' ');
  return (boundary > max * 0.6 ? cut.slice(0, boundary) : cut).replace(/[\s,;:.·—–-]+$/, '') + '…';
}

function setSeo(req, res, site, overrides) {
  const base = baseContext(req, site);
  const canonical = seo.absoluteUrl(req, site, overrides.path);
  // Titles default to "<page> · <site>", but pages can supply a complete title
  // when the site name already appears at the start.
  const fullTitle = overrides.fullTitle
    ? overrides.fullTitle
    : overrides.title
      ? `${overrides.title} · ${base.siteName}`
      : base.siteName;
  const ctx = {
    baseUrl: base.baseUrl,
    siteName: base.siteName,
    logoUrl: base.logoUrl,
    canonical,
    pageTitle: overrides.pageTitle,
    description: clampText(overrides.description, 155),
    dateModified: overrides.dateModified,
    fullTitle: clampText(fullTitle, 62)
  };

  const nodes = [seo.organizationSchema({ ...base, description: overrides.siteDescription }), seo.websiteSchema({ ...base, description: overrides.siteDescription }), seo.webPageSchema(ctx)];
  if (overrides.breadcrumb) nodes.push(seo.breadcrumbSchema(ctx, overrides.breadcrumb));
  if (overrides.dataset) nodes.push(seo.datasetSchema(ctx, overrides.dataset));
  if (overrides.faq) nodes.push(seo.faqSchema(overrides.faq));
  if (overrides.items) nodes.push(seo.itemListSchema(ctx, overrides.items));

  res.locals.seo = {
    title: ctx.pageTitle,
    fullTitle: ctx.fullTitle,
    description: ctx.description,
    canonical,
    ogImage: overrides.ogImage || base.logoUrl,
    ogType: overrides.ogType || 'website',
    noindex: !!overrides.noindex,
    jsonLd: seo.graph(nodes),
    keywords: overrides.keywords || site.seo_keywords || ''
  };
  return res.locals.seo;
}

router.use((req, res, next) => {
  res.locals.seo = null;
  next();
});

router.get('/', async (req, res, next) => {
 try {
  const site = res.locals.site;
  const today = u.todayIST();

  // Every figure on the home page comes from one of these queries and only
  // changes when a result or market is saved, which clears the cache. Keying on
  // the IST date means the "today" row rolls over correctly at midnight.
  const homeKey = `home:${today}:${site.site_name}`;
  let home = cache.get(homeKey);
  if (!home) {
    const joined = await db.prepare(Q.marketsWithLatest).all(today);
    const markets = joined.map((row) => {
      const t = pickToday(row);
      const latest = pickLatest(row);
      return {
        ...row,
        today: t,
        todayDisplay: u.fmtResult(t),
        todayStatus: u.resultStatus(t),
        latest,
        latestDisplay: latest ? u.fmtResult(latest) : ''
      };
    });
    home = {
      markets,
      latestRows: await db.prepare(Q.latestRows).all(),
      range: await db.prepare(Q.siteRange).get()
    };
    cache.set(homeKey, home, 90 * 1000);
  }
  const { markets, latestRows, range } = home;

  const faq = [
    {
      q: `What is the ${site.site_name} result today?`,
      a: latestRows.length
        ? `The latest published result for ${site.site_name} is ${latestRows[0].open_panel}-${latestRows[0].jodi}-${latestRows[0].close_panel} dated ${u.fmtShort(latestRows[0].result_date)}. It is shown in the first row of the Latest Results list on the home page and updates as soon as the numbers are entered.`
        : `Today's result has not been published yet. The open panel appears when the market opens and the jodi and close panel follow once the result is declared.`
    },
    {
      q: 'How is the panel chart different from the jodi chart?',
      a: 'The panel chart shows the three-digit open panna, the two-digit jodi and the three-digit close panna for each day in weekly Monday-to-Saturday rows. The jodi chart shows only the two-digit jodi for each day in weekly Monday-to-Sunday rows. Both charts are generated from the same stored results, so they always match.'
    },
    {
      q: 'How do I find an old result?',
      a: `Open the market from the home page and choose the Panel or Jodi chart. Each chart lists the complete history from ${u.fmtShort(range.first_date || today)} up to the latest week, oldest week first.`
    },
    {
      q: 'How often are the charts updated?',
      a: 'The charts are updated every day. The open panel is published when the market opens and the jodi and close panel are added once the result is declared, usually shortly after midnight.'
    },
    {
      q: 'Is this site affiliated with any betting business?',
      a: `No. ${site.site_name} is an informational record of published numbers only. It does not offer betting, wagering or any money service, and it is not connected to any Matka or lottery operator.`
    }
  ];

  // The newest result leads the description because that is what people search
  // for; the rest stays under Google's snippet limit.
  const topResult = latestRows[0];
  const marketNames = markets.map((m) => m.name.replace(/^VIDARBHA KING BAZAR\s*/i, '')).filter(Boolean);

  setSeo(req, res, site, {
    path: '/',
    fullTitle: `${site.site_name} Result Today — Panel & Jodi Chart`,
    pageTitle: `${site.site_name} — Satta Matka Panel Chart & Jodi Chart Record`,
    siteDescription: `${site.site_name} publishes the daily Satta Matka panel chart and jodi chart record, with today's open-jodi-close result updated live.`,
    description: topResult
      ? `${topResult.market_name} ${topResult.open_panel}-${topResult.jodi}-${topResult.close_panel} (${u.fmtShort(topResult.result_date)}). Today's result, full panel chart and jodi chart history since ${u.fmtShort(range.first_date || today)}.`
      : `Today's ${site.site_name} result, full panel chart and jodi chart history since ${u.fmtShort(range.first_date || today)}. Updated every day.`,
    dateModified: u.toIso(range.stamp),
    keywords: site.seo_keywords,
    faq,
    items: latestRows.slice(0, 10).map((r) => ({
      name: `${r.market_name} ${u.fmtShort(r.result_date)} — ${r.open_panel}-${r.jodi}-${r.close_panel}`,
      description: `${r.market_name} result for ${u.fmtShort(r.result_date)}: open panel ${r.open_panel}, jodi ${r.jodi}, close panel ${r.close_panel}.`,
      date: r.result_date,
      url: seo.absoluteUrl(req, site, `/panel/${r.market_slug}`)
    })),
    dataset: {
      name: `${site.site_name} daily result record`,
      description: `Daily open panel, jodi and close panel results for ${site.site_name} ${marketNames.join(', ')} markets.`,
      temporalCoverage: range.first_date && range.last_date ? `${range.first_date}/${range.last_date}` : undefined,
      keywords: ['satta matka result', 'panel chart', 'jodi chart', 'matka record'],
      dateModified: u.toIso(range.stamp)
    }
  });

  res.render('home', {
    title: 'Matka Result',
    markets,
    latestRows,
    faq,
    todayLong: u.longDateIST(),
    range
  });
 } catch (err) { next(err); }
});

// Builds the strip shown under a chart.
//
// While a session is in progress today's row is partial (open panel out, close
// panel and second jodi digit still withheld) and the strip shows that partial
// value with the "?" placeholders used on the home page. Once the result is
// complete, or if nothing has been entered today, it falls back to the latest
// finished result so the strip is never empty.
function buildLiveStrip(market, todayRow, latestRow, path) {
  const refreshPath = path;

  // A row entered today that is still incomplete means the session is running now.
  const todayIsPartial = todayRow && !todayRow.is_holiday && u.resultStatus(todayRow) !== 'complete';

  if (todayIsPartial) {
    return {
      isLive: true,
      display: u.fmtResult(todayRow),
      note: todayRow.close_panel && todayRow.close_panel.length === 3
        ? 'Waiting for the 2nd jodi digit'
        : 'Session in progress — close panel and 2nd jodi digit pending',
      refreshPath
    };
  }

  // No row today, but the most recent entry is still unfinished (the result was
  // never completed on its own day). Show it as live rather than presenting a
  // partial "235-0?-???" next to a date, which reads as a finished result.
  if (latestRow && !latestRow.is_holiday && u.resultStatus(latestRow) !== 'complete') {
    return {
      isLive: true,
      display: u.fmtResult(latestRow),
      note: 'Awaiting close panel and 2nd jodi digit (' + u.fmtShort(latestRow.result_date) + ')',
      refreshPath
    };
  }

  const row = latestRow || todayRow;
  if (!row || row.is_holiday) return null;

  return {
    isLive: false,
    display: u.fmtResult(row),
    note: 'Latest result · ' + u.fmtShort(row.result_date),
    refreshPath
  };
}

router.get('/panel/:slug', async (req, res, next) => {
 try {
  const site = res.locals.site;
  const market = await db.prepare(Q.marketBySlug).get(req.params.slug);
  if (!market) return res.status(404).render('404', { title: 'Market not found' });

  const path = `/panel/${market.slug}`;
  const today = u.todayIST();

  // The full result history only changes when somebody saves or deletes a row,
  // which clears this cache. A short TTL covers edits made straight in the
  // database. Caching the rows (not the HTML) keeps canonical URLs per-request.
  const dataKey = `panel:${market.id}:${today}`;
  let data = cache.get(dataKey);
  if (!data) {
    const results = await db.prepare(Q.allResults).all(market.id);
    const range = await db.prepare(Q.marketRange).get(market.id);
    const todayRow = await db.prepare(Q.todayResult).get(market.id, today);
    const latestRow = await db.prepare(Q.latestResult).get(market.id);
    const weeks = u.buildWeeks(results).map((week) => ({
      ...week,
      days: week.days.map((d) => (d ? { ...d, jodiRed: jodiRed(d) } : null))
    }));
    data = {
      weeks,
      range,
      stamp: u.toIso(results.length ? results[results.length - 1].updated_at : undefined),
      liveStrip: buildLiveStrip(market, todayRow, latestRow, path)
    };
    cache.set(dataKey, data, 120 * 1000);
  }
  const { weeks, range, stamp, liveStrip } = data;

  setSeo(req, res, site, {
    path,
    fullTitle: `${market.name} Panel Chart — Open, Jodi & Close`,
    pageTitle: `${market.name} Panel Chart — Open Panna, Jodi & Close Panna`,
    siteDescription: `${site.site_name} panel chart record.`,
    description: `Complete ${market.name} panel chart: the open panna, jodi and close panna for every day from ${u.fmtShort(range.first_date || u.fmtShort(today))} to ${u.fmtShort(range.last_date || u.fmtShort(today))}, arranged in weekly Monday-to-Saturday rows. ${range.total} results recorded.`,
    dateModified: stamp,
    breadcrumb: [
      { name: 'Home', url: seo.absoluteUrl(req, site, '/') },
      { name: `${market.name} Panel Chart`, url: seo.absoluteUrl(req, site, path) }
    ],
    dataset: {
      name: `${market.name} panel chart record`,
      description: `Weekly panel chart for ${market.name} with open panna, jodi and close panna for every recorded day.`,
      temporalCoverage: range.first_date && range.last_date ? `${range.first_date}/${range.last_date}` : undefined,
      keywords: [`${market.name} panel chart`, `${market.name} result`, 'satta matka panel chart'],
      dateModified: stamp
    }
  });

  res.render('panel', {
    title: `${market.name} Panel Chart`,
    market,
    weeks,
    range,
    liveStrip,
    fmtShort: u.fmtShort
  });
 } catch (err) { next(err); }
});

router.get('/jodi/:slug', async (req, res, next) => {
 try {
  const site = res.locals.site;
  const market = await db.prepare(Q.marketBySlug).get(req.params.slug);
  if (!market) return res.status(404).render('404', { title: 'Market not found' });

  const path = `/jodi/${market.slug}`;
  const today = u.todayIST();

  // Same caching approach as the panel chart: rows, not HTML.
  const dataKey = `jodi:${market.id}:${today}`;
  let data = cache.get(dataKey);
  if (!data) {
    const results = await db.prepare(Q.allResults).all(market.id);
    const range = await db.prepare(Q.marketRange).get(market.id);
    const todayRowJ = await db.prepare(Q.todayResult).get(market.id, today);
    const latestRowJ = await db.prepare(Q.latestResult).get(market.id);
    const weeks = u.buildWeeks(results, 6).map((week) => ({
      ...week,
      days: week.days.map((d) => (d ? { ...d, jodiRed: jodiRed(d) } : null))
    }));
    data = {
      weeks,
      range,
      stamp: u.toIso(results.length ? results[results.length - 1].updated_at : undefined),
      liveStrip: buildLiveStrip(market, todayRowJ, latestRowJ, path)
    };
    cache.set(dataKey, data, 120 * 1000);
  }
  const { weeks, range, stamp, liveStrip } = data;

  setSeo(req, res, site, {
    path,
    fullTitle: `${market.name} Jodi Chart — Daily Jodi Record`,
    pageTitle: `${market.name} Jodi Chart — Daily Jodi Record`,
    siteDescription: `${site.site_name} jodi chart record.`,
    description: `Complete ${market.name} jodi chart: the two-digit jodi for every day from ${u.fmtShort(range.first_date || today)} to ${u.fmtShort(range.last_date || today)}, arranged in weekly Monday-to-Saturday rows. ${range.total} results recorded.`,
    dateModified: stamp,
    breadcrumb: [
      { name: 'Home', url: seo.absoluteUrl(req, site, '/') },
      { name: `${market.name} Jodi Chart`, url: seo.absoluteUrl(req, site, path) }
    ],
    dataset: {
      name: `${market.name} jodi chart record`,
      description: `Weekly jodi chart for ${market.name} with the daily two-digit jodi for every recorded day.`,
      temporalCoverage: range.first_date && range.last_date ? `${range.first_date}/${range.last_date}` : undefined,
      keywords: [`${market.name} jodi chart`, `${market.name} jodi`, 'satta matka jodi chart'],
      dateModified: stamp
    }
  });

  res.render('jodi', {
    title: `${market.name} Jodi Chart`,
    market,
    weeks,
    range,
    liveStrip,
    fmtShort: u.fmtShort
  });
 } catch (err) { next(err); }
});

const PAGES = {
  'privacy-policy': {
    template: 'privacy-policy',
    title: 'Privacy Policy',
    pageTitle: 'Privacy Policy',
    description: 'How this website handles visitor information, cookies, server logs and your privacy rights. The public site sets no advertising or tracking cookies.'
  },
  'terms-and-conditions': {
    template: 'terms',
    title: 'Terms & Conditions',
    pageTitle: 'Terms & Conditions',
    description: 'The terms for using this informational Matka chart website: no betting services, accuracy, acceptable use, intellectual property and liability.'
  },
  'about': {
    template: 'about',
    title: 'About Us',
    pageTitle: 'About Us — Who Publishes These Charts',
    description: 'What this website publishes: daily panel charts, jodi charts and live results, hand-checked and updated every day.'
  },
  'contact': {
    template: 'contact',
    title: 'Contact Us',
    pageTitle: 'Contact Us — Report a Wrong Result',
    description: 'Contact details and WhatsApp channel, plus how to report a wrong or missing result so it can be corrected the same day.'
  }
};

Object.entries(PAGES).forEach(([slug, conf]) => {
  router.get('/' + slug, async (req, res, next) => {
   try {
    const site = res.locals.site;
    setSeo(req, res, site, {
      path: '/' + slug,
      title: conf.title,
      pageTitle: conf.pageTitle,
      siteDescription: `${site.site_name} information page.`,
      description: conf.description,
      breadcrumb: [
        { name: 'Home', url: seo.absoluteUrl(req, site, '/') },
        { name: conf.title, url: seo.absoluteUrl(req, site, '/' + slug) }
      ]
    });
    res.render('page', { title: conf.title, page: conf.template });
   } catch (err) { next(err); }
  });
});

module.exports = router;
