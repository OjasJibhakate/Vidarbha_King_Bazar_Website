/**
 * Tells IndexNow (Bing, Yandex, Seznam, Naver) that a page changed, so it gets
 * recrawled within minutes instead of waiting for the next scheduled visit.
 *
 * Called after a successful admin write. Reuses the public URL list rather than
 * tracking exactly which page changed, because every chart and the home page show
 * the same underlying results.
 */
const indexnow = require('./indexnow');

let pending = null;
let inflight = false;

// The whole public surface is small, so submitting all of it is simpler and
// safer than trying to work out which pages a given edit touched.
const PATHS = ['/', '/panel/', '/jodi/'];

function urlsFor(markets) {
  const base = `https://${indexnow.HOST}`;
  const urls = [`${base}/`];
  for (const m of markets || []) {
    urls.push(`${base}/panel/${m.slug}`, `${base}/jodi/${m.slug}`);
  }
  return urls;
}

/**
 * Queue a submission. Rapid consecutive edits collapse into one request so a
 * bulk import does not hammer the endpoint.
 */
function schedule(db, log = console.log) {
  if (pending) return;

  pending = setTimeout(async () => {
    pending = null;
    if (inflight) return;
    inflight = true;
    try {
      const markets = await db.prepare('SELECT slug FROM markets WHERE active = 1').all();
      await indexnow.submit(urlsFor(markets), log);
    } catch (err) {
      log(`IndexNow: submission skipped (${err.message})`);
    } finally {
      inflight = false;
    }
  }, 5000);

  // Do not hold the Node process open just for a ping.
  if (pending.unref) pending.unref();
}

module.exports = { schedule, urlsFor, PATHS };
