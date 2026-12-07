const path = require('path');
const fs = require('fs');
const os = require('os');
const express = require('express');
const compression = require('compression');
const { initDb, getDb, getEngine } = require('./src/database');
const { attachAuth } = require('./src/auth');
const { getSettings, invalidateSettings } = require('./src/settings-store');
const whatsapp = require('./src/whatsapp');

let app = null;
let appPromise = null;

async function createApp() {
  const db = await initDb();

  const publicRoutes = require('./src/routes/public');
  const seoRoutes = require('./src/routes/seo');
  const adminRoutes = require('./src/routes/admin');

  const instance = express();

  // Express resolves a view engine with a dynamic require(engineName), which a
  // bundler cannot follow -- esbuild leaves it out, so rendering fails at runtime
  // on a serverless host with "Cannot find module 'ejs'". Registering the engine
  // function directly makes the dependency a normal, bundleable import.
  instance.engine('ejs', require('ejs').__express);
  instance.set('view engine', 'ejs');

  // Templates are embedded into the bundle by scripts/embed_views.js and written
  // to a temp directory at cold start. Rendering therefore never depends on where
  // a serverless host happens to place the views/ folder next to the bundle.
  let viewsDir;
  try {
    const embedded = require('./src/views-embedded');
    viewsDir = path.join(os.tmpdir(), 'vkb-views-' + process.pid);
    for (const [rel, content] of Object.entries(embedded)) {
      const target = path.join(viewsDir, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content, 'utf8');
    }
    console.log('[views] materialised', Object.keys(embedded).length, 'templates at', viewsDir);
  } catch (err) {
    // Fall back to the on-disk folder for plain local runs.
    const candidates = [
      path.join(__dirname, 'views'),
      path.join(__dirname, '..', 'views'),
      path.join(process.cwd(), 'views')
    ];
    viewsDir = candidates.find((p) => {
      try {
        return fs.existsSync(path.join(p, 'home.ejs'));
      } catch {
        return false;
      }
    }) || candidates[0];
    console.log('[views] embedded templates unavailable (' + err.message + '), using', viewsDir);
  }
  instance.set('views', viewsDir);

  instance.disable('x-powered-by');
  instance.set('etag', 'strong');
  if (process.env.TRUST_PROXY === '1') instance.set('trust proxy', 1);

  const IS_PROD = String(process.env.NODE_ENV || '').trim() === 'production';

  // Compression is skipped when running inside a serverless function: the host
  // already compresses at its edge (Netlify emits Content-Encoding: br), and
  // compressing here produced a corrupt body because serverless-http returns the
  // response as text (binary: false), mangling the compressed bytes. Browsers
  // that accept gzip or br received 0 bytes and rendered nothing.
  if (process.env.RUN_AS_FUNCTION !== '1') {
    instance.use(compression({ threshold: 512, level: 6 }));
  }
  instance.use(express.urlencoded({ extended: false, limit: '256kb' }));

  // HTML and CSS change with every deploy, so they must revalidate rather than
  // being cached for days. `immutable` was actively harmful here: returning
  // visitors kept a stale stylesheet for a week after a design change. Images
  // carry no such risk and stay long-lived.
  instance.use(
    express.static(path.join(__dirname, 'public'), {
      maxAge: IS_PROD ? '1h' : 0,
      etag: true,
      lastModified: true,
      dotfiles: 'deny',
      setHeaders(res, filePath) {
        if (/\.(css|js)$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache');
        } else if (/\.(jpg|jpeg|png|gif|svg|webp|ico|woff2?)$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=604800');
        }
      }
    })
  );

  instance.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    // Belt and braces: the admin area carries a noindex meta tag, but a crawler
    // that only reads headers would still index the login page without this.
    if (req.path.startsWith('/admin')) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    }
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests"
    );
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  instance.use(async (req, res, next) => {
    try {
      res.locals.site = await getSettings(db);
      res.locals.currentPath = req.originalUrl;
      res.locals.currentYear = new Date().getFullYear();
      res.locals.whatsappTargets = whatsapp.whatsappTargets(res.locals.site);
      next();
    } catch (err) {
      next(err);
    }
  });

  instance.use(attachAuth(db));
  instance.use('/', seoRoutes);
  instance.use('/', publicRoutes);
  instance.use('/admin', adminRoutes);

  instance.use((req, res) => {
    res.status(404).render('404', { title: 'Page not found' });
  });

  instance.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error(err);
    if (res.headersSent) return next(err);
    if (status === 413) return res.status(413).send('Request too large.');
    if (status >= 400 && status < 500) return res.status(status).send('Bad request.');
    // DIAGNOSTIC: expose the real error so a serverless 500 is debuggable.
    // Safe to show the message only; no stack trace or internals.
    const detail = process.env.SHOW_ERROR_DETAIL === '1'
      ? 'Something went wrong on the server.\n\n' + (err && err.message ? err.message : String(err))
      : 'Something went wrong on the server.';
    res.status(500).type('text/plain').send(detail);
  });

  instance.locals.invalidateSettings = invalidateSettings;
  return instance;
}

async function getApp() {
  if (app) return app;
  if (!appPromise) {
    appPromise = createApp().then((a) => {
      app = a;
      return a;
    });
  }
  return appPromise;
}

module.exports = { getApp, createApp };

if (require.main === module) {
  getApp().then((instance) => {
    const port = Number(process.env.PORT) || 3000;
    const server = instance.listen(port, () => {
      console.log(`Site running on port ${port} (database: ${getEngine()})`);
    });
    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        console.error(`Port ${port} is already in use. Try PORT=3001 npm start`);
        process.exit(1);
      }
      throw err;
    });
    const shutdown = () => server.close(() => process.exit(0));
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  }).catch((err) => {
    console.error('Failed to start:', err);
    process.exit(1);
  });
}
