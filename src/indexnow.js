/**
 * IndexNow
 *
 * A published key file at /<key>.txt proves to Bing (and Yandex, Seznam, Naver)
 * that whoever is pinging them actually controls this domain. Once the key is
 * served, submitting URLs makes them queued for crawling within minutes instead
 * of waiting for the next scheduled crawl.
 *
 * The key is public by design — it is served openly at its own URL.
 */
const KEY = process.env.INDEXNOW_KEY || 'a7f3c9e2b14d8560fe2c7a9b3d5e8f01';

const HOST = 'vidarbhakingbazar.com';
const ENDPOINT = 'https://api.indexnow.org/indexnow';

// Gives the crawler something to compare against when it verifies the key.
function keyFileBody() {
  return KEY;
}

function keyFilePath() {
  return `/${KEY}.txt`;
}

// One request can carry up to 10,000 URLs.
async function submit(urls, log = console.log) {
  const payload = {
    host: HOST,
    key: KEY,
    keyLocation: `https://${HOST}${keyFilePath()}`,
    urlList: urls.slice(0, 10000)
  };

  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload)
  });

  const status = res.status;
  let message;
  if (status === 200) message = 'accepted (URLs already known or queued)';
  else if (status === 202) message = 'accepted, key validation pending';
  else if (status === 400) message = 'bad request — check the payload';
  else if (status === 403) message = 'key not valid — the key file is not reachable';
  else if (status === 422) message = 'URLs do not belong to the host, or the key does not match';
  else if (status === 429) message = 'too many requests — try again later';
  else message = 'unexpected status';

  log(`IndexNow: HTTP ${status} — ${message}`);
  if (status === 403 || status === 422) {
    log(`  verify: https://${HOST}/a-key-test-page-for-indexnow.txt`);
  }
  return { status, ok: status === 200 || status === 202, message };
}

module.exports = { KEY, HOST, keyFileBody, keyFilePath, submit };
