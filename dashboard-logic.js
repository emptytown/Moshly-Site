/**
 * Moshly Dashboard Logic
 * Fetches real data from the Hub API and populates the UI.
 */

// --- App slots: connect, disconnect and the Peek slot ---
// The rules are on the server (functions/api/_slots.js). A paid app taken out of
// its slot is locked until the billing cycle ends, so these changes ask for confirmation first.

function formatCycleDate(ms) {
    return new Date(ms).toLocaleDateString(window.MoshlyLang.locale, { day: 'numeric', month: 'long', timeZone: 'UTC' });
}

function formatTimeLeft(ms) {
    const minutes = Math.max(0, Math.ceil((ms - Date.now()) / 60000));
    return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
}

let _pendingAppAction = null;
let _appActionWord = null; // word to type before the confirm button works, if any

// `option` is the text of a tick box, off at first; onConfirm receives whether it was ticked.
// `plansLink` adds "See plans". Without confirmLabel it only informs, with a button to close it.
function openAppActionModal({ title, text, confirmLabel = null, danger, typeToConfirm = null, option = null, plansLink = false, onConfirm = null }) {
    const overlay = document.getElementById('dbAppActionOverlay');
    if (!overlay) return;
    document.getElementById('dbAppActionTitle').textContent = title;
    document.getElementById('dbAppActionText').textContent = text;
    const btn = document.getElementById('dbAppActionConfirmBtn');
    btn.textContent = confirmLabel;
    btn.className = danger ? 'db-btn-danger' : plansLink ? 'db-btn-primary' : 'db-btn-secondary';
    btn.hidden = !confirmLabel;
    document.getElementById('dbAppActionCancelBtn').textContent = confirmLabel ? t('Cancel') : t('Close');
    document.getElementById('dbAppActionPlans').hidden = !plansLink;
    const optionEl = document.getElementById('dbAppActionOption');
    optionEl.hidden = !option;
    optionEl.querySelector('span').textContent = option || '';
    document.getElementById('dbAppActionOptionInput').checked = false;
    _appActionWord = typeToConfirm;
    document.getElementById('dbAppActionWord').textContent = typeToConfirm || '';
    document.getElementById('dbAppActionInput').value = '';
    document.getElementById('dbAppActionType').hidden = !typeToConfirm;
    overlay.classList.toggle('db-modal--typed', !!typeToConfirm);
    updateAppActionConfirm();
    _pendingAppAction = onConfirm;
    overlay.classList.add('open');
    document.body.style.overflow = 'hidden';
}

function isAppActionWordTyped() {
    return !_appActionWord || document.getElementById('dbAppActionInput').value.trim().toUpperCase() === _appActionWord;
}

window.updateAppActionConfirm = function() {
    document.getElementById('dbAppActionConfirmBtn').disabled = !isAppActionWordTyped();
};

window.closeAppActionModal = function() {
    document.getElementById('dbAppActionOverlay')?.classList.remove('open');
    // My tools may still be open underneath.
    if (!document.getElementById('dbAppConnectorOverlay')?.classList.contains('open')) document.body.style.overflow = '';
    _pendingAppAction = null;
};

window.confirmAppAction = function() {
    if (!isAppActionWordTyped()) return;
    const action = _pendingAppAction;
    const optionTicked = document.getElementById('dbAppActionOptionInput').checked;
    closeAppActionModal();
    if (action) action(optionTicked);
};

function cycleEndText() {
    const end = window._currentUser?.appAccess?.cycleEndsAt;
    return end ? formatCycleDate(end) : t('the next billing cycle');
}

window.openAppDisconnectModal = function(appSlug) {
    const app = window.MoshlyApps.findApp(appSlug);
    const overPlan = window.MoshlyApps.layout(window._currentUser).overPlan.includes(appSlug);
    openAppActionModal({
        title: t(overPlan ? 'Disconnect {tool}?' : 'Remove {tool} from your plan?', { tool: app.name }),
        text: overPlan
            ? t('Your plan has no room for this tool. Your data is kept.')
            : t('{tool} will be locked until {date}. Until then you can’t use it, add it back or try it for 24 hours. Your data is kept, and its place in your plan is free for another tool.', { tool: app.name, date: cycleEndText() }),
        confirmLabel: overPlan ? t('Disconnect tool') : t('Lock until {date}', { date: cycleEndText() }),
        danger: true,
        typeToConfirm: overPlan ? null : t('REMOVE'),
        onConfirm: () => toggleAppConnection(appSlug, false),
    });
};

// The switches in My tools: free apps change at once, paid ones ask first.
window.requestAppToggle = function(appSlug, connect) {
    const app = window.MoshlyApps.findApp(appSlug);
    if (!app || app.type === 'Free') return toggleAppConnection(appSlug, connect);
    if (!connect) return openAppDisconnectModal(appSlug);
    const peeking = window._currentUser?.peek_app === appSlug;
    openAppActionModal({
        title: t(peeking ? 'Add {tool} to your plan?' : 'Connect {tool}?', { tool: app.name }),
        text: (peeking ? `${t('Your 24-hour trial ends now and you keep everything you made.')} ` : '')
            + t('It counts as one of the {n} tools in your plan. If you disconnect it, you can’t use it again until {date}.', { n: window.MoshlyApps.appSlotsFor(window.MoshlyApps.planOf(window._currentUser)), date: cycleEndText() }),
        confirmLabel: t(peeking ? 'Add to my plan' : 'Connect tool'),
        onConfirm: () => toggleAppConnection(appSlug, true),
    });
};

// Can this tool be tried for 24 hours now? Same rules as startPeek() in functions/api/_slots.js.
function canPeek(user, slug) {
    return window.MoshlyApps.findApp(slug)?.type !== 'Free' && !window.MoshlyApps.activeSlugs(user).includes(slug) && !user.peek_app
        && !window.MoshlyApps.lockedApps(user).some(l => l.app === slug)
        && !(user.appAccess?.peeked || []).some(p => p.app === slug);
}

// A switch that can't be turned on says why, and what the user can do about it.
window.explainBlockedTool = function(appSlug) {
    const app = window.MoshlyApps.findApp(appSlug);
    const user = window._currentUser;
    if (!app || !user) return;
    const lock = window.MoshlyApps.lockedApps(user).find(l => l.app === appSlug);
    if (lock) {
        return openAppActionModal({
            title: t('{tool} is locked', { tool: app.name }),
            text: t('You took it out of your plan this month. You can add it again on {date}. Your data is kept.', { date: formatCycleDate(lock.until) }),
        });
    }
    const tryIt = canPeek(user, appSlug);
    const places = window.MoshlyApps.appSlotsFor(window.MoshlyApps.planOf(user));
    openAppActionModal({
        title: t(places ? 'Your plan is full' : '{tool} is not in the Free plan', { tool: app.name }),
        text: t(places
            ? 'Your plan has {n} tools and you are using them all. Take one out or change plan to add {tool}.'
            : 'Change plan to add {tool}.', { n: places, tool: app.name }) + (tryIt ? ` ${t('You can also try it free for 24 hours.')}` : ''),
        plansLink: true,
        confirmLabel: tryIt ? t('Try 24h') : null,
        onConfirm: () => requestPeek(appSlug),
    });
};

window.requestPeek = function(appSlug) {
    const app = window.MoshlyApps.findApp(appSlug);
    openAppActionModal({
        title: t('Try {tool} for 24 hours?', { tool: app.name }),
        text: t('The 24 hours start now. When they end, what you made in it is deleted, unless you add it to your plan first. You can try each tool once per billing cycle.'),
        confirmLabel: t('Start 24 hours'),
        onConfirm: () => savePeek('POST', { app: appSlug }),
    });
};

window.requestPeekEnd = function() {
    const app = window.MoshlyApps.findApp(window._currentUser?.peek_app);
    if (!app) return;
    openAppActionModal({
        title: t('Stop trying {tool}?', { tool: app.name }),
        text: t('What you made in it is deleted, and you can try it again on {date}.', { date: cycleEndText() }),
        confirmLabel: t('Stop and delete'),
        danger: true,
        onConfirm: () => savePeek('DELETE'),
    });
};

async function savePeek(method, body) {
    const { ok, data } = await window.MoshlyAuth.authFetch('/peek', { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!ok) _showLaunchError(data?.message || t('Something went wrong. Please try again.'));
    await refreshAppAccess();
}

// Reads the slots again after a change, because the server decides what is locked.
async function refreshAppAccess() {
    const { ok, data } = await window.MoshlyAuth.authFetch('/me');
    if (!ok || !data?.user || !window._currentUser) return;
    window._currentUser.appAccess = data.user.appAccess;
    window._currentUser.peek_app = data.user.peek_app;
    window._currentUser.apps = data.user.profile?.connectedApps || [];
    window.MoshlyAuth.setSession(data.user);
    updateAppConnectorUI(window._currentUser);
}

window._dashProjects = [];

// The Account greets with one of these, a different one on each visit.
const GREETINGS = [
    'Good to see you, {name}',
    'The crew is lucky to have you, {name}',
    'You make this look easy, {name}',
    'First on the guest list: {name}',
    'Today’s headliner: {name}',
    'The stage looks better with you, {name}',
    'Great ears, {name}',
    'Loud and clear, {name}',
    'Encore, {name}',
    'Ready when you are, {name}',
];
let _greeting = null; // kept while the page is open, so saving the profile doesn't change it

function pickGreeting() {
    let last = -1;
    try { last = Number(localStorage.getItem('moshly-greeting') ?? -1); } catch (_) {}
    const choices = GREETINGS.map((_, i) => i).filter(i => i !== last);
    const next = choices[Math.floor(Math.random() * choices.length)];
    try { localStorage.setItem('moshly-greeting', String(next)); } catch (_) {}
    return GREETINGS[next];
}

function drawGreeting(firstName) {
    _greeting = _greeting || pickGreeting();
    document.getElementById('db-greeting').textContent = t(_greeting, { name: firstName });
}

// Mirrors PLAN_LIMITS[plan].projectsLimit in functions/api/_plans.js (the server enforces it).
const PROJECT_SLOT_MAP = {
    'free': 1, 'solo': 2, 'collective': 4, 'business': 6, 'major': 15
};

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Renders both icon variants; CSS shows the one matching the active skin
// (.db-icon--brutal under html.skin-brutal, .db-icon--legacy otherwise).
function appIconImgs(app) {
    const alt = escapeHtml(app.name);
    if (!app.iconBrutal) return `<img src="${app.iconAsset}" alt="${alt}">`;
    return `<img class="db-icon--legacy" src="${app.iconAsset}" alt="${alt}" loading="lazy">` +
           `<img class="db-icon--brutal" src="${app.iconBrutal}" alt="${alt}" loading="lazy">`;
}

// App catalog + slot rules live in moshly-apps.js (shared with the launcher).
const APP_CATALOG = window.MoshlyApps.CATALOG;

function _showLaunchError(msg) {
    const existing = document.getElementById('_sso-error-toast');
    if (existing) existing.remove();
    const el = document.createElement('div');
    el.id = '_sso-error-toast';
    el.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#1a1a2e;color:#ff6b6b;border:1px solid #ff6b6b;border-radius:8px;padding:12px 20px;font-size:14px;z-index:9999;box-shadow:0 4px 12px rgba(0,0,0,.4)';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 5000);
}

// Opened from the launcher (/dashboard?open_connector=1): My tools is the whole page
// and closing it goes back to the launcher. See .connector-direct in dashboard.css.
const connectorDirect = document.documentElement.classList.contains('connector-direct');

async function initDashboard() {
    if (connectorDirect) window.openAppConnectorModal();

    // 1. Guard: Ensure session
    const ok = await window.MoshlyAuth.requireSession('/login');
    if (!ok) return;

    // Update Date Greeting
    const dateEl = document.getElementById('db-date');
    if (dateEl) {
        const now = new Date();
        const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
        dateEl.textContent = now.toLocaleDateString(window.MoshlyLang.locale, options);
    }

    // 2. Fetch User Data (Profiles, Quotas, Workspaces)
    // requireSession above already ensures we have a valid _accessToken.
    const { ok: fetchOk, data } = await window.MoshlyAuth.authFetch('/me');
    if (!fetchOk) {
        console.error('Failed to fetch dashboard data');
        const list = document.getElementById('dbMoshlyAppsList');
        if (list) list.innerHTML = '<div class="db-connector-empty">' + t('Could not load your tools. Please try again.') + '</div>';
        return;
    }

    const { user } = data;
    
    // Skin, theme and empty-slot count come from the account (moshly-prefs.js) so the
    // simple dash shows the same choices on every device. Seed the account the first time.
    window.MoshlyPrefs.syncFromServer(user, { seed: true });
    // Another language was chosen on another device: draw the page again in it.
    if (window.MoshlyLang.stale()) { location.reload(); return; }
    initPrefToggles(user);
    initNewsletterSwitch();

    if (user.profile) {
        user.apps = Array.isArray(user.profile.connectedApps) ? user.profile.connectedApps : [];
    }

    window._currentUser = user; // Store globally for UI updates
    // Admin link: god accounts only. The /admin page and its API check the role again.
    ['db-admin-link', 'db-admin-link-mob'].forEach(id => {
        const link = document.getElementById(id);
        if (link) link.hidden = user.role !== 'god';
    });
    updateProfileUI(user);
    updateQuotasUI(user.subscription);
    updateSubscriptionUI(user.subscription);
    updateAppConnectorUI(user);

    // 3. Setup Sidebars and Theme
    initSidebarControls();
    initDashboardTheme();
    initUXSettings();

    // 4. Fetch Projects
    fetchProjects();

    // 5. First-visit tour (dashboard-tour.js) waits for this. It is about the Account, so not over My tools.
    if (!connectorDirect) window.dispatchEvent(new CustomEvent('moshly:dashboard-ready', { detail: { user } }));
}

async function fetchProjects() {
    const { ok, data } = await window.MoshlyAuth.authFetch('/projects');
    if (ok) {
        updateProjectsUI(data.projects);
    }
}

/** The project's own image, or the icon of its type. */
function projectPicture(project) {
    return project.image ? `<img alt="" class="db-proj-pic" src="${escapeHtml(project.image)}">` : getProjectIcon(project.type);
}

function buildProjectBar(project) {
    const icon = projectPicture(project);
    const mode = project.unfinished ? 'edit' : 'view'; // made in a tool with only its name: opens ready to finish
    const typeLabel = getProjectTypeLabel(project.type);
    const meta = project.unfinished ? t('Finish setting up') : [typeLabel, project.location].filter(Boolean).join(' · ');
    const safeId = escapeHtml(project.id);

    return `
        <div class="db-proj-bar" role="button" tabindex="0" onclick="openProjectModal('${safeId}','${mode}')"
             onkeydown="if(event.key==='Enter'||event.key===' ')openProjectModal('${safeId}','${mode}')">
            <div class="db-proj-icon">${icon}</div>
            <div class="db-proj-bar-info">
                <div class="db-proj-name">${escapeHtml(project.name)}</div>
                ${meta ? `<div class="db-proj-meta">${escapeHtml(meta)}</div>` : ''}
            </div>
            <div class="db-proj-bar-actions">
                <button class="db-proj-bar-btn" title="${t('Edit')}"
                    onclick="event.stopPropagation(); openProjectModal('${safeId}','edit')" type="button">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                    </svg>
                </button>
                <button class="db-proj-bar-btn db-proj-bar-btn--delete" title="${t('Delete')}"
                    onclick="event.stopPropagation(); deleteProject('${safeId}')" type="button">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/>
                        <path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/>
                    </svg>
                </button>
            </div>
        </div>`;
}

function buildEmptyProjectSlot() {
    return `
        <button class="db-proj-bar db-proj-bar--empty" onclick="openProjectModal()" type="button">
            <span class="db-proj-bar-plus">+</span>
            <span class="db-proj-bar-empty-label">${t('New Project')}</span>
        </button>`;
}

function updateProjectsUI(projects) {
    const slotListEl = document.getElementById('dbProjSlotList');
    const availEl = document.getElementById('dbProjAvail');

    const plan = (window._currentUser?.subscription?.plan || 'free').toLowerCase();
    // Admins have the top plan's projects whatever their plan says (projectSlots in functions/api/_plans.js)
    const totalSlots = ['god', 'semi_god'].includes(window._currentUser?.role) ? PROJECT_SLOT_MAP.major : (PROJECT_SLOT_MAP[plan] ?? 1);
    const used = projects ? projects.length : 0;
    const remaining = Math.max(0, totalSlots - used);

    window._dashProjects = projects || [];

    if (availEl) availEl.textContent = `${used} / ${totalSlots}`;

    if (slotListEl) {
        let html = (projects || []).map(buildProjectBar).join('');
        if (remaining > 0) html += buildEmptyProjectSlot();
        slotListEl.innerHTML = html;
    }

    // Keep the Projects panel in sync
    const countEl = document.getElementById('dbProjectsManagerCount');
    const footerEl = document.getElementById('dbProjectsManagerFooter');
    drawProjectCards();
    if (countEl) countEl.textContent = t(remaining > 0 ? '{used} of {total} in your plan' : '{used} of {total}: your plan is full', { used, total: totalSlots });
    if (footerEl) footerEl.hidden = remaining === 0;
}

const PROJECTS_EMPTY_CARD = `<li class="db-pm-empty"><strong>${t('No projects yet')}</strong>${t('Create the first one and your tools can fill in its details for you.')}</li>`;

// The shows of the Projects panel: null until they load, false if they can't be loaded
let _projectShows = null;
let _openShows = ''; // '<project id>:next' or ':past', the list that is open

function drawProjectCards() {
    const list = document.getElementById('dbProjectsManagerList');
    const projects = window._dashProjects || [];
    if (list) list.innerHTML = projects.length ? projects.map(buildProjectCard).join('') : PROJECTS_EMPTY_CARD;
}

/** Read again each time the panel opens: a tool or the Shows page may have changed them. */
async function loadProjectShows() {
    const { ok, data } = await window.MoshlyAuth.authFetch('/shows');
    if (ok) _projectShows = data.shows;
    else if (!_projectShows) _projectShows = false;
    drawProjectCards();
}
window.loadProjectShows = loadProjectShows;

function toggleProjectShows(key) {
    _openShows = _openShows === key ? '' : key;
    drawProjectCards();
    document.querySelector(`[data-shows="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}
window.toggleProjectShows = toggleProjectShows;

/** "Next shows" and "Past shows" of a project; one list open at a time. Same split and order as the Shows page. */
function buildProjectShows(project) {
    if (_projectShows === null) return `<div class="db-pm-shows"><p>${t('Loading shows…')}</p></div>`;
    if (!_projectShows) return `<div class="db-pm-shows"><p>${t('The shows could not be loaded.')} <button onclick="loadProjectShows()" type="button">${t('Try again')}</button></p></div>`;

    const now = new Date();
    const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
    const all = _projectShows.filter(s => s.projectId === project.id)
        .sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1));
    const groups = {
        next: { label: t('Next shows'), none: t('No shows coming up.'), shows: all.filter(s => s.date >= today) },
        past: { label: t('Past shows'), none: t('No past shows.'), shows: all.filter(s => s.date < today).reverse() }
    };
    const open = Object.keys(groups).find(which => _openShows === `${project.id}:${which}`);
    const day = date => new Date(`${date}T12:00`).toLocaleDateString(window.MoshlyLang.locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

    return `
        <div class="db-pm-shows">
            ${Object.entries(groups).map(([which, group]) => {
                const key = escapeHtml(`${project.id}:${which}`);
                return `<button aria-expanded="${which === open}" class="db-pm-tab" data-shows="${key}" onclick="toggleProjectShows('${key}')" type="button">${group.label} <b>${group.shows.length}</b></button>`;
            }).join('')}
        </div>
        ${open ? `<ul class="db-pm-showlist">
            ${groups[open].shows.map(show => `<li><a href="/shows?show=${encodeURIComponent(show.id)}"><strong>${escapeHtml(show.title)}</strong><span>${escapeHtml([day(show.date), show.location].filter(Boolean).join(' · '))}</span></a></li>`).join('') || `<li><p>${groups[open].none}</p></li>`}
            <li><a class="db-pm-all" href="/shows?project=${encodeURIComponent(project.id)}">${t('Open in Shows →')}</a></li>
        </ul>` : ''}`;
}

/** One project in the Projects panel: the card opens it, the pencil edits it, its shows are below. */
function buildProjectCard(project) {
    const safeId = escapeHtml(project.id);
    const name = escapeHtml(project.name);
    const team = Array.isArray(project.team) ? project.team.length : 0;
    const details = [project.genre, team && t('{n} in the team', { n: team })].filter(Boolean).join(' · ');

    return `
        <li class="m-card db-pm-card">
            <div class="db-pm-top">
            <button class="db-pm-open" onclick="openProjectModal('${safeId}','${project.unfinished ? 'edit' : 'view'}')" type="button">
                <span class="db-pm-pic">${projectPicture(project)}</span>
                <span class="db-pm-text">
                    <strong>${name}</strong>
                    <span>${escapeHtml([getProjectTypeLabel(project.type), project.location].filter(Boolean).join(' · '))}</span>
                    ${details ? `<small>${escapeHtml(details)}</small>` : ''}
                    ${project.unfinished ? `<span class="db-pm-todo">${t('Finish setting up')}</span>` : ''}
                </span>
            </button>
            <button aria-label="${t('Edit {name}', { name })}" class="db-pm-edit" onclick="openProjectModal('${safeId}','edit')" type="button">
                <svg aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>
            </button>
            </div>
            ${buildProjectShows(project)}
        </li>`;
}

// Line icons (Lucide, ISC), the same family as the Radial Dial's
const PROJECT_TYPES = {
    artist: { label: 'Artist', icon: '<path d="m11 7.601-5.994 8.19a1 1 0 0 0 .1 1.298l.817.818a1 1 0 0 0 1.314.087L15.09 12"/><path d="M16.5 21.174C15.5 20.5 14.372 20 13 20c-2.058 0-3.928 2.356-6 2-2.072-.356-2.775-3.369-1.5-4.5"/><circle cx="16" cy="7" r="5"/>' },
    band: { label: 'Band', icon: '<path d="m11.9 12.1 4.514-4.514"/><path d="M20.1 2.3a1 1 0 0 0-1.4 0l-1.114 1.114A2 2 0 0 0 17 4.828v1.344a2 2 0 0 1-.586 1.414A2 2 0 0 1 17.828 7h1.344a2 2 0 0 0 1.414-.586L21.7 5.3a1 1 0 0 0 0-1.4z"/><path d="m6 16 2 2"/><path d="M8.2 9.9C8.7 8.8 9.8 8 11 8c2.8 0 5 2.2 5 5 0 1.2-.8 2.3-1.9 2.8l-.9.4A2 2 0 0 0 12 18a4 4 0 0 1-4 4c-3.3 0-6-2.7-6-6a4 4 0 0 1 4-4 2 2 0 0 0 1.8-1.2z"/><circle cx="11.5" cy="12.5" r=".5" fill="currentColor"/>' },
    theatre_company: { label: 'Theatre Company', icon: '<path d="M10 11h.01"/><path d="M14 6h.01"/><path d="M18 6h.01"/><path d="M6.5 13.1h.01"/><path d="M22 5c0 9-4 12-6 12s-6-3-6-12c0-2 2-3 6-3s6 1 6 3"/><path d="M17.4 9.9c-.8.8-2 .8-2.8 0"/><path d="M10.1 7.1C9 7.2 7.7 7.7 6 8.6c-3.5 2-4.7 3.9-3.7 5.6 4.5 7.8 9.5 8.4 11.2 7.4.9-.5 1.9-2.1 1.9-4.7"/><path d="M9.1 16.5c.3-1.1 1.4-1.7 2.4-1.4"/>' },
    venue: { label: 'Venue', icon: '<path d="M3 22h18"/><path d="M6 18v-7"/><path d="M10 18v-7"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="m12 2 8 5H4z"/>' },
    festival: { label: 'Festival', icon: '<path d="M3.5 21 14 3"/><path d="M20.5 21 10 3"/><path d="M15.5 21 12 15l-3.5 6"/><path d="M2 21h20"/>' },
    production_house: { label: 'Production House', icon: '<path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z"/><path d="m6.2 5.3 3.1 3.9"/><path d="m12.4 3.4 3.1 4"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>' },
    agency: { label: 'Agency', icon: '<path d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"/><circle cx="12" cy="12" r="10"/>' }
};
const PROJECT_FOLDER_ICON = '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>';

function getProjectIcon(type) {
    return `<svg class="db-type-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PROJECT_TYPES[type]?.icon || PROJECT_FOLDER_ICON}</svg>`;
}

function getProjectTypeLabel(type) {
    return t(PROJECT_TYPES[type]?.label || '') || (type ? type.charAt(0).toUpperCase() + type.slice(1) : '');
}

document.querySelectorAll('.db-proj-type-btn[data-type]').forEach(btn => {
    btn.insertAdjacentHTML('afterbegin', `<span class="db-type-icon">${getProjectIcon(btn.dataset.type)}</span>`);
});

async function submitCreateProject() {
    const name = document.getElementById('dbProjName').value;
    const typeBtn = document.querySelector('.db-proj-type-btn.active');
    const type = typeBtn ? typeBtn.getAttribute('data-type') : null;
    const genre = document.getElementById('dbProjGenre').value;
    const location = document.getElementById('dbProjBasedOn').value;
    const description = document.getElementById('dbProjDesc').value;
    const notes = document.getElementById('dbProjNotes').value;

    // Collect Team
    const team = [];
    document.querySelectorAll('#dbProjTeamRows .db-proj-dyn-row').forEach(row => {
        const active = row.querySelector('.db-proj-switch input').checked;
        const memberName = row.querySelector('.db-proj-team-name').value;
        const role = row.querySelector('.db-proj-team-role').value;
        const fee = row.querySelector('.db-proj-team-fee').value;
        if (memberName || role) {
            team.push({ active, name: memberName, role, fee });
        }
    });

    // Collect Extra Fields
    const extraFields = [];
    document.querySelectorAll('#dbProjExtraFields .db-proj-dyn-row').forEach(row => {
        const active = row.querySelector('.db-proj-switch input').checked;
        const key = row.querySelector('.db-proj-extra-key').value;
        const val = row.querySelector('.db-proj-extra-val').value;
        const sizeBtn = row.querySelector('.db-proj-size-btn.active');
        const size = sizeBtn ? sizeBtn.textContent : 'S';
        if (key) {
            extraFields.push({ active, key, value: val, size });
        }
    });

    // Collect AI Chips
    const aiContextRules = [];
    document.querySelectorAll('.db-proj-ai-chip').forEach(chip => {
        if (chip.dataset.rule) aiContextRules.push(chip.dataset.rule);
    });

    if (!name || !type) {
        alert(t('Please enter a project name and select a type.'));
        return;
    }

    const btn = document.getElementById('dbProjConfirmBtn');
    const originalText = btn.textContent;
    btn.textContent = t('Creating...');
    btn.disabled = true;

    try {
        const { ok, data } = await window.MoshlyAuth.authFetch('/projects', {
            method: 'POST',
            body: JSON.stringify({
                name,
                type,
                genre,
                location,
                description,
                notes,
                team,
                extraFields,
                aiContextRules,
                color: _projectColor,
                image: _projectImageChange
            })
        });

        if (ok) {
            alert(t('Project created successfully!'));
            closeProjectModal();
            fetchProjects(); // Refresh the list
        } else {
            alert(data.message || data.error || t('Failed to create project.'));
        }
    } catch (err) {
        console.error('Project creation error:', err);
        alert(t('An error occurred.'));
    } finally {
        btn.textContent = originalText;
        btn.disabled = false;
    }
}

window.submitCreateProject = submitCreateProject;

// UI Stubs for complex project fields
window.addProjectExtraFieldRow = () => {
    const list = document.getElementById('dbProjExtraFields');
    if (!list) return;
    const row = document.createElement('div');
    row.className = 'db-proj-dyn-row db-proj-dyn-row--extra';
    row.innerHTML = `
        <label class="db-proj-switch db-proj-switch--labeled">
            <input type="checkbox" checked onchange="this.closest('.db-proj-dyn-row--extra').classList.toggle('db-proj-card--inactive',!this.checked)">
            <span class="db-proj-switch-label">${t('Active')}</span>
            <span class="db-proj-switch-track"></span>
        </label>
        <input type="text" class="db-proj-input db-proj-extra-key" placeholder="${t('Field name (e.g. Rider)')}">
        <input type="text" class="db-proj-input db-proj-extra-val" placeholder="${t('Value (e.g. Link)')}">
        <div class="db-proj-size-toggle" style="display:flex;">
            <button class="db-proj-size-btn active" onclick="this.parentElement.querySelectorAll('button').forEach(b=>b.classList.remove('active'));this.classList.add('active')" type="button">S</button>
            <button class="db-proj-size-btn" onclick="this.parentElement.querySelectorAll('button').forEach(b=>b.classList.remove('active'));this.classList.add('active')" type="button">M</button>
        </div>
        <button class="db-proj-remove" onclick="this.parentElement.remove()" type="button">×</button>
    `;
    list.appendChild(row);
};

window.addProjectTeamRow = () => {
    const list = document.getElementById('dbProjTeamRows');
    if (!list) return;
    const row = document.createElement('div');
    row.className = 'db-proj-dyn-row db-proj-team-card';
    row.innerHTML = `
        <button class="db-proj-team-line" onclick="openProjectTeamRow(this.closest('.db-proj-team-card'))" type="button">
            <span class="db-proj-team-line-who"><strong></strong><span></span></span>
            <span class="db-proj-team-line-fee"></span>
        </button>
        <div class="db-proj-card-row">
            <input type="text" class="db-proj-input db-proj-team-name" placeholder="${t('Name')}">
            <label class="db-proj-switch db-proj-switch--labeled">
                <input type="checkbox" checked onchange="this.closest('.db-proj-team-card').classList.toggle('db-proj-card--inactive',!this.checked)">
                <span class="db-proj-switch-label">${t('Active')}</span>
                <span class="db-proj-switch-track"></span>
            </label>
        </div>
        <div class="db-proj-card-row">
            <input type="text" class="db-proj-input db-proj-team-role" placeholder="${t('Role')}">
            <input type="number" class="db-proj-input db-proj-team-fee" placeholder="0" min="0" inputmode="decimal" aria-label="${t('Fee per show')}">
            <button class="db-proj-card-remove" onclick="this.closest('.db-proj-team-card').remove(); updateProjectTeamSummary();" type="button" aria-label="${t('Remove member')}">×</button>
        </div>
    `;
    list.appendChild(row);
    openProjectTeamRow(row);
};

/** Each member is one line; the open one shows its fields. Null closes them all. */
window.openProjectTeamRow = (open) => {
    document.querySelectorAll('#dbProjTeamRows .db-proj-team-card').forEach(row => {
        const value = (field) => row.querySelector(`.db-proj-team-${field}`).value.trim();
        const name = value('name'), role = value('role'), fee = Number(value('fee'));
        row.querySelector('.db-proj-team-line strong').textContent = name || role;
        row.querySelector('.db-proj-team-line-who span').textContent = name ? role : '';
        row.querySelector('.db-proj-team-line-fee').textContent = fee
            ? new Intl.NumberFormat(window.MoshlyLang.locale, { maximumFractionDigits: 2 }).format(fee) : '';
        // Someone without a name or role yet stays open
        row.classList.toggle('is-closed', row !== open && !!(name || role));
    });
};

window.updateProjectTeamSummary = () => {
    const rows = document.querySelectorAll('#dbProjTeamRows .db-proj-dyn-row');
    const summary = document.getElementById('dbProjTeamSummary');
    const readonly = !!summary?.closest('.is-readonly');
    if (summary) {
        summary.textContent = rows.length ? t(rows.length === 1 ? '1 member' : '{n} members', { n: rows.length }) + (readonly ? '' : ` · ${t('tap one to edit')}`) : t('Nobody yet');
    }
};

window.addAiContextRule = () => {
    const input = document.getElementById('dbProjAiRuleInput');
    const val = input?.value.trim();
    if (val) {
        window.addAiContextChip(val);
        input.value = '';
    }
};

window.addAiContextChip = (rule) => {
    const chips = document.getElementById('dbProjAiChips');
    if (!chips) return;
    const chip = document.createElement('div');
    chip.className = 'db-proj-ai-chip';
    chip.dataset.rule = rule;
    const remove = document.createElement('span');
    remove.textContent = '×';
    remove.onclick = () => chip.remove();
    chip.append(`${rule} `, remove);
    chips.appendChild(chip);
};

function initSidebarControls() {
    // Collapse / Expand Sidebar
    const collapseBtn = document.getElementById('dbCollapseBtn');
    const sidebar = document.getElementById('dbSidebar');
    if (collapseBtn && sidebar) {
        collapseBtn.addEventListener('click', () => {
            const isCollapsed = sidebar.classList.toggle('collapsed');
            localStorage.setItem('moshly-sidebar-collapsed', isCollapsed);
        });

        // Restore state
        if (localStorage.getItem('moshly-sidebar-collapsed') === 'true') {
            sidebar.classList.add('collapsed');
        }
    }

    // Sign Out
    const signoutBtns = document.querySelectorAll('.db-signout-btn, .db-mob-drawer-footer-btn.signout');
    signoutBtns.forEach(btn => {
        btn.addEventListener('click', signOut);
    });
}

function signOut() {
    openSignOutConfirmation();
}

/**
 * SIGN OUT CONFIRMATION FLOW
 */
window.openSignOutConfirmation = function() {
    const overlay = document.getElementById('dbSignOutOverlay');
    if (overlay) {
        overlay.classList.add('open');
        document.body.style.overflow = 'hidden';
    }
};

window.closeSignOutConfirmation = function() {
    const overlay = document.getElementById('dbSignOutOverlay');
    if (overlay) {
        overlay.classList.remove('open');
        document.body.style.overflow = '';
        
        // Reset modal content in case it was showing "See you soon"
        setTimeout(() => {
            const title = document.getElementById('signOutTitle');
            const message = document.getElementById('signOutMessage');
            const footer = overlay.querySelector('.db-modal-footer');
            if (title) title.innerText = t('Sign Out');
            if (message) message.innerText = t('Are you sure you want to sign out?');
            if (footer) footer.style.display = 'flex';
        }, 300);
    }
};

window.confirmSignOut = function() {
    const title = document.getElementById('signOutTitle');
    const message = document.getElementById('signOutMessage');
    const footer = document.querySelector('#dbSignOutOverlay .db-modal-footer');

    if (title) title.innerText = t('Logging out...');
    if (message) message.innerText = t('You will be logged out immediately. See you soon!');
    if (footer) footer.style.display = 'none';

    // Delay to let user read the message
    setTimeout(() => {
        if (window.MoshlyAuth && window.MoshlyAuth.logout) {
            window.MoshlyAuth.logout();
        } else {
            // Fallback
            localStorage.removeItem('moshly_token');
            localStorage.removeItem('moshly_user');
            sessionStorage.clear();
            window.location.href = '/login';
        }
    }, 2000);
};

function initDashboardTheme() {
    const themeBtn = document.getElementById('dbThemeBtn');
    const mobThemeBtn = document.getElementById('dbMobThemeBtn');

    // toggleTheme (moshly-ui.js) flips the class; then persist the result to the account.
    const persistTheme = () => {
        const theme = document.documentElement.classList.contains('theme-light') ? 'light' : 'dark';
        if (window._currentUser && window.MoshlyPrefs) window.MoshlyPrefs.save(window._currentUser, { theme });
    };
    [themeBtn, mobThemeBtn].forEach(btn => {
        if (!btn) return;
        btn.addEventListener('click', toggleTheme);
        btn.addEventListener('click', persistTheme);
    });

    // Initial UI sync
    const isLight = document.documentElement.classList.contains('theme-light');
    updateDashboardThemeUI(isLight);
}

// --- Visibility switches (Searchable Profile, Join Moshly Metaverse) ---
// Saved in profile.uxSettings so they survive reloads and devices.
// Not on the page for now: nothing in Moshly reads these choices yet. Saved values are kept.
const PREF_TOGGLE_DEFAULTS = { searchable: true, metaverse: false };

function setPrefToggleUI(btn, on) {
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
}

function initPrefToggles(user) {
    const ux = user?.profile?.uxSettings || {};
    document.querySelectorAll('.db-app-switch[data-pref]').forEach(btn => {
        const key = btn.dataset.pref;
        const value = typeof ux[key] === 'boolean' ? ux[key] : PREF_TOGGLE_DEFAULTS[key];
        setPrefToggleUI(btn, !!value);
        if (btn.dataset.bound) return;
        btn.dataset.bound = '1';
        btn.addEventListener('click', () => {
            const on = btn.getAttribute('aria-checked') !== 'true';
            setPrefToggleUI(btn, on);
            if (window._currentUser) window.MoshlyPrefs.save(window._currentUser, { [key]: on });
        });
    });
}

// News by email: off until the account says yes (api/newsletter.js).
async function initNewsletterSwitch() {
    const btn = document.getElementById('newsletterSwitch');
    if (!btn || btn.dataset.bound) return;
    btn.dataset.bound = '1';
    const loaded = await window.MoshlyAuth.authFetch('/newsletter');
    if (!loaded.ok) return; // stays disabled: we don't know the choice
    setPrefToggleUI(btn, loaded.data.subscribed);
    btn.disabled = false;
    btn.addEventListener('click', async () => {
        const on = btn.getAttribute('aria-checked') !== 'true';
        setPrefToggleUI(btn, on);
        btn.disabled = true;
        const { ok } = await window.MoshlyAuth.authFetch('/newsletter', { method: 'PUT', body: JSON.stringify({ subscribed: on }) });
        btn.disabled = false;
        if (ok) return;
        setPrefToggleUI(btn, !on);
        window.alert(t('Could not save. Try again.'));
    });
}

// --- Dashboard skins: "brutal" (Neo Brut, default) and "legacy" (Legacy Purple) ---
const DASHBOARD_SKINS = ['brutal', 'legacy'];

function getDashboardSkin() {
    const root = document.documentElement;
    return DASHBOARD_SKINS.find(s => root.classList.contains('skin-' + s)) || 'brutal';
}

function setDashboardSkin(skin) {
    if (!DASHBOARD_SKINS.includes(skin)) skin = 'brutal';
    const root = document.documentElement;
    DASHBOARD_SKINS.forEach(s => root.classList.toggle('skin-' + s, s === skin));
    try { localStorage.setItem('moshly-skin', skin); } catch (_) {}
    updateDashboardSkinUI(skin);
    // Persist to the account so the simple dash (launcher) reflects it everywhere.
    if (window._currentUser && window.MoshlyPrefs) window.MoshlyPrefs.save(window._currentUser, { skin });
}

function updateDashboardSkinUI(skin) {
    document.querySelectorAll('.db-skin-opt[data-skin]').forEach(btn => {
        const active = btn.dataset.skin === skin;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-checked', active ? 'true' : 'false');
    });
}

function initDashboardSkin() {
    document.querySelectorAll('.db-skin-opt[data-skin]').forEach(btn => {
        btn.addEventListener('click', () => setDashboardSkin(btn.dataset.skin));
    });
    updateDashboardSkinUI(getDashboardSkin());
}

function initLanguageSwitch() {
    document.querySelectorAll('.db-skin-opt[data-lang]').forEach(btn => {
        const active = btn.dataset.lang === MoshlyLang.lang;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-checked', active ? 'true' : 'false');
        btn.addEventListener('click', () => MoshlyLang.pick(btn.dataset.lang));
    });
}

window.setDashboardSkin = setDashboardSkin;

// Skin switching is purely client-side, so wire it up independently of the /me fetch.
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { initDashboardSkin(); initLanguageSwitch(); });
} else {
    initDashboardSkin();
    initLanguageSwitch();
}

function initUXSettings() {
    const emptySlotsSetting = localStorage.getItem('moshly_setting_empty_slots') || '12';
    const select = document.getElementById('dbSettingEmptySlots');
    if (select) {
        select.value = emptySlotsSetting;
    }
}

async function updateUXSettings() {
    const select = document.getElementById('dbSettingEmptySlots');
    if (select) {
        const val = select.value;
        localStorage.setItem('moshly_setting_empty_slots', val);
        
        // Persist to server
        if (window._currentUser) {
            const currentUxSettings = window._currentUser.profile?.uxSettings || {};
            const newUxSettings = { ...currentUxSettings, emptySlots: val };
            
            try {
                const { ok } = await window.MoshlyAuth.authFetch('/me', {
                    method: 'PATCH',
                    body: JSON.stringify({ uxSettings: newUxSettings })
                });
                if (ok) {
                    if (!window._currentUser.profile) window._currentUser.profile = {};
                    window._currentUser.profile.uxSettings = newUxSettings;
                }
            } catch (err) {
                console.error('Failed to save UX settings to server:', err);
            }
        }

        // Close modal after saving
        if (window.closeProjectContextModal) {
            window.closeProjectContextModal();
        }
    }
}

function updateDashboardThemeUI(isLight) {
    const sunIcons = document.querySelectorAll('#dbThemeIconSun, #dbMobThemeIconSun, .db-theme-sun');
    const moonIcons = document.querySelectorAll('#dbThemeIconMoon, #dbMobThemeIconMoon, .db-theme-moon');
    const labels = document.querySelectorAll('#dbThemeLabel, #dbMobThemeLabel, .db-theme-label');

    sunIcons.forEach(el => el.classList.toggle('db-hidden', !isLight));
    moonIcons.forEach(el => el.classList.toggle('db-hidden', isLight));
    labels.forEach(el => el.textContent = t(isLight ? 'Dark Mode' : 'Light Mode'));
}

function updateProfileUI(user) {
    const nameEls = document.querySelectorAll('.db-user-name, .db-mob-drawer-uname, .db-profile-pname');
    const planEls = document.querySelectorAll('.db-user-plan, .db-mob-drawer-uplan');
    const avatarEls = document.querySelectorAll('.db-user-avatar, .db-mob-drawer-avatar, .db-profile-avatar');

    const firstName = user.profile?.firstName || user.name?.split(' ')[0] || user.email.split('@')[0];
    const displayName = user.name || firstName || user.email.split('@')[0];
    
    nameEls.forEach(el => el.textContent = displayName);
    drawGreeting(firstName);

    planEls.forEach(el => {
        el.textContent = t('{plan} plan', { plan: user.subscription?.plan || 'Free' }).toUpperCase();
        el.className = `db-user-plan db-plan-${user.subscription?.plan || 'free'}`;
    });

    // Update Avatar
    const updateAvatars = (url) => {
        avatarEls.forEach(el => {
            el.style.backgroundImage = url ? `url(${url})` : '';
            el.style.backgroundSize = 'cover';
            el.textContent = url ? '' : initials;
        });
        // Profile Panel Avatar
        const panelAvatar = document.getElementById('dbPanelAvatar');
        if (panelAvatar) {
            panelAvatar.style.backgroundImage = url ? `url(${url})` : '';
            panelAvatar.style.backgroundSize = 'cover';
            panelAvatar.textContent = url ? '' : initials;
        }
    };

    const initials = (user.name || user.email)
        .split(' ')
        .map(n => n[0])
        .join('')
        .toUpperCase()
        .slice(0, 2);

    if (user.avatarUrl) {
        updateAvatars(user.avatarUrl);
    } else {
        updateAvatars(null);
    }

    // Update Profile Panel Info
    const panelName = document.getElementById('dbPanelName');
    const panelEmail = document.getElementById('dbPanelEmail');
    if (panelName) panelName.textContent = displayName;
    if (panelEmail) panelEmail.textContent = user.email;

    // View Mode Fields
    const fieldMapping = {
        'dbPanelViewFirstName': user.profile?.firstName || '—',
        'dbPanelViewLastName': user.profile?.lastName || '—',
        'dbPanelViewName': user.name || '—',
        'dbPanelViewEmail': user.email || '—',
        'dbPanelViewJobTitle': user.profile?.jobTitle || '—',
        'dbPanelViewOrg': user.profile?.organization || '—',
        'dbPanelViewLocation': user.profile?.location || '—',
        'dbPanelViewSkills': user.profile?.skills || '—'
    };
    for (const [id, val] of Object.entries(fieldMapping)) {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    }

    // Dashboard Cards (using data-field)
    document.querySelectorAll('[data-field]').forEach(el => {
        const field = el.getAttribute('data-field');
        if (field === 'org') el.textContent = user.profile?.organization || '—';
        if (field === 'job_title') el.textContent = user.profile?.jobTitle || '—';
        if (field === 'skills') el.textContent = user.profile?.skills || '—';
        if (field === 'location') el.textContent = user.profile?.location || '—'; if (field === 'email') el.textContent = user.email || '—';
    });
}

// Both quotas are shown the same way: what is left.
function quotasLeft(sub) {
    const quota = (used, limit) => {
        const left = Math.max(0, limit - used);
        return { left, limit, text: limit ? t('{left} of {limit} left', { left: formatNumber(left), limit: formatNumber(limit) }) : t('Not in your plan') };
    };
    return {
        pdf: quota(sub.pdfExportsUsed || 0, sub.pdfExportsLimit ?? 0),
        ai: quota(sub.aiCreditsUsed || 0, sub.aiCreditsLimit ?? 50),
    };
}

function updateQuotasUI(sub) {
    if (!sub) return;
    updateQuotasCardUI(sub);

    const draw = ({ left, limit, text }, num, denom, ring, note) => {
        if (num) num.textContent = formatNumber(left);
        if (denom) denom.textContent = ` / ${formatNumber(limit)}`;
        if (note) note.textContent = text;
        if (ring) {
            const circumference = 2 * Math.PI * 35;
            ring.style.strokeDasharray = `${circumference} ${circumference}`;
            ring.style.strokeDashoffset = circumference * (1 - (limit ? left / limit : 0));
        }
    };
    const el = id => document.getElementById(id);
    const { pdf, ai } = quotasLeft(sub);
    draw(pdf, document.querySelector('.db-pdf-ring-num'), el('db-pdf-ring-denom'), el('pdfRingFill'), el('db-pdf-sub'));
    draw(ai, el('db-ai-ring-num'), el('db-ai-ring-denom'), el('aiRingFill'), el('db-ai-sub'));
}

// Quotas start again at the beginning of each calendar month, UTC (_subscription.js).
function quotaResetDate(month = 'long') {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toLocaleDateString(window.MoshlyLang.locale, { day: 'numeric', month, timeZone: 'UTC' });
}

function updateSubscriptionUI(sub) {
    const planNameEl = document.getElementById('db-billing-plan-name');
    const planRenewEl = document.getElementById('db-plan-renew-sub');
    const planPriceEl = document.getElementById('db-billing-price');
    
    if (planNameEl) {
        planNameEl.textContent = t('{plan} plan', { plan: (sub?.plan || 'Free').charAt(0).toUpperCase() + (sub?.plan || 'Free').slice(1) });
    }

    if (planPriceEl) {
        const prices = { 'free': '€0', 'solo': '€5', 'collective': '€10', 'business': '€25', 'major': '€80' };
        planPriceEl.textContent = prices[sub?.plan?.toLowerCase()] || '€0';
    }

    // There are no payments yet: a plan with an end date was given for some months.
    if (planRenewEl) {
        const until = sub?.expiresAt && new Date(sub.expiresAt).toLocaleDateString(window.MoshlyLang.locale, { day: 'numeric', month: 'long', year: 'numeric' });
        planRenewEl.textContent = (until ? `${t('Yours until {date}.', { date: until })} ` : '') + t('Credits and PDF exports start again on {date}.', { date: quotaResetDate() });
    }
}

async function readPicture(file) {
    const img = new Image();
    // A data URL, not a blob: one, which the site's Content-Security-Policy refuses.
    img.src = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
    });
    await img.decode();
    return img;
}

/** The picture as a square canvas, cut from the middle. */
function squareCanvas(img, size, background) {
    const w = img.naturalWidth || size, h = img.naturalHeight || size; // an SVG may have no size
    const side = Math.min(w, h);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (background) {
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, size, size);
    }
    ctx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
    return canvas;
}

// The photo is kept in the account row, so it is stored small: 320 px square.
async function shrinkPhoto(file) {
    const canvas = squareCanvas(await readPicture(file), 320, '#fff'); // JPEG has no transparency
    // The server takes up to 80,000 characters (functions/api/_avatar.js); only very busy pictures need more squeezing.
    const small = [0.8, 0.6, 0.4].map((q) => canvas.toDataURL('image/jpeg', q)).find((d) => d.length <= 80000);
    if (!small) throw new Error('Picture too large');
    return small;
}

// A project's image travels with every show loaded from it, so it is smaller: 128 px, 42,000 characters
// at most (functions/api/_project-image.js). PNG keeps a logo's transparent background when it fits.
async function shrinkProjectImage(file) {
    const MAX = 42000;
    const img = await readPicture(file);
    if (file.type !== 'image/jpeg') {
        const png = [128, 96].map((size) => squareCanvas(img, size).toDataURL('image/png')).find((d) => d.length <= MAX);
        if (png) return png;
    }
    return squareCanvas(img, 128, '#fff').toDataURL('image/jpeg', 0.8);
}

// The image in the open project form. `undefined` when it wasn't changed, so saving leaves it alone.
let _projectImageChange;

function setProjectImage(image, changed = false) {
    _projectImageChange = changed ? image : undefined;
    const preview = document.getElementById('dbProjImagePreview');
    if (!preview) return;
    preview.style.backgroundImage = image ? `url("${image}")` : '';
    preview.classList.toggle('has-image', !!image);
    document.getElementById('dbProjImagePick').textContent = image ? t('Change') : t('Add image');
    document.getElementById('dbProjImageRemove').hidden = !image;
}
window.setProjectImage = setProjectImage;

// The same colours as the "New project" window of the tools (MoshlyLoad in emptytown/moshly-modules)
const PROJECT_COLORS = { '#6B5CFF': 'Violet', '#C026D3': 'Magenta', '#00E5FF': 'Cyan', '#4ADE80': 'Green', '#FBBF24': 'Yellow', '#F87171': 'Red' };
let _projectColor = '';

/** The colours in the project form; a tap on the chosen one takes it away. */
function setProjectColor(color, readonly = false) {
    _projectColor = color;
    const box = document.getElementById('dbProjColors');
    if (!box) return;
    box.replaceChildren(...Object.entries(PROJECT_COLORS).map(([value, name]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.style.background = value;
        button.setAttribute('aria-label', t(name));
        button.setAttribute('aria-pressed', String(value === color));
        button.disabled = readonly;
        button.addEventListener('click', () => {
            setProjectColor(value === _projectColor ? '' : value);
            [...box.children].find(b => b.getAttribute('aria-label') === t(name))?.focus();
        });
        return button;
    }));
}
window.setProjectColor = setProjectColor;

async function handleProjectImageChange(input) {
    const file = input.files[0];
    input.value = ''; // so the same file can be chosen again
    if (!file) return;
    try {
        setProjectImage(await shrinkProjectImage(file), true);
    } catch (err) {
        console.error('Project image read error:', err);
        alert(t('We could not read that picture. Try a JPEG or PNG.'));
    }
}
window.handleProjectImageChange = handleProjectImageChange;

async function handlePhotoFileChange(input) {
    const file = input.files[0];
    if (!file) return;

    input.value = ''; // so the same file can be chosen again
    let photo;
    try {
        photo = await shrinkPhoto(file);
    } catch (err) {
        console.error('Photo read error:', err);
        alert(t('We could not read that picture. Try a JPEG or PNG.'));
        return;
    }

    try {
        const { ok, data } = await window.MoshlyAuth.authFetch('/me', {
            method: 'PATCH',
            body: JSON.stringify({ avatarUrl: photo })
        });

        if (ok) {
            // Update all avatars in UI
            const avatarEls = document.querySelectorAll('.db-user-avatar, .db-mob-drawer-avatar, .db-profile-avatar, #dbPanelAvatar');
            avatarEls.forEach(el => {
                el.style.backgroundImage = `url(${photo})`;
                el.style.backgroundSize = 'cover';
                el.textContent = '';
            });
            alert(t('Photo updated successfully!'));
        } else {
            alert(data?.message || t('Failed to upload photo.'));
        }
    } catch (err) {
        console.error('Photo upload error:', err);
        alert(t('An error occurred during upload.'));
    }
}

function updateAppConnectorUI(user) {
    const moshlyList = document.getElementById('dbMoshlyAppsList');
    const freeList = document.getElementById('dbFreeMoshlyAppsList');
    const infoEl = document.getElementById('dbConnectorInfo');
    if (!moshlyList || !freeList) return;

    // Plan & Capacity Logic
    const plan = (user.subscription?.plan || 'free').toLowerCase();
    const totalSlots = window.MoshlyApps.appSlotsFor(plan);
    const activeAppSlugs = Array.isArray(user.apps) ? user.apps.map(s => s.toLowerCase().trim()) : [];
    
    // Normalize aliases for usage calculation
    const usageSlugs = activeAppSlugs.map(s => {
        const normalized = s.toLowerCase().trim();
        if (normalized === 'fifth sense') return 'fifthsense';
        return normalized;
    });
    const uniqueUsageSlugs = [...new Set(usageSlugs)];
    
    // Only count non-free apps towards the usage limit
    const freeSlugs = APP_CATALOG.filter(a => a.type === 'Free').map(a => a.slug);
    const normalizedFreeSlugs = freeSlugs.map(s => s.toLowerCase().trim());
    
    const usedSlots = uniqueUsageSlugs.filter(slug => !normalizedFreeSlugs.includes(slug)).length;
    const locks = window.MoshlyApps.lockedApps(user);
    const { overPlan, peekEndsAt } = window.MoshlyApps.layout(user);
    const remainingSlots = Math.max(0, totalSlots - usedSlots);

    if (infoEl) {
        infoEl.innerHTML = `
            <div class="db-connector-info-card">
                <div class="db-connector-info-header">
                    <span class="db-connector-info-plan-tag">${t('{plan} plan', { plan }).toUpperCase()}</span>
                    <span class="db-connector-info-usage">${t('{used} of {total} tools', { used: usedSlots, total: totalSlots })}</span>
                </div>
                <div class="db-connector-info-bar">
                    <div class="db-connector-info-fill" style="width: ${totalSlots > 0 ? Math.min(100, (usedSlots / totalSlots) * 100) : 0}%"></div>
                </div>
                <div class="db-connector-info-footer">
                    ${remainingSlots > 0 
                        ? `<span class="db-connector-info-status">${t(remainingSlots === 1 ? 'You can add <strong>1</strong> more tool.' : 'You can add <strong>{n}</strong> more tools.', { n: remainingSlots })}</span>`
                        : `<span class="db-connector-info-status">${t(totalSlots ? 'Your plan is full. <a href="/pricing">Upgrade it</a> to add more tools.' : '<a href="/pricing">Upgrade your plan</a> to add more tools.')}</span>`
                    }
                </div>
            </div>
        `;
    }

    // Filter by UI selects if they exist
    const typeFilter = document.getElementById('dbAppTypeFilter')?.value || 'all';
    const categoryFilter = document.getElementById('dbAppCategoryFilter')?.value || 'all';

    const filteredCatalog = APP_CATALOG.filter(app => {
        if (app.hidden) return false;
        const matchesType = typeFilter === 'all' || app.type === typeFilter;
        const matchesCategory = categoryFilter === 'all' || app.categories.includes(categoryFilter);
        return matchesType && matchesCategory;
    });

    // One compact row per app: icon, name + description, quiet tags, switch.
    // The switch saves at once (paid apps ask first), so there is no Save button.
    const rowHtml = (app, isConnected, canConnect) => {
        const name = escapeHtml(app.name);
        const lock = locks.find(l => l.app === app.slug);
        const off = !isConnected && (!canConnect || !!lock);
        const isPeeking = user.peek_app === app.slug;
        const note = lock ? t('Locked until {date}', { date: formatCycleDate(lock.until) }) : isPeeking ? (peekEndsAt ? t('In Peek, {time} left', { time: formatTimeLeft(peekEndsAt) }) : t('In Peek now'))
            : overPlan.includes(app.slug) ? t('Over your plan: upgrade it to open this tool') : '';
        const peekBtn = canPeek(user, app.slug)
            ? `<button type="button" class="db-app-peek-btn" onclick="requestPeek('${app.slug}')" aria-label="${t('Try {tool} for 24 hours', { tool: name })}">${t('Try 24h')}</button>`
            : isPeeking
            ? `<button type="button" class="db-app-peek-btn" onclick="requestPeekEnd()" aria-label="${t('Stop trying {tool}', { tool: name })}">${t('Stop')}</button>` : '';
        const status = app.status && app.status !== 'live'
            ? `<span class="db-app-connector-status">${escapeHtml(t(app.status))}</span>` : '';
        return `
            <div class="db-app-connector-row ${isConnected ? 'db-app-connector-row--connected' : ''}">
                <div class="db-app-connector-icon">${appIconImgs(app)}</div>
                <div class="db-app-connector-main">
                    <strong>${name}${status}</strong>
                    <span class="db-app-connector-desc">${escapeHtml(t(app.description))}</span>
                    <span class="db-app-connector-categories">${note || app.categories.map(c => escapeHtml(t(c))).join(' · ')}</span>
                </div>
                ${peekBtn}
                <button type="button" role="switch" class="db-app-switch${off ? ' db-app-switch--blocked' : ''}"
                    aria-checked="${isConnected}" aria-label="${t(off ? 'Connect {tool} (see why you can’t)' : isConnected ? 'Disconnect {tool}' : 'Connect {tool}', { tool: name })}"
                    ${off ? `onclick="explainBlockedTool('${app.slug}')"` : `onclick="requestAppToggle('${app.slug}', ${!isConnected})"`}></button>
            </div>
        `;
    };

    // 1. Moshly Apps (Plan apps & Premium)
    const moshlyApps = filteredCatalog.filter(a => a.type !== 'Free');

    moshlyList.innerHTML = moshlyApps.map(app => {
        const slug = app.slug;
        const isConnected = activeAppSlugs.some(s => s === slug || (slug === 'fifthsense' && s === 'fifth sense'));
        return rowHtml(app, isConnected, remainingSlots > 0);
    }).join('');

    if (moshlyApps.length === 0) {
        moshlyList.innerHTML = `<div class="db-connector-empty">${t('No tools match the selected filters.')}</div>`;
    }

    // 2. Free Moshly Apps
    const freeApps = filteredCatalog.filter(a => a.type === 'Free');

    freeList.innerHTML = freeApps.map(app => {
        const slug = app.slug;
        const isConnected = activeAppSlugs.some(s => s === slug || (slug === 'fifth sense' && s === 'fifthsense'));
        return rowHtml(app, isConnected, true);
    }).join('');

    if (freeApps.length === 0) {
        freeList.innerHTML = `<div class="db-connector-empty">${t('No free tools match the selected filters.')}</div>`;
    }
}

/**
 * Triggered by filter changes in the UI
 */
function applyAppFilters() {
    const user = window._currentUser;
    if (user) updateAppConnectorUI(user);
}

// Shows the change at once, saves it, then takes the server's answer as the truth.
async function toggleAppConnection(appSlug, connected) {
    const user = window._currentUser;
    if (!user) return;
    const slug = window.MoshlyApps.normalizeSlug(appSlug);
    const others = window.MoshlyApps.activeSlugs(user).filter(s => s !== slug);
    user.apps = connected ? [...others, slug] : others;
    updateAppConnectorUI(user);

    // Only the app that changed: a page left open must not undo changes made elsewhere.
    const { ok, data } = await window.MoshlyAuth.authFetch('/me', {
        method: 'PATCH',
        body: JSON.stringify({ appChange: { app: slug, connected } })
    });
    if (!ok) _showLaunchError(data?.message || t('Could not save your tools. Please try again.'));
    await refreshAppAccess();
}

function requestDisconnectAll() {
    const user = window._currentUser;
    if (!user) return;
    const slugs = window.MoshlyApps.activeSlugs(user);
    if (!slugs.length) return _showLaunchError(t('You have no connected tools.'));
    // Free tools can come back at any time; only tools in the plan get locked.
    const { overPlan } = window.MoshlyApps.layout(user);
    const locksTools = slugs.some(s => window.MoshlyApps.findApp(s)?.type !== 'Free' && !overPlan.includes(s));
    openAppActionModal({
        title: t('Disconnect all tools?'),
        text: t('Your data is kept. You can connect free tools again at any time, but tools in your plan stay locked until {date}.', { date: cycleEndText() }),
        confirmLabel: t('Disconnect all'),
        danger: true,
        typeToConfirm: locksTools ? t('REMOVE') : null,
        onConfirm: () => disconnectAllTools(slugs),
    });
}

async function disconnectAllTools(slugs) {
    // One at a time: each request changes the list the previous one saved.
    for (const app of slugs) {
        const { ok, data } = await window.MoshlyAuth.authFetch('/me', {
            method: 'PATCH',
            body: JSON.stringify({ appChange: { app, connected: false } })
        });
        if (!ok) {
            _showLaunchError(data?.message || t('Could not disconnect every tool. Please try again.'));
            break;
        }
    }
    await refreshAppAccess();
}

function closeAppChoices() {
    if (connectorDirect) { window.location.replace('/launcher'); return; }
    window.closeAppConnectorModal?.();
}

function formatNumber(num) {
    if (num >= 1000) return (num / 1000).toFixed(1) + 'k';
    return num.toString();
}

/**
 * Handles permanent and destructive actions in the Deadly Zone.
 * @param {string} action - The type of danger action to perform.
 */
async function handleDangerAction(action) {
    if (action === 'terminate') {
        return requestAccountDeletion();
    }
    if (action === 'disconnect') {
        return requestDisconnectAll();
    }

    const messages = {
        erase: t('This will clear your local browser cache and sign you out. Continue?'),
    };

    if (!confirm(messages[action])) return;


    try {
        switch (action) {
            case 'erase':
                // Clear all local storage types
                localStorage.clear();
                sessionStorage.clear();
                indexedDB.deleteDatabase('moshly-keep'); // what each tool stored (moshly-keep.js)
                
                // Clear cookies (best effort for client-side)
                document.cookie.split(";").forEach(function(c) { 
                    document.cookie = c.replace(/^ +/, "").replace(/=.*/, "=;expires=" + new Date().toUTCString() + ";path=/"); 
                });

                alert(t('Local cache erased. Redirecting to login...'));
                window.location.href = '/login';
                break;

        }
    } catch (err) {
        console.error(`Deadly Zone Error (${action}):`, err);
        alert(t('An error occurred while performing this action.'));
    }
}

// Deletes the account and everything in it, in Moshly and in every tool (see _account-deletion.js).
function requestAccountDeletion() {
    openAppActionModal({
        title: t('Delete your account?'),
        text: t('Your account, your projects and everything you made in every tool are deleted now, and roadbooks you published go offline. This can’t be undone.'),
        confirmLabel: t('Delete my account'),
        danger: true,
        typeToConfirm: t('DELETE'),
        onConfirm: deleteAccount,
    });
}

async function deleteAccount() {
    const { ok, data } = await window.MoshlyAuth.authFetch('/me', { method: 'DELETE', body: JSON.stringify({ timing: 'now' }) });
    if (!ok) return _showLaunchError(data?.message || t('Your account was not deleted. Please try again.'));
    indexedDB.deleteDatabase('moshly-keep'); // what each tool stored on this device (moshly-keep.js)
    await window.MoshlyAuth.logout();
}

async function submitEditProject(projectId) {
    const name = document.getElementById('dbProjName')?.value?.trim();
    const typeBtn = document.querySelector('.db-proj-type-btn.active');
    const type = typeBtn?.getAttribute('data-type') || null;
    const genre = document.getElementById('dbProjGenre')?.value?.trim();
    const location = document.getElementById('dbProjBasedOn')?.value?.trim();
    const description = document.getElementById('dbProjDesc')?.value?.trim();
    const notes = document.getElementById('dbProjNotes')?.value?.trim();

    // Collect Team
    const team = [];
    document.querySelectorAll('#dbProjTeamRows .db-proj-dyn-row').forEach(row => {
        const active = row.querySelector('.db-proj-switch input')?.checked ?? true;
        const memberName = row.querySelector('.db-proj-team-name')?.value ?? '';
        const role = row.querySelector('.db-proj-team-role')?.value ?? '';
        const fee = row.querySelector('.db-proj-team-fee')?.value ?? '';
        if (memberName || role) team.push({ active, name: memberName, role, fee });
    });

    // Collect Extra Fields
    const extraFields = [];
    document.querySelectorAll('#dbProjExtraFields .db-proj-dyn-row').forEach(row => {
        const active = row.querySelector('.db-proj-switch input')?.checked ?? true;
        const key = row.querySelector('.db-proj-extra-key')?.value ?? '';
        const val = row.querySelector('.db-proj-extra-val')?.value ?? '';
        const sizeBtn = row.querySelector('.db-proj-size-btn.active');
        const size = sizeBtn ? sizeBtn.textContent : 'S';
        if (key) extraFields.push({ active, key, value: val, size });
    });

    // Collect AI Chips
    const aiContextRules = [];
    document.querySelectorAll('.db-proj-ai-chip').forEach(chip => {
        if (chip.dataset.rule) aiContextRules.push(chip.dataset.rule);
    });

    if (!name || !type) {
        alert(t('Please enter a project name and select a type.'));
        return;
    }

    const btn = document.getElementById('dbProjConfirmBtn');
    const originalText = btn?.textContent;
    if (btn) { btn.textContent = t('Saving…'); btn.disabled = true; }

    try {
        const { ok, data } = await window.MoshlyAuth.authFetch(`/projects/${encodeURIComponent(projectId)}`, {
            method: 'PATCH',
            body: JSON.stringify({ name, type, genre, location, description, notes, team, extraFields, aiContextRules, color: _projectColor,
                image: _projectImageChange })
        });
        if (ok) {
            closeProjectModal();
            fetchProjects();
        } else {
            alert(data?.message || data?.error || t('Failed to update project.'));
        }
    } catch (err) {
        console.error('Edit project error:', err);
        alert(t('An error occurred. Please try again.'));
    } finally {
        if (btn) { btn.textContent = originalText; btn.disabled = false; }
    }
}

// Says how many shows the project has and what happens to them, then asks for the word, like the Shows page.
async function deleteProject(projectId) {
    const project = window._dashProjects.find(p => p.id === projectId);
    if (!project) return;
    const { ok, data } = await window.MoshlyAuth.authFetch('/shows');
    const shows = ok ? data.shows.filter(s => s.projectId === projectId) : [];
    const one = shows.length === 1, n = shows.length;
    const kept = !ok ? t('If it has shows, they stay in Moshly without a project.')
        : shows.length ? t(one ? 'Its 1 show stays in Moshly without a project, unless you tick the box.' : 'Its {n} shows stay in Moshly without a project, unless you tick the box.', { n })
        : t('It has no shows.');
    openAppActionModal({
        title: t('Delete {name}?', { name: project.name }),
        text: `${t('Its details, team and notes are deleted from Moshly.')} ${kept} ${t('This can’t be undone.')}`,
        option: shows.length ? t(one ? 'Delete its 1 show too, with what your tools hold on it. Sales and stock stay in MerchPad.' : 'Delete its {n} shows too, with what your tools hold on them. Sales and stock stay in MerchPad.', { n }) : null,
        confirmLabel: t('Delete project'),
        danger: true,
        typeToConfirm: t('DELETE'),
        onConfirm: withShows => removeProject(projectId, withShows ? shows.map(s => s.id) : []),
    });
}

async function removeProject(projectId, showIds) {
    if (showIds.length) {
        const shows = await window.MoshlyAuth.authFetch('/shows', { method: 'DELETE', body: JSON.stringify({ ids: showIds, confirm: 'delete' }) });
        // 404: they were already deleted somewhere else
        if (!shows.ok && shows.status !== 404) return _showLaunchError(shows.data?.message || t('Nothing was deleted. Please try again.'));
    }
    const { ok, data } = await window.MoshlyAuth.authFetch(`/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' });
    if (!ok) _showLaunchError(data?.message || t('The project was not deleted. Please try again.'));
    fetchProjects();
}

// Export to window so the HTML onclick can find it
window.handleDangerAction = handleDangerAction;
window.submitEditProject = submitEditProject;
window.deleteProject = deleteProject;
window.handlePhotoFileChange = handlePhotoFileChange;
window.updateUXSettings = updateUXSettings;

// Initialize on load
document.addEventListener('DOMContentLoaded', initDashboard);

function updateQuotasCardUI(sub) {
    const renewEl = document.getElementById("db-billing-renewal-val");
    const appsEl = document.getElementById("db-billing-apps-val");
    const pdfEl = document.getElementById("db-billing-pdf-val");
    const aiEl = document.getElementById("db-billing-ai-val");

    if (renewEl) renewEl.textContent = quotaResetDate("short");
    if (appsEl) {
        appsEl.textContent = window.MoshlyApps.appSlotsFor(sub.plan);
    }
    const { pdf, ai } = quotasLeft(sub);
    if (pdfEl) pdfEl.textContent = pdf.text;
    if (aiEl) aiEl.textContent = ai.text;
}
