// What a tool can load for a user: their projects and their shows, for the common window
// (MoshlyLoad in emptytown/moshly-modules). The answer goes to the tool's browser, so the team
// (names and fees) and the notes stay out. Tools with a server: internal/library.js. Days,
// which has none: days/shows.js.
import { drizzle } from 'drizzle-orm/d1';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { userShows } from './_shows';
import { projectImages } from './_project-image';
import { projectSetups } from './_project-setup';
import { projectsLeft } from './_new-project';

/** The first web address among the project's own fields ("Website: https://..."), or "". */
export function websiteOf(extraFields) {
  let fields;
  try { fields = JSON.parse(extraFields || '[]'); } catch { return ''; }
  if (!Array.isArray(fields)) return '';
  const urls = fields.filter((f) => f && f.active !== false && /^https?:\/\/\S+$/i.test(String(f.value ?? '').trim()));
  const named = urls.find((f) => /site|web/i.test(String(f.key ?? '')));
  return String((named || urls[0])?.value ?? '').trim();
}

/** { projects, shows, projectsLeft }; `shows` is null when they can't be read right now. */
export async function userLibrary(env, userId, app) {
  const db = drizzle(env.MOSHLY_DB);
  const [projects, images, setups, left, shows] = await Promise.all([
    db.select({
      id: schema.projects.id,
      name: schema.projects.name,
      type: schema.projects.type,
      genre: schema.projects.genre,
      location: schema.projects.location,
      description: schema.projects.description,
      extraFields: schema.projects.extraFields,
    }).from(schema.projects).where(eq(schema.projects.ownerId, userId)).all(),
    projectImages(db, userId),
    projectSetups(db, userId),
    projectsLeft(db, userId),
    userShows(env, userId).catch((error) => {
      console.error('[library] shows not read', { userId, app, error: error.message });
      return null;
    }),
  ]);
  return {
    projects: projects.map(({ extraFields, ...p }) => ({
      ...p, genre: p.genre || '', location: p.location || '', description: p.description || '', website: websiteOf(extraFields),
      image: images.get(p.id) || '', color: setups.get(p.id)?.color || '',
    })),
    shows,
    projectsLeft: left,
  };
}
