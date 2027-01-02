// Projects and shows for Days, which has no server of its own. The same library and the same
// rules as the tools with a server (internal/library.js, internal/shows.js), for the common
// window (MoshlyLoad) and "Save show to Moshly".
//   GET /api/days/shows                  → { projects, shows, projectsLeft } (see _library.js)
//   PUT /api/days/shows { create, show } → saves a show to Moshly, by hand, as tool "days"
// Days keeps a copy of what it loads; nothing syncs by itself. Auth: the Days sync token (_auth.js).
import { applyRateLimit } from '../_rate-limit';
import { userLibrary } from '../_library';
import { cleanShow, ownsProject, saveShow } from '../_shows';
import { daysUserIdFrom, daysCorsOrigin } from './_auth';

function corsHeaders(request) {
  return {
    'Access-Control-Allow-Origin': daysCorsOrigin(request),
    'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}
const json = (request, status, body, extra = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...corsHeaders(request), ...extra },
});

export async function onRequestOptions({ request }) {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

export async function onRequestGet({ request, env }) {
  const userId = await daysUserIdFrom(request, env);
  if (!userId) return json(request, 401, { error: 'unauthorized', message: 'Open Days from Moshly to reconnect' });
  try {
    return json(request, 200, await userLibrary(env, userId, 'days'));
  } catch (error) {
    console.error('[days] library error', { userId, error: error.message });
    return json(request, 500, { error: 'server_error', message: 'Your projects could not be loaded. Please try again.' });
  }
}

export async function onRequestPut({ request, env }) {
  const userId = await daysUserIdFrom(request, env);
  if (!userId) return json(request, 401, { error: 'unauthorized', message: 'Open Days from Moshly to reconnect' });
  const retryAfter = await applyRateLimit(env.AUTH_KV, 'shows-write', `user:${userId}`, { tolerateBusyKv: true });
  if (retryAfter) return json(request, 429, { error: 'too_many_requests' }, { 'Retry-After': String(retryAfter) });
  const body = await request.json().catch(() => null);
  const { show, error } = cleanShow(body?.show);
  if (error) return json(request, 400, { error: 'invalid_request', message: error });
  try {
    if (!await ownsProject(env, userId, show.projectId)) {
      return json(request, 400, { error: 'invalid_request', message: 'That project is no longer in Moshly. Choose another.' });
    }
    return json(request, 200, await saveShow(env, userId, { create: body.create === true, tool: 'days', show }));
  } catch (failure) {
    if (failure.notFound) return json(request, 404, { error: 'not_found', message: 'This show is no longer in Moshly.' });
    console.error('[days] show not saved', { userId, error: failure.message });
    return json(request, 502, { error: 'server_error', message: 'The show was not saved. Please try again.' });
  }
}
