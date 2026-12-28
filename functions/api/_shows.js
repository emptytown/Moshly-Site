// The user's shows, kept in the shared Supabase database (schema `core`). The Edge Function
// `moshly-shows` (supabase/functions/moshly-shows) reads and writes them: it accepts a one-minute
// token that this site signs for one user, checked with /api/auth/jwks. No database password or
// Supabase key is kept here. What only one tool uses (a roadbook, a budget) stays in that tool.
import { importPKCS8, SignJWT } from 'jose';
import { cleanProjectImage } from './_project-image';

const SHOWS_URL = 'https://hadilfauukjzploljoso.supabase.co/functions/v1/moshly-shows';
const HUB = 'moshly:hub'; // asks for every user: what a tool still has to delete

/** The Edge Function's answer. Throws when it fails; a 404 throws an error with `notFound`. */
async function callShows(env, subject, { method = 'GET', query = '', body } = {}) {
  const key = await importPKCS8(env.JWT_PRIVATE_KEY, 'RS256');
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer('https://moshly.io')
    .setAudience('moshly-shows')
    .setSubject(String(subject))
    .setIssuedAt()
    .setExpirationTime('1m')
    .sign(key);
  const res = await fetch(`${env.SHOWS_URL || SHOWS_URL}${query}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw Object.assign(new Error(`moshly-shows answered ${res.status}`), { notFound: res.status === 404 });
  return res.json();
}

/** [{ id, title, projectId, date, time, location, status }], the next ones first. Throws when they can't be read. */
export const userShows = async (env, userId) => (await callShows(env, userId)).shows;

/** The same for the Shows page: each one also has its `image` and `tools: [{ tool, ref }]`. */
export const managedShows = async (env, userId) => (await callShows(env, userId, { query: '?view=manage' })).shows;

/** `tool` is where it was made; `show` comes from cleanShow(). */
export const saveShow = (env, userId, { create, tool, show }) => callShows(env, userId, { method: 'PUT', body: { create, tool, show } });

/** The tool holds details on this show under its own id `ref`, or no longer does (null). */
export const markShowTool = (env, userId, { id, tool, ref }) => callShows(env, userId, { method: 'PATCH', body: { id, tool, ref } });

export const deleteShows = (env, userId, ids) => callShows(env, userId, { method: 'DELETE', body: { ids } });

/** [{ id, ref, userId }]: deleted shows whose details this tool still holds. */
export const deletedShowDetails = async (env, tool) => (await callShows(env, HUB, { query: `?deleted=${encodeURIComponent(tool)}` })).deleted;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isShowId = (value) => typeof value === 'string' && UUID.test(value);
export const isToolRef = (value) => typeof value === 'string' && /^[\w-]{1,64}$/.test(value);

function isRealDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** The show as it is stored, or { error } with a sentence for the user. Without `image` it isn't changed. */
export function cleanShow(raw) {
  const text = (value) => (typeof value === 'string' ? value.trim() : '');
  const title = text(raw?.title), location = text(raw?.location), time = text(raw?.time);
  if (!isShowId(raw?.id)) return { error: 'This show could not be read. Reload the page and try again.' };
  if (!title || title.length > 255) return { error: 'Give the show a name.' };
  if (!text(raw.projectId)) return { error: 'Choose a project.' };
  if (!isRealDate(raw.date)) return { error: 'Choose a date.' };
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { error: 'That time is not valid.' };
  if (location.length > 255) return { error: 'The venue is too long.' };
  if (!['tentative', 'confirmed'].includes(raw.status)) return { error: 'Choose tentative or confirmed.' };
  const show = { id: raw.id, title, projectId: text(raw.projectId), date: raw.date, time, location, status: raw.status };
  if (raw.image !== undefined) {
    const image = cleanProjectImage(raw.image);
    if (image === null) return { error: 'That image is too large or not a picture we can use.' };
    show.image = image;
  }
  return { show };
}

export async function ownsProject(env, userId, projectId) {
  return !!await env.MOSHLY_DB.prepare('SELECT id FROM projects WHERE id = ? AND owner_id = ?').bind(projectId, userId).first();
}
