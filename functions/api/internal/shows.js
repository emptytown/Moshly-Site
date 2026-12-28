// How a tool's server tells Moshly about shows. The tool is the caller's app id.
//   PUT    { userId, create, show }  → "Save show to Moshly" (reading them is GET ./library)
//   PATCH  { userId, id, ref }       → the tool holds details on this show, under its own id `ref`;
//                                      ref: null when it no longer does (also confirms a deletion)
//   GET    ?deleted=1                → { deleted: [{ id, ref, userId }] }: shows the user deleted in
//                                      Moshly; delete those details, then PATCH with ref: null
import { cleanShow, deletedShowDetails, isShowId, isToolRef, markShowTool, ownsProject, saveShow } from '../_shows';
import { authenticateApp, unauthorizedResponse, jsonResponse } from './_app-auth';

async function handle({ request, env }, work) {
  const caller = await authenticateApp(request, env);
  if (!caller) return unauthorizedResponse();
  try {
    return await work(caller.appId, request.method === 'GET' ? null : await request.json().catch(() => null));
  } catch (error) {
    if (error.notFound) return jsonResponse({ error: 'not_found' }, 404);
    console.error('[internal/shows] error', { app: caller.appId, method: request.method, error: error.message });
    return jsonResponse({ error: 'server_error' }, 502);
  }
}
const invalid = (message) => jsonResponse({ error: 'invalid_request', ...(message && { message }) }, 400);
const isUserId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 64;

export const onRequestGet = (context) => handle(context, async (tool) => (
  new URL(context.request.url).searchParams.get('deleted') === '1'
    ? jsonResponse({ deleted: await deletedShowDetails(context.env, tool) })
    : invalid()
));

export const onRequestPut = (context) => handle(context, async (tool, body) => {
  if (!isUserId(body?.userId)) return invalid();
  const { show, error } = cleanShow(body.show);
  if (error) return invalid(error);
  if (!await ownsProject(context.env, body.userId, show.projectId)) return invalid('That project is no longer in Moshly. Choose another.');
  return jsonResponse(await saveShow(context.env, body.userId, { create: body.create === true, tool, show }));
});

export const onRequestPatch = (context) => handle(context, async (tool, body) => {
  if (!isUserId(body?.userId) || !isShowId(body.id) || !(body.ref === null || isToolRef(body.ref))) return invalid();
  return jsonResponse(await markShowTool(context.env, body.userId, { id: body.id, tool, ref: body.ref }));
});
