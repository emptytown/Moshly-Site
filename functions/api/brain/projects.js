// What Brain can load: the user's projects and their shows. Read only; Brain keeps its own copy.
//   GET /api/brain/projects → { projects: [{ id, name, type, genre, location, description, notes, extra, rules, roles }], shows }
// `shows` is null when they can't be read right now. What is loaded goes to the AI, so the
// team's names and fees stay here: only the roles are sent.
// Auth: `Authorization: Bearer <app token>` (see _auth.js).
import { drizzle } from 'drizzle-orm/d1';
import { eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { appTokenUserId } from '../_app-token';
import { userShows } from '../_shows';
import { BRAIN_AUDIENCE, brainPreflight, brainRespond as respond } from './_auth';

const MAX_TEXT = 2000;
const text = (value) => String(value ?? '').trim().slice(0, MAX_TEXT);

function list(json) {
  try {
    const value = JSON.parse(json || '[]');
    return Array.isArray(value) ? value.filter(Boolean) : [];
  } catch { return []; }
}

/** A project as the table may see it. */
export function projectForAI(p) {
  return {
    id: p.id,
    name: p.name,
    type: p.type,
    genre: text(p.genre),
    location: text(p.location),
    description: text(p.description),
    notes: text(p.notes),
    extra: list(p.extraFields)
      .filter((f) => f.active !== false && text(f.key) && text(f.value))
      .map((f) => ({ label: text(f.key), value: text(f.value) })),
    rules: list(p.aiContextRules).map(text).filter(Boolean),
    roles: list(p.team).filter((m) => m.active !== false).map((m) => text(m.role)).filter(Boolean),
  };
}

export const onRequestOptions = ({ request }) => brainPreflight(request);

export async function onRequestGet({ request, env }) {
  const userId = await appTokenUserId(request, env, BRAIN_AUDIENCE);
  if (!userId) return respond(request, 401, { error: 'unauthorized' });
  try {
    const [projects, shows] = await Promise.all([
      drizzle(env.MOSHLY_DB).select().from(schema.projects).where(eq(schema.projects.ownerId, userId)).all(),
      userShows(env, userId).catch((error) => {
        console.error('[brain] shows not read', { userId, error: error.message });
        return null;
      }),
    ]);
    return respond(request, 200, { projects: projects.map(projectForAI), shows });
  } catch (error) {
    console.error('[brain] projects error', { userId, error: error.message });
    return respond(request, 500, { error: 'server_error' });
  }
}
