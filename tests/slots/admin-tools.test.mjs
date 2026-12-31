// GET /api/admin/tools: which tools are up, for god accounts only.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { SignJWT, exportSPKI, generateKeyPair } from 'jose';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { outputFiles } = await build({
  stdin: { resolveDir: `${root}functions/api`, contents: `
    export * from './admin/tools.js';
    export { TOOL_INFO } from './_ai-instructions.js';
    export { CHECKS } from '../../workers/check-tools/src/index.js';` },
  bundle: true, format: 'esm', platform: 'node', write: false });
const { onRequestGet, TOOL_INFO, CHECKS } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
const keys = await generateKeyPair('RS256');
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

async function get(query = '', role = 'god') {
  const token = await new SignJWT({ userId: 'u', role }).setProtectedHeader({ alg: 'RS256' })
    .setIssuer('https://moshly.io').setAudience('moshly-api').setExpirationTime('5m').sign(keys.privateKey);
  const env = {
    JWT_PUBLIC_KEY: await exportSPKI(keys.publicKey),
    MOSHLY_DB: { prepare: () => ({ bind: () => ({ first: async () => ({ id: 'u', role }) }), first: async () => ({ 1: 1 }) }) },
    AUTH_KV: { get: async (k) => (k === 'tools:last-alert' ? '{"subject":"Not answering: Run"}' : null) },
  };
  const res = await onRequestGet({ env, request: new Request(`https://moshly.io/api/admin/tools${query}`, { headers: { Authorization: `Bearer ${token}` } }) });
  return { status: res.status, data: await res.json() };
}

test('lists the tools and the last alert, for god accounts only', async () => {
  assert.equal((await get('', 'user')).status, 403);
  const { data } = await get();
  assert.ok(data.tools.includes('Quote'));
  assert.equal(data.lastAlert.subject, 'Not answering: Run');
});

test('says what is wrong with a tool, and opens only the tools on the list', async () => {
  const opened = [];
  globalThis.fetch = async (url) => { opened.push(url); return new Response('{"ok":true}', { status: url.includes('quote') ? 200 : 503 }); };
  assert.equal((await get('?name=Quote')).data.problem, null);
  assert.equal((await get('?name=Rank')).data.problem, 'code 503');
  assert.equal((await get('?name=Moshly')).data.problem, null);
  assert.equal((await get('?name=https://evil.example')).status, 404);
  assert.equal(opened.length, 2);
});

test('a tool that is down comes with instructions for the AI; one that is up does not', async () => {
  globalThis.fetch = async (url) => new Response(url.includes('quote') ? '{"ok":true}' : 'database is asleep', { status: url.includes('quote') ? 200 : 503 });
  assert.equal('prompt' in (await get('?name=Quote')).data, false);
  const { prompt } = (await get('?name=Rank')).data;
  for (const part of ['https://rank.moshly.io', 'code 503', 'database is asleep', 'emptytown/moshly-rank', 'Fly.io']) assert.ok(prompt.includes(part), part);
});

test('every tool that is checked has its repository and hosting for the AI', () => {
  assert.deepEqual(Object.keys(TOOL_INFO).sort(), CHECKS.map(([name]) => name).sort());
});
