// The news by email choice of the signed-in account (Account → Settings and Visibility).
// GET /api/newsletter                → { subscribed }
// PUT /api/newsletter { subscribed } → saves it
import { verifyJWT } from './_middleware_auth';
import { applyRateLimit, getClientIp, rateLimitedResponse } from './_rate-limit';
import { isSubscribed, setSubscribed } from './_newsletter';

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function onRequestGet({ request, env }) {
  const payload = await verifyJWT(request, env);
  if (!payload) return json({ error: 'unauthorized', message: 'Unauthorized' }, 401);
  try {
    return json({ subscribed: await isSubscribed(env.MOSHLY_DB, payload.userId) });
  } catch (error) {
    console.error('[newsletter] read failed:', error.message);
    return json({ error: 'server_error', message: 'An internal server error occurred' }, 500);
  }
}

export async function onRequestPut({ request, env }) {
  const payload = await verifyJWT(request, env);
  if (!payload) return json({ error: 'unauthorized', message: 'Unauthorized' }, 401);
  const retryAfter = await applyRateLimit(env.AUTH_KV, 'me-patch', `ip:${getClientIp(request)}`);
  if (retryAfter) return rateLimitedResponse(retryAfter);

  const body = await request.json().catch(() => null);
  if (typeof body?.subscribed !== 'boolean') return json({ error: 'invalid_body', message: 'Invalid request body' }, 400);
  try {
    await setSubscribed(env.MOSHLY_DB, payload.userId, body.subscribed, 'account');
    return json({ subscribed: body.subscribed });
  } catch (error) {
    console.error('[newsletter] save failed:', error.message);
    return json({ error: 'server_error', message: 'Could not save. Try again.' }, 500);
  }
}
