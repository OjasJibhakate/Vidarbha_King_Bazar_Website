const { initDb } = require('./database');
const u = require('./util');

const DEMO_MARKETS = [
  ['GOLDAN MORNING', '11:35 AM', '12:35 PM', 1, 1],
  ['MAHAKAL BAZAR', '01:20 PM', '02:50 PM', 2, 0],
  ['TAJ NIGHT', '07:30 PM', '08:30 PM', 3, 1]
];

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function seedDemo(db) {
  const count = Number((await db.prepare('SELECT COUNT(*) AS c FROM markets').get()).c);
  if (count > 0) return false;

  const rnd = mulberry32(20260101);
  const panel = () => String(Math.floor(rnd() * 1000)).padStart(3, '0');
  const today = u.todayIST();
  const firstMonday = u.addDays(u.mondayOf(today), -9 * 7);
  const now = Date.now();

  for (const [name, openTime, closeTime, order, featured] of DEMO_MARKETS) {
    const info = await db.prepare(
      'INSERT INTO markets (name, slug, open_time, close_time, sort_order, featured, active) VALUES (?, ?, ?, ?, ?, ?, 1)'
    ).run(name, u.slugify(name), openTime, closeTime, order, featured);
    const marketId = Number(info.lastInsertRowid);

    for (let day = firstMonday; day <= today; day = u.addDays(day, 1)) {
      if (u.weekdayMon0(day) === 6) continue;
      if (rnd() < 0.03) {
        await db.prepare(
          `INSERT INTO results (market_id, result_date, open_panel, jodi, close_panel, is_holiday, created_at, updated_at)
           VALUES (?, ?, '', '', '', 1, ?, ?) ON CONFLICT (market_id, result_date) DO NOTHING`
        ).run(marketId, day, now, now);
        continue;
      }
      const open = panel();
      const close = panel();
      await db.prepare(
        `INSERT INTO results (market_id, result_date, open_panel, jodi, close_panel, is_holiday, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?) ON CONFLICT (market_id, result_date) DO NOTHING`
      ).run(marketId, day, open, u.jodiFromPanels(open, close), close, now, now);
    }
  }
  return true;
}

if (require.main === module) {
  (async () => {
    const db = await initDb();
    const seeded = await seedDemo(db);
    const total = Number((await db.prepare('SELECT COUNT(*) AS c FROM results').get()).c);
    console.log(seeded ? `Demo data seeded (${total} results).` : 'Database already has markets — demo seed skipped.');
  })().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { seedDemo };
