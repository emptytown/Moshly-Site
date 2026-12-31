// AI for Brain, paid with the user's own credits. See _ai.js for the prices.
//   GET  /api/brain/ask → { credits, pdf: { remaining, limit, resetsAt }, costs: { turn, summary, questions, plan } }
//   POST /api/brain/ask { action: "turn" | "summary" | "questions" | "plan", system, prompt } → { text, credits }
// Auth: `Authorization: Bearer <app token>` (see _auth.js).
import { applyRateLimit } from '../_rate-limit';
import { appTokenUserId } from '../_app-token';
import { aiFeatureCosts, aiBilling, runAI } from '../_ai';
import { loadSubscriptionForUser, quotaDb, quotaSnapshot } from '../_quota';
import { BRAIN_AUDIENCE, brainPreflight, brainRespond as respond } from './_auth';

const FEATURES = { turn: 'brain.turn', summary: 'brain.summary', questions: 'brain.questions', plan: 'brain.plan' };
// A debate only grows so far; this keeps one call close to what its credits pay for.
const MAX_CHARS = 60_000;

const text = { type: 'string' };
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const list = (items) => ({ type: 'array', items });
const format = (name, properties) => ({ type: 'json_schema', json_schema: { name, strict: true, schema: object(properties) } });
const FORMATS = {
  summary: format('directions', { directions: list(object({ title: text, summary: text, firstStep: text, votes: list(text) })) }),
  questions: format('questions', { questions: list(object({ agentId: text, question: text })) }),
  plan: format('plan', {
    title: text,
    headings: object({ conclusions: text, actions: text, risks: text, open: text }),
    conclusions: list(text),
    actions: list(object({ what: text, who: text, when: text })),
    risks: list(text),
    open: list(text),
  }),
};

const credits = ({ remaining, limit, resetsAt }) => ({ remaining, limit, resetsAt });

export const onRequestOptions = ({ request }) => brainPreflight(request);

export async function onRequestGet({ request, env }) {
  const userId = await appTokenUserId(request, env, BRAIN_AUDIENCE);
  if (!userId) return respond(request, 401, { error: 'unauthorized' });
  try {
    const subscription = await loadSubscriptionForUser(quotaDb(env), userId);
    if (!subscription) return respond(request, 404, { error: 'no_subscription' });
    return respond(request, 200, {
      credits: credits(quotaSnapshot(subscription, 'ai_credits')),
      pdf: credits(quotaSnapshot(subscription, 'pdf_exports')),
      costs: Object.fromEntries(Object.entries(FEATURES).map(([action, name]) => [action, aiFeatureCosts(env)[name]])),
      billing: aiBilling(env), // 'real': each cost is the most that action can use
    });
  } catch (error) {
    console.error('[brain] credits error', { userId, error: error.message });
    return respond(request, 500, { error: 'server_error' });
  }
}

export async function onRequestPost({ request, env }) {
  const userId = await appTokenUserId(request, env, BRAIN_AUDIENCE);
  if (!userId) return respond(request, 401, { error: 'unauthorized' });

  const retryAfter = await applyRateLimit(env.AUTH_KV, 'ai-chat', `user:${userId}`, { tolerateBusyKv: true });
  if (retryAfter) return respond(request, 429, { error: 'too_many_requests' }, { 'Retry-After': String(retryAfter) });

  const { action, system, prompt } = (await request.json().catch(() => null)) ?? {};
  if (!Object.hasOwn(FEATURES, action) || typeof system !== 'string' || typeof prompt !== 'string' || !prompt.trim()) {
    return respond(request, 400, { error: 'invalid_body' });
  }
  if (system.length + prompt.length > MAX_CHARS) return respond(request, 400, { error: 'input_too_long' });

  try {
    const answer = await runAI(quotaDb(env), env, {
      userId,
      feature: FEATURES[action],
      messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
      responseFormat: FORMATS[action],
      caller: 'brain',
    });
    if (!answer.ok) {
      const { status, error, resetsAt } = answer;
      return respond(request, status, { error, resetsAt });
    }
    return respond(request, 200, { text: answer.content, credits: credits(answer.quota) });
  } catch (error) {
    console.error('[brain] ask error', { userId, action, error: error.message });
    return respond(request, 500, { error: 'server_error' });
  }
}
