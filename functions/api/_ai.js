// Moshly AI: the one place that talks to the AI provider.
//
// Every Moshly app (and the iOS app) asks moshly.io for AI instead of holding a
// provider key. For each call this module: checks the feature, spends the
// user's AI credits, calls the model (retrying when the provider is busy), and
// gives the credits back if the call fails. Only this site holds the key.
//
//   App server → POST /api/internal/ai/chat  (app secret)        → runAI()
//   iOS / web  → POST /api/ai/chat           (user access token) → runAI()
//
// Two providers:
//   Claude (Anthropic), for features whose `model` is a Claude one. ANTHROPIC_API_KEY (secret).
//   Any OpenAI-compatible chat-completions endpoint, Google Gemini by default, for the rest, and
//   for Claude's features while there is no Anthropic key or when Claude does not answer.
//   AI_API_KEY (secret)  AI_API_URL (optional)  AI_MODEL (optional)
import Anthropic from '@anthropic-ai/sdk';
import { consumeQuota, refundQuota } from './_quota';

const DEFAULT_API_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
const DEFAULT_MODEL = 'gemini-2.5-flash';
const HAIKU = 'claude-haiku-5-5';

/**
 * Feature registry: what each AI action costs in credits, and its answer size
 * limit. Name features `<app>.<action>`. A new AI feature in any app needs an
 * entry here (unknown features are refused), so prices live in one place.
 * `model` + `effort`: the Claude model that answers it and how much it thinks (counts in maxTokens).
 * `web`: Claude can search the web. Only Claude: the other provider would answer from memory, so nobody stands in for it.
 */
export const AI_FEATURES = {
  'quote.generate_intro':     { credits: 2,  maxTokens: 2048 }, // short text, but the model's thinking counts too
  'quote.chat':               { credits: 2,  maxTokens: 1200 },
  'rank.seo_scan':            { credits: 10, maxTokens: 8192 },
  'rank.keywords_suggest':    { credits: 5,  maxTokens: 8192 },
  'rank.serp_analyze':        { credits: 3,  maxTokens: 8192 },
  'rank.competitors_compare': { credits: 8,  maxTokens: 8192 },
  'rank.assistant_chat':      { credits: 2,  maxTokens: 4096 },
  'run.read_text':            { credits: 3,  maxTokens: 12288, model: HAIKU, effort: 'medium' }, // a pasted booking or day sheet, as roadbook entries
  'run.search_form':          { credits: 10, maxTokens: 8192, model: HAIKU, effort: 'medium', web: true }, // one form of the roadbook, looked up on the web: up to 3 searches at $0.01 each
  'brain.turn':               { credits: 1,  maxTokens: 2048, model: HAIKU, effort: 'low' }, // one person speaks: about 90 words, plus the model's thinking
  'brain.questions':          { credits: 2,  maxTokens: 2048, model: HAIKU, effort: 'low' }, // one question from each person, before the debate
  'brain.plan':               { credits: 3,  maxTokens: 6144, model: HAIKU, effort: 'medium' }, // the final plan
  'brain.summary':            { credits: 2,  maxTokens: 4096, model: HAIKU, effort: 'medium' }, // the three directions
};

/** { feature: credits } — for apps to show "uses N credits" without hard-coding it. */
export function aiFeatureCosts() {
  return Object.fromEntries(Object.entries(AI_FEATURES).map(([name, f]) => [name, f.credits]));
}

const ROLES = new Set(['system', 'user', 'assistant']);
const MAX_MESSAGES = 60;
const MAX_INPUT_CHARS = 200_000;
const PROVIDER_TIMEOUT_MS = 90_000;
const RETRYABLE = new Set([429, 500, 503]);
const MAX_ATTEMPTS = 3;

function badRequest(error, extra = {}) {
  return { ok: false, status: 400, error, ...extra };
}

function validate({ feature, messages, responseFormat }) {
  if (!Object.prototype.hasOwnProperty.call(AI_FEATURES, feature)) {
    return badRequest('unknown_feature', { knownFeatures: Object.keys(AI_FEATURES) });
  }
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
    return badRequest('invalid_messages', { max: MAX_MESSAGES });
  }
  let chars = 0;
  for (const m of messages) {
    if (!m || !ROLES.has(m.role) || typeof m.content !== 'string') return badRequest('invalid_messages');
    chars += m.content.length;
  }
  if (chars > MAX_INPUT_CHARS) return badRequest('input_too_long', { maxChars: MAX_INPUT_CHARS });
  if (responseFormat !== undefined) {
    const type = responseFormat?.type;
    if (!['text', 'json_object', 'json_schema'].includes(type)) return badRequest('invalid_response_format');
  }
  return null;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Each search is paid on its own ($10 per 1,000); opening a page only costs its tokens. */
const WEB_TOOLS = [
  { type: 'web_search_20260318', name: 'web_search', max_uses: 3, allowed_callers: ['direct'] },
  { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 2, max_content_tokens: 8000, allowed_callers: ['direct'] },
];
const WEB_TIMEOUT_MS = 100_000; // apps wait 120 s
const WEB_RESUMES = 2;

/** Asks Claude with the web at hand. A long search pauses: the same turn is sent back to go on. */
async function askTheWeb(client, request) {
  const until = Date.now() + WEB_TIMEOUT_MS;
  const messages = [...request.messages];
  const content = [];
  const usage = { input_tokens: 0, output_tokens: 0, searches: 0 };
  for (let resumes = 0; ; resumes++) {
    // Never tried again by itself: searches already made are paid for.
    const answer = await client.messages.create({ ...request, messages, tools: WEB_TOOLS }, { timeout: Math.max(1000, until - Date.now()), maxRetries: 0 });
    content.push(...answer.content);
    usage.input_tokens += answer.usage.input_tokens;
    usage.output_tokens += answer.usage.output_tokens;
    usage.searches += answer.usage.server_tool_use?.web_search_requests ?? 0;
    if (answer.stop_reason !== 'pause_turn' || resumes === WEB_RESUMES) return { ...answer, content, usage };
    messages.push({ role: 'assistant', content: answer.content });
  }
}

/** The pages Claude found or opened, once each. */
function pagesIn(content) {
  const pages = new Map();
  for (const { type, content: result } of content) {
    if (type === 'web_search_tool_result' && Array.isArray(result)) for (const { url, title } of result) pages.set(url, title);
    if (type === 'web_fetch_tool_result' && result?.type === 'web_fetch_result') pages.set(result.url, pages.get(result.url) || result.content?.title);
  }
  return [...pages].map(([url, title]) => ({ url, title: title || '' }));
}

async function callClaude(env, config, { messages, responseFormat, maxTokens }) {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 45_000, maxRetries: 1 });
  const schema = responseFormat?.type === 'json_schema' ? responseFormat.json_schema?.schema : undefined;
  try {
    const request = {
      model: config.model,
      max_tokens: Math.min(maxTokens || config.maxTokens, config.maxTokens),
      system: messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n') || undefined,
      messages: messages.filter((m) => m.role !== 'system').map(({ role, content }) => ({ role, content })),
      // Web answers carry citations, which can't be combined with a schema: the prompt describes the shape.
      output_config: { effort: config.effort, ...(schema && !config.web && { format: { type: 'json_schema', schema } }) },
    };
    const answer = config.web ? await askTheWeb(client, request) : await client.messages.create(request);
    // Refused, cut short or not in the asked shape: not an answer to charge for.
    if (answer.stop_reason !== 'end_turn') return { ok: false, detail: `claude stopped: ${answer.stop_reason}` };
    // What it says before and between searches is not the answer.
    const last = config.web ? answer.content.findLastIndex((block) => block.type.endsWith('_tool_result')) : -1;
    const content = answer.content.slice(last + 1).filter((block) => block.type === 'text').map((block) => block.text).join('');
    if (!content.trim()) return { ok: false, detail: 'claude: empty answer' };
    const { input_tokens: prompt_tokens, output_tokens: completion_tokens } = answer.usage;
    return {
      ok: true, content, model: answer.model, ...(config.web && { sources: pagesIn(answer.content), searches: answer.usage.searches }),
      usage: { prompt_tokens, completion_tokens, total_tokens: prompt_tokens + completion_tokens },
    };
  } catch (err) {
    return { ok: false, detail: `claude: ${err.status ?? 'network'} ${String(err.message).slice(0, 300)}` };
  }
}

/** Claude when the feature asks for it, else (or if it fails) the default provider. */
async function answerWith(env, config, request) {
  if (!config.model) return callDefault(env, config, request);
  if (config.web && !env.ANTHROPIC_API_KEY) return { ok: false, detail: 'the web needs ANTHROPIC_API_KEY' };
  if (env.ANTHROPIC_API_KEY) {
    const answer = await callClaude(env, config, request);
    if (answer.ok || !env.AI_API_KEY || config.web) return answer;
    console.warn('[ai] Claude failed, using the default provider', { model: config.model, detail: answer.detail });
  }
  // Not every OpenAI-compatible provider takes our schemas; the prompt describes the shape too.
  const responseFormat = request.responseFormat?.type === 'json_schema' ? { type: 'json_object' } : request.responseFormat;
  return callDefault(env, config, { ...request, responseFormat });
}

async function callDefault(env, config, { messages, responseFormat, maxTokens }) {
  const payload = {
    model: env.AI_MODEL || DEFAULT_MODEL,
    messages: messages.map(({ role, content }) => ({ role, content })),
    max_tokens: Math.min(maxTokens || config.maxTokens, config.maxTokens),
  };
  if (responseFormat) payload.response_format = responseFormat;

  let lastError = 'no_attempt';
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let res;
    try {
      res = await fetch(env.AI_API_URL || DEFAULT_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.AI_API_KEY}` },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      });
    } catch (err) {
      lastError = `network: ${err.message}`;
      if (attempt < MAX_ATTEMPTS) { await sleep(800 * attempt); continue; }
      break;
    }
    if (res.ok) {
      const data = await res.json().catch(() => null);
      const content = data?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) return { ok: false, detail: 'empty answer' };
      // Standing in for Claude: an answer cut short is no answer to charge for, as in callClaude.
      if (config.model && data.choices[0].finish_reason === 'length') return { ok: false, detail: 'cut short' };
      return { ok: true, content, usage: data.usage ?? null, model: data.model ?? payload.model };
    }
    const body = (await res.text().catch(() => '')).slice(0, 300);
    lastError = `${res.status} ${body}`;
    if (!RETRYABLE.has(res.status) || attempt === MAX_ATTEMPTS) break;
    await sleep(800 * attempt);
  }
  return { ok: false, detail: lastError };
}

/**
 * Runs one AI call for a user. Returns
 *   { ok: true, content, usage, model, sources?: [{ url, title }], charged: { resource, amount }, quota }
 * or { ok: false, status, error, ...details } where error is one of:
 *   unknown_feature | invalid_messages | input_too_long | invalid_response_format (400)
 *   insufficient_credits (402, with quota) | no_subscription (404)
 *   ai_unavailable (503 — provider failed; credits were given back)
 */
export async function runAI(db, env, { userId, feature, messages, responseFormat, maxTokens, caller }) {
  const invalid = validate({ feature, messages, responseFormat });
  if (invalid) return invalid;

  const config = AI_FEATURES[feature];
  if (!env.AI_API_KEY && !(config.model && env.ANTHROPIC_API_KEY)) {
    console.error('[ai] no provider key is set');
    return { ok: false, status: 503, error: 'ai_unavailable' };
  }

  const spent = await consumeQuota(db, userId, 'ai_credits', config.credits);
  if (!spent.ok) {
    const { ok, status, ...details } = spent;
    return { ok: false, status, ...details };
  }

  const started = Date.now();
  const answer = await answerWith(env, config, { messages, responseFormat, maxTokens });
  if (!answer.ok) {
    await refundQuota(db, userId, 'ai_credits', config.credits);
    console.error('[ai] provider failed, credits refunded', { caller, userId, feature, detail: answer.detail });
    return { ok: false, status: 503, error: 'ai_unavailable' };
  }

  const { ok, ...quota } = spent;
  console.info('[ai] ok', {
    caller, userId, feature, credits: config.credits, model: answer.model,
    tokens: answer.usage?.total_tokens, searches: answer.searches, ms: Date.now() - started,
  });
  return {
    ok: true,
    content: answer.content,
    usage: answer.usage,
    model: answer.model,
    ...(answer.sources && { sources: answer.sources }),
    charged: { resource: 'ai_credits', amount: config.credits },
    quota,
  };
}
