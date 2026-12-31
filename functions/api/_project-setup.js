// What a project made inside a tool (Fast Create: name, colour, note) adds to it: its colour, and the
// reminder to finish it on the Account page (table project_setup). Saving it there takes the reminder away.
// Kept apart from `projects`, like the image: reading projects never needs this table.
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';

/** "#RRGGBB", '' for none, or null when it is not a colour. */
export function cleanColor(value) {
  if (value === undefined || value === null || value === '') return '';
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toUpperCase() : null;
}

// Created on first use, like project_images: no migration to run before deploying.
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS project_setup (
  project_id TEXT PRIMARY KEY NOT NULL,
  color TEXT NOT NULL DEFAULT '',
  unfinished INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
)`;

export async function ensureProjectSetup(env) {
  await env.MOSHLY_DB.prepare(CREATE_TABLE).run();
}

/** The statement for db.batch() with the project's own. Without a colour, the one it has stays. */
export function saveProjectSetup(db, projectId, { color, unfinished }) {
  return db.insert(schema.projectSetup).values({ projectId, color: color ?? '', unfinished })
    .onConflictDoUpdate({ target: schema.projectSetup.projectId, set: color === undefined ? { unfinished } : { color, unfinished } });
}

/** Project id → { color, unfinished }, for one user's projects. Empty when it can't be read: projects load without it. */
export async function projectSetups(db, userId) {
  try {
    const rows = await db.select({ projectId: schema.projectSetup.projectId, color: schema.projectSetup.color, unfinished: schema.projectSetup.unfinished })
      .from(schema.projectSetup)
      .innerJoin(schema.projects, eq(schema.projects.id, schema.projectSetup.projectId))
      .where(eq(schema.projects.ownerId, userId))
      .all();
    return new Map(rows.map(({ projectId, ...setup }) => [projectId, setup]));
  } catch (error) {
    if (!/no such table/i.test(`${error.message} ${error.cause?.message}`)) console.error('[project-setup] not read', { userId, error: error.message });
    return new Map();
  }
}
