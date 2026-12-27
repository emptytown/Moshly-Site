// One PDF export for Brain (functions/api/brain/pdf.js) and what the page is told (ask.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const stubs = {
  _quota: `
    const pdf = () => ({ resource: 'pdf_exports', used: 0, remaining: globalThis.left, limit: 12, resetsAt: 'soon' });
    export const quotaDb = () => ({});
    export const loadSubscriptionForUser = async () => ({});
    export const quotaSnapshot = (s, resource) => ({ ...pdf(), resource });
    export const consumeQuota = async (db, user, resource) => {
      if (resource !== 'pdf_exports') throw new Error(resource);
      return globalThis.left > 0 ? { ok: true, ...(globalThis.left--, pdf()) } : { ok: false, status: 402, error: 'insufficient_credits', ...pdf() };
    };
    export const refundQuota = async () => {};`,
  '_app-token': `export const appTokenUserId = async (request) => request.headers.get('Authorization') && 'u1';`,
};
const { outputFiles } = await build({
  stdin: {
    contents: "export { onRequestPost as spend } from './functions/api/brain/pdf.js'; export { onRequestGet as account } from './functions/api/brain/ask.js';",
    resolveDir: fileURLToPath(new URL('../../', import.meta.url)),
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{
    name: 'stubs', setup(b) {
      b.onResolve({ filter: /\/(_quota|_app-token)$/ }, ({ path }) => ({ path: path.split('/').pop(), namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({ contents: stubs[path] }));
    },
  }],
});
const { spend, account } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
const request = (headers = { Authorization: 'Bearer t', Origin: 'https://brain.moshly.io' }) => ({ request: new Request('https://moshly.io/', { headers }), env: {} });

test('an export is spent once per call, and refused when there are none left', async () => {
  globalThis.left = 1;
  const ok = await spend(request());
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { pdf: { remaining: 0, limit: 12, resetsAt: 'soon' } });
  const refused = await spend(request());
  assert.equal(refused.status, 402);
  assert.equal((await refused.json()).error, 'no_pdf_exports');
  assert.equal(refused.headers.get('Access-Control-Allow-Origin'), 'https://brain.moshly.io');
  assert.equal((await spend(request({}))).status, 401);
});

test('the page knows what each step costs and how many exports are left', async () => {
  globalThis.left = 5;
  const { costs, pdf } = await (await account(request())).json();
  assert.deepEqual(costs, { turn: 1, summary: 2, questions: 2, plan: 3 });
  assert.equal(pdf.remaining, 5);
});
