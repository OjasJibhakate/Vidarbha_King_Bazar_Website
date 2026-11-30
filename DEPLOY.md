=== SETUP ===
Create project            : https://supabase.com/dashboard  (New project, region: South Asia Mumbai)
Connection URI            : Project Settings -> Database -> Connection string -> Transaction pooler (port 6543)
Credential visibility     : mark DATABASE_URL, RL_URL and RL_TOKEN as "Contains secret values"
Local dev                 : leave "Available in local development" UNCHECKED
Upstash database          : https://console.upstash.com/redis  (REST URL + REST TOKEN, not the redis:// one)

=== LOAD DATA (already done) ===
npm run push              : 630 results, 1 market, 2 admins -> SUCCESS

=== DEPLOY ===
Netlify import            : Add new site -> Import an existing project -> GitHub -> Vidarbha_King_Bazar_Website
Branch                    : main
Build command             : npm ci --omit=dev          (auto from netlify.toml)
Publish directory         : public                     (auto from netlify.toml)
Functions directory       : netlify/functions          (auto from netlify.toml)

=== ENVIRONMENT VARIABLES (add before first deploy) ===
DATABASE_URL              : <the Transaction pooler URI copied from Supabase>
RL_URL                    : <REST URL from the Redis dashboard>
RL_TOKEN                  : <REST token from the Redis dashboard>
NODE_ENV                  : production
TRUST_PROXY               : 1
SUPER_ADMIN_USER          : <username only; ignored when a super admin already exists>
SUPER_ADMIN_PASSWORD      : <ignored when a super admin already exists>

Add all before clicking Deploy, or trigger "Clear cache and deploy site" afterwards.

=== SECRETS SCAN FAILURE (resolved) ===
Symptom                   : "Secrets scanning found secrets in build" on every deploy
Real cause                : Netlify compares the VALUE of each env var against repo files.
                            One variable's value had been set to its own long name, which also
                            appeared as an identifier in src/auth.js, so the scan flagged our
                            own source. SECRETS_SCAN_OMIT_* and SECRETS_SCAN_ENABLED are NOT
                            honoured for bundled function output, which is why those attempts
                            did not help.
Fix                       : the rate-limit variables were renamed to RL_URL / RL_TOKEN, so the
                            long name no longer exists anywhere in the repo and cannot collide.
                            Set RL_URL and RL_TOKEN (not the old names) in Netlify.
Verified                  : git grep finds no project ref, database password, admin password or
                            Redis endpoint in any tracked file.

=== POST-DEPLOY CHECKS ===
Home page                 : 15 yellow result rows  (proves DB connection)
Panel link                : full chart, oldest week on top
/admin                    : login with the super admin credentials (see the owner, not stored here)
Admin -> Settings         : Live website address -> https://yourdomain.in
Search Console            : submit /sitemap.xml  (Google + Bing)
UptimeRobot               : ping https://yourdomain.in/ every 12h so Supabase free tier never pauses

=== ADMIN ACCOUNTS (do NOT hand over as-is) ===
id 1  admin        normal  must change on login  password unknown - reset via UI
id 2  (super)      super   active                owner's account; rotate before client handover

=== REDEPLOY (after code changes) ===
git add .
git commit -m "describe change"
git push origin main
Automatic         : Netlify rebuilds on every push to main
Manual            : Deploys -> Trigger deploy -> Clear cache and deploy site
Dashboard-only    : env var changes need "Clear cache and deploy site" - they do NOT apply to an existing deploy

=== ADMIN PASSWORD RESET (no redeploy needed) ===
1. Log in with the super admin account
2. Sidebar -> Admins  (super-admin only page)
3. Edit on the "admin" row -> type new password -> Save
Why it persists          : stored in Supabase, and startup only INSERTs missing accounts (src/database.js:50,65-66)
Also safe                : settings.must_change_password = 0, so a reset is not re-flagged on next boot

=== TROUBLESHOOTING ===
"No markets yet"          : DATABASE_URL wrong
Hangs then 500            : Upstash env vars missing
password authentication   : password mistyped; reset it in Supabase and re-copy the pooler URI
ENOTFOUND                 : host typo in DATABASE_URL
Build fails at npm ci     : package-lock.json out of sync
Stray space in env var    : breaks DATABASE_URL silently; values are copied verbatim
