// Data an app must wipe because its 24 hours in the Peek slot ended (see _slots.js).
// GET  /api/internal/peek/wipes        → { wipes: [{ id, userId, email, dataSince }] } for the calling app
// POST /api/internal/peek/wipes { id } → the app wiped it
// The app deletes only what this user created from `dataSince` (ms) on, never projects or
// events shared with other apps, and confirms each one after deleting.
import { APP_TIERS } from '../../_plans';
import { confirmWipe, endExpiredPeeks, pendingWipes } from '../../_slots';
import { authenticateApp, jsonResponse, unauthorizedResponse } from '../_app-auth';

export async function onRequestGet({ request, env }) {
  const caller = await authenticateApp(request, env);
  if (!caller) return unauthorizedResponse();
  if (APP_TIERS[caller.appId] !== 'paid') return jsonResponse({ error: 'unknown_app' }, 400);
  try {
    await endExpiredPeeks(env);
    return jsonResponse({ success: true, wipes: await pendingWipes(env, caller.appId) });
  } catch (error) {
    console.error('[internal/peek] list error:', { error: error.message, app: caller.appId });
    return jsonResponse({ error: 'server_error' }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  const caller = await authenticateApp(request, env);
  if (!caller) return unauthorizedResponse();
  let id;
  try { id = (await request.json())?.id; } catch { /* refused below */ }
  if (typeof id !== 'string' || !id) return jsonResponse({ error: 'invalid_body' }, 400);
  try {
    return await confirmWipe(env, caller.appId, id)
      ? jsonResponse({ success: true })
      : jsonResponse({ error: 'not_found' }, 404);
  } catch (error) {
    console.error('[internal/peek] confirm error:', { error: error.message, app: caller.appId });
    return jsonResponse({ error: 'server_error' }, 500);
  }
}
