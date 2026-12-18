/**
 * Moshly Dashboard Tour — a short first-visit guide to the dashboard.
 *
 * Shown once per account: when it ends (finished or skipped) we save
 * profile.uxSettings.tourSeen (via MoshlyPrefs, so it follows the account to
 * every device) and mirror it in localStorage 'moshly-tour-seen' so it never
 * flashes again on this browser while /me is loading.
 *
 * Starts on the 'moshly:dashboard-ready' event (dashboard-logic.js, after /me).
 * Replay: window.MoshlyTour.start() — the "Dashboard tour" button in Settings.
 * Preview without an account: add ?tour=1 to the URL.
 */
(function (global) {
    'use strict';

    const LS_KEY = 'moshly-tour-seen';

    // Each step points at the first visible element of `targets`; none → a centred card.
    const STEPS = [
        {
            title: 'Welcome to your dashboard',
            body: 'One Moshly account opens every app. Here is a 30-second look at where things live.'
        },
        {
            targets: ['#apps'],
            title: 'Your apps',
            body: 'Paid apps sit in your plan\u2019s slots; free apps are open to everyone. Tap an app to open it \u2014 you are already signed in.'
        },
        {
            targets: ['.db-sidebar .db-nav-btn[onclick^="openAppConnectorModal"]', '#dbMobMenuBtn'],
            mobileTitle: 'App Connector (in the menu)',
            title: 'App Connector',
            body: 'Choose which apps fill your slots. Switch an app on to add it, off to free the slot for another.'
        },
        {
            targets: ['#pdfs'],
            title: 'AI credits and PDF exports',
            body: 'Every app draws from this one balance. It resets at the start of each month.'
        },
        {
            targets: ['#projects-section'],
            title: 'Projects',
            body: 'A project is the band, artist, venue or festival you work for. Apps such as Quote share this list, so you set it up once.'
        },
        {
            // Last step, only when Moshly is not already running as an installed app.
            id: 'install',
            when: () => !isStandalone(),
            title: 'Install Moshly',
            body: () => installHint()
        }
    ];

    // Chrome, Edge and Android fire this when the site can be installed; kept so
    // the tour's last step can offer a real "Install" button.
    let installPrompt = null;
    global.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });
    global.addEventListener('appinstalled', () => { installPrompt = null; });

    function isStandalone() {
        return global.matchMedia('(display-mode: standalone)').matches || global.navigator.standalone === true;
    }

    function isIOS() {
        const ua = navigator.userAgent;
        // iPadOS reports itself as a Mac; touch tells them apart.
        return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    }

    function installHint() {
        const why = 'It opens full screen from its own icon, like any other app.';
        if (installPrompt) return `Add Moshly to your home screen or desktop. ${why}`;
        if (isIOS()) {
            return /CriOS|FxiOS|EdgiOS/.test(navigator.userAgent)
                ? `In Safari, open moshly.io, tap Share (the square with the arrow), then \u201cAdd to Home Screen\u201d. ${why}`
                : `Tap Share (the square with the arrow) at the bottom of Safari, then \u201cAdd to Home Screen\u201d. ${why}`;
        }
        if (/Android/.test(navigator.userAgent)) {
            return `In Chrome, open the \u22ee menu and choose \u201cInstall app\u201d or \u201cAdd to Home screen\u201d. ${why}`;
        }
        if (/Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg/.test(navigator.userAgent)) {
            return `In Safari, open the File menu and choose \u201cAdd to Dock\u201d. ${why}`;
        }
        return `In Chrome or Edge, click the install icon at the right of the address bar, or open the \u22ee menu and choose \u201cInstall Moshly\u201d. ${why}`;
    }

    let steps = STEPS; // the steps that apply on this device, chosen when the tour starts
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
                    '<button type="button" class="mtour-skip">Skip tour</button>' +
                '</div>' +
                '<h2 class="mtour-title" id="mtourTitle"></h2>' +
                '<p class="mtour-body" id="mtourBody"></p>' +
                '<div class="mtour-foot">' +
                    '<div class="mtour-dots" aria-hidden="true"></div>' +
                    '<div class="mtour-actions">' +
                        '<button type="button" class="mtour-back">Back</button>' +
                        '<button type="button" class="mtour-install" hidden>Install</button>' +
                        '<button type="button" class="mtour-next">Next</button>' +
                    '</div>' +
                '</div>' +
            '</div>';
        spot = root.querySelector('.mtour-spot');
        card = root.querySelector('.mtour-card');
        root.querySelector('.mtour-dots').innerHTML = steps.map(() => '<span></span>').join('');
        root.querySelector('.mtour-skip').addEventListener('click', () => end());
        root.querySelector('.mtour-back').addEventListener('click', () => go(i - 1));
        root.querySelector('.mtour-install').addEventListener('click', install);
        root.querySelector('.mtour-next').addEventListener('click', () => (i < steps.length - 1 ? go(i + 1) : end()));
        document.body.appendChild(root);
    }

    function place() {
        raf = 0;
        if (!root) return;
        const step = steps[i];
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
        i = Math.max(0, Math.min(n, steps.length - 1));
        const step = steps[i];
        const el = targetFor(step);
        const isMenu = el && el.id === 'dbMobMenuBtn';
        root.querySelector('.mtour-count').textContent = `${i + 1} of ${steps.length}`;
        root.querySelector('.mtour-title').textContent = isMenu && step.mobileTitle ? step.mobileTitle : step.title;
        const body = typeof step.body === 'function' ? step.body() : step.body;
        root.querySelector('.mtour-body').textContent = isMenu ? body + ' Open it from the menu button.' : body;
        root.querySelectorAll('.mtour-dots span').forEach((d, k) => d.classList.toggle('on', k === i));
        root.querySelector('.mtour-back').hidden = i === 0;
        root.querySelector('.mtour-next').textContent = i === 0 ? 'Show me' : (i === steps.length - 1 ? 'Got it' : 'Next');
        root.querySelector('.mtour-install').hidden = !(step.id === 'install' && installPrompt);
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

    async function install() {
        const p = installPrompt;
        if (!p) return;
        installPrompt = null; // a prompt can be shown only once
        try { p.prompt(); await p.userChoice; } catch (_) {}
        end();
    }

    function start() {
        if (root) return;
        steps = STEPS.filter((s) => !s.when || s.when());
        i = 0;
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
        // Let the apps grid and projects draw first so the spotlight lands on real content.
        setTimeout(start, 700);
    }

    global.addEventListener('moshly:dashboard-ready', (e) => maybeStart(e.detail?.user));
    global.MoshlyTour = Object.freeze({ start, steps: STEPS });
})(window);
