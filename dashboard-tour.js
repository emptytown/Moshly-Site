/**
 * Moshly Dashboard Tour — a short first-visit guide to the dashboard.
 *
 * Shown once per account: when it ends (finished or skipped) we save
 * profile.uxSettings.tourSeen (via MoshlyPrefs, so it follows the account to
 * every device) and mirror it in localStorage 'moshly-tour-seen' so it never
 * flashes again on this browser while /me is loading.
 *
 * Starts on the 'moshly:dashboard-ready' event (dashboard-logic.js, after /me).
 * Replay: window.MoshlyTour.start() — the "Account tour" button in Settings.
 * Preview without an account: add ?tour=1 to the URL.
 */
(function (global) {
    'use strict';

    const LS_KEY = 'moshly-tour-seen';

    // Each step points at the first visible element of `targets`; none → a centred card.
    const STEPS = [
        {
            title: 'Welcome to your Account',
            body: 'One Moshly account opens every tool. Here is a 30-second look at where things live.'
        },
        {
            targets: ['.db-topbar-apps-link'],
            title: 'Your tools',
            body: 'Your plan’s tools and the free ones open from the launcher. Tap Tools to go there — you are already signed in.'
        },
        {
            targets: ['.db-sidebar .db-nav-btn[onclick^="openAppConnectorModal"]', '#dbMobMenuBtn'],
            mobileTitle: 'My tools (in the menu)',
            title: 'My tools',
            body: 'Choose the tools in your plan. Switch one on to add it, or off to make room for another. A tool you take out of your plan stays locked until the next month.'
        },
        {
            targets: ['#pdfs'],
            title: 'AI credits and PDF exports',
            body: 'Every tool draws from this one balance. It resets at the start of each month.'
        },
        {
            targets: ['#projects-section'],
            title: 'Projects',
            body: 'A project is the band, artist, venue or festival you work for. Tools such as Quote share this list, so you set it up once.'
        }
    ];

    let i = 0, root, spot, card, lastFocus, raf = 0;

    function lsGet() { try { return localStorage.getItem(LS_KEY); } catch (_) { return null; } }
    function lsSet(v) { try { localStorage.setItem(LS_KEY, v); } catch (_) {} }

    function seen(user) {
        return !!(lsGet() || user?.profile?.uxSettings?.tourSeen);
    }

    function visible(el) {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    }

    function targetFor(step) {
        for (const sel of step.targets || []) {
            const el = document.querySelector(sel);
            if (visible(el)) return el;
        }
        return null;
    }

    function build() {
        root = document.createElement('div');
        root.className = 'mtour';
        root.innerHTML =
            '<div class="mtour-spot" aria-hidden="true"></div>' +
            '<div class="mtour-card" role="dialog" aria-modal="true" aria-labelledby="mtourTitle" aria-describedby="mtourBody" tabindex="-1">' +
                '<div class="mtour-top">' +
                    '<span class="mtour-count"></span>' +
                    `<button type="button" class="mtour-skip">${t('Skip tour')}</button>` +
                '</div>' +
                '<h2 class="mtour-title" id="mtourTitle"></h2>' +
                '<p class="mtour-body" id="mtourBody"></p>' +
                '<div class="mtour-foot">' +
                    '<div class="mtour-dots" aria-hidden="true"></div>' +
                    '<div class="mtour-actions">' +
                        `<button type="button" class="mtour-back">${t('Back')}</button>` +
                        `<button type="button" class="mtour-next">${t('Next')}</button>` +
                    '</div>' +
                '</div>' +
            '</div>';
        spot = root.querySelector('.mtour-spot');
        card = root.querySelector('.mtour-card');
        root.querySelector('.mtour-dots').innerHTML = STEPS.map(() => '<span></span>').join('');
        root.querySelector('.mtour-skip').addEventListener('click', () => end());
        root.querySelector('.mtour-back').addEventListener('click', () => go(i - 1));
        root.querySelector('.mtour-next').addEventListener('click', () => (i < STEPS.length - 1 ? go(i + 1) : end()));
        document.body.appendChild(root);
    }

    function place() {
        raf = 0;
        if (!root) return;
        const step = STEPS[i];
        const el = targetFor(step);
        const vw = window.innerWidth, vh = window.innerHeight, pad = 8, gap = 14;
        const mobile = vw <= 640;
        root.classList.toggle('mtour--center', !el);
        root.classList.toggle('mtour--mobile', mobile);

        if (!el) {
            spot.style.cssText = '';
            card.style.cssText = '';
            return;
        }
        const r = el.getBoundingClientRect();
        // Spotlight, kept inside the screen (big sections can be taller than it).
        const top = Math.max(r.top - pad, 4), left = Math.max(r.left - pad, 4);
        // On phones the card is docked at the bottom: keep the spotlight above it.
        const floor = mobile ? card.getBoundingClientRect().top - 8 : vh - 4;
        const bottom = Math.min(r.bottom + pad, floor), right = Math.min(r.right + pad, vw - 4);
        spot.style.cssText = `top:${top}px;left:${left}px;width:${Math.max(right - left, 0)}px;height:${Math.max(bottom - top, 0)}px`;

        if (mobile) { card.style.cssText = ''; return; } // docked at the bottom by CSS

        const cw = card.offsetWidth, ch = card.offsetHeight;
        let x, y;
        if (r.right + gap + cw < vw - 12) { x = r.right + gap; y = r.top; }           // right of target (sidebar)
        else if (bottom + gap + ch < vh - 12) { x = r.left; y = bottom + gap; }       // below
        else if (top - gap - ch > 12) { x = r.left; y = top - gap - ch; }             // above
        else { x = vw - cw - 24; y = vh - ch - 24; }                                  // corner
        x = Math.min(Math.max(x, 12), vw - cw - 12);
        y = Math.min(Math.max(y, 12), vh - ch - 12);
        card.style.cssText = `left:${x}px;top:${y}px`;
    }

    function schedule() { if (!raf) raf = requestAnimationFrame(place); }

    function go(n) {
        i = Math.max(0, Math.min(n, STEPS.length - 1));
        const step = STEPS[i];
        const el = targetFor(step);
        const isMenu = el && el.id === 'dbMobMenuBtn';
        root.querySelector('.mtour-count').textContent = t('{n} of {total}', { n: i + 1, total: STEPS.length });
        root.querySelector('.mtour-title').textContent = t(isMenu && step.mobileTitle ? step.mobileTitle : step.title);
        root.querySelector('.mtour-body').textContent = isMenu
            ? `${t(step.body)} ${t('Open it from the menu button.')}`
            : t(step.body);
        root.querySelectorAll('.mtour-dots span').forEach((d, k) => d.classList.toggle('on', k === i));
        root.querySelector('.mtour-back').hidden = i === 0;
        root.querySelector('.mtour-next').textContent = t(i === 0 ? 'Show me' : (i === STEPS.length - 1 ? 'Got it' : 'Next'));
        place(); // lays out the card first, so its height is known below
        if (el) {
            const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            const behavior = reduce ? 'auto' : 'smooth';
            const r = el.getBoundingClientRect(), vh = window.innerHeight;
            if (window.innerWidth <= 640) {
                // Phone: bring the target to the top, clear of the docked card.
                const room = vh - card.offsetHeight - 24;
                if (r.top < 8 || r.bottom > room) {
                    const prev = el.style.scrollMarginTop;
                    el.style.scrollMarginTop = '16px';
                    el.scrollIntoView({ block: 'start', behavior });
                    el.style.scrollMarginTop = prev;
                }
            } else if (r.top < 0 || r.bottom > vh) {
                el.scrollIntoView({ block: r.height > vh * 0.6 ? 'start' : 'center', behavior });
            }
        }
        setTimeout(schedule, 350); // after smooth scroll settles
        card.focus({ preventScroll: true });
    }

    function onKey(e) {
        if (!root) return;
        if (e.key === 'Escape') { e.preventDefault(); end(); }
        else if (e.key === 'ArrowRight') go(i + 1);
        else if (e.key === 'ArrowLeft') go(i - 1);
        else if (e.key === 'Tab') { // keep focus inside the card
            const f = [...card.querySelectorAll('button:not([hidden])')];
            if (!f.length) return;
            const first = f[0], last = f[f.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
    }

    function start() {
        if (root) return;
        lastFocus = document.activeElement;
        build();
        window.addEventListener('resize', schedule);
        window.addEventListener('scroll', schedule, true);
        document.addEventListener('keydown', onKey);
        go(0);
    }

    function end() {
        if (!root) return;
        const at = Date.now();
        lsSet(String(at));
        const user = global._currentUser;
        if (user && global.MoshlyPrefs && !user.profile?.uxSettings?.tourSeen) {
            global.MoshlyPrefs.save(user, { tourSeen: at });
        }
        window.removeEventListener('resize', schedule);
        window.removeEventListener('scroll', schedule, true);
        document.removeEventListener('keydown', onKey);
        root.remove();
        root = null;
        if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
    }

    function maybeStart(user) {
        const forced = /[?&]tour=1\b/.test(location.search);
        if (!forced && seen(user)) return;
        // Let the projects draw first so the spotlight lands on real content.
        setTimeout(start, 700);
    }

    global.addEventListener('moshly:dashboard-ready', (e) => maybeStart(e.detail?.user));
    global.MoshlyTour = Object.freeze({ start, steps: STEPS });
})(window);
