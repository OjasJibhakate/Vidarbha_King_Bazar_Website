function trimUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function absoluteUrl(req, site, pathname) {
  const configured = trimUrl(site && site.site_url);
  const origin = configured || `${req.protocol || 'https'}://${req.get('host')}`;
  if (!pathname || pathname === '/') return origin + '/';
  return origin + (pathname.startsWith('/') ? pathname : '/' + pathname);
}

function siteName(site) {
  return (site && site.site_name) || 'Matka Result';
}

function organizationSchema(ctx) {
  const schema = {
    '@type': 'Organization',
    '@id': ctx.baseUrl + '/#organization',
    name: ctx.siteName,
    url: ctx.baseUrl + '/',
    description: ctx.description,
    knowsAbout: [
      'Satta Matka panel chart',
      'Satta Matka jodi chart',
      'matka result',
      'daily matka chart record'
    ]
  };
  if (ctx.logoUrl) {
    schema.logo = { '@type': 'ImageObject', url: ctx.logoUrl };
  }
  if (ctx.whatsapp) schema.sameAs = [ctx.whatsapp];
  return schema;
}

function websiteSchema(ctx) {
  return {
    '@type': 'WebSite',
    '@id': ctx.baseUrl + '/#website',
    url: ctx.baseUrl + '/',
    name: ctx.siteName,
    description: ctx.description,
    publisher: { '@id': ctx.baseUrl + '/#organization' },
    inLanguage: 'en-IN'
  };
}

function webPageSchema(ctx) {
  const schema = {
    '@type': 'WebPage',
    '@id': ctx.canonical + '#webpage',
    url: ctx.canonical,
    name: ctx.pageTitle,
    description: ctx.description,
    isPartOf: { '@id': ctx.baseUrl + '/#website' },
    about: { '@id': ctx.baseUrl + '/#organization' },
    inLanguage: 'en-IN'
  };
  if (ctx.dateModified) schema.dateModified = ctx.dateModified;
  return schema;
}

function breadcrumbSchema(ctx, trail) {
  return {
    '@type': 'BreadcrumbList',
    '@id': ctx.canonical + '#breadcrumb',
    itemListElement: trail.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url
    }))
  };
}

function datasetSchema(ctx, opts) {
  const schema = {
    '@type': 'Dataset',
    '@id': ctx.canonical + '#dataset',
    name: opts.name,
    description: opts.description,
    url: ctx.canonical,
    creator: { '@id': ctx.baseUrl + '/#organization' },
    isAccessibleForFree: true,
    license: ctx.baseUrl + '/terms-and-conditions',
    temporalCoverage: opts.temporalCoverage,
    variableMeasured: opts.variables || ['open panel', 'jodi', 'close panel', 'result date'],
    keywords: opts.keywords || []
  };
  if (opts.dateModified) schema.dateModified = opts.dateModified;
  return schema;
}

function faqSchema(items) {
  return {
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a }
    }))
  };
}

// Announces the published results themselves, which is what a search engine
// needs in order to surface the actual numbers in a rich result.
function itemListSchema(ctx, items) {
  return {
    '@type': 'ItemList',
    '@id': ctx.canonical + '#results',
    name: `${ctx.siteName} published results`,
    description: 'The most recent published results, newest first.',
    numberOfItems: items.length,
    itemListOrder: 'https://schema.org/ItemListOrderDescending',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: {
        '@type': 'CreativeWork',
        name: item.name,
        description: item.description,
        datePublished: item.date,
        ...(item.url ? { url: item.url } : {})
      }
    }))
  };
}

function graph(nodes) {
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': nodes.filter(Boolean) }, null, 2)
    .replace(/</g, '\\u003c');
}

module.exports = {
  absoluteUrl,
  siteName,
  organizationSchema,
  websiteSchema,
  webPageSchema,
  breadcrumbSchema,
  datasetSchema,
  faqSchema,
  itemListSchema,
  graph
};
