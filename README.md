# Vidarbha King Bazar — Matka Panel & Jodi Chart Site

A complete matka result website with a public site and an owner admin panel:

- **Home page** — royal gold header, welcome strip with the Mahadev photo, market tile, 15 latest results styled exactly like the market strip (newest date first), plus the keywords box and disclaimer block at the bottom
- **Extra pages** — About Us, Contact Us, Privacy Policy and Terms & Conditions, all linked in the footer
- **Panel chart** — full history on one page, oldest week on top and latest at the bottom, week rows (Mon–Sat) with stacked panna digits and jodis mixed between bold red and black (like the classic charts), holiday support
- **Jodi chart** — full history on one page, weekly Mon–Sun grid with a stable random mix of red and black jodis (oldest week first)
- **Admin panel** — daily result entry, results manager, markets manager, CSV bulk import, welcome photo upload, site settings, password management, and super-admin account management

Stack: Node.js + Express + EJS. **Runs on SQLite locally and Postgres in production** from one codebase — the engine is chosen automatically from `DATABASE_URL`.

**Hosting:** see [DEPLOY.md](./DEPLOY.md) for the free Supabase + Netlify setup, including the SQL migration file and the Upstash rate-limiter needed on serverless.

**Security:** see [SECURITY.md](./SECURITY.md) for the full audit — 27 automated attack tests pass on Postgres and 31 on SQLite (SQL injection, XSS, CSRF, session forgery, brute force, file exposure, body-size DoS).

**Backups:** `npm run backup` snapshots the SQLite database into `data/backups/` (keeps the newest 14). On Supabase, use their built-in daily backups instead.

**Performance** (measured, production mode):

| Page | Raw HTML | Over the wire (Brotli) |
| --- | --- | --- |
| Home | 16.7 KB | **3.3 KB** |
| Panel chart (630 results) | 200 KB | **11.4 KB** |
| Jodi chart | 71 KB | **5.0 KB** |
| CSS + JS total | 21 KB | **5.2 KB** |

TTFB 7 ms, FCP/LCP 92 ms on home, 216 ms on the panel chart, **CLS 0**. No external fonts, no CDN calls, no tracking, no JS framework.

## Run it

Requires Node.js 22.13 or newer.

```bash
npm install
npm start
```

Then open:

- Site: http://localhost:3000
- Admin: http://localhost:3000/admin

If port 3000 is busy, run `set PORT=3100` (Windows) / `PORT=3100 npm start` (Mac/Linux) and use that port.

Default login: **admin / admin123** — the panel forces you to set a new password on first login.

## Admin accounts

There are two roles:

- **Super Admin** — the master account (ID provided separately to the owner). It can do everything, plus open **Admins** in the admin sidebar to create, edit or delete other admin accounts (including resetting their passwords). Only the super admin sees this page.
- **Normal Admin** — the regular account. It can update results, markets, settings and its own password, but cannot see or touch the super admin account.

The super admin cannot delete the account it is logged in with, and cannot remove its own super access.

## Current data

The site is already loaded with the client's 2-year record from the two PDFs:

- Market: **VIDARBHA KING BAZAR**
- Range: **02-12-2024 → 30-11-2026**
- 630 daily entries (panel PDF = source of truth, jodi PDF cross-checked with 0 mismatches)

The extracted PDF text lives in `data/panel_text.txt` and `data/jodi_text.txt`, and the importer is `scripts/import_pdf.js`:

```bash
node scripts/import_pdf.js
```

It is safe to re-run — existing market + date entries are updated, holidays are preserved.

## Daily update (for the owner)

The dashboard shows one card per market with **today's date already filled in**, plus a two-step guide at the top.

**Step 1 — around 11:30 PM, enter the panels**

Type the **open panel** (3 digits) and the **close panel** (3 digits). Leave **Jodi empty**. Save.
The site instantly shows `149-??-239` with a pulsing *"Result coming soon — jodi will be revealed shortly"*. The card turns **Waiting for jodi**.

**Step 2 — at 12 AM, enter the jodi**

Come back to the same card and type the **jodi** (2 digits). Save. The full result `149-44-239` is revealed on the site immediately and the card turns **Revealed**.

**Auto jodi** — tick this to calculate the jodi from the panel digit sums instead of typing it. For `149` and `239`: 1+4+9 = 14 → **4**, 2+3+9 = 14 → **4**, so the jodi is **44**. This is how a real jodi derives from the panels, so it is a useful cross-check.

**Other states**

- If a market is closed that day, tick **Closed** — it shows a holiday marker in the chart.
- Entering the same market + date again always overwrites, so mistakes are easy to fix.
- You can save just the open panel early and add the close panel later; the site shows what is known so far (`149-??-???`).

The bottom 15 yellow rows on the home page only ever list **completed** results, newest first, so a half-entered result never leaks there.

## How the numbers relate (important)

- **Open panel** — 3 digits announced when the market opens, e.g. `149`.
- **Close panel** — 3 digits announced when the result is declared, e.g. `239`.
- **Jodi** — 2 digits formed from the digit sums of both panels: `149` → 1+4+9 = 14 → `4`; `239` → 2+3+9 = 14 → `4`; jodi = `44`.
- **Full result** is written `open-jodi-close` → `149-44-239`.

Both charts are generated from this one stored result: the panel chart prints all three parts, the jodi chart prints only the middle two digits.

## Adding a new market / game

Admin → **Markets** → **Add market**. Set the name, open/close time, and an optional **badge** (e.g. `NEW`). New markets get a `NEW` badge automatically, and the badge shows next to the market name on the site so players can spot the new game. Untick **Visible on website** to hide a market without deleting its history.

## SEO & AI discovery

The site is built to rank in Google/Bing **and** to be read and cited by AI assistants (ChatGPT, Claude, Perplexity, Gemini).

**Per-page metadata** — every page has a unique title, meta description, canonical URL, Open Graph + Twitter cards and `hreflang` tags.

**Structured data (JSON-LD)** — a connected `@graph` with `Organization`, `WebSite`, `WebPage`, `BreadcrumbList`, `Dataset` and `FAQPage`, linked by `@id` so search engines and LLMs see one consistent entity. The FAQ on the home page is both visible text and marked up as FAQ schema (Google requires both).

**Machine-readable files**

| File | Purpose |
| --- | --- |
| `/robots.txt` | Allows all search engines and explicitly welcomes AI crawlers (GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, Google-Extended, Applebot, Bingbot, CCBot…). Blocks `/admin`. |
| `/sitemap.xml` | Every public URL with `lastmod`, `changefreq`, `priority`. Regenerated live from the database. |
| `/sitemap-index.xml` | Sitemap index for Search Console / Bing. |
| `/llms.txt` | Markdown summary for AI agents: what the numbers mean, the 10 most recent results, and a link list of every chart page. |

**Content for extraction** — charts are server-rendered HTML (no JavaScript needed), and each chart page ends with a written summary of what the table contains, so AI systems can cite facts instead of guessing.

**Set your domain** — Admin → **Settings** → *Live website address* (e.g. `https://vidarbhakingbazar.in`). This makes canonical links, sitemap and structured data point at your real domain.

### After you go live

1. Add the site to **Google Search Console** and **Bing Webmaster Tools**, then submit `/sitemap.xml`.
2. Set the *Live website address* in Admin → Settings.
3. Verify a page with Google's Rich Results Test to see the FAQ/Dataset markup.

## Welcome photo & branding

Admin → **Settings**:

- **Keywords box** — the comma-separated keyword block at the bottom of the home page (helps Google index the site). Edit or replace the text anytime.
- **Disclaimer text** — the `:- DISCLAIMER :-` block at the bottom of the home page. Fully editable.
- **Welcome bar text** — the line next to the small photo on the home page
- **Welcome photo** — the Mahadev photo is already installed at `public/img/mahadev.jpg`. Upload a new one (PNG/JPG, max 600 KB) to replace it, or tick remove to fall back to the default artwork.
- Website name, top banner tagline, WhatsApp link and password are on the same page.

## Loading old chart history (CSV import)

Admin → **Import CSV**. One line per result:

```
market,date,open,jodi,close
GOLDAN MORNING,26-11-2026,128,53,127
TAJ NIGHT,26-11-2026,340,78,459
TAJ NIGHT,25-11-2026,*,*,*
```

- Date formats: `2026-11-26` or `26-11-2026`.
- `*,*,*` marks a holiday.
- Unknown market names are created automatically (edit their timings later in Markets).
- Re-importing the same market + date updates the entry — safe to re-run.

## Notes

- All times are IST (`Asia/Kolkata`).
- Panel chart shows Monday–Saturday; the jodi chart shows Monday–Sunday (any Sunday results entered in admin appear there).
- Charts show the complete history on a single page — oldest week at the top, latest week at the bottom.
- Fully responsive: charts scale down to fit a phone screen (360px and up) instead of forcing sideways scrolling, and the admin dashboard is touch-friendly.
- Public pages: `/`, `/panel/<market>`, `/jodi/<market>`, `/about`, `/contact`, `/privacy-policy`, `/terms-and-conditions`. A floating **HOME** button appears on every page except the home page itself, alongside REFRESH.
- Demo data is only seeded when you explicitly run `SEED_DEMO=1 npm start` on an empty database — normal installs start with just the real data.
- Backup = copy the `data/site.db` file.
- For HTTPS deployments set `TRUST_PROXY=1` so secure cookies work behind a reverse proxy, and use `PORT` to change the port.
