// The mailing list (_newsletter.js, newsletter.js, admin/newsletter.js) on a real SQLite database.
// Run: npm run test:slots (after npm install)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { SignJWT, exportSPKI, generateKeyPair } from 'jose';

const { outputFiles } = await build({
  stdin: { resolveDir: fileURLToPath(new URL('../../functions/api', import.meta.url)), contents: `
    export * from './_newsletter.js';
    export * as account from './newsletter.js';
    export * as admin from './admin/newsletter.js';` },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const N = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
const keys = await generateKeyPair('RS256');
const publicPem = await exportSPKI(keys.publicKey);

let env, sqlite;
beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`PRAGMA foreign_keys = ON; CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT, name TEXT, role TEXT, email_verified INTEGER);
    INSERT INTO users VALUES ('ana', 'ana@x.pt', 'Ana', 'user', 1), ('rui', 'rui@x.pt', NULL, 'user', 0), ('god', 'god@x.pt', 'G', 'god', 1)`);
  const prepare = (sql) => {
    const bound = (args) => ({
      bind: (...a) => bound(a),
      first: async () => sqlite.prepare(sql).get(...args) ?? null,
      all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
      run: async () => sqlite.prepare(sql).run(...args),
    });
    return bound([]);
  };
  const kv = new Map();
  env = {
    JWT_PUBLIC_KEY: publicPem, MOSHLY_DB: { prepare },
    AUTH_KV: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v), delete: async (k) => void kv.delete(k) },
  };
});

async function call(handler, user, body) {
  const headers = {};
  if (user) {
    headers.Authorization = `Bearer ${await new SignJWT({ userId: user, role: user === 'god' ? 'god' : 'user' }).setProtectedHeader({ alg: 'RS256' })
      .setIssuer('https://moshly.io').setAudience('moshly-api').setExpirationTime('5m').sign(keys.privateKey)}`;
  }
  const res = await handler({ env, request: new Request('https://moshly.io/api/newsletter', {
    method: body ? 'PUT' : 'GET', headers, body: body && JSON.stringify(body),
  }) });
  return { status: res.status, data: await res.json() };
}

test('nobody is on the list until they say yes, and they can leave it', async () => {
  assert.deepEqual((await call(N.account.onRequestGet, 'ana')).data, { subscribed: false });
  assert.equal((await call(N.account.onRequestPut, 'ana', { subscribed: true })).status, 200);
  assert.deepEqual((await call(N.account.onRequestGet, 'ana')).data, { subscribed: true });
  const { data } = await call(N.admin.onRequestGet, 'god');
  assert.equal(data.subscribers.length, 1);
  assert.equal(data.subscribers[0].email, 'ana@x.pt');
  assert.equal(data.subscribers[0].source, 'account');

  await call(N.account.onRequestPut, 'ana', { subscribed: false });
  assert.deepEqual((await call(N.admin.onRequestGet, 'god')).data, { subscribers: [], waiting: 0 });
  const row = sqlite.prepare("SELECT * FROM newsletter WHERE user_id = 'ana'").get();
  assert.ok(row.subscribed_at && row.unsubscribed_at);
});

test('a yes at sign-up only counts once the email is confirmed, and goes with the account', async () => {
  await N.setSubscribed(env.MOSHLY_DB, 'rui', true, 'signup', 1000);
  assert.deepEqual(await N.listSubscribers(env.MOSHLY_DB), { subscribers: [], waiting: 1 });
  sqlite.exec("UPDATE users SET email_verified = 1 WHERE id = 'rui'");
  await N.setSubscribed(env.MOSHLY_DB, 'rui', true, 'account', 5000); // again: the first yes stays
  const [rui] = (await N.listSubscribers(env.MOSHLY_DB)).subscribers;
  assert.deepEqual(rui, { email: 'rui@x.pt', name: '', source: 'signup', since: new Date(1000).toISOString() });
  sqlite.exec("DELETE FROM users WHERE id = 'rui'");
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM newsletter').get().n, 0);
});

test('only an admin sees the list, and only a clear yes or no is saved', async () => {
  assert.equal((await call(N.admin.onRequestGet, 'ana')).status, 403);
  assert.equal((await call(N.admin.onRequestGet, null)).status, 401);
  assert.equal((await call(N.account.onRequestGet, null)).status, 401);
  assert.equal((await call(N.account.onRequestPut, 'ana', { subscribed: 'yes' })).status, 400);
});
