# Handover

Everything the site owner needs, in the order they will need it.

---

## 1. Signing in

**Admin panel:** https://vidarbhakingbazar.com/admin

Your account is the one the developer created for you (`admin2006` unless you
asked for a different name). If you have forgotten the password, the developer
must reset it for you from **Admin → Admins → Edit** — there is no "forgot
password" link, because the site has no email server.

**Change your password immediately** at **Admin → Settings → Account**:
- Current password
- New password (8 characters minimum)
- Confirm new password

Use something you do not use anywhere else. Passwords are stored as salted
scrypt hashes, so nobody — including the developer — can read them.

---

## 2. Adding a result — the daily job

**Admin → Dashboard** or **Admin → Results → Add result**.

1. Pick the market (Day or Night).
2. Pick the date.
3. Enter the **open panel** — three digits, e.g. `149`. The open panel is
   published when the market opens.
4. Enter the **close panel** — three digits, e.g. `239`. This is published when
   the result is declared.
5. The **jodi is calculated for you** from the two panels. You cannot type a jodi
   that contradicts them, which prevents the most common data-entry mistake.

### The two-stage reveal

The site is built for how these results are actually announced:

- **At opening time**, enter only the open panel. The home page shows
  `149-4?-???` — the first jodi digit appears, the rest stays hidden.
- **At closing time**, add the close panel. The full `149-44-239` appears.

If you try to enter a close panel on a day that has no open panel, the form
rejects it. Enter the open panel first.

### Marking a holiday

Tick **Market closed / holiday** in the edit form. The chart shows `* ** *` for
that date and the home page shows "Market Closed".

Use this only for genuine holidays. To change a result, edit it — do not delete
and re-add.

---

## 3. Editing a mistake

**Admin → Results** → find the row → **Edit**.

Every saved result also tells Google and Bing that the page changed, so a
correction reaches search results quickly.

---

## 4. Markets and timings

**Admin → Markets → Edit**

| Field | What it does |
|---|---|
| Name | Shown on the home page and chart titles |
| Opening time / Closing time | Shown under each result and used in the "waiting for close panel" message |
| Sort order | Lower numbers appear first on the home page |
| Active | Untick to hide the market without deleting it |

Changing a timing takes effect immediately — no rebuild, no deploy.

**Do not change the slug** (the part after `/panel/`). It is the address of the
chart and changing it breaks any link the market's users have saved.

---

## 5. WhatsApp

**Admin → Settings → WhatsApp numbers**

Type one number per line. Any format works:

```
9876543210
+91 98765 43211
98765-43212
```

Each becomes a green button that opens a WhatsApp chat directly. They appear on
every page and are listed on the Contact page.

Leave it empty and no buttons appear.

---

## 6. Site text

**Admin → Settings**

| Setting | Where it appears |
|---|---|
| Website name | The big header on every page, and the browser tab |
| Tagline | Gold bar under the header |
| Welcome text and photo | The box below the header on the home page |
| Keywords box | Bottom of the home page |
| Disclaimer | Bottom of the home page |
| Live website address | Should stay `https://vidarbhakingbazar.com` — it makes search engines and sitemaps point at the right place |

The welcome photo accepts PNG or JPG up to 600 KB.

---

## 7. Adding another admin

**Admin → Admins → Add admin**

Give each person their own account. Never share one login — if someone leaves,
you need to know which account to delete.

Tick **Super Admin** only for people who need to manage other accounts. A normal
admin can edit results and markets but cannot add or remove admins.

---

## 8. What the developer still owns

These are not in the admin panel. Contact the developer if any needs changing.

| Item | Why it matters |
|---|---|
| **Netlify account** | Hosts the site. If it is suspended, the site goes offline |
| **Supabase account** | The database. Free tier pauses after 7 days with no visitors, which an uptime monitor prevents |
| **Hostinger account** | Domain registration and DNS. If the domain is not renewed, the site is unreachable |
| **GitHub repository** | The code. A change here triggers a rebuild |

**Ask for these to be transferred to accounts in your own name.** Until then,
the developer controls them.

**Renewals to diarise:**
- Domain — renews yearly. Watch for the expiry email
- Supabase — free tier will not charge you, but pauses when idle
- Netlify — free tier has a monthly limit on deploys and function calls

---

## 9. Things that are normal

**"My phone still shows the old design."**
The browser cached the old stylesheet. Close the tab completely and reopen, or
clear cached images and files in the browser settings.

**"The site is slow on the first visit after a quiet night."**
The hosting sleeps when nobody visits. The first visitor waits a couple of
seconds; everyone after them is fast.

**"Search engines have not listed us yet."**
New sites take a few weeks. The site is already submitted to Google and Bing.

---

## 10. Publishing a code change

Only needed if the code itself changes. Entering results never needs a deploy.

Changes are uploaded to GitHub and the site rebuilds automatically, in about two
minutes. The deploy count is limited on the free plan, so avoid repeated test
deploys — the developer can run the site locally instead.

---

## 11. If something breaks

1. Check https://vidarbhakingbazar.com/ loads at all.
2. If every page fails, the database is the likely cause — contact the developer.
3. If only one page fails, note which one and what you clicked just before.
4. Take a screenshot. It is faster than describing the problem.

Never delete a market to "reset" it — that also deletes every result in it.
