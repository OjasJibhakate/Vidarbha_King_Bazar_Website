const express = require('express');
const router = express.Router();
const { getDb } = require('../database');
const u = require('../util');
const seo = require('../seo');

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
  siteRange: 'SELECT MIN(result_date) AS first_date, MAX(result_date) AS last_date, COUNT(*) AS total, MAX(updated_at) AS stamp FROM results'
};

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

function setSeo(req, res, site, overrides) {
  const base = baseContext(req, site);
  const canonical = seo.absoluteUrl(req, site, overrides.path);
  const ctx = {
    baseUrl: base.baseUrl,
    siteName: base.siteName,
    logoUrl: base.logoUrl,
    canonical,
    pageTitle: overrides.pageTitle,
    description: overrides.description,
    dateModified: overrides.dateModified,
    fullTitle: overrides.title ? `${overrides.title} · ${base.siteName}` : base.siteName
  };

  const nodes = [seo.organizationSchema({ ...base, description: overrides.siteDescription }), seo.websiteSchema({ ...base, description: overrides.siteDescription }), seo.webPageSchema(ctx)];
  if (overrides.breadcrumb) nodes.push(seo.breadcrumbSchema(ctx, overrides.breadcrumb));
  if (overrides.dataset) nodes.push(seo.datasetSchema(ctx, overrides.dataset));
  if (overrides.faq) nodes.push(seo.faqSchema(overrides.faq));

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
  const allMarkets = await db.prepare(Q.activeMarkets).all();
  const markets = [];
  for (const m of allMarkets) {
    const t = (await db.prepare(Q.todayResult).get(m.id, today)) || null;
    const latest = (await db.prepare(Q.latestResult).get(m.id)) || null;
    markets.push({
      ...m,
      today: t,
      todayDisplay: u.fmtResult(t),
      todayStatus: u.resultStatus(t),
      latest,
      latestDisplay: latest ? u.fmtResult(latest) : ''
    });
  }
  const latestRows = await db.prepare(Q.latestRows).all();
  const range = await db.prepare(Q.siteRange).get();

  const lead = latestRows.length
    ? `Latest ${site.site_name} result: ${latestRows[0].open_panel}-${latestRows[0].jodi}-${latestRows[0].close_panel} for ${u.fmtShort(latestRows[0].result_date)}.`
    : `Today's ${site.site_name} result is awaited.`;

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

  setSeo(req, res, site, {
    path: '/',
    title: 'Satta Matka Result Today — Panel & Jodi Chart',
    pageTitle: `${site.site_name} — Satta Matka Panel Chart & Jodi Chart Record`,
    siteDescription: `${site.site_name} publishes the daily Satta Matka panel chart and jodi chart record, with today's open-jodi-close result updated live.`,
    description: `${lead} Full panel chart and jodi chart history since ${u.fmtShort(range.first_date || today)}, updated every day. Check any past date instantly.`,
    dateModified: u.toIso(range.stamp),
    keywords: site.seo_keywords,
    faq,
    dataset: {
      name: `${site.site_name} daily result record`,
      description: `Daily open panel, jodi and close panel results for ${site.site_name} markets.`,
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

router.get('/panel/:slug', async (req, res, next) => {
 try {
  const site = res.locals.site;
  const market = await db.prepare(Q.marketBySlug).get(req.params.slug);
  if (!market) return res.status(404).render('404', { title: 'Market not found' });

  const results = await db.prepare(Q.allResults).all(market.id);
  const weeks = u.buildWeeks(results).map((week) => ({
    ...week,
    days: week.days.map((d) => (d ? { ...d, jodiRed: jodiRed(d) } : null))
  }));
  const range = await db.prepare(Q.marketRange).get(market.id);
  const path = `/panel/${market.slug}`;

  setSeo(req, res, site, {
    path,
    title: `${market.name} Panel Chart`,
    pageTitle: `${market.name} Panel Chart — Open Panna, Jodi & Close Panna`,
    siteDescription: `${site.site_name} panel chart record.`,
    description: `Complete ${market.name} panel chart: the open panna, jodi and close panna for every day from ${u.fmtShort(range.first_date || u.todayIST())} to ${u.fmtShort(range.last_date || u.todayIST())}, arranged in weekly Monday-to-Saturday rows. ${range.total} results recorded.`,
    dateModified: u.toIso(results.length ? results[results.length - 1].updated_at : undefined),
    breadcrumb: [
      { name: 'Home', url: seo.absoluteUrl(req, site, '/') },
      { name: `${market.name} Panel Chart`, url: seo.absoluteUrl(req, site, path) }
    ],
    dataset: {
      name: `${market.name} panel chart record`,
      description: `Weekly panel chart for ${market.name} with open panna, jodi and close panna for every recorded day.`,
      temporalCoverage: range.first_date && range.last_date ? `${range.first_date}/${range.last_date}` : undefined,
      keywords: [`${market.name} panel chart`, `${market.name} result`, 'satta matka panel chart'],
      dateModified: u.toIso(results.length ? results[results.length - 1].updated_at : undefined)
    }
  });

  res.render('panel', {
    title: `${market.name} Panel Chart`,
    market,
    weeks,
    range,
    fmtShort: u.fmtShort
  });
 } catch (err) { next(err); }
});

router.get('/jodi/:slug', async (req, res, next) => {
 try {
  const site = res.locals.site;
  const market = await db.prepare(Q.marketBySlug).get(req.params.slug);
  if (!market) return res.status(404).render('404', { title: 'Market not found' });

  const results = await db.prepare(Q.allResults).all(market.id);
  const weeks = u.buildWeeks(results, 6).map((week) => ({
    ...week,
    days: week.days.map((d) => (d ? { ...d, jodiRed: jodiRed(d) } : null))
  }));
  const range = await db.prepare(Q.marketRange).get(market.id);
  const path = `/jodi/${market.slug}`;

  setSeo(req, res, site, {
    path,
    title: `${market.name} Jodi Chart`,
    pageTitle: `${market.name} Jodi Chart — Daily Jodi Record`,
    siteDescription: `${site.site_name} jodi chart record.`,
    description: `Complete ${market.name} jodi chart: the two-digit jodi for every day from ${u.fmtShort(range.first_date || u.todayIST())} to ${u.fmtShort(range.last_date || u.todayIST())}, arranged in weekly Monday-to-Saturday rows. ${range.total} results recorded.`,
    dateModified: u.toIso(results.length ? results[results.length - 1].updated_at : undefined),
    breadcrumb: [
      { name: 'Home', url: seo.absoluteUrl(req, site, '/') },
      { name: `${market.name} Jodi Chart`, url: seo.absoluteUrl(req, site, path) }
    ],
    dataset: {
      name: `${market.name} jodi chart record`,
      description: `Weekly jodi chart for ${market.name} with the daily two-digit jodi for every recorded day.`,
      temporalCoverage: range.first_date && range.last_date ? `${range.first_date}/${range.last_date}` : undefined,
      keywords: [`${market.name} jodi chart`, `${market.name} jodi`, 'satta matka jodi chart'],
      dateModified: u.toIso(results.length ? results[results.length - 1].updated_at : undefined)
    }
  });

  res.render('jodi', {
    title: `${market.name} Jodi Chart`,
    market,
    weeks,
    range,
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
