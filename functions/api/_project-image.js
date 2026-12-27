// A project's image (table project_images): a small square picture that tools show with the project.
// The dashboard draws it at 128 px and about 30 KB at most, the same rules as an image added in Run.
// Kept apart from `projects`, so reading projects never carries the pictures or needs this table.
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';

export const MAX_PROJECT_IMAGE_LENGTH = 42_000;
const PICTURE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** The value to store ('' removes the image), or null when it is not a picture we accept. */
export function cleanProjectImage(value) {
  if (value === '' || value === null) return '';
  if (typeof value !== 'string' || value.length > MAX_PROJECT_IMAGE_LENGTH) return null;
  return PICTURE.test(value) ? value : null;
}

// Created on first use, like account_wipes: no migration to run before deploying.
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS project_images (
  project_id TEXT PRIMARY KEY NOT NULL,
  image TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
)`;

export async function ensureProjectImages(env) {
  await env.MOSHLY_DB.prepare(CREATE_TABLE).run();
}

/** The statement that stores or removes the image, for db.batch() with the project's own. */
export function saveProjectImage(db, projectId, image) {
  if (!image) return db.delete(schema.projectImages).where(eq(schema.projectImages.projectId, projectId));
  return db.insert(schema.projectImages).values({ projectId, image })
    .onConflictDoUpdate({ target: schema.projectImages.projectId, set: { image } });
}

/** Project id → image, for one user's projects. Empty when they can't be read: projects load without them. */
export async function projectImages(db, userId) {
  try {
    const rows = await db.select({ projectId: schema.projectImages.projectId, image: schema.projectImages.image })
      .from(schema.projectImages)
      .innerJoin(schema.projects, eq(schema.projects.id, schema.projectImages.projectId))
      .where(eq(schema.projects.ownerId, userId))
      .all();
    return new Map(rows.map((r) => [r.projectId, r.image]));
  } catch (error) {
    // Before the first image there is no table; drizzle keeps D1's own message in `cause`
    if (!/no such table/i.test(`${error.message} ${error.cause?.message}`)) console.error('[project-image] not read', { userId, error: error.message });
    return new Map();
  }
}
