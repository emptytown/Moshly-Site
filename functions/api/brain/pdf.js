// One PDF export for Brain. The page builds the file itself and calls this just before saving it.
//   POST /api/brain/pdf → { pdf: { remaining, limit, resetsAt } }, or 402 { error: "no_pdf_exports" }
// Auth: `Authorization: Bearer <app token>` (see _auth.js).
import { applyRateLimit } from '../_rate-limit';
import { appTokenUserId } from '../_app-token';
import { consumeQuota, quotaDb } from '../_quota';
import { BRAIN_AUDIENCE, brainPreflight, brainRespond as respond } from './_auth';

export const onRequestOptions = ({ request }) => brainPreflight(request);

export async function onRequestPost({ request, env }) {
  const userId = await appTokenUserId(request, env, BRAIN_AUDIENCE);
  if (!userId) return respond(request, 401, { error: 'unauthorized' });
  try {
    const retryAfter = await applyRateLimit(env.AUTH_KV, 'ai-chat', `user:${userId}`, { tolerateBusyKv: true });
    if (retryAfter) return respond(request, 429, { error: 'too_many_requests' }, { 'Retry-After': String(retryAfter) });
    const { ok, status, error, remaining, limit, resetsAt } = await consumeQuota(quotaDb(env), userId, 'pdf_exports');
    if (!ok) return respond(request, status, { error: status === 402 ? 'no_pdf_exports' : error, resetsAt });
    return respond(request, 200, { pdf: { remaining, limit, resetsAt } });
  } catch (error) {
    console.error('[brain] pdf error', { userId, error: error.message });
    return respond(request, 500, { error: 'server_error' });
  }
}
