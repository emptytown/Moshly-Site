// The contact form must not send emails to addresses that a visitor types.
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// The site's bundler accepts imports without extension; Node does not
registerHooks({
  resolve: (specifier, context, next) =>
    next(/^\.\/_[\w-]+$/.test(specifier) ? `${specifier}.js` : specifier, context),
});
const { onRequestPost } = await import('../../functions/api/contact.js');

const realFetch = globalThis.fetch;
let sent;
let env;
beforeEach(() => {
  sent = [];
  globalThis.fetch = async (_url, options) => { sent.push(JSON.parse(options.body)); return Response.json({ id: '1' }); };
  const kv = new Map();
  env = { RESEND_API_KEY: 'test', AUTH_KV: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v) } };
});
afterEach(() => { globalThis.fetch = realFetch; });

const send = (ip = '1.1.1.1', extra = {}) => onRequestPost({
  env,
  request: new Request('https://moshly.io/api/contact', {
    method: 'POST',
    headers: { 'CF-Connecting-IP': ip },
    body: JSON.stringify({ name: 'Ana', email: 'victim@example.com', subject: 'Other', message: 'Hello, a question', ...extra }),
  }),
});

test('one email, to Moshly, that can be replied to', async () => {
  assert.equal((await send()).status, 200);
  assert.deepEqual(sent.map((m) => [m.to, m.reply_to]), [[['hello@moshly.io'], 'victim@example.com']]);
});

test('a bot that fills the hidden field sends nothing', async () => {
  assert.equal((await send('1.1.1.1', { website: 'http://spam' })).status, 200);
  assert.equal(sent.length, 0);
});

test('at most 5 from one address, and 40 a day from everybody', async () => {
  for (let i = 0; i < 6; i++) await send('2.2.2.2');
  assert.equal(sent.length, 5);
  for (let i = 0; i < 60; i++) await send(`3.3.3.${i}`);
  assert.equal(sent.length, 40);
  const refused = await send('4.4.4.4');
  assert.equal(refused.status, 429);
  assert.match((await refused.json()).message, /hello@moshly\.io/);
});
