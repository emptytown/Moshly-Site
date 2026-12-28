// The Shows page (/shows): what every tool shares about a show. Each tool's details stay in the tool.
//   GET    /api/shows                  → { projects: [{ id, name, image }], shows: [...] } (see managedShows)
//   PUT    /api/shows { create, show } → makes a show or saves its details
//   DELETE /api/shows { ids, confirm: 'delete' } → deletes them here and in the tools that hold details on them
import { drizzle } from 'drizzle-orm/d1';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { verifyJWT } from './_middleware_auth';
import { corsOptionsResponse } from './_cors';
import { projectImages } from './_project-image';
import { applyRateLimit, rateLimitedResponse } from './_rate-limit';
import { cleanShow, deleteShows, isShowId, managedShows, ownsProject, saveShow } from './_shows';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const refused = (message) => json({ error: 'invalid_request', message }, 400);

/** Signs the user in, runs `work(userId, body)` and turns what fails into an answer. */
async function handle({ request, env }, failure, work) {
  const payload = await verifyJWT(request, env);
  if (!payload) return json({ error: 'unauthorized', message: 'Unauthorized' }, 401);
  const { userId } = payload;
  try {
    if (request.method === 'GET') return await work(userId);
    const retryAfter = await applyRateLimit(env.AUTH_KV, 'shows-write', `user:${userId}`, { tolerateBusyKv: true });
    if (retryAfter) return rateLimitedResponse(retryAfter);
    return await work(userId, await request.json().catch(() => null));
  } catch (error) {
    if (error.notFound) return json({ error: 'not_found', message: 'This show is no longer in Moshly.' }, 404);
    console.error('[shows] error', { method: request.method, userId, error: error.message });
    return json({ error: 'server_error', message: failure }, 502);
  }
}

export const onRequestGet = (context) => handle(context, 'Your shows could not be loaded. Please try again.', async (userId) => {
  const db = drizzle(context.env.MOSHLY_DB);
  const [projects, images, shows] = await Promise.all([
    db.select({ id: schema.projects.id, name: schema.projects.name }).from(schema.projects).where(eq(schema.projects.ownerId, userId)).all(),
    projectImages(db, userId),
    managedShows(context.env, userId),
  ]);
  return json({ projects: projects.map((p) => ({ ...p, image: images.get(p.id) || '' })), shows });
});

export const onRequestPut = (context) => handle(context, 'The show was not saved. Please try again.', async (userId, body) => {
  const { show, error } = cleanShow(body?.show);
  if (error) return refused(error);
  if (!await ownsProject(context.env, userId, show.projectId)) return refused('That project is no longer in Moshly. Choose another.');
  return json(await saveShow(context.env, userId, { create: body.create === true, tool: 'moshly', show }));
});

export const onRequestDelete = (context) => handle(context, 'Nothing was deleted. Please try again.', async (userId, body) => {
  if (body?.confirm !== 'delete') return refused('Type delete to confirm.');
  if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 500 || !body.ids.every(isShowId)) return refused('Choose the shows to delete.');
  return json(await deleteShows(context.env, userId, body.ids));
});

export const onRequestOptions = ({ request }) => corsOptionsResponse(request, 'GET, PUT, DELETE, OPTIONS');
