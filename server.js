const path = require('path');
const express = require('express');
const compression = require('compression');
const { initDb, getDb, getEngine } = require('./src/database');
const { attachAuth } = require('./src/auth');
const { getSettings, invalidateSettings } = require('./src/settings-store');

let app = null;
let appPromise = null;

async function createApp() {
  const db = await initDb();

  const publicRoutes = require('./src/routes/public');
  const seoRoutes = require('./src/routes/seo');
  const adminRoutes = require('./src/routes/admin');

  const instance = express();
  instance.set('view engine', 'ejs');
  instance.set('views', path.join(__dirname, 'views'));
  instance.disable('x-powered-by');
  instance.set('etag', 'strong');
  if (process.env.TRUST_PROXY === '1') instance.set('trust proxy', 1);

  const IS_PROD = String(process.env.NODE_ENV || '').trim() === 'production';

  instance.use(compression({ threshold: 512, level: 6 }));
  instance.use(express.urlencoded({ extended: false, limit: '256kb' }));

  instance.use(
    express.static(path.join(__dirname, 'public'), {
      maxAge: IS_PROD ? '7d' : 0,
      etag: true,
      lastModified: true,
      dotfiles: 'deny',
      immutable: IS_PROD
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
    res.status(500).send('Something went wrong on the server.');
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
