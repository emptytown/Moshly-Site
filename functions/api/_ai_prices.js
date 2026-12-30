// What AI costs Moshly, and how many credits that is.
//
// One AI credit stands for CREDIT_VALUE_EUR of real AI cost (tokens at the
// price of the model that answered, plus web searches). Prices are in US
// dollars per million tokens, from the providers' own pages. They change: check
// them every quarter and update `verified`.
//
// Configuration (optional, Cloudflare Pages variables):
//   AI_CREDIT_VALUE_EUR  value of one credit in euros (default 0.001)
//   AI_USD_PER_EUR       exchange rate, dollars for one euro (default 1.15)

export const CREDIT_VALUE_EUR = 0.001;
export const USD_PER_EUR = 1.15;

/** Each web search is paid on its own, found or not; its pages cost their tokens. */
export const WEB_SEARCH_USD = 0.01;

export const MODEL_PRICES = {
  // platform.claude.com/docs/en/about-claude/pricing. Over 100K prompt tokens a request pays the long-context rates.
  'claude-haiku-5-5': {
    verified: '2026-12-10', input: 0.10, output: 0.50, cacheRead: 0.01, cacheWrite: 0.125,
    longContext: { above: 100_000, input: 0.50, output: 2.50, cacheRead: 0.05, cacheWrite: 0.625 },
  },
  'claude-sonnet-5-5': { verified: '2026-12-10', input: 2, output: 10, cacheRead: 0.10, cacheWrite: 2.50 },
  // ai.google.dev/pricing, paid tier. Output includes thinking.
  'gemini-2.5-flash': { verified: '2026-12-10', input: 0.30, output: 2.50, cacheRead: 0.03, cacheWrite: 0.30 },
};

/** The most expensive known price: for a model that is not listed, so it is never undercharged. */
const UNKNOWN = { verified: null, input: 2, output: 10, cacheRead: 2, cacheWrite: 2.50 };

/** Prices of a model by the name a provider reports ("models/gemini-2.5-flash", "claude-haiku-5-5-20261015"). */
export function priceOf(model) {
  const name = String(model ?? '').replace(/^models\//, '');
  const known = Object.keys(MODEL_PRICES)
    .filter((key) => name === key || name.startsWith(`${key}-`) || name.startsWith(`${key}@`))
    .sort((a, b) => b.length - a.length)[0];
  return known ? MODEL_PRICES[known] : UNKNOWN;
}

export function isKnownModel(model) {
  return priceOf(model) !== UNKNOWN;
}

/**
 * Dollars for one request to one model. `input` is the uncached prompt; the
 * prompt length that picks the long-context rate counts the cache too.
 */
export function requestCostUsd(model, { input = 0, output = 0, cacheRead = 0, cacheWrite = 0 } = {}) {
  const base = priceOf(model);
  const long = base.longContext && input + cacheRead + cacheWrite > base.longContext.above;
  const p = long ? base.longContext : base;
  return (input * p.input + output * p.output + cacheRead * p.cacheRead + cacheWrite * p.cacheWrite) / 1_000_000;
}

export function billingConfig(env = {}) {
  const value = Number(env.AI_CREDIT_VALUE_EUR);
  const rate = Number(env.AI_USD_PER_EUR);
  return {
    creditValueEur: value > 0 ? value : CREDIT_VALUE_EUR,
    usdPerEur: rate > 0 ? rate : USD_PER_EUR,
  };
}

export function usdToEur(usd, env) {
  return usd / billingConfig(env).usdPerEur;
}

/** Credits for a cost: rounded up, at least 1. */
export function creditsFor(costUsd, env) {
  const { creditValueEur } = billingConfig(env);
  const credits = Math.ceil(usdToEur(costUsd, env) / creditValueEur - 1e-9);
  return Math.max(1, credits);
}
