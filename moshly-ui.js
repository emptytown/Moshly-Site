/**
 * Moshly UI Core
 * Handles global UI behaviors: Menus, Themes, Modals, and Auth Sync.
 */

// --- 1. AUTH UI SYNC ---
async function syncAuthUI() { const loginBtns = document.querySelectorAll("#nav-login-btn, #mobile-nav-login-btn"); const dashBtns = document.querySelectorAll("#nav-dash-btn, #mobile-nav-dash-btn"); if (window.MoshlyAuth) { const user = await window.MoshlyAuth.getSession(); if (user && user !== "unverified") { loginBtns.forEach(btn => btn.classList.add("u-hidden")); dashBtns.forEach(btn => btn.classList.remove("u-hidden")); return; } } loginBtns.forEach(btn => btn.classList.remove("u-hidden")); dashBtns.forEach(btn => btn.classList.add("u-hidden")); }
// --- 2. MOBILE MENU ---
function toggleMobileMenu() {
    const btn = document.getElementById('navMenuBtn');
    const menu = document.getElementById('mobileNavMenu');
    if (!btn || !menu) return;

    if (window.ModalManager) {
        if (menu.classList.contains('open')) {
            window.ModalManager.close('mobileNavMenu');
            btn.classList.remove('nav-menu-btn--open');
            btn.setAttribute('aria-expanded', 'false');
        } else {
            window.ModalManager.open('mobileNavMenu');
            btn.classList.add('nav-menu-btn--open');
            btn.setAttribute('aria-expanded', 'true');
        }
    } else {
        const isOpen = menu.classList.toggle('open');
        btn.classList.toggle('nav-menu-btn--open', isOpen);
        btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        menu.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    }
}

function closeMobileMenu() {
    const btn = document.getElementById('navMenuBtn');
    const menu = document.getElementById('mobileNavMenu');
    if (!btn || !menu) return;

    if (window.ModalManager) {
        window.ModalManager.close('mobileNavMenu');
    } else {
        menu.classList.remove('open');
        menu.setAttribute('aria-hidden', 'true');
    }
    btn.classList.remove('nav-menu-btn--open');
    btn.setAttribute('aria-expanded', 'false');
}

function initMobileMenu() {
    const btn = document.getElementById('navMenuBtn');
    if (!btn) return;
    btn.addEventListener('click', toggleMobileMenu);
    document.addEventListener('click', (e) => {
        const menu = document.getElementById('mobileNavMenu');
        if (!menu || !menu.classList.contains('open')) return;
        if (menu.contains(e.target) || btn.contains(e.target)) return;
        closeMobileMenu();
    });
    window.addEventListener('resize', () => {
        if (window.innerWidth > 900) closeMobileMenu();
    });
}

// --- 3. THEME TOGGLE ---
function toggleTheme() {
    const isLight = document.documentElement.classList.toggle('theme-light');
    localStorage.setItem('moshly-theme', isLight ? 'light' : 'dark');
    updateThemeToggle(isLight);
    // Sync with dashboard if present
    if (typeof updateDashboardThemeUI === 'function') {
        updateDashboardThemeUI(isLight);
    }
}

function updateThemeToggle(isLight) {
    // Icons for landing page
    const sun = document.querySelector('.theme-toggle-icon--sun');
    const moon = document.querySelector('.theme-toggle-icon--moon');
    if (sun && moon) {
        sun.style.opacity = isLight ? '1' : '0.35';
        moon.style.opacity = isLight ? '0.35' : '1';
    }
}

function initTheme() {
    const saved = localStorage.getItem('moshly-theme');
    const isLight = saved === 'light';
    if (isLight) {
        document.documentElement.classList.add('theme-light');
    } else {
        document.documentElement.classList.remove('theme-light');
    }
    updateThemeToggle(isLight);
    if (typeof updateDashboardThemeUI === 'function') {
        updateDashboardThemeUI(isLight);
    }
}

// --- 4. PASSWORD FIELDS ---
function togglePwVisibility(btn) {
    const input = btn.closest('.auth-pw-wrap').querySelector('input');
    const isHidden = input.type === 'password';
    input.type = isHidden ? 'text' : 'password';
    const eye = btn.querySelector('.pw-eye');
    const eyeOff = btn.querySelector('.pw-eye-off');
    if (eye) eye.style.display = isHidden ? 'none' : '';
    if (eyeOff) eyeOff.style.display = isHidden ? '' : 'none';
}

// --- 5. INITIALIZATION ---
document.addEventListener('DOMContentLoaded', () => {
    initMobileMenu();
    initTheme();
    syncAuthUI();
});

document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
        if (window.ModalManager) {
            window.ModalManager.closeAll();
        } else {
            closeMobileMenu();
        }
    }
});

// Export globals for HTML onclick handlers
window.toggleMobileMenu = toggleMobileMenu;
window.closeMobileMenu = closeMobileMenu;
window.toggleTheme = toggleTheme;
window.togglePwVisibility = togglePwVisibility;
window.syncAuthUI = syncAuthUI;
