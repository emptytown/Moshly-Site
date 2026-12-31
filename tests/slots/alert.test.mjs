// Alerts go only to the address kept with the secret, never to one in the request.
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({
  resolve: (specifier, context, next) =>
    next(/^\.\/_[\w-]+$/.test(specifier) ? `${specifier}.js` : specifier, context),
});
const { onRequestPost } = await import('../../functions/api/internal/alert.js');

const realFetch = globalThis.fetch;
let sent;
let status;
let saved;
let kvFails;
beforeEach(() => {
  sent = [];
  status = 200;
  saved = {};
  kvFails = false;
  globalThis.fetch = async (_url, options) => { sent.push(JSON.parse(options.body)); return new Response('{}', { status }); };
});
afterEach(() => { globalThis.fetch = realFetch; });

const kv = { 'alertsecret:good': 'owner@example.com', 'appsecret:quote': 'quote' };
const post = (secret, body = { subject: 'S', text: 'T', to: 'victim@example.com' }) => onRequestPost({
  env: { RESEND_API_KEY: 'k', AUTH_KV: { get: async (k) => kv[k] ?? null, put: async (k, v) => { if (kvFails) throw new Error('429'); saved[k] = JSON.parse(v); } } },
  request: new Request('https://moshly.io/api/internal/alert', {
    method: 'POST',
    headers: secret ? { Authorization: `Bearer ${secret}` } : {},
    body: JSON.stringify(body),
  }),
});

test('emails the address kept with the secret', async () => {
  assert.equal((await post('good')).status, 200);
  assert.deepEqual(sent.map((m) => m.to), [['owner@example.com']]);
});

test('keeps the last alert for the Admin page, and does not fail when that write fails', async () => {
  await post('good');
  assert.equal(saved['tools:last-alert'].subject, 'S');
  kvFails = true;
  assert.equal((await post('good')).status, 200);
});

test('adds the instructions for the AI under the tools that are down, and only there', async () => {
  await post('good', { subject: 'Not answering: Quote, Run', text: 'Quote (https://quote.moshly.io/api/health): code 503\nRun (https://run.moshly.io/health): no answer' });
  assert.match(sent[0].text, /^Quote \(https/);
  for (const part of ['emptytown/moshly-quote', 'emptytown/Moshly-Run', 'code 503', 'Never delete data']) assert.ok(sent[0].text.includes(part), part);
  assert.ok(!saved['tools:last-alert'].text.includes('Never delete data'));
  await post('good', { subject: 'Moshly: everything answers again', text: 'Back: Quote, Run' });
  assert.equal(sent[1].text, 'Back: Quote, Run');
});

test('refuses no secret, a wrong one and the secret of a tool', async () => {
  for (const secret of [undefined, 'wrong', 'quote']) assert.equal((await post(secret)).status, 401);
  assert.equal(sent.length, 0);
});

test('says when the email did not leave, so the check tries again', async () => {
  status = 429;
  assert.equal((await post('good')).status, 502);
});
