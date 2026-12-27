// What every tool can load: the user's projects and their shows, for the common window
// (MoshlyLoad in emptytown/moshly-modules). Read only; the tool keeps its own copy.
//   GET /api/internal/library?userId=<Moshly user id>
//   → { projects: [{ id, name, type, genre, location, description, website }], shows: [...] | null }
// `shows` is null when they can't be read right now. The answer goes to the tool's browser, so the
// team (names and fees) and the notes stay out; Quote reads the team from ./projects.
import { drizzle } from 'drizzle-orm/d1';
import { eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { userShows } from '../_shows';
import { authenticateApp, unauthorizedResponse, jsonResponse } from './_app-auth';

/** The first web address among the project's own fields ("Website: https://..."), or "". */
export function websiteOf(extraFields) {
  let fields;
  try { fields = JSON.parse(extraFields || '[]'); } catch { return ''; }
  if (!Array.isArray(fields)) return '';
  const urls = fields.filter((f) => f && f.active !== false && /^https?:\/\/\S+$/i.test(String(f.value ?? '').trim()));
  const named = urls.find((f) => /site|web/i.test(String(f.key ?? '')));
  return String((named || urls[0])?.value ?? '').trim();
}

export async function onRequestGet({ request, env }) {
  const caller = await authenticateApp(request, env);
  if (!caller) return unauthorizedResponse();
  const userId = new URL(request.url).searchParams.get('userId');
  if (!userId) return jsonResponse({ error: 'invalid_user_id' }, 400);

  try {
    const [projects, shows] = await Promise.all([
      drizzle(env.MOSHLY_DB).select({
        id: schema.projects.id,
        name: schema.projects.name,
        type: schema.projects.type,
        genre: schema.projects.genre,
        location: schema.projects.location,
        description: schema.projects.description,
        extraFields: schema.projects.extraFields,
      }).from(schema.projects).where(eq(schema.projects.ownerId, userId)).all(),
      userShows(env, userId).catch((error) => {
        console.error('[internal/library] shows not read', { userId, app: caller.appId, error: error.message });
        return null;
      }),
    ]);
    return jsonResponse({
      projects: projects.map(({ extraFields, ...p }) => ({
        ...p, genre: p.genre || '', location: p.location || '', description: p.description || '', website: websiteOf(extraFields),
      })),
      shows,
    });
  } catch (error) {
    console.error('[internal/library] error', { userId, app: caller.appId, error: error.message });
    return jsonResponse({ error: 'server_error' }, 500);
  }
}
