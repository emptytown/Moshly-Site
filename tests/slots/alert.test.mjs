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
beforeEach(() => {
  sent = [];
  status = 200;
  globalThis.fetch = async (_url, options) => { sent.push(JSON.parse(options.body)); return new Response('{}', { status }); };
});
afterEach(() => { globalThis.fetch = realFetch; });

const kv = { 'alertsecret:good': 'owner@example.com', 'appsecret:quote': 'quote' };
const post = (secret, body = { subject: 'S', text: 'T', to: 'victim@example.com' }) => onRequestPost({
  env: { RESEND_API_KEY: 'k', AUTH_KV: { get: async (k) => kv[k] ?? null } },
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

test('refuses no secret, a wrong one and the secret of a tool', async () => {
  for (const secret of [undefined, 'wrong', 'quote']) assert.equal((await post(secret)).status, 401);
  assert.equal(sent.length, 0);
});

test('says when the email did not leave, so the check tries again', async () => {
  status = 429;
  assert.equal((await post('good')).status, 502);
});
