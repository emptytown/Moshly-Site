// POST /api/days/data { since, items, money } → { items, money, cursor, more }
//
// The device sends the rows it changed and gets every row changed since its last cursor
// (null: everything). Rows and their rules: _rows.js. Storage: the shared database, schema
// `days`, through the Edge Function `days-store` (_store.js).
// Auth: the Days sync token (see _auth.js), as in /api/days/sync, which the Days of before
// the shared database still uses.
import { applyRateLimit } from '../_rate-limit';
import { daysUserIdFrom, daysCorsOrigin } from './_auth';
import { cleanItem, cleanMoney } from './_rows';
import { daysStore } from './_store';
import { saveAlerts } from './_alerts';

const MAX_BODY_BYTES = 2_000_000;
const MAX_ROWS = 1000;

function corsHeaders(request) {
  return {
    'Access-Control-Allow-Origin': daysCorsOrigin(request),
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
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

export async function onRequestPost({ request, env }) {
  if (!env.AUTH_KV || !env.JWT_PRIVATE_KEY) return json(request, 500, { error: 'server_error', message: 'Storage not available' });
  const userId = await daysUserIdFrom(request, env);
  if (!userId) return json(request, 401, { error: 'unauthorized', message: 'Open Days from Moshly to reconnect' });
  const retryAfter = await applyRateLimit(env.AUTH_KV, 'days-sync', `user:${userId}`);
  if (retryAfter) return json(request, 429, { error: 'too_many_requests' }, { 'Retry-After': String(retryAfter) });

  let body;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return json(request, 413, { error: 'too_large' });
    body = JSON.parse(text);
  } catch {
    return json(request, 400, { error: 'invalid_json' });
  }
  const since = body?.since ?? null;
  const rawItems = body?.items ?? [], rawMoney = body?.money ?? [];
  if ((since !== null && !/^\d{1,18}$/.test(String(since))) || !Array.isArray(rawItems) || !Array.isArray(rawMoney)
    || rawItems.length + rawMoney.length > MAX_ROWS) {
    return json(request, 400, { error: 'invalid_payload' });
  }
  const now = Date.now();
  const items = rawItems.map((row) => cleanItem(row, now));
  const money = rawMoney.map((row) => cleanMoney(row, now));
  // One bad row refuses the whole call: the device keeps its changes and nothing is half saved.
  const bad = [...items, ...money].findIndex((row) => !row);
  if (bad !== -1) return json(request, 400, { error: 'invalid_row', message: 'A row could not be saved', index: bad });

  try {
    const res = await daysStore(env, userId, { op: 'sync', since: since === null ? null : String(since), items, money });
    if (res.status === 409) return json(request, 409, { error: 'too_many', message: 'Days is full. Delete old things to save new ones.' });
    if (!res.ok) throw new Error(`days-store answered ${res.status}`);
    const answer = await res.json();
    // Reminders are pushed from D1: keep the alerts of the rows that just went through
    if (env.MOSHLY_DB && Array.isArray(answer.items) && answer.items.length) {
      await saveAlerts(env.MOSHLY_DB, userId, answer.items, now).catch((error) => console.error('[days] alerts not saved', { error: error.message }));
    }
    return json(request, 200, answer);
  } catch (error) {
    console.error('[days] sync failed', { error: error.message });
    return json(request, 502, { error: 'store_unavailable', message: 'Could not reach your data. Try again in a moment.' });
  }
}
