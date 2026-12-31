// Credits charged by what an AI call really cost (functions/api/_ai.js, _ai_prices.js).
// Run: npm run test:slots
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// The quota is a balance in memory; every consume and refund is kept.
const quota = `
export const consumeQuota = async (db, user, resource, n) => {
  if (globalThis.balance < n) return { ok: false, status: 402, error: 'insufficient_credits' };
  globalThis.balance -= n; globalThis.moves.push(-n); return { ok: true, remaining: globalThis.balance };
};
export const refundQuota = async (db, user, resource, n) => {
  globalThis.balance += n; globalThis.moves.push(n); return { ok: true, remaining: globalThis.balance };
};`;
const { outputFiles } = await build({
  stdin: {
    contents: "export * from './functions/api/_ai.js'; export * as prices from './functions/api/_ai_prices.js';",
    resolveDir: fileURLToPath(new URL('../../', import.meta.url)),
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{
    name: 'quota', setup(b) {
      b.onResolve({ filter: /\/_quota$/ }, () => ({ path: 'quota', namespace: 'test' }));
      b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: quota }));
    },
  }],
});
const { runAI, aiFeatureCosts, aiBilling, maxCredits, AI_FEATURES, prices } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

const claude = (usage, extra = {}) => Response.json({
  id: 'msg', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', stop_reason: 'end_turn',
  content: [{ type: 'text', text: 'From Claude' }], usage, ...extra,
});
const gemini = (usage) => Response.json({ model: 'gemini-2.5-flash', choices: [{ finish_reason: 'stop', message: { content: 'From Gemini' } }], usage });

let rows, answerClaude, answerGemini;
const db = { insert: () => ({ values: (row) => ({ run: async () => { rows.push(row); } }) }) };
beforeEach(() => {
  rows = [];
  globalThis.balance = 1000;
  globalThis.moves = [];
  answerClaude = () => claude({ input_tokens: 1000, output_tokens: 200 });
  answerGemini = () => gemini({ prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200 });
  globalThis.fetch = async (url) => (String(url).includes('api.anthropic.com') ? answerClaude() : answerGemini());
});

const REAL = { AI_API_KEY: 'g', ANTHROPIC_API_KEY: 'a', AI_REAL_COST_FROM: '2026-01-01T00:00:00Z' };
const FIXED = { AI_API_KEY: 'g', ANTHROPIC_API_KEY: 'a' };
const ask = (env, feature = 'brain.turn', content = 'Hi') => runAI(db, env, {
  userId: 'u', feature, caller: 'test', messages: [{ role: 'user', content }],
});
const spent = () => 1000 - globalThis.balance;

test('without AI_REAL_COST_FROM, each feature keeps its fixed credits, and the call is recorded', async () => {
  const answer = await ask(FIXED, 'rank.seo_scan');
  assert.equal(answer.charged.amount, 10);
  assert.equal(spent(), 10);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].billing, 'fixed');
  assert.equal(rows[0].model, 'claude-haiku-5-5', 'Rank is answered by Haiku');
  assert.equal(rows[0].promptTokens, 1000);
  assert.ok(rows[0].costEur > 0);
  assert.equal(aiBilling(FIXED), 'fixed');
  assert.equal(aiFeatureCosts(FIXED)['rank.seo_scan'], 10);
});

test('a date still to come keeps the fixed credits', async () => {
  const later = { ...FIXED, AI_REAL_COST_FROM: '2999-01-01' };
  assert.equal((await ask(later, 'rank.seo_scan')).charged.amount, 10);
});

test('real cost: the most is reserved first, the real cost charged, the rest given back', async () => {
  answerGemini = () => gemini({ prompt_tokens: 9000, completion_tokens: 1000, total_tokens: 10_000 });
  const answer = await ask(REAL, 'quote.chat', 'x'.repeat(30_000));
  // 9,000 × $0.30 + 1,000 × $2.50 per million = $0.0052 = €0.00452 → 5 credits of €0.001
  assert.equal(answer.charged.amount, 5);
  assert.equal(spent(), 5);
  assert.equal(-globalThis.moves[0], 6, 'reserved: 10,000 tokens in, 1,200 out');
  assert.equal(globalThis.moves.length, 2);
  assert.equal(answer.quota.remaining, 995);
  assert.equal(rows[0].creditsCharged, 5);
  assert.equal(rows[0].creditsReserved, -globalThis.moves[0]);
  assert.equal(rows[0].billing, 'real');
});

test('a tiny call is charged 1 credit, never 0', async () => {
  const answer = await ask(REAL);
  assert.equal(answer.charged.amount, 1);
  assert.equal(spent(), 1);
});

test('never more than the reserve, even when the provider reports more', async () => {
  answerClaude = () => claude({ input_tokens: 5_000_000, output_tokens: 900_000 });
  const answer = await ask(REAL);
  const reserved = -globalThis.moves[0];
  assert.equal(answer.charged.amount, reserved);
  assert.equal(spent(), reserved);
  assert.ok(rows[0].billableEur * 1000 > reserved, 'the cost above the reserve is recorded');
});

test('never more than "up to N" shown for the feature', async () => {
  answerClaude = () => claude({ input_tokens: 5_000_000, output_tokens: 900_000 });
  for (const feature of Object.keys(AI_FEATURES)) {
    globalThis.balance = 1000;
    const answer = await ask(REAL, feature, 'x'.repeat(AI_FEATURES[feature].maxInputChars ?? 200_000));
    assert.ok(answer.charged.amount <= aiFeatureCosts(REAL)[feature], feature);
    assert.ok(aiFeatureCosts(REAL)[feature] <= 50, `${feature} fits in one consume (maxPerCall)`);
  }
});

test('a call that fails spends no credits, and what it cost is recorded as a loss', async () => {
  answerClaude = () => claude({ input_tokens: 4000, output_tokens: 8192, server_tool_use: { web_search_requests: 2 } }, { stop_reason: 'max_tokens' });
  const answer = await ask(REAL, 'run.search_form');
  assert.equal(answer.error, 'ai_unavailable');
  assert.equal(spent(), 0);
  assert.equal(rows[0].ok, false);
  assert.equal(rows[0].creditsCharged, 0);
  assert.equal(rows[0].searches, 2);
  assert.ok(rows[0].costUsd >= 0.02);
});

test('the other provider stands in: the user pays its answer, Moshly the failed try', async () => {
  answerClaude = () => claude({ input_tokens: 1000, output_tokens: 2048 }, { stop_reason: 'max_tokens' });
  answerGemini = () => gemini({ prompt_tokens: 1000, completion_tokens: 800, total_tokens: 1800 });
  const answer = await ask(REAL, 'brain.plan');
  assert.equal(answer.content, 'From Gemini');
  // 1,000 × $0.30 + 800 × $2.50 per million = $0.0023 = €0.002 → 2 credits
  assert.equal(answer.charged.amount, 2);
  assert.equal(rows[0].fallbackUsed, true);
  assert.ok(rows[0].costUsd > rows[0].billableEur * 1.15, 'the failed Claude try is counted in the cost');
});

test('the reserve covers the dearer stand-in for the same input', async () => {
  const chars = 50_000;
  answerGemini = () => gemini({ prompt_tokens: Math.ceil(chars / 3), completion_tokens: 6144, total_tokens: Math.ceil(chars / 3) + 6144 });
  answerClaude = () => Response.json({ type: 'error', error: { type: 'api_error', message: 'down' } }, { status: 400 });
  const answer = await ask(REAL, 'brain.plan', 'x'.repeat(chars));
  assert.ok(answer.charged.amount < -globalThis.moves[0] || answer.charged.amount === -globalThis.moves[0]);
  const cost = prices.creditsFor(prices.requestCostUsd('gemini-2.5-flash', { input: Math.ceil(chars / 3), output: 6144 }), REAL);
  assert.equal(answer.charged.amount, cost, 'charged exactly its cost: the reserve held it');
});

test('searches are charged with the tokens', async () => {
  answerClaude = () => claude({ input_tokens: 20_000, output_tokens: 1000, server_tool_use: { web_search_requests: 3 } });
  const answer = await ask(REAL, 'run.search_form');
  // 20,000 × $0.10 + 1,000 × $0.50 per million + 3 × $0.01 = $0.0325 = €0.02826 → 29 credits
  assert.equal(answer.charged.amount, 29);
  assert.equal(rows[0].searches, 3);
});

test('no balance for the reserve: 402, as before', async () => {
  globalThis.balance = 0;
  const answer = await ask(REAL);
  assert.equal(answer.status, 402);
  assert.equal(rows.length, 0);
});

test('known prices for every model', () => {
  const { requestCostUsd, creditsFor, priceOf, MODEL_PRICES } = prices;
  const million = { input: 1_000_000, output: 1_000_000 };
  const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-12, `${why ?? ''} ${a} ≠ ${b}`);
  near(requestCostUsd('claude-haiku-5-5', { input: 90_000, output: 10_000 }), 0.014);
  near(requestCostUsd('claude-haiku-5-5', { input: 100_001, output: 0 }), 100_001 * 0.5 / 1e6, 'over 100K: long-context price');
  near(requestCostUsd('claude-haiku-5-5', { input: 1000, cacheRead: 1_000_000 }), 0.0005 + 0.05, 'cache counts in the prompt length');
  near(requestCostUsd('claude-sonnet-5-5', million), 12);
  near(requestCostUsd('gemini-2.5-flash', million), 2.8);
  near(requestCostUsd('models/gemini-2.5-flash', million), 2.8);
  near(requestCostUsd('claude-haiku-5-5-20261015', { input: 1000, output: 1000 }), 0.0006, 'a dated name');
  assert.equal(priceOf('some-new-model').input, 2, 'an unknown model is priced at the dearest rate');
  for (const model of Object.keys(MODEL_PRICES)) assert.ok(MODEL_PRICES[model].verified, model);
  // €0.001 a credit at 1.15 $/€
  assert.equal(creditsFor(0.00115), 1);
  assert.equal(creditsFor(0.0023), 2);
  assert.equal(creditsFor(0.00231), 3);
  assert.equal(creditsFor(0), 1);
  assert.equal(creditsFor(0.0023, { AI_CREDIT_VALUE_EUR: '0.002' }), 1);
  assert.equal(creditsFor(0.0023, { AI_USD_PER_EUR: '1' }), 3);
});

test('"up to N" switches with the billing', () => {
  assert.equal(aiBilling(REAL), 'real');
  assert.equal(aiFeatureCosts(REAL)['run.search_form'], maxCredits('run.search_form', REAL));
});
