# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npx wrangler pages dev         # Local dev (Cloudflare Pages + Functions)
npx wrangler d1 execute ...    # Run D1 SQL queries locally
npx wrangler deploy            # Deploy to Cloudflare Pages
```

## Architecture

Moshly-Site is a **Cloudflare Pages** app — static frontend + serverless API via Pages Functions.

```
Browser → Cloudflare Pages (static site)
        → /api/* → Pages Functions (functions/api/) → D1 (SQLite) + KV
```

- **Database**: Cloudflare D1 (SQLite via Drizzle ORM) — `functions/db/schema.ts`
- **KV**: Cloudflare KV (`AUTH_KV`) — stores SSO tokens, refresh tokens, rate limit counters
- **ORM**: Drizzle (`drizzle-orm/d1`)

## Key Directories

| Path | Purpose |
|------|---------|
| `functions/api/` | Pages Functions — one file per route |
| `functions/api/_middleware_auth.js` | RS256 JWT verification (used by all user-facing endpoints) |
| `functions/api/_cors.js` | CORS origin allowlist |
| `functions/api/internal/` | Server-to-server endpoints (verified by `MOSHLY_INTERNAL_SECRET`) |
| `functions/api/auth/sso/` | SSO token issuance and verification for other Moshly apps |
| `functions/db/schema.ts` | Drizzle schema — users, profiles, workspaces, subscriptions, projects, invite codes |

## Authentication

### JWT architecture — two separate systems, do not mix

**1. moshly-site RS256 tokens** (`moshly_at` cookie) — the identity provider layer
- Signed with `JWT_PRIVATE_KEY` (RSA private key, env var, Cloudflare secret)
- Verified with `JWT_PUBLIC_KEY` (RSA public key, env var) in `_middleware_auth.js`
- Claims: `iss: https://moshly.io`, `aud: moshly-api`, exp: 15 min
- Refresh token (`moshly_rt`): UUID stored in KV, rotated on every use, 7-day TTL
- Used for: all user-facing `/api/*` endpoints

**2. SSO bridge** (for other Moshly apps: Quote, Rank, etc.)
- `api/auth/sso/token` — authenticated user calls this; stores a one-time UUID in KV (60s TTL)
- `api/auth/sso/verify` — consuming app exchanges the UUID for user info; UUID deleted immediately
- The consuming app then manages its own session (e.g. Quote issues its own HS256 token)
- The one-time UUID is NOT a credential for any other moshly-site endpoint
- Tools with no server get a token of their own from `sso/verify` for their hub endpoints only (`_app-token.js`): Days `syncToken` for `/api/days/*`, Brain `appToken` (7 days) for `/api/brain/ask`, which spends the user's credits on `brain.*` features
- `sso/token` requires `{ app: "<slug>" }` (`APP_TIERS` in `_plans.js`, mirror of `moshly-apps.js`) and refuses a paid app (403 `plan_required` / `app_not_connected`) unless the plan has paid slots and the app is in `profiles.connected_apps` (or in the Peek slot; an app beyond the plan's slots answers `over_plan_slots`); god accounts open everything; `sso/verify` returns it as `app`, so an app can refuse a token issued for another app. Days gets its 30-day sync token only for `app: "days"` redeemed from https://days.moshly.io (localhost only when the hub runs locally). Password reset, admin revoke and account deletion (`rv:{userId}`, 31 days) also end Days sync tokens
- Cookie-authenticated writes (`moshly_at`) must come from moshly.io itself (Origin / Sec-Fetch-Site): `*.moshly.io` apps are same-site, so SameSite=Strict does not stop them

**3. Internal API** (server-to-server from other Moshly apps)
- Every route under `api/internal/` authenticates with `authenticateApp()` (`internal/_app-auth.js`), which accepts `Authorization: Bearer <secret>` where the secret is either a per-app secret in KV (`appsecret:<secret>` → app id, preferred) or `MOSHLY_INTERNAL_SECRET` (with `X-Moshly-App: <app id>`).
- No user JWT involved — the caller passes the **Moshly** `userId` (from SSO verify)
- Current internal endpoints: `peek/wipes`, `ai/chat`, `quota/balance`, `quota/consume`, `quota/refund`, `projects` (`GET` lists them; `POST { userId, name, color?, notes? }` makes one inside a tool, within the plan's limit, or gives back the one with that name; `PATCH { userId, projectId, team }` saves only a project's team), `library` (`GET ?userId=`: projects and shows for the window every tool loads from, without team or notes)
- The old `ai-credits/*` addresses answer 410 JSON; any unknown `/api/*` answers 404 JSON (`api/[[path]].js`), never the home page
- Quotas (AI credits, PDF exports, monthly reset, how apps must call them): see `AI-PDF-CSV-QUOTA.md`

**4. AI** — this site is the only one that calls the AI provider (`functions/api/_ai.js`).
- Apps: `POST /api/internal/ai/chat` (app secret) via the shared `MoshlyAI` client from moshly-modules. iOS/web: `POST /api/ai/chat` with the user's access token.
- Credits per feature in `AI_FEATURES` (`<app>.<action>`); unknown features are refused. Spends before the call, refunds if the provider fails. From `AI_REAL_COST_FROM` on, a call reserves the most it can cost and is charged its real cost (`_ai_prices.js`, 1 credit = €0.001); every call is logged in `ai_usage`. See `AI-PDF-CSV-QUOTA.md`.

**5. Projects and shows** belong to Moshly, not to a tool, and every tool loads them in the same window (`MoshlyLoad` from `emptytown/moshly-modules`). Projects are in D1; shows are in the shared Supabase database (schema `core`), read and written by `_shows.js` through the Edge Function `moshly-shows` (`supabase/functions/`, deployed by hand with `verify_jwt` off) with a one-minute RS256 token checked against `GET /api/auth/jwks`. Tools with a server get both from `GET /api/internal/library`; Brain from `GET /api/brain/projects`: what it loads goes to the AI, so the team's names and fees are left out there.

**6. Shows page** (`/shows`, linked from the Account menu and Settings): create, edit and delete the shows kept in Moshly (`api/shows.js`). The Projects panel in the Account lists each project's next and past shows and links here with `?project=<id>` or `?show=<id>` (opens its form). It holds only what every tool shares; a roadbook or a budget stays in its tool. A tool's server says it holds details with `PATCH /api/internal/shows { userId, id, ref }`; the page then shows "Tool details on" and opens `/app?app=<tool>&open=<ref>` (the tool gets `&open=` next to `?token=`). Deleting (one or several, after typing "delete") also deletes those details: each tool reads `GET /api/internal/shows?deleted=1`, deletes its part and confirms with `ref: null`. MerchPad keeps the show's sales and stock. Run saves its shows to Moshly by itself (28/12/2026); in the other tools the user saves them by hand. Never put these in `peek/wipes`, which wipes a user's whole data. Database changes: `supabase/migrations/`, applied by hand before the Edge Function. Test with a real Postgres: `SHOWS_TEST_DB=postgres://… npm run test:slots`.

**7. Days in the shared database** — Days has no server. Its rows (events, tasks, deadlines, notes in `days.items`; money in and out in `days.money`) are in schema `days` of the shared Supabase database, owned by the role `days_app`, which reaches nothing else. The page calls `POST /api/days/data` with its sync token (`days/data.js`: sends what changed, gets what changed since its cursor; rows are checked in `days/_rows.js`); the hub reaches the database only through the Edge Function `days-store` (`supabase/functions/days-store`, deployed by hand with `verify_jwt` off) with a one-minute RS256 token, as for the shows. The newest `updatedAt` of a row wins; a deleted row stays, empty. The hub wipes it for finished peeks and deleted accounts (`wipeDaysStore`). Migration: `supabase/migrations/20270102_days.sql`, applied by hand before the Edge Function. Projects and shows reach Days through `GET /api/days/shows` (the same library as `internal/library`, `_library.js`) and a show is saved by hand with `PUT /api/days/shows` (tool `days`), both with the sync token. Reminders are pushed by `workers/days-push`, which only reads D1: `days/data.js` keeps the alerts of the rows that pass through it in `days_alerts` (`days/_alerts.js`), so deploy the Worker again with it. `/api/days/sync` (one JSON per account in D1 `days_sync`) stays for the Days of before, which the new one reads once to bring the old data over. Test with a real Postgres: `DAYS_TEST_DB=postgres://… npm run test:slots`.

**Rule:** `_middleware_auth.js` verifyJWT expects an RS256 token issued by this app. Never pass SSO UUIDs, HS256 tokens from other apps, or internal secrets to user-facing endpoints — they will always return 401.

## Environment Variables (Cloudflare Secrets / wrangler.toml)

| Variable | Description |
|----------|-------------|
| `JWT_PRIVATE_KEY` | RSA private key (PEM) — signs access tokens |
| `JWT_PUBLIC_KEY` | RSA public key (PEM) — verifies access tokens |
| `MOSHLY_INTERNAL_SECRET` | Shared secret for server-to-server calls from other Moshly apps (per-app secrets in KV are preferred) |
| `AUTH_KV` | KV namespace binding — SSO tokens, refresh tokens, rate limits, per-app secrets (`appsecret:*`) |
| `MOSHLY_DB` | D1 database binding |
| `AI_API_KEY` | Default AI provider key (secret) |
| `ANTHROPIC_API_KEY` | Claude key (secret). Features with a Claude `model` use it; without it they use the default provider |
| `AI_API_URL` / `AI_MODEL` | Optional: OpenAI-compatible endpoint (default Gemini) and model (default `gemini-2.5-flash`) |
| `AI_REAL_COST_FROM` | Optional ISO date: from then on AI calls are charged their real cost (`_ai_prices.js`); before it, or unset, fixed credits per feature |
| `AI_CREDIT_VALUE_EUR` / `AI_USD_PER_EUR` | Optional: value of one credit (default 0.001) and dollars per euro (default 1.15) |
| `RESEND_API_KEY` / `RESEND_FROM_EMAIL` | Email sending through Resend (verification, password reset, contact) |

## App slots and the Peek slot

The rules live in `functions/api/_slots.js` and are enforced by the server; the dashboard and launcher only show them (`user.appAccess` in `GET /api/me`).

- A paid app taken out of its slot frees the slot at once, but is locked (`app_locks`) until the billing cycle ends (calendar month UTC until payments exist, `cycleEnd()`): it cannot go into any slot, Peek included. Its data is kept. Clients connect or disconnect one app with `PATCH /api/me { appChange: { app, connected } }`, after telling the user the app will be locked; the older whole-list form (`connectedApps`) is refused (409) when it would lock one.
- After a downgrade, only the oldest connected apps that fit in the plan open. The others stay connected but closed.
- Peek slot (`POST` / `DELETE /api/peek`, table `app_peeks`): one paid app at a time for 24 hours, on any plan, once per app and cycle. The plan's own quotas still apply. `sso/verify` returns `peekEndsAt` (ms): the app must end its session then.
- When a peek ends, what was made in it is wiped, unless the app was connected to a paid slot first. Days is wiped by the hub; other apps read `GET /api/internal/peek/wipes`, delete what that user created from `dataSince` on (never projects or events shared between apps) and confirm with `POST { id }`.
- A project can have an image (`project_images`, 128 px square, 42,000 characters at most, rules in `functions/api/_project-image.js`). It comes in `GET /api/projects` and `GET /api/internal/library`, and is only written when `image` is in the request. The table is created with the first image; until then reading gives no images.
- Outside the Account page a project is always made with Fast Create (`openMoshlyProject` in `emptytown/moshly-modules`): name, colour and a note, through `POST /api/internal/projects`. Its colour and the "Finish setting up" mark are in `project_setup` (`functions/api/_project-setup.js`, created on first use); saving the project on the Account page takes the mark away. `GET /api/internal/library` gives `projectsLeft`, so tools offer "+ New project" only while the plan has room.
- New accounts start with three free tools (`STARTER_APPS` in `_plans.js`). Free tools use no place in the plan and never lock.
- Deleting a project in the Account keeps its shows in Moshly unless the user ticks the box to delete them too.
- Projects per plan (`projectsLimit`) are enforced in `POST /api/projects` and `POST /api/internal/projects` (`_new-project.js`).
- Tests: `npm run test:slots`.

## Deleting an account

`DELETE /api/me` (`functions/api/_account-deletion.js`) removes the user from D1 (the rest goes by cascade; `days_sync` and the push tables have no foreign key and are deleted by name) and queues one wipe per tool in `account_wipes`. Tools read them through the same `GET /api/internal/peek/wipes` as Peek, with `dataSince: 1` (everything) and `accountDeleted: true`, and confirm with `POST { id }`. Quote, MerchPad and Rank get a second wipe 8 days later, because their sessions outlive the account. A new tool that stores data on its own server must be added to `TOOLS_WITH_DATA`, and a new D1 table with a `user_id` needs `ON DELETE CASCADE`.

Accounts that never confirmed their email are deleted the same way 30 days after the sign-up or the last link (`cleanUnconfirmedAccounts`), a few an hour, when a tool asks for its wipes. The period is also in `privacy.html`, section 5.

## Is everything up?

`workers/check-tools` is a Cloudflare cron Worker (every 30 minutes, deployed by hand, see its README). It emails the owner when a tool stops answering and when everything is back, through `POST /api/internal/alert` (own secret, KV `alertsecret:*`). While moshly.io itself is down no email leaves, unless the Worker has its own `RESEND_API_KEY`. `GET /api/health` checks D1 and KV. Add a new tool to `CHECKS` in its `src/index.js`. It sees a tool that is down, not single errors inside a tool. The Admin page checks the same `CHECKS` when it is opened (`GET /api/admin/tools`) and shows the last alert (KV `tools:last-alert`). Errors there and in the alert email carry a text to paste into an AI (`functions/api/_ai-instructions.js`): a new tool also needs its repository and hosting in `TOOL_INFO`.

## Homepage News

The `#news` section of `index.html` ("Latest stops") holds auto-numbered news cards, newest first, the newest with the highest number (the oldest is Stop 01); only the first 3 are shown. `news.html` (`/news`) is the full archive with the same cards. Add each new item at the top of **both** lists, never delete old ones (the numbers count the list) and never hard-code numbers. Items with more to say get an article at `news/<slug>.html`, copied from `docs/templates/news-article.html`. See "Homepage News" in `docs/STANDARDS.md`.

## Public site styling

`index.html` and `apps.html` use only `/tokens/neo-brut.css` (vendored from `emptytown/moshly-design-tokens`, do not edit by hand) and `/site.css`. They do not load `style.css`.

HTML emails all use `functions/api/_email_layout.js` (Neo Brut light, colours copied from the tokens by hand, one table and inline styles). Never put an SVG in an email: Gmail and Outlook don't show it. The logo is `assets/email/moshly-logo.png`, made from `assets/moshly-mark.svg`.

## Language

The public site is written in **British English** (`lang="en-GB"`): colour, organise, cancelled; dates as `31 January 2026`; prices in euros. See "Language" in `docs/STANDARDS.md`.

**Moshly's own pages** (launcher, `/app`, Account, Shows, Patch, login and sign-up) are also in Portuguese, for whoever chose it (cookie `moshly_lang`, shared with the tools; `?lang=pt` in an address chooses it). Write every text in English in the page and its Portuguese in `moshly-lang-pt.js`, under the same English: static HTML is translated by `MoshlyLang.page()`, what a script writes goes through `t('…', { values })`, and server messages stay in English and are translated in `authFetch`. `node --test tests/lang.test.mjs` fails when a text has no Portuguese. Emails to users pick the language with `langOf(request)`. The picker is in the launcher (EN / PT) and in the Account (`MoshlyLang.pick()`), for Moshly and every tool; tools have none of their own. Dates use `MoshlyLang.locale`. The rest of the site is English only for now.

In text people read, **Moshly is the app; Quote, Run, Rank and the rest are tools**. Never say "slot" or "paid slot" to them: say "your plan" ("Add Run to your plan?"). Code, URLs (`/apps`) and the terms and privacy text keep "app".

## Admin

`/admin` (`admin.html`) is for accounts with `role = 'god'` only; the dashboard shows an "Admin" link to them. Its API lives in `functions/api/admin/` and every endpoint calls `requireGod()` from `_guard.js`, which checks the JWT role and then the role in the database. To make someone an admin: `UPDATE users SET role='god' WHERE id='...'` (they must log in again).

Plans can be given for a fixed number of months (`subscriptions.expires_at`). `settleSubscription()` in `functions/api/_subscription.js` moves an expired paid plan back to free; call it wherever a subscription is read. It also resets the usage counters at the start of each calendar month (UTC, column `usage_period_start`).

## Database migrations

Apply a new migration to production **before** deploying code that reads its columns (e.g. `0007_usage_period_start.sql`: every subscription read selects `usage_period_start`, so login fails until it exists; `0009_app_slots.sql`: `GET /api/me` and opening apps fail until it exists):
`npx wrangler d1 migrations apply moshly-db --remote`

## Browshly (app frame)

`/app?app=<slug>` (`app.html`) shows Moshly apps inside the installed PWA without leaving moshly.io, so iOS never opens its in-app browser (X + toolbars). Each app runs in its own iframe on its own subdomain (isolated storage and cookies). The Browshly bar (active app's icon = app menu, app name, AI credits, notifications) is drawn here once for every app.

- An app opens in the frame when its `moshly-apps.js` entry has `shell: true`; `origin` is its site when `url` is a page here, `entry` the path that takes the one-time `?token=` (none: no sign-in). Launcher and dashboard links go through `MoshlyApps.shellUrlFor()`.
- Every app needs a Moshly login, free apps included. Apps without a server (FifthSense, Time, Tonic, Hz) redeem the one-time token in the browser (`MoshlyGate` from `emptytown/moshly-modules`, or Tonic's own `signInWithToken`), so their origin must be in `_cors.js` and their slug in `APP_TIERS`
- Every framed app must send `Content-Security-Policy: frame-ancestors 'self' https://moshly.io` and use `MoshlyShell` from `emptytown/moshly-modules` (never navigate the frame to moshly.io). `_headers` allows `frame-src https://*.moshly.io`.
- Messages accepted from the live apps only (own origin and window): `moshly:home`, `moshly:switcher`, `moshly:reauth`, `moshly:quota-changed`, `moshly:theme` (the bar takes the app's skin colours, remembered per app in `localStorage` `browshly-theme:<slug>` and dropped when the look changes). Shapes, font and icons follow the skin and theme chosen in Moshly (`MoshlyPrefs.local()`), never a fixed skin.
- On iPhone, Safari drops a framed tool's `localStorage` when Moshly is closed. `moshly-keep.js` keeps a copy per account and tool in moshly.io's IndexedDB (never on the server) and gives it back: `moshly:keep-open` → `moshly:kept`, `moshly:keep`. The tool's side is `MoshlyKeep` in `emptytown/moshly-modules`. "Erase" and account deletion drop it.
- `permissions` on a catalog entry adds iframe features to that app's frame only (`MoshlyApps.framePermissions`, allowlist: `microphone`).

## Patch (match musicians and crew)

`/patch` (`patch.html`) matches people by role: "I do X, I'm looking for Y" from a fixed list (`ROLES`, `CITIES` in `functions/api/patch/_shared.js`, mirrored in the page). Swipes only decide after a drag past 40% of the card (min 150px, 14px dead zone so taps and scrolls never count); a stamp and the hint above the deck say what each side does. Two levels: the feed has two swipes only, right = "Might interest" (private shortlist, `decision = 'maybe'`), left = "Not interested" (`pass`, hidden for the profile's `pass_for`: week, month, year or forever). From the shortlist a person moves to "Want it" (`want`, only from the shortlist) or Not interested; both `want` = a match. Contacts: each user chooses `show_contacts` = `match` (default, only after a match) or `shortlist` (also to whoever has them on their shortlist). No chat (contacts instead, to keep D1 light). Card layout: picture (the account's `avatar_url`, a 320 px picture stored as a data URL, rules in `functions/api/_avatar.js`; else initials; no uploads) and "Looking for" on top, then name, city, roles and the bio. "Any musician" (`SEEK_GROUPS`) can be looked for. The feed is two-way: only people who do what you look for AND look for what you do (same city first). Opt-in with consent; "Delete my Patch profile" removes everything. Block and report hide people from each other; reports go to `GET/POST /api/admin/patch-reports` (hide, unhide, dismiss). Patch is built into Moshly, not a tool: it is not in `moshly-apps.js` and never uses a place in the plan; the launcher always shows it in its own "Community" section (icons `assets/moshly-patch-icon.svg` for Neo Brut and `assets/moshly-patch-legacy.svg` for Legacy), and the page has a "← Moshly" link back to `/launcher`. Free, uses the normal moshly.io session, data in D1 (`0008_patch.sql`, apply before deploying). Cities are stored as `<city>-<country>` so they can later group people into local cafés. `/patch?demo=1` runs the page on fake people from `patch-demo.js`, in the browser only (no sign-in, no API, nothing saved): previews share the production D1, so never put test data there. The page follows the skin and theme chosen in Moshly (`moshly_skin` / `moshly_theme` cookies): styles use only `--nb-*` tokens from `/tokens/moshly.css`, which carry Neo Brut and Legacy; what Legacy draws differently is at the end of the page's CSS.
