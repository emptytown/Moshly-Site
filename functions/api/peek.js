// The Peek slot (rules in _slots.js).
// POST   /api/peek { app } → try a paid app for 24 hours
// DELETE /api/peek         → take it out before that; its data is wiped
import { applyRateLimit, rateLimitedResponse } from './_rate-limit';
import { corsOptionsResponse } from './_cors';
import { verifyJWT } from './_middleware_auth';
import { APP_TIERS, normalizeAppSlug } from './_plans';
import { endPeek, getAppAccess, parseAppList, startPeek } from './_slots';

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

async function guard(request, env) {
  const payload = await verifyJWT(request, env);
  if (!payload) return { response: json({ error: 'unauthorized', message: 'Unauthorized' }, 401) };
  const retryAfter = await applyRateLimit(env.AUTH_KV, 'app-peek', `user:${payload.userId}`);
  if (retryAfter) return { response: rateLimitedResponse(retryAfter) };
  return { userId: payload.userId };
}

export async function onRequestPost({ request, env }) {
  const { userId, response } = await guard(request, env);
  if (response) return response;

  let app;
  try { app = normalizeAppSlug((await request.json())?.app); } catch { /* refused below */ }
  if (!APP_TIERS[app]) return json({ error: 'unknown_app', message: 'Unknown tool' }, 400);

  try {
    const row = await env.MOSHLY_DB
      .prepare('SELECT u.role, p.connected_apps AS connectedApps FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = ?')
      .bind(userId).first();
    if (!row) return json({ error: 'user_not_found', message: 'User not found' }, 404);
    const connected = parseAppList(row.connectedApps);
    // The plan does not matter here: every plan has the Peek slot.
    const access = await getAppAccess(env, { userId, role: row.role, plan: 'free', connected });
    const { status = 201, ...result } = await startPeek(env, { userId, app, connected, access });
    return json(result.error ? result : { success: true, ...result }, status);
  } catch (error) {
    console.error('Start peek error:', { error: error.message, userId });
    return json({ error: 'server_error', message: 'Could not start the trial. Please try again.' }, 500);
  }
}

export async function onRequestDelete({ request, env }) {
  const { userId, response } = await guard(request, env);
  if (response) return response;
  try {
    await endPeek(env, userId);
    return json({ success: true });
  } catch (error) {
    console.error('End peek error:', { error: error.message, userId });
    return json({ error: 'server_error', message: 'Could not remove the tool. Please try again.' }, 500);
  }
}

export const onRequestOptions = ({ request }) => corsOptionsResponse(request, 'POST, DELETE, OPTIONS');
