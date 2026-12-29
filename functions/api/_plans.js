// Subscription limits per plan — sourced from pricing.html.
// Update here whenever pricing changes.
export const PLAN_LIMITS = {
  free:       { pdfExportsLimit: 0,   aiCreditsLimit: 50,   projectsLimit: 1,  appsLimit: 0,  freeAppsLimit: 3 },
  solo:       { pdfExportsLimit: 12,  aiCreditsLimit: 500,  projectsLimit: 2,  appsLimit: 3,  freeAppsLimit: 3 },
  collective: { pdfExportsLimit: 50,  aiCreditsLimit: 1250, projectsLimit: 4,  appsLimit: 6,  freeAppsLimit: 3 },
  business:   { pdfExportsLimit: 100, aiCreditsLimit: 2500, projectsLimit: 6,  appsLimit: 12, freeAppsLimit: 3 },
  major:      { pdfExportsLimit: 250, aiCreditsLimit: 6000, projectsLimit: 15, appsLimit: 24, freeAppsLimit: 3 },
};

// god/semi_god invite codes grant major-tier limits + role promotion on the user row.
export const GOD_TIER_PLANS = new Set(['god', 'semi_god']);

// Subscription plans valid in the subscriptions table.
export const SUBSCRIPTION_PLANS = new Set(Object.keys(PLAN_LIMITS));

// Apps the hub knows, by slug (mirror of CATALOG in /moshly-apps.js).
// 'paid' apps take one of the plan's `appsLimit` slots; 'free' apps are open to everyone.
// Add a new app here and in moshly-apps.js together.
export const APP_TIERS = Object.freeze({
  quote: 'paid',
  merchpad: 'paid',
  rank: 'paid',
  run: 'paid',
  days: 'paid',
  brain: 'paid',
  fifthsense: 'free',
  time: 'free',
  tonic: 'free', // free slot; a paid plan gets Tonic's Complicated look as a bonus (read from user.plan)
  hz: 'free',
});

// Connected from the start in a new account. Free tools are never locked, so the user can
// switch any of them off, or change it for another, at any time.
export const STARTER_APPS = Object.freeze(['tonic', 'hz', 'time']);

export function normalizeAppSlug(value) {
  const s = String(value ?? '').toLowerCase().trim();
  return s === 'fifth sense' ? 'fifthsense' : s;
}

// Paid app slots for a user: god accounts get the top tier whatever their plan says.
export function paidAppSlots(plan, role) {
  if (GOD_TIER_PLANS.has(role)) return PLAN_LIMITS.major.appsLimit;
  return (PLAN_LIMITS[plan] ?? PLAN_LIMITS.free).appsLimit;
}

// Projects a user can have: same rule, read by POST /api/projects.
export function projectSlots(plan, role) {
  if (GOD_TIER_PLANS.has(role)) return PLAN_LIMITS.major.projectsLimit;
  return (PLAN_LIMITS[plan] ?? PLAN_LIMITS.free).projectsLimit;
}
