// Data an app must wipe: a 24-hour peek ended (see _slots.js), or the account was deleted
// (see _account-deletion.js; those come with `accountDeleted: true` and everything goes).
// GET  /api/internal/peek/wipes        → { wipes: [{ id, userId, email, dataSince }] } for the calling app
// POST /api/internal/peek/wipes { id } → the app wiped it
// The app deletes only what this user created from `dataSince` (ms) on, never projects or
// events shared with other apps (unless the account was deleted), and confirms each one after deleting.
import { cleanUnconfirmedAccounts, confirmAccountWipe, pendingAccountWipes, wipeDaysAccounts } from '../../_account-deletion';
import { APP_TIERS } from '../../_plans';
import { confirmWipe, endExpiredPeeks, pendingWipes } from '../../_slots';
import { authenticateApp, jsonResponse, unauthorizedResponse } from '../_app-auth';

export async function onRequestGet({ request, env, waitUntil }) {
  const caller = await authenticateApp(request, env);
  if (!caller) return unauthorizedResponse();
  if (APP_TIERS[caller.appId] !== 'paid') return jsonResponse({ error: 'unknown_app' }, 400);
  try {
    await endExpiredPeeks(env);
    await cleanUnconfirmedAccounts(env);
    waitUntil?.(wipeDaysAccounts(env)); // the tools ask every 2 minutes, which makes this Days' clock too
    const wipes = [...await pendingAccountWipes(env, caller.appId), ...await pendingWipes(env, caller.appId)];
    return jsonResponse({ success: true, wipes });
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
    return await confirmWipe(env, caller.appId, id) || await confirmAccountWipe(env, caller.appId, id)
      ? jsonResponse({ success: true })
      : jsonResponse({ error: 'not_found' }, 404);
  } catch (error) {
    console.error('[internal/peek] confirm error:', { error: error.message, app: caller.appId });
    return jsonResponse({ error: 'server_error' }, 500);
  }
}
