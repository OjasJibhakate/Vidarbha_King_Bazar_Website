const fs = require('fs');
const path = require('path');
const { initDb, getDb, DB_PATH } = require('../src/db');

const BACKUP_DIR = path.join(__dirname, '..', 'data', 'backups');
const KEEP = 14;

function main() {
  const db = getDb();
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const target = path.join(BACKUP_DIR, `site-${stamp}.db`);

  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);

  const results = db.prepare('SELECT COUNT(*) AS c FROM results').get().c;
  const markets = db.prepare('SELECT COUNT(*) AS c FROM markets').get().c;
  fs.writeFileSync(
    path.join(BACKUP_DIR, `site-${stamp}.json`),
    JSON.stringify({ created: new Date().toISOString(), markets, results, source: DB_PATH }, null, 2)
  );

  const files = fs.readdirSync(BACKUP_DIR)
    .filter((f) => f.endsWith('.db'))
    .map((f) => ({ f, t: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);

  for (const old of files.slice(KEEP)) {
    fs.unlinkSync(path.join(BACKUP_DIR, old.f));
    const sidecar = path.join(BACKUP_DIR, old.f.replace(/\.db$/, '.json'));
    if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
  }

  console.log(`Backup written: ${path.basename(target)} (${markets} markets, ${results} results)`);
  console.log(`Keeping the newest ${KEEP} backups in data/backups/`);
}

initDb();
main();
