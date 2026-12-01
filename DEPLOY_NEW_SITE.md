# Deploying to a new Netlify site

Use this when the current Netlify account runs out of deploy credits.

The repo is ready — `main` is at the commit containing every fix. Nothing needs
editing; you only create a site and fill in environment variables.

---

## 1. Create the site

[app.netlify.com](https://app.netlify.com) → **Add new site** →
**Import an existing project** → **GitHub** → `OjasJibhakate/Vidarbha_King_Bazar_Website`

Leave the build settings alone; `netlify.toml` supplies them:

| Setting | Value |
|---|---|
| Branch | `main` |
| Build command | `npm ci --omit=dev && node scripts/embed_views.js` |
| Publish directory | `public` |
| Functions directory | `netlify/functions` |

## 2. Environment variables — set ALL of these BEFORE the first deploy

| Key | Value | Mark secret |
|---|---|---|
| `DATABASE_URL` | Supabase **Transaction pooler** URI (port 6543) | yes |
| `RL_URL` | Upstash REST URL | yes |
| `RL_TOKEN` | Upstash REST token | yes |
| `NODE_ENV` | `production` | no |
| `TRUST_PROXY` | `1` | no |

Notes:

- The rate-limit variables are **`RL_URL` and `RL_TOKEN`** in the current code.
  Older names will be ignored and login rate limiting falls back to per-instance
  memory (the site still works, but the counter resets between cold starts).
- `DATABASE_URL` must be the *transaction pooler* string, not the direct
  connection, and the password must be pasted exactly as Supabase shows it.
- Do not set `SUPER_ADMIN_*`. The database already has a super admin, and a
  non-secret value there caused the build to fail secrets scanning before.
- Optional: `SHOW_ERROR_DETAIL=1` makes a 500 print the real error instead of
  the generic message. Useful while setting up; remove it afterwards.

## 3. Deploy

Click **Deploy site**. First build takes about two minutes.

## 4. Point the domain at the new site

1. New site → **Domain management** → **Add a domain** → `vidarbhakingbazar.com`
2. Netlify shows the records it expects. The Hostinger DNS already has:
   - `CNAME www` → `vidarbhakingbazar.netlify.app`
   - `A @` → `75.2.60.5`
3. If the new site's subdomain differs, update the `www` CNAME in Hostinger to
   the new `*.netlify.app` name. The `A @` value stays the same.
4. Back in Netlify → **HTTPS** → **Verify DNS configuration** →
   **Provision certificate**. The certificate reissues in a few minutes.
5. **Delete the domain from the old Netlify site** first, otherwise Netlify will
   refuse to add it to the new one.

## 5. Verify

Check each of these on the live domain:

| URL | Expected |
|---|---|
| `/` | Home page, 15 yellow rows, latest result 149-44-239 |
| `/panel/vidarbha-king-bazar` | Full chart, "630 results recorded" |
| `/jodi/vidarbha-king-bazar` | Jodi chart |
| `/admin/login` | Login form |
| `/admin` after login | Dashboard with market cards |
| `/admin/results` | Results table — **this is the page the fix addresses** |
| `/sitemap.xml` | XML with `https://vidarbhakingbazar.com` URLs |

Log in with the existing super admin to confirm the new site reads the same
Supabase data — results, markets and admin accounts all live in the database,
so they carry over automatically.

## 6. After the domain moves

Go to **Admin → Settings → Live website address** and confirm it reads
`https://vidarbhakingbazar.com`. This drives canonical tags, the sitemap and the
structured data.

---

## Long term: stop relying on a free Netlify account

Free deploy credits will run out again. For a paid client project the options
are:

| Host | Cost | Notes |
|---|---|---|
| Netlify Pro | $19/mo | Same setup, no build limit |
| Cloudflare Pages | free | 500 builds/month, unlimited bandwidth. Needs a Workers-compatible adapter — the current `serverless-http` entry does not run on Workers as-is. |
| Vercel Pro | $20/mo | Hobby plan forbids commercial use |
| VPS (Hostinger) | ~₹500/mo | Full control, run `node server.js` behind nginx |

Whichever is chosen, billing must belong to an account that will not be paused
mid-month, because a frozen deploy pipeline is indistinguishable from a broken
site when the client is watching.
