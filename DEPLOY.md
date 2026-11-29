# Deploying on Supabase + Netlify

This is the zero-cost serverless setup. The app runs on both **SQLite** (local) and **Postgres** (Supabase) from one codebase — it picks the engine automatically from `DATABASE_URL`.

## Why this combination

| Piece | Role | Free tier |
| --- | --- | --- |
| **Supabase** | Postgres database — holds results, markets, admins | 500 MB DB, 2 projects |
| **Netlify** | Hosts the app as a serverless function + CDN | 100 GB bandwidth, 125k function calls/month |
| **Upstash Redis** | Shared login rate-limit counter (required on serverless) | 10k commands/day |

> **Vercel note:** Vercel's Hobby plan is free for *non-commercial* use only. This is a paid client project, so Netlify is used instead (its free tier permits commercial sites). If you ever move to Vercel, you need the Pro plan.

## 1. Create the Supabase project

1. Go to [supabase.com](https://supabase.com) → **New project**. Pick **South Asia (Mumbai)**.
2. **Untick "Enable Data API"** — this app connects to Postgres directly and does not use the REST API, so leaving it on only adds attack surface.
3. Remove the GitHub integration (we do not want Supabase auto-deploying schema changes).
4. Copy the database password now and keep it safe.

### Load your data — no SQL editor needed

Open **Project Settings → Database → Connection string → Transaction pooler** and copy the URI (port **6543**). Then run this on your machine:

```powershell
cd C:\Users\VICTUS\web_scrapper\vidarbhakingbazar
$env:DATABASE_URL = "postgresql://postgres.xxxx:PASSWORD@aws-0-ap-south-1.pooler.supabase.com:6543/postgres"
npm run push
```

`npm run push` creates the tables and copies every row in batches. It prints a row count at the end — it must match your local number (630).

Add `--` `--wipe` if you want to replace whatever is already there:

```powershell
npm run push -- --wipe
```

> **Why not the SQL editor?** The full dump (`npm run export-sql`) is ~52 KB, which the browser editor chokes on. The push script sends the same data over the database connection instead, so there is no size limit. `data/migrate.sql` still exists if you ever prefer to paste it manually.

> **Password gotcha:** if the password contains `#`, `@`, `?`, `/` or `%`, percent-encode it in the URI (`#` → `%23`, `@` → `%40`). A raw `#` silently truncates the string and gives a "password authentication failed" error.

Verify inside Supabase → **SQL Editor**:

```sql
select count(*) from results;
```

630 means you are done with the database.

## 2. Create the Upstash Redis (free)

1. [upstash.com](https://upstash.com) → **Create Database** → choose a region near your users, free plan.
2. Copy the **REST URL** and **REST TOKEN** from the *REST API* section.

This is not optional on serverless: in-memory counters reset with every cold start, so without it the login brute-force protection does not work.

## 3. Deploy to Netlify

1. Push this folder to GitHub (make sure `.env` and `data/` stay out — `.gitignore` already covers them).
2. Netlify → **Add new site → Import an existing project** → pick the repo.
3. Netlify reads `netlify.toml`, so build settings are already correct:
   - Build command: `npm ci --omit=dev`
   - Publish directory: `public`
   - Functions directory: `netlify/functions`
4. Add **Environment variables** (Site settings → Environment variables):

   | Key | Value |
   | --- | --- |
   | `DATABASE_URL` | your Supabase **pooler** URI |
   | `UPSTASH_REDIS_REST_URL` | from Upstash |
   | `UPSTASH_REDIS_REST_TOKEN` | from Upstash |
   | `NODE_ENV` | `production` |
   | `TRUST_PROXY` | `1` |
   | `SUPER_ADMIN_USER` | your choice (only used if the DB has no super admin) |
   | `SUPER_ADMIN_PASSWORD` | your choice |

5. Deploy. Your site is live at `https://<name>.netlify.app`.

## 4. After deploy

1. Log in at `/admin` and change all passwords.
2. Go to **Admin → Settings → Live website address** and enter your real domain. This fixes canonical URLs, the sitemap and structured data.
3. Add the domain in Netlify (**Domain management**) and set it as primary.
4. Submit `/sitemap.xml` in Google Search Console and Bing Webmaster Tools.

## Preventing Supabase free-tier pausing

Supabase pauses free projects after **7 days with too little database activity**. A live site with visitors stays awake on its own, but a brand-new or low-traffic site can pause.

Fix: add a free uptime monitor (UptimeRobot, BetterStack, or a GitHub Action cron) that hits your site once a day:

```
https://your-domain.com/panel/<market-slug>
```

Any DB-backed page counts as activity. Alternatively upgrade to Supabase Pro ($25/mo) which never pauses.

## Local development

Nothing changes — the app falls back to SQLite when `DATABASE_URL` is absent:

```bash
npm start           # SQLite, data/site.db
```

To test the Postgres path locally without a server, use the bundled WASM Postgres:

```bash
set USE_PGLITE=1
set PORT=3200
node server.js
```

## Handy scripts

| Command | What it does |
| --- | --- |
| `npm start` | Run locally on SQLite |
| `npm run export-sql` | Dump current SQLite data as Postgres SQL for Supabase |
| `npm run import` | Rebuild results from the PDF extracts |
| `npm run backup` | Snapshot the SQLite database (local only) |
| `npm run test:pg` | Run the Postgres write-path test suite (needs a running instance) |
| `npm run test:pg-security` | Run the security audit against the Postgres instance |

## Cost summary

| Item | Monthly |
| --- | --- |
| Netlify free | ₹0 |
| Supabase free | ₹0 |
| Upstash free | ₹0 |
| Domain (.in) | ~₹700/year |
| **Total** | **₹0/month + domain** |

When you outgrow the free tiers (roughly 500 MB of data or heavy traffic), the first upgrade is Supabase Pro at $25/month.
