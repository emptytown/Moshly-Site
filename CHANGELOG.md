# Changelog

## 2027-01-02 (mailing list)
- **News by email**: the box in the sign-up form was never saved. It is now, and the Account has a switch for it in Settings and Visibility.
- **Admin**: a **Mailing list** with who said yes and confirmed their email, to copy or download as CSV.
- Table `newsletter`, created on first use. `CACHE_VERSION` `v72`.

## 2027-01-02 (unconfirmed accounts)
- **Accounts that never confirm their email** are deleted 30 days after the sign-up or the last confirmation link. Confirmed accounts are never touched. The privacy policy says so.
- **The confirmation link** works for 24 hours instead of 1, and the email says so. The new password link still works for 1 hour.

## 2027-01-02 (emails in Neo Brut)
- **Emails**: the confirmation, new password and contact form emails look like the site (Neo Brut, light), with the new logo as a PNG instead of an SVG that Gmail and Outlook don't show. They say more, and the link is also written out under the button.
- One template for all of them: `functions/api/_email_layout.js`. One table, no label, divider or nested tables.

## 2026-12-28 (UX review)
- **New accounts** start with Tonic, Hz and Time connected. On the Free plan, an empty **My Tools** says what to do and offers any tool for 24 hours.
- **Login** opens the launcher instead of the Account.
- **Deleting a project** asks for the word "delete", says how many shows it has and can delete them too.
- **My tools** (was Tool Connector): a switch that can't be turned on says why, with "Try 24h" and "See plans".
- **Account**: PDF exports and AI credits both show what is left; the plan card no longer says "Active" and "No active subscription cycle" at once; the greeting changes on each visit; Projects is in the desktop menu.
- **Sign up and login**: one logo, the terms on one line, larger tick boxes. Buttons take their touch size from the `--nb-size-target-touch` token.
- `setup-profile.html` removed: nothing linked to it and its form did not work.
- `CACHE_VERSION` `v66`.

## 2026-12-28 (shows on each project)
- **Projects** in the Account: each project lists its **Next shows** and **Past shows**. Tapping one opens it in Shows (`/shows?show=<id>`); `/shows?project=<id>` opens the page on one project.
- `CACHE_VERSION` `v64`.

## 2026-12-28 (Projects panel in the Account)
- **Projects**: the panel shows each project as a card with its image, type, place, genre and team size, in both skins. The card opens it, the pencil edits it. It also says how many projects the plan has room for, and hides "New project" when it is full. Admin accounts now see their real limit (15).
- `CACHE_VERSION` `v63`.

## 2026-12-28 (Shows page)
- **Shows** (`/shows`, in the Account menu and in Settings): every show kept in Moshly, with a filter by project. Create, edit and delete them. Deleting one or several asks for the word "delete".
- Tools can save shows (`PUT /api/internal/shows`) and say that they hold details on one, so the page opens it there. `/app` takes `&open=<id>` for this.
- Database: `supabase/migrations/20261228_core_show_tools.sql`, and a new version of the Edge Function `moshly-shows`.
- `CACHE_VERSION` `v62`.

## 2026-12-28 (errors that tell the AI what to do)
- **Admin**: a tool that is down, or a part of the page that does not load, has a "Copy for AI" button. It copies what failed, where the code is, where it runs, what to check and what not to touch.
- **Alert email**: carries the same instructions under the tools that are down.

## 2026-12-27 (Admin: tools and Patch reports)
- **Tools** in `/admin`: opens Moshly and every tool when the page loads and says which are up or down, plus the last alert emailed (`GET /api/admin/tools`, same list as `workers/check-tools`).
- **Patch reports** in `/admin`: open reports with Hide profile and Dismiss, and the hidden profiles with Show again.

## 2026-12-27 (projects and shows for every tool, project image)
- **Projects and shows**: `GET /api/internal/library` gives a tool's server the user's projects and shows for the common loading window.
- **Project image**: a project can have a logo or photo, added in the Account's project form. Tools get it with the project, and Run puts it on the show. Its table is created with the first image.
- `CACHE_VERSION` `v61`.

## 2026-12-27 (bottom menus at the bottom on the iPhone)
- **Tools in the installed app** (`/app`): iOS left the page about 59px short of the screen, so every tool's bottom menu sat too high with an empty band below. The page now asks for the whole screen (`100vh` when installed), which makes iOS give it.
- `CACHE_VERSION` `v60`.

## 2026-12-27 (alerts sent by the site)
- **Alerts**: `workers/check-tools` sends its emails through `POST /api/internal/alert`, with the site's Resend key. A tool that is down is reported; moshly.io itself being down is not, until the Worker has its own key.

## 2026-12-27 (the tool bar follows Legacy)
- **Bar above the tools** (`/app`): it always used the Neo Brut shapes, font and icons, even with Legacy chosen. The bar, the tool menu and the notifications panel now follow the skin and theme chosen in Moshly, also when they change inside a tool.
- **Rank** opens inside the Moshly frame (`shell: true`), so the iPhone app no longer shows Safari's bar over it. It was the last tool outside the frame.
- `CACHE_VERSION` `v59`.

## 2026-12-25 (alerts that run by themselves)
- **Alerts**: the check that Moshly and the tools are up moves from a scheduled GitHub Action, which GitHub never started, to the Cloudflare cron Worker `workers/check-tools`. It sends an email instead of opening an issue.

## 2026-12-25 (weak network and the contact form)
- **MerchPad without network**: `/app` opens it with the session it already has when the hub does not answer (`opensOffline` in `moshly-apps.js`). Pages, styles and scripts fall back to the copy on the device after 3 seconds on a weak network, not only when there is no network.
- **Contact form**: the message goes to Moshly only. The copy to the address typed in the form is gone, as anybody could type somebody else's. At most 40 messages a day from everyone, so the form cannot use up the email quota that sign-up needs. Errors now show their message instead of their code.
- `CACHE_VERSION` `v53`.

## 2026-12-25 (ready to sell plans: operations)
- **Deleting an account** now reaches every tool: `DELETE /api/me` leaves a wipe for Quote, MerchPad, Rank and Run in the Peek wipe list (`_account-deletion.js`, table `account_wipes`, created on first use), and removes Days data and push subscriptions itself. A deleted Run account takes its published roadbooks with it.
- **"End of billing cycle" deletion removed**: it moved the account to Free and never deleted it.
- **Account page**: buttons that did nothing are gone (Cancel plan, Buy more PDFs / credits, Audit Log, Tool Control Center, Back up now, backup history).
- **Alerts**: `GET /api/health`, and the `Check tools` workflow opens an issue when the hub or a tool stops answering and closes it when it is back.
- **Privacy policy**: names every provider that handles personal data, the cookies tools use, and what deletion covers.
- `CACHE_VERSION` `v52`.

## 2026-12-23 (send the confirmation email again)
- **Login**: "Send it again" after sign-up and whenever the account is not confirmed yet, with a link to sign up again after a mistyped address. New `POST /api/resend-verification` (5 per address and per IP every 15 minutes; same answer whether or not the address has an account).
- **Confirm page**: an old or expired link offers "Get a new link".
- `CACHE_VERSION` `v42`.

## 2026-12-23 (auth smoke test)
- **Session refresh hung**: when another tab or app frame was refreshing at the same moment (409), `auth-client.js` waited for its own promise and never finished. It now retries for up to about 2 seconds.
- **Logged out for a passing error**: a rate limit (429), server error or 409 while refreshing no longer logs the person out; only a 401 does.
- **Confirmation email that fails to send**: sign-up, login, refresh and verify said the email was sent even when it was not. They now say it could not be sent (`emailSent: false` from `/api/register`), and the next login sends a new link at once instead of after an hour.
- **Back to Quote after login**: `apps/quote.html` and `apps/fifthsense.html` sent the full address as `?redirect=`, which the login page refuses, so people landed on the dashboard. They now send the path.
- **500 answers**: non-text email, password or token, and a double sign-up submit, now answer 400 or 409. "Forgot password" answers the same for known and unknown addresses when the email provider is unreachable.
- Tests: `node --test tests/auth-client.test.mjs`. `CACHE_VERSION` `v41`.

## 2026-12-23 (Account without My Tools)
- **Account**: the "My Tools" block (plan, free and Peek cards) is gone; the launcher already shows and opens the same tools.
- **Launcher → Tool Connector**: "Edit" next to My Tools and every empty space open the Tool Connector on its own (`/dashboard?open_connector=1`; nothing read that parameter before, so people landed on the Account). Closing it goes back to the launcher.
- **Tool Connector**: shows the time left in Peek with a "Stop" button, and which tools are over the plan (both were only on the removed cards).
- `CACHE_VERSION` `v40`.

## 2026-12-09 (Tonic)
- **New free app: Tonic**: key, scale, chords, BPM and loudness in the browser. Catalog entry in `moshly-apps.js` (`Free`, `https://tonic.moshly.io`, `shell: true`, `entry: '/auth/callback'`), signing in like Days: the browser verifies the SSO token (`/api/auth/sso/verify`, `https://tonic.moshly.io` added to `_cors.js`) and reads `user.plan`. Tonic always sits in a free slot; on a paid plan that free slot gets the Complicated look as a bonus (no paid slot used), on free it shows Simplified. New icons `assets/neo-brut-icons/tonic.png` and `assets/moshly-tonic-logo-svg.svg`. Added to `/apps`, the homepage app strip (now 8 columns, 4 on phones), the launcher colours and the news. `CACHE_VERSION` `v31`. `APP_TIERS` in `_plans.js`: `tonic: 'free'`, so `sso/token` signs anyone in to it.
- **Frame permissions per app**: a catalog entry's `permissions` (only `microphone` for now) is added to its iframe `allow`; Tonic's Record button needs it.

## 2026-12-09 (auth review)
- **Open redirect after login**: `?redirect=/\evil.com` passed the check and left the site (browsers read `\` as `/`). `isSafeRedirect` now rejects backslashes and control characters and checks the resolved origin; `login.html` uses it.
- **Unverified accounts**: signing up again with an unconfirmed address no longer replaces its password (the owner's next click on the confirmation link would have confirmed the other person's password). It only resends the email.
- **Login**: one message for an unknown email and a wrong password, and the same bcrypt work for both.
- **`PATCH /api/me`**: `connectedApps` must be a list; unknown slugs are dropped; paid apps must fit in the plan's slots (`app_slots_exceeded`, 403). Removed the code for `app_changed_at`, a column that does not exist: every save of the app list answered 500 after saving. No more internal error text in the 500 answer; `uxSettings` capped at 16 KB.
- **SSO**: hub pages send the app slug to `sso/token`; `sso/verify` returns it. The Days sync token is issued only for a Days token redeemed from days.moshly.io. `localhost` origins are trusted only when the hub runs locally.
- **Days sync token** now ends with password reset, admin revoke and account deletion (`rv:{userId}`, kept 31 days).
- **CSRF from `*.moshly.io`**: cookie-authenticated writes must come from moshly.io (Origin / Sec-Fetch-Site).
- **Paid apps checked on the server**: `sso/token` now requires `{ app }` and only signs a user in to a paid app (Quote, MerchPad, Rank, Run, Days) when their plan has paid slots and the app is connected; god accounts open everything. Before, `/app?app=days` opened any paid app for any account. The hub shows the refusal message.
- `CACHE_VERSION` bumped to `v30`.

## 2026-11-23 (cache fix)
- **Stale app catalog after deploys**: `moshly-apps.js` (and the other shell JS/CSS) was served with a 4-hour browser cache, and the service worker pre-cached from that HTTP cache, so a new `CACHE_VERSION` could still store the old file — new apps (e.g. Time) did not show in the App Connector. The SW now pre-caches with `cache: 'reload'` and refreshes in the background with `cache: 'no-cache'`; `_headers` sets `Cache-Control: no-cache` for `/*.js` and `/*.css`. `CACHE_VERSION` bumped to `v16`.

## 2026-11-23
- **New free app: Time**: Added Moshly Time (fullscreen clock, timer, stopwatch and countdowns) to the app catalog in `moshly-apps.js` as a `Free` app at `https://time.moshly.io`, so it shows in the dashboard's free apps and in the launcher without using a plan slot. New icons: `assets/neo-brut-icons/time.png` and `assets/moshly-time-logo-svg.svg`.
- **Public pages**: Time added to `/apps` (jump list and its own entry) and to the homepage app strip, which now has 7 columns (4 on phones). Bumped `CACHE_VERSION` to `v15` in `sw.js`.

## 2026-04-13
- **Auth Race Condition Resolution**: Implemented client-side promise deduplication for concurrent session refresh calls in `auth-client.js` to prevent token rotation collisions.
- **Eliminated Placeholder Ghosting**: Removed the hardcoded "Jane" from `dashboard.html`, replacing it with a neutral loading placeholder to prevent UI flickering during session hydration.
- **Improved Auth Sync**: Updated `moshly-ui.js` to ensure the "Dashboard" button only appears after successful session verification, preventing stale UI states.

## 2026-04-11
- **Settings and Visibility Container**: Restructured the "Visibility" dashboard card into "Settings and Visibility" with three distinct sections: Settings Drawer trigger, Searchable Profile toggle, and Join Moshly Metaverse toggle.
- **Create Project Functionality**: Fully implemented end-to-end project creation, including the `projects` table in D1, a new backend API endpoint (`/api/projects`), and frontend form submission logic.
- **Sign Out Confirmation Flow**: Re-implemented the sign-out process with a two-step confirmation modal, including a "See you soon" message and a brief delay before redirecting.
- **Database Synchronization**: Resolved "Server Error During Login" by synchronizing the production D1 schema with `schema.ts`, adding missing columns to the `users` and `profiles` tables and creating the `projects` table.
- **Auth Client Improvements**: Improved `MoshlyAuth.logout()` to correctly invalidate sessions by calling the `/api/logout` endpoint, clearing the `moshly_rt` cookie.

## 2026-04-09
- **Clean URL Migration**: Standardized the entire application on "Clean URLs" (e.g., `/login` instead of `/login.html`).
- **Resolved "Too Many Redirects"**: Eliminated the redirect loop in production by removing client-side dependencies on `.html` files in all `location.replace` and `requireSession` calls.
- **`ModalManager` Architecture**: Introduced a centralized manager for all dashboard overlays to handle stacking, exclusivity, and mobile transitions.
- **Prestigious Spatial Rule**: Standardized all UI transitions (Left for Nav, Right for Actions/Forms) to create a more professional, native PWA feel.
- **Unified Backdrops**: Standardized all modal backdrops with a 4px blur and consistent 0.35s animations.
- **Internal Transitions**: Implemented smooth fade-based swapping between View and Edit states within the Profile drawer.
- **Documentation Overhaul**: Created comprehensive documentation for the project's architecture, routing, and UI standards.
