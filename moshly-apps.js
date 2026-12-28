/**
 * Moshly Apps — single source of truth for the app catalog and slot rules.
 *
 * Used by BOTH hub views so they always show the same apps and slots:
 *   - dashboard.html  (cards)  → dashboard-logic.js
 *   - launcher.html   (icons)
 *
 * Slot limits mirror `appsLimit` / `freeAppsLimit` in functions/api/_plans.js.
 * If pricing changes, update both files together.
 */
(function (global) {
    'use strict';

    const CATALOG = Object.freeze([
        {
            slug: 'quote', name: 'Quote', description: 'Financial hub',
            status: 'live', iconAsset: '/assets/moshly-Quote-logo-svg.svg', iconBrutal: '/assets/neo-brut-icons/quote.png', url: '/apps/quote.html',
            shell: true, origin: 'https://quote.moshly.io', entry: '/callback',
            type: 'Plan app', categories: ['Business', 'Analytics']
        },
        {
            slug: 'fifthsense', name: 'Fifth Sense', description: 'Interactive Circle of Fifths',
            status: 'live', iconAsset: '/assets/moshly-FifhtSense-logo-svg.svg', iconBrutal: '/assets/neo-brut-icons/fifthsense.png', url: '/apps/fifthsense.html',
            shell: true, origin: 'https://fifthsense.moshly.io', entry: '/',
            type: 'Free', categories: ['Learning', 'Interactive']
        },
        {
            slug: 'merchpad', name: 'MerchPad', description: 'Merch management',
            status: 'live', iconAsset: '/assets/moshly-merchpad-logo-svg.svg', iconBrutal: '/assets/neo-brut-icons/merchpad.png', url: 'https://merchpad.moshly.io',
            shell: true, entry: '/auth/callback', opensOffline: true,
            type: 'Plan app', categories: ['Business', 'Booking']
        },
        {
            slug: 'rank', name: 'Rank', description: 'SEO visibility tool for independent artists',
            status: 'live', iconAsset: '/assets/moshly-rank-logo-svg.svg', iconBrutal: '/assets/neo-brut-icons/rank.png', url: 'https://rank.moshly.io',
            shell: true, entry: '/auth/callback',
            type: 'Plan app', categories: ['Business']
        },
        {
            slug: 'run', name: 'Run', description: 'Interactive Roadbooks for tours and shows',
            status: 'live', iconAsset: '/assets/moshly-run-logo-svg.svg', iconBrutal: '/assets/neo-brut-icons/run.png', url: 'https://run.moshly.io',
            shell: true, entry: '/auth/callback',
            type: 'Plan app', categories: ['Business', 'Tour']
        },
        {
            slug: 'days', name: 'Days', description: 'Task management and scheduling',
            status: 'live', iconAsset: '/assets/moshly-days-logo-svg.svg', iconBrutal: '/assets/neo-brut-icons/days.png', url: 'https://days.moshly.io',
            shell: true, entry: '/auth/callback',
            type: 'Plan app', categories: ['Business', 'Productivity']
        },
        {
            slug: 'brain', name: 'Brain', description: 'A round table of AI specialists for your plans',
            // Beta: in the hub only, not on the public pages yet.
            status: 'beta', iconAsset: '/assets/moshly-brain-legacy.svg', iconBrutal: '/assets/neo-brut-icons/brain.png', url: 'https://brain.moshly.io',
            // No server: signs in with MoshlyGate at / and pays its AI with the user's credits (/api/brain/ask).
            shell: true, entry: '/',
            type: 'Plan app', categories: ['Business', 'Tour']
        },
        {
            slug: 'time', name: 'Time', description: 'Fullscreen clock, timer, stopwatch and countdowns',
            status: 'live', iconAsset: '/assets/moshly-time-legacy.svg', iconBrutal: '/assets/neo-brut-icons/time.png', url: 'https://time.moshly.io',
            // Signs in with MoshlyGate (browser-side SSO verify): every app needs a Moshly login, free apps included.
            shell: true, entry: '/',
            type: 'Free', categories: ['Productivity', 'Tour']
        },
        {
            slug: 'tonic', name: 'Tonic', description: 'Key, scale, chords, BPM and loudness of any track',
            status: 'live', iconAsset: '/assets/moshly-tonic-legacy.svg', iconBrutal: '/assets/neo-brut-icons/tonic.png', url: 'https://tonic.moshly.io',
            // A free app (free slot, never a paid one). Signs in like Days (browser-side SSO verify at /auth/callback) to read the plan:
            // on a paid plan the same free slot gets the Complicated look as a bonus; on free, Simplified.
            // `permissions`: extra iframe features; the Record button needs the microphone.
            shell: true, entry: '/auth/callback', permissions: ['microphone'],
            type: 'Free', categories: ['Music', 'Learning']
        },
        {
            slug: 'hz', name: 'Hz', description: 'Chromatic and string tuner',
            status: 'live', iconAsset: '/assets/moshly-hz-legacy.svg', iconBrutal: '/assets/neo-brut-icons/hz.png', url: 'https://hz.moshly.io',
            // Signs in with MoshlyGate (browser-side SSO verify at /). The tuner needs the microphone.
            shell: true, entry: '/', permissions: ['microphone'],
            type: 'Free', categories: ['Music', 'Tour']
        }
    ]);

    // Mirrors PLAN_LIMITS[plan].appsLimit (god/semi_god get major-tier limits, see GOD_TIER_PLANS).
    const PLAN_APP_SLOTS = Object.freeze({
        free: 0, solo: 3, collective: 6, business: 12, major: 24, semi_god: 24, god: 24
    });
    // Mirrors PLAN_LIMITS[plan].freeAppsLimit — free apps are shown in rows of 3.
    const FREE_APP_ROW = 3;

    function planOf(user) {
        return String(user?.subscription?.plan || user?.plan || 'free').toLowerCase();
    }

    function appSlotsFor(plan) {
        return PLAN_APP_SLOTS[String(plan || 'free').toLowerCase()] ?? 0;
    }

    function normalizeSlug(s) {
        const n = String(s || '').toLowerCase().trim();
        return n === 'fifth sense' ? 'fifthsense' : n;
    }

    // Resolution order (same in both views):
    //   1. user.apps — the client's live list (the dashboard updates it on connect/disconnect)
    //   2. profile.connectedApps from /me
    //   3. the cached session user's apps (offline)
    function activeSlugs(user) {
        let list = Array.isArray(user?.apps) ? user.apps : [];
        if (!Array.isArray(user?.apps)) {
            if (Array.isArray(user?.profile?.connectedApps)) {
                list = user.profile.connectedApps;
            } else {
                try {
                    const cached = JSON.parse(localStorage.getItem('moshly_user') || 'null');
                    if (Array.isArray(cached?.apps)) list = cached.apps;
                } catch (_) {}
            }
        }
        return [...new Set(list.map(normalizeSlug))];
    }

    function findApp(slug) {
        const s = normalizeSlug(slug);
        return CATALOG.find(a => a.slug === s) || null;
    }

    // Slot rules come from the server (user.appAccess in GET /api/me, see functions/api/_slots.js).
    // Locked: taken out of its slot in this billing cycle, and unusable until it ends.
    function lockedApps(user) {
        return Array.isArray(user?.appAccess?.locks) ? user.appAccess.locks : [];
    }

    // Connected, but beyond the plan's slots (after a downgrade): these do not open.
    function overPlanSlugs(user) {
        const open = user?.appAccess?.open;
        if (!Array.isArray(open)) return [];
        return activeSlugs(user).filter(slug => findApp(slug)?.type !== 'Free' && findApp(slug) && !open.includes(slug));
    }

    function emptySlotSetting() {
        let v = 12;
        try { v = parseInt(localStorage.getItem('moshly_setting_empty_slots') || '12', 10); } catch (_) {}
        return Number.isFinite(v) && v > 0 ? v : 12;
    }

    /**
     * Everything a hub view needs to render the apps area. Both views must render
     * exactly these lists/counts — only the presentation differs.
     */
    function layout(user) {
        const slugs = activeSlugs(user);
        const active = CATALOG.filter(a => slugs.includes(a.slug));
        const mainApps = active.filter(a => a.type !== 'Free');
        const freeApps = active.filter(a => a.type === 'Free');
        const plan = planOf(user);
        const totalSlots = appSlotsFor(plan);

        // Plan slots: show the user's "empty slots" preference (default 12), growing by a row of 3
        // once it is filled, never beyond what the plan allows.
        const used = mainApps.length;
        const displayed = used < emptySlotSetting() ? emptySlotSetting() : Math.floor(used / 3) * 3 + 3;
        const emptyMain = Math.max(0, Math.min(totalSlots, displayed) - used);

        // Free slots: always at least one row of 3, plus a new row once a row is full.
        const usedFree = freeApps.length;
        const displayedFree = usedFree < FREE_APP_ROW ? FREE_APP_ROW : Math.floor(usedFree / FREE_APP_ROW) * FREE_APP_ROW + FREE_APP_ROW;
        const totalFree = CATALOG.filter(a => a.type === 'Free').length; // no empty space without a tool to put in it
        const emptyFree = Math.max(0, Math.min(totalFree, displayedFree) - usedFree);

        return {
            plan, totalSlots, mainApps, freeApps, emptyMain, emptyFree,
            peekApp: findApp(user?.peek_app),
            peekEndsAt: user?.appAccess?.peek?.endsAt ?? null,
            overPlan: overPlanSlugs(user)
        };
    }

    // Browshly (app.html): apps flagged `shell: true` open inside the Moshly frame instead of
    // leaving moshly.io. `origin` is the app's own site when `url` is a page on moshly.io;
    // `entry` is the path that receives the one-time sign-in `?token=` (none: no sign-in).
    // `opensOffline`: it keeps a copy of itself on the device, so it is opened even when the
    // hub cannot be reached for a token, with the session it already has.
    // Returns the app's origin, or null if it must not be framed.
    function shellOrigin(app) {
        if (!app || app.shell !== true) return null;
        try {
            const u = new URL(app.origin || app.url);
            return u.protocol === 'https:' && u.hostname.endsWith('.moshly.io') ? u.origin : null;
        } catch (_) { return null; }
    }

    // Extra features an app's frame may use (iframe `allow`), from its `permissions`; only these are ever granted.
    const FRAME_PERMISSIONS = ['microphone'];
    function framePermissions(app) {
        return (Array.isArray(app?.permissions) ? app.permissions : []).filter(p => FRAME_PERMISSIONS.includes(p));
    }

    // Where the hub sends the user to open an app: the frame for shell apps, else null.
    function shellUrlFor(appUrl) {
        const app = CATALOG.find(a => a.url === appUrl);
        return shellOrigin(app) ? `/app?app=${encodeURIComponent(app.slug)}` : null;
    }

    global.MoshlyApps = Object.freeze({
        CATALOG, PLAN_APP_SLOTS, appSlotsFor, planOf, normalizeSlug, activeSlugs, findApp, lockedApps, layout,
        shellOrigin, shellUrlFor, framePermissions
    });
})(window);
