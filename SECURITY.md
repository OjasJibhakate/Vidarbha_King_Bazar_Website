# Security Notes

This document records what protects the site, what was tested, and what you must do on the server.

## What is protected automatically

| Area | Protection |
| --- | --- |
| SQL injection | Every query uses parameter binding. No string-concatenated SQL anywhere. Tested with `OR 1=1`, `DROP TABLE`, null bytes, 500-char slugs. |
| XSS | EJS `<%= %>` escapes all output. The only raw outputs are `include` statements and the JSON-LD block, which escapes `<` as `\u003c`. Tested with a stored `<script>alert(1)</script>` market name — rendered escaped, never executed. |
| CSRF | Every POST in the admin panel requires a per-session token, compared with `crypto.timingSafeEqual`. Tested with missing and forged tokens — both 403. |
| Session forgery | 64-char random tokens stored server-side. Forged, empty and malformed cookies all rejected. |
| Password storage | scrypt with a random 16-byte salt per password. Plain passwords are never stored. |
| Brute force | 6 failed logins per IP, then locked for 10 minutes. Tested — blocked at attempt 7. |
| Login enumeration | A dummy hash is computed when the username does not exist, so response time does not reveal valid usernames. |
| Session hijack after password change | All other sessions for that account are destroyed. |
| Clickjacking | `X-Frame-Options: DENY` + `frame-ancestors 'none'`. |
| MIME sniffing | `X-Content-Type-Options: nosniff`. |
| Mixed content / downgrade | `upgrade-insecure-requests` in CSP, plus HSTS when served over HTTPS. |
| File exposure | Only `public/` is served. `/data`, `/src`, `/node_modules`, `/package.json`, `/.git` and dotfiles are denied — all tested 404. |
| DoS via large bodies | Request bodies capped at 256 KB; oversized requests get 413. |
| Stack trace leaks | Errors return a generic message; details stay in the server console only. |
| Cookies | `HttpOnly`, `SameSite=Strict`, and `Secure` automatically when the request is HTTPS. |

## Credentials are not in the source

The super-admin password is **not** hardcoded anywhere. On first start:

- If `SUPER_ADMIN_USER` and `SUPER_ADMIN_PASSWORD` are set, those are used.
- Otherwise a random password is generated once and printed to the console. Save it, then change it after logging in.

Never commit `.env`, `data/site.db` or `data/`. The `.gitignore` already excludes them.

## Recommended deployment checklist

1. Serve the site over **HTTPS only** (the cookie needs `Secure`, which switches on automatically).
2. Set `TRUST_PROXY=1` when behind a reverse proxy so HTTPS detection works.
3. Set a strong super-admin password and change the normal admin password.
4. Keep the database private — never place `data/` inside the public web root.
5. Run `npm run backup` on a schedule (cron / Task Scheduler) and copy backups off the server.
6. Keep Node.js updated, run `npm audit` occasionally, and only install dependencies you need.
7. Add a reverse-proxy level rate limit (nginx `limit_req` or Cloudflare) for extra protection against distributed attacks — the built-in limiter is per-process.

## Backups

`npm run backup` writes a consistent snapshot of the database into `data/backups/` and keeps the newest 14. It never modifies live data.

## Known limits

- The login rate limiter is in memory, so it resets when the server restarts and is per-process (not shared across multiple instances).
- There is no 2FA. If you want it, that is the next step to add.
- The site has no user accounts by design, so there is no user data to leak.
