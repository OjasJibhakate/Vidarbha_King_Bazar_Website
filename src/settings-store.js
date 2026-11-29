let cache = null;

async function getSettings(db) {
  if (cache) return cache;
  const rows = await db.prepare('SELECT key, value FROM settings').all();
  const out = {};
  for (const row of rows) out[row.key] = row.value;
  cache = out;
  return cache;
}

function invalidateSettings() {
  cache = null;
}

module.exports = { getSettings, invalidateSettings };
