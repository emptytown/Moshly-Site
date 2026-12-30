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
//
// Credits: from AI_REAL_COST_FROM (an ISO date) on, a call is charged what it
// really cost (see _ai_prices.js): the most it can cost is reserved first, the
// real cost is charged at the end and the rest goes back. Before that date, or
// without it, each feature costs its fixed `credits`. Every call is written to
// the ai_usage table either way.
import Anthropic from '@anthropic-ai/sdk';
import { consumeQuota, refundQuota } from './_quota';
import * as schema from '../db/schema';
import { requestCostUsd, creditsFor, usdToEur, isKnownModel, WEB_SEARCH_USD } from './_ai_prices';

const DEFAULT_API_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
const DEFAULT_MODEL = 'gemini-2.5-flash';
const HAIKU = 'claude-haiku-5-5';

/**
 * Feature registry: what each AI action costs in credits, and its answer size
 * limit. Name features `<app>.<action>`. A new AI feature in any app needs an
 * entry here (unknown features are refused), so prices live in one place.
 * `model` + `effort`: the Claude model that answers it and how much it thinks (counts in maxTokens).
 * `web`: Claude can search the web. Only Claude: the other provider would answer from memory, so nobody stands in for it.
 * `credits`: the fixed price, until AI_REAL_COST_FROM. `maxInputChars`: a smaller input limit than MAX_INPUT_CHARS.
 */
export const AI_FEATURES = {
  'quote.generate_intro':     { credits: 2,  maxTokens: 2048 }, // short text, but the model's thinking counts too
  'quote.chat':               { credits: 2,  maxTokens: 1200 },
  'rank.seo_scan':            { credits: 10, maxTokens: 8192, model: HAIKU, effort: 'medium' },
  'rank.keywords_suggest':    { credits: 5,  maxTokens: 8192, model: HAIKU, effort: 'low' },
  'rank.serp_analyze':        { credits: 3,  maxTokens: 8192, model: HAIKU, effort: 'low' },
  'rank.competitors_compare': { credits: 8,  maxTokens: 8192, model: HAIKU, effort: 'medium' },
  'rank.assistant_chat':      { credits: 2,  maxTokens: 4096, model: HAIKU, effort: 'low' },
  'run.read_text':            { credits: 3,  maxTokens: 12288, model: HAIKU, effort: 'medium' }, // a pasted booking or day sheet, as roadbook entries
  'run.search_form':          { credits: 10, maxTokens: 8192, model: HAIKU, effort: 'medium', web: true, maxInputChars: 100_000 }, // one form of the roadbook, looked up on the web: up to 3 searches at $0.01 each
  'brain.turn':               { credits: 1,  maxTokens: 2048, model: HAIKU, effort: 'low' }, // one person speaks: about 90 words, plus the model's thinking
  'brain.questions':          { credits: 2,  maxTokens: 2048, model: HAIKU, effort: 'low' }, // one question from each person, before the debate
  'brain.plan':               { credits: 3,  maxTokens: 6144, model: HAIKU, effort: 'medium' }, // the final plan
  'brain.summary':            { credits: 2,  maxTokens: 4096, model: HAIKU, effort: 'medium' }, // the three directions
};

/** Charged by what the call really cost (true from AI_REAL_COST_FROM on), or by each feature's fixed credits. */
export function realCostBilling(env = {}, now = new Date()) {
  const from = Date.parse(env.AI_REAL_COST_FROM ?? '');
  return Number.isFinite(from) && now.getTime() >= from;
}

/**
 * { feature: credits } — for apps to show "uses N credits" (fixed prices) or
 * "up to N credits" (real cost: the most a call can be charged) without hard-coding it.
 */
export function aiFeatureCosts(env = {}) {
  const real = realCostBilling(env);
  return Object.fromEntries(Object.keys(AI_FEATURES).map((name) => [name, real ? maxCredits(name, env) : AI_FEATURES[name].credits]));
}

/** 'real' or 'fixed', next to aiFeatureCosts() in the quota answers. */
export function aiBilling(env = {}) {
  return realCostBilling(env) ? 'real' : 'fixed';
}

const ROLES = new Set(['system', 'user', 'assistant']);
const MAX_MESSAGES = 60;
const MAX_INPUT_CHARS = 200_000;
const PROVIDER_TIMEOUT_MS = 90_000;
const RETRYABLE = new Set([429, 500, 503]);
const MAX_ATTEMPTS = 3;

// The reserve: the most a call can cost, before it is made.
const CHARS_PER_TOKEN = 3; // fewer than the usual 4, so the estimate stays above the real count
const WEB_INPUT_TOKENS = 60_000; // search results and up to 4 pages read, on top of the prompt
const WEB_SEARCHES = 3; // WEB_TOOLS max_uses

/** The models that can answer a feature: the one asked for, then the one standing in. */
function modelsFor(config, env) {
  const models = [];
  if (config.model && env.ANTHROPIC_API_KEY) models.push(config.model);
  if (env.AI_API_KEY && !config.web) models.push(env.AI_MODEL || DEFAULT_MODEL);
  return models;
}

function worstCostUsd(model, config, chars, maxTokens) {
  const input = Math.ceil(chars / CHARS_PER_TOKEN) + (config.web ? WEB_INPUT_TOKENS : 0);
  return requestCostUsd(model, { input, output: maxTokens }) + (config.web ? WEB_SEARCHES * WEB_SEARCH_USD : 0);
}

/** Credits to hold back for a call: the dearest model that could answer, the whole input, the longest answer. */
function reserveFor(config, env, chars, maxTokens) {
  const worst = Math.max(0, ...modelsFor(config, env).map((model) => worstCostUsd(model, config, chars, maxTokens)));
  return creditsFor(worst, env);
}

/** The most a feature can ever be charged: what the user sees as "up to N credits". */
export function maxCredits(feature, env = {}) {
  const config = AI_FEATURES[feature];
  const both = { ...env, AI_API_KEY: env.AI_API_KEY || 'any', ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY || 'any' };
  return reserveFor(config, both, config.maxInputChars ?? MAX_INPUT_CHARS, config.maxTokens);
}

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
  const maxChars = AI_FEATURES[feature].maxInputChars ?? MAX_INPUT_CHARS;
  if (chars > maxChars) return badRequest('input_too_long', { maxChars });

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
  { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 4, max_content_tokens: 8000, allowed_callers: ['direct'] },
];
const WEB_TIMEOUT_MS = 100_000; // apps wait 120 s
const WEB_RESUMES = 2;

/** Asks Claude with the web at hand. A long search pauses: the same turn is sent back to go on. */
async function askTheWeb(client, request, spend) {
  const until = Date.now() + WEB_TIMEOUT_MS;
  const messages = [...request.messages];
  const content = [];
  const usage = { input_tokens: 0, output_tokens: 0, searches: 0 };
  for (let resumes = 0; ; resumes++) {
    // Never tried again by itself: searches already made are paid for.
    const answer = await client.messages.create({ ...request, messages, tools: WEB_TOOLS }, { timeout: Math.max(1000, until - Date.now()), maxRetries: 0 });
    spend(answer);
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

/** Tokens and searches of one Claude request, as the provider reports them. */
function claudeCostUsd(model, usage = {}) {
  return requestCostUsd(model, {
    input: usage.input_tokens ?? 0,
    output: usage.output_tokens ?? 0,
    cacheRead: usage.cache_read_input_tokens ?? 0,
    cacheWrite: usage.cache_creation_input_tokens ?? 0,
  }) + (usage.server_tool_use?.web_search_requests ?? 0) * WEB_SEARCH_USD;
}

/**
 * What one call spent, filled in by the providers as they answer: everything
 * paid (`costUsd`, failed attempts included) and what the answer cost
 * (`billableUsd`, the model that answered and its searches), which is what the user pays.
 */
function newMeter() {
  return { costUsd: 0, billableUsd: 0, searches: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, answeredBy: null, fallback: false };
}

async function callClaude(env, config, { messages, responseFormat, maxTokens }, meter = newMeter()) {
  let spentHere = 0;
  const spend = (answer) => {
    const cost = claudeCostUsd(answer.model || config.model, answer.usage);
    spentHere += cost;
    meter.costUsd += cost;
    meter.searches += answer.usage?.server_tool_use?.web_search_requests ?? 0;
  };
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
    let answer;
    if (config.web) answer = await askTheWeb(client, request, spend);
    else { answer = await client.messages.create(request); spend(answer); }
    // Refused, cut short or not in the asked shape: not an answer to charge for.
    if (answer.stop_reason !== 'end_turn') return { ok: false, detail: `claude stopped: ${answer.stop_reason}` };
    // What it says before and between searches is not the answer.
    const last = config.web ? answer.content.findLastIndex((block) => block.type.endsWith('_tool_result')) : -1;
    const content = answer.content.slice(last + 1).filter((block) => block.type === 'text').map((block) => block.text).join('');
    if (!content.trim()) return { ok: false, detail: 'claude: empty answer' };
    const { input_tokens: prompt_tokens, output_tokens: completion_tokens } = answer.usage;
    Object.assign(meter, {
      billableUsd: spentHere, answeredBy: answer.model || config.model,
      promptTokens: prompt_tokens, completionTokens: completion_tokens,
      cachedTokens: answer.usage.cache_read_input_tokens ?? 0,
    });
    if (prompt_tokens > 90_000) console.warn('[ai] prompt near the 100K long-context price', { model: config.model, prompt_tokens });
    return {
      ok: true, content, model: answer.model, ...(config.web && { sources: pagesIn(answer.content), searches: answer.usage.searches }),
      usage: { prompt_tokens, completion_tokens, total_tokens: prompt_tokens + completion_tokens },
    };
  } catch (err) {
    return { ok: false, detail: `claude: ${err.status ?? 'network'} ${String(err.message).slice(0, 300)}` };
  }
}

/** Claude when the feature asks for it, else (or if it fails) the default provider. */
async function answerWith(env, config, request, meter = newMeter()) {
  if (!config.model) return callDefault(env, config, request, meter);
  if (config.web && !env.ANTHROPIC_API_KEY) return { ok: false, detail: 'the web needs ANTHROPIC_API_KEY' };
  if (env.ANTHROPIC_API_KEY) {
    const answer = await callClaude(env, config, request, meter);
    if (answer.ok || !env.AI_API_KEY || config.web) return answer;
    console.warn('[ai] Claude failed, using the default provider', { model: config.model, detail: answer.detail });
  }
  // Not every OpenAI-compatible provider takes our schemas; the prompt describes the shape too.
  const responseFormat = request.responseFormat?.type === 'json_schema' ? { type: 'json_object' } : request.responseFormat;
  if (config.model && env.ANTHROPIC_API_KEY) meter.fallback = true;
  return callDefault(env, config, { ...request, responseFormat }, meter);
}

/** Tokens of an OpenAI-compatible answer. Output is what the total holds beyond the prompt, thinking included. */
function defaultUsage(usage = {}) {
  const prompt = usage.prompt_tokens ?? 0;
  const output = Math.max(usage.completion_tokens ?? 0, (usage.total_tokens ?? 0) - prompt);
  const cached = usage.prompt_tokens_details?.cached_tokens ?? 0;
  return { prompt, output, cached };
}

async function callDefault(env, config, { messages, responseFormat, maxTokens }, meter = newMeter()) {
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
      const { prompt, output, cached } = defaultUsage(data?.usage ?? {});
      const cost = requestCostUsd(data?.model || payload.model, { input: prompt - cached, output, cacheRead: cached });
      meter.costUsd += cost;
      const content = data?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) return { ok: false, detail: 'empty answer' };
      // Standing in for Claude: an answer cut short is no answer to charge for, as in callClaude.
      if (config.model && data.choices[0].finish_reason === 'length') return { ok: false, detail: 'cut short' };
      Object.assign(meter, {
        billableUsd: cost, answeredBy: data.model ?? payload.model,
        promptTokens: prompt, completionTokens: output, cachedTokens: cached,
      });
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

  const real = realCostBilling(env);
  // A size that is not a positive whole number means the feature's own.
  const answerTokens = Number.isInteger(maxTokens) && maxTokens > 0 ? Math.min(maxTokens, config.maxTokens) : config.maxTokens;
  const chars = messages.reduce((n, m) => n + m.content.length, 0);
  const reserved = real ? Math.min(reserveFor(config, env, chars, answerTokens), maxCredits(feature, env)) : config.credits;

  const spent = await consumeQuota(db, userId, 'ai_credits', reserved);
  if (!spent.ok) {
    const { ok, status, ...details } = spent;
    return { ok: false, status, ...details };
  }

  const started = Date.now();
  const meter = newMeter();
  const answer = await answerWith(env, config, { messages, responseFormat, maxTokens: answerTokens }, meter);
  const log = { db, env, userId, caller, feature, real, reserved, meter };
  if (!answer.ok) {
    await refundQuota(db, userId, 'ai_credits', reserved);
    await recordUsage({ ...log, charged: 0, ok: false });
    console.error('[ai] provider failed, credits refunded', { caller, userId, feature, detail: answer.detail, costUsd: meter.costUsd });
    return { ok: false, status: 503, error: 'ai_unavailable' };
  }

  // Never more than was held back, at least 1, and the rest goes back.
  const charged = real ? Math.min(reserved, creditsFor(meter.billableUsd, env)) : config.credits;
  let { ok, ...quota } = spent;
  if (charged < reserved) {
    const back = await refundQuota(db, userId, 'ai_credits', reserved - charged);
    if (back?.ok) ({ ok, ...quota } = back);
  }
  if (real && creditsFor(meter.billableUsd, env) > reserved) {
    console.warn('[ai] cost above the reserve, the difference is not charged', { feature, reserved, costUsd: meter.billableUsd });
  }
  await recordUsage({ ...log, charged, ok: true });

  console.info('[ai] ok', {
    caller, userId, feature, credits: charged, reserved, model: answer.model,
    tokens: answer.usage?.total_tokens, searches: answer.searches, costUsd: meter.costUsd, ms: Date.now() - started,
  });
  return {
    ok: true,
    content: answer.content,
    usage: answer.usage,
    model: answer.model,
    ...(answer.sources && { sources: answer.sources }),
    charged: { resource: 'ai_credits', amount: charged },
    quota,
  };
}

/** One row in ai_usage per call. Never stops the call: a failed write is only logged. */
async function recordUsage({ db, env, userId, caller, feature, real, reserved, charged, ok, meter }) {
  try {
    await db.insert(schema.aiUsage).values({
      id: crypto.randomUUID(),
      createdAt: new Date(),
      userId,
      appId: caller ?? null,
      feature,
      model: meter.answeredBy,
      knownPrice: meter.answeredBy ? isKnownModel(meter.answeredBy) : null,
      promptTokens: meter.promptTokens,
      completionTokens: meter.completionTokens,
      cachedTokens: meter.cachedTokens,
      searches: meter.searches,
      costUsd: meter.costUsd,
      costEur: usdToEur(meter.costUsd, env),
      billableEur: usdToEur(meter.billableUsd, env),
      creditsReserved: reserved,
      creditsCharged: charged,
      billing: real ? 'real' : 'fixed',
      fallbackUsed: meter.fallback,
      ok,
    }).run();
  } catch (error) {
    console.error('[ai] could not record usage', { feature, error: error.message });
  }
}
