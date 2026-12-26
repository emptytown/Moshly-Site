// Shared helpers for /api/patch/* (Patch: match musicians and crew).
// Auth is the normal moshly.io session (RS256 access token, cookie or Bearer).
import { verifyJWT } from '../_middleware_auth';
import { applyRateLimit, rateLimitedResponse } from '../_rate-limit';
import { usableAvatar } from '../_avatar';

// Fixed role list: matching needs exact values, not free text.
// Keep in sync with ROLES in /patch.html.
export const ROLES = Object.freeze([
  'vocalist', 'guitarist', 'bassist', 'drummer', 'keys', 'producer', 'dj', 'band',
  'foh-engineer', 'monitor-engineer', 'lighting', 'backline', 'tour-manager',
  'booker', 'manager', 'promoter', 'venue', 'studio', 'photo-video', 'designer', 'label',
]);

// City ids are "<city>-<country>": cities later group people into local cafés.
// Keep in sync with CITIES in /patch.html.
export const CITIES = Object.freeze([
  'lisbon-pt', 'porto-pt', 'coimbra-pt', 'braga-pt', 'faro-pt',
  'madrid-es', 'barcelona-es', 'london-gb', 'paris-fr', 'berlin-de', 'amsterdam-nl',
]);

// "Musicians" can only be looked for: it matches anyone who does one of these.
export const SEEK_GROUPS = Object.freeze({
  musicians: ['vocalist', 'guitarist', 'bassist', 'drummer', 'keys', 'band'],
});

// How long "Not interested" hides someone (a setting on the profile). null = forever.
export const PASS_FOR = Object.freeze({ week: 7, month: 30, year: 365, forever: null });

// Who sees my contacts (a setting on the profile): only matches, or also whoever shortlists me.
export const SHOW_CONTACTS = Object.freeze(['match', 'shortlist']);

export const DECISIONS = Object.freeze(['want', 'maybe', 'pass']);

export const MAX_ROLES = 3;

/** Roles I seek, with groups opened up: ['musicians'] → every musician role. */
export function expandSeeks(seeks) {
  return [...new Set(seeks.flatMap((r) => SEEK_GROUPS[r] || [r]))];
}

/** Roles I do, plus the groups they belong to, so "musicians" in someone's seeks finds me. */
export function expandDoes(does) {
  const groups = Object.keys(SEEK_GROUPS).filter((g) => does.some((r) => SEEK_GROUPS[g].includes(r)));
  return [...does, ...groups];
}

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export function fail(error, message, status = 400) {
  return json({ error, message }, status);
}

/** Returns { userId } or { response } to send back as is. */
export async function requireUser(request, env, rateLimitKey) {
  const payload = await verifyJWT(request, env);
  if (!payload?.userId) return { response: fail('unauthorized', 'Log in first.', 401) };
  if (rateLimitKey) {
    const retryAfter = await applyRateLimit(env.AUTH_KV, rateLimitKey, `user:${payload.userId}`, { tolerateBusyKv: true });
    if (retryAfter) return { response: rateLimitedResponse(retryAfter) };
  }
  return { userId: payload.userId };
}

export async function readBody(request) {
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? body : null;
  } catch {
    return null;
  }
}

export function parseList(raw) {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Public card: never includes contacts. */
export function publicProfile(row) {
  return {
    id: row.user_id,
    name: row.display_name,
    city: row.city,
    does: parseList(row.does),
    seeks: parseList(row.seeks),
    bio: row.bio || '',
    // The Moshly account picture, when there is one (no uploads in Patch: keeps storage and D1 light).
    pic: usableAvatar(row.avatar),
  };
}

export function contactsOf(row) {
  return {
    email: row.contact_email || '',
    phone: row.contact_phone || '',
    instagram: row.contact_instagram || '',
    link: row.contact_link || '',
  };
}

/** true if either user blocked the other. */
export async function isBlocked(db, a, b) {
  const row = await db
    .prepare('SELECT 1 FROM patch_blocks WHERE (user_id = ?1 AND target_id = ?2) OR (user_id = ?2 AND target_id = ?1) LIMIT 1')
    .bind(a, b)
    .first();
  return !!row;
}

/** KV mark on an account whose hidden profile was deleted, so a new profile starts hidden too. */
export const hiddenKey = (userId) => `patch:hidden:${userId}`;

/** One profile (mine or somebody else's) with the account picture. */
export async function ownProfile(db, userId) {
  return db.prepare('SELECT p.*, (SELECT avatar_url FROM users WHERE id = p.user_id) AS avatar FROM patch_profiles p WHERE p.user_id = ?')
    .bind(userId).first();
}
