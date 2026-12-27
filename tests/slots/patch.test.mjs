// Patch API (/api/patch/*) and the account picture on a real SQLite database.
// Run: npm run test:slots (after npm install)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { SignJWT, exportSPKI, generateKeyPair } from 'jose';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { outputFiles } = await build({
  stdin: { resolveDir: `${root}functions/api`, contents: `
    export * as profile from './patch/profile.js';
    export * as swipe from './patch/swipe.js';
    export * as feed from './patch/feed.js';
    export * as shortlist from './patch/shortlist.js';
    export * as matches from './patch/matches.js';
    export * as reports from './admin/patch-reports.js';
    export * from './_avatar.js';` },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const P = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
const keys = await generateKeyPair('RS256');
const publicPem = await exportSPKI(keys.publicKey);

const PHOTO = `data:image/jpeg;base64,${'A'.repeat(20_000)}`;
let env, sqlite, kv;
beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec('CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT, role TEXT, avatar_url TEXT)');
  sqlite.exec(readFileSync(`${root}drizzle/migrations/0008_patch.sql`, 'utf8'));
  const user = sqlite.prepare('INSERT INTO users VALUES (?, ?, ?, ?)');
  user.run('ana', 'a@x.pt', 'user', PHOTO);
  user.run('rui', 'r@x.pt', 'user', PHOTO.slice(0, 2048)); // cut by the old limit
  user.run('god', 'g@x.pt', 'god', null);
  const prepare = (sql) => {
    const bound = (args) => ({
      bind: (...a) => bound(a),
      first: async () => sqlite.prepare(sql).get(...args) ?? null,
      all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
      run: async () => sqlite.prepare(sql).run(...args),
    });
    return bound([]);
  };
  kv = new Map();
  env = {
    JWT_PUBLIC_KEY: publicPem,
    MOSHLY_DB: { prepare, batch: async (list) => { for (const s of list) await s.run(); } },
    AUTH_KV: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v), delete: async (k) => void kv.delete(k) },
  };
});

async function call(handler, user, body, method = body ? 'POST' : 'GET') {
  const token = await new SignJWT({ userId: user, role: user === 'god' ? 'god' : 'user' }).setProtectedHeader({ alg: 'RS256' })
    .setIssuer('https://moshly.io').setAudience('moshly-api').setExpirationTime('5m').sign(keys.privateKey);
  const res = await handler({ env, request: new Request('https://moshly.io/api/patch', {
    method, headers: { Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body),
  }) });
  return { status: res.status, data: await res.json() };
}
const save = (user, does, seeks) => call(P.profile.onRequestPut, user, { name: user, city: 'lisbon-pt', does, seeks, consent: true, contacts: { email: `${user}@x.pt` } }, 'PUT');
const swipe = (user, targetId, decision) => call(P.swipe.onRequestPost, user, { targetId, decision });
const both = async () => { await save('ana', ['band'], ['drummer']); await save('rui', ['drummer'], ['band']); };

test('the account photo shows in my profile, the feed and the match; a cut one never does', async () => {
  await both();
  assert.equal((await call(P.profile.onRequestGet, 'ana')).data.profile.pic, PHOTO);
  assert.equal((await call(P.feed.onRequestGet, 'rui')).data.cards[0].pic, PHOTO);
  assert.equal((await call(P.feed.onRequestGet, 'ana')).data.cards[0].pic, '');
  await swipe('ana', 'rui', 'maybe'); await swipe('ana', 'rui', 'want');
  await swipe('rui', 'ana', 'maybe');
  const { data } = await swipe('rui', 'ana', 'want');
  assert.equal(data.match, true);
  assert.equal(data.person.pic, PHOTO);
  assert.equal(data.person.contacts.email, 'ana@x.pt');
});

test('an old page that sends maybe again does not undo a match', async () => {
  await both();
  for (const [a, b] of [['ana', 'rui'], ['rui', 'ana']]) { await swipe(a, b, 'maybe'); await swipe(a, b, 'want'); }
  await swipe('ana', 'rui', 'maybe');
  assert.equal((await call(P.matches.onRequestGet, 'ana')).data.matches.length, 1);
  await swipe('ana', 'rui', 'pass');
  assert.equal((await call(P.matches.onRequestGet, 'ana')).data.matches.length, 0);
});

test('deleting and creating the profile again does not undo an admin hiding it', async () => {
  await both();
  sqlite.exec("INSERT INTO patch_reports (reporter_id, target_id) VALUES ('ana', 'rui')");
  await call(P.reports.onRequestPost, 'god', { id: 1, action: 'hide' });
  await call(P.profile.onRequestDelete, 'rui', undefined, 'DELETE');
  assert.equal((await save('rui', ['drummer'], ['band'])).data.profile.hidden, true);
  assert.equal((await call(P.feed.onRequestGet, 'ana')).data.cards.length, 0);
  await call(P.reports.onRequestPost, 'god', { id: 1, action: 'unhide' });
  await call(P.profile.onRequestDelete, 'rui', undefined, 'DELETE');
  assert.equal((await save('rui', ['drummer'], ['band'])).data.profile.hidden, false);
});

test('admin sees the reports and the hidden profiles, and shows one again without its report', async () => {
  await both();
  sqlite.exec("INSERT INTO patch_reports (reporter_id, target_id, reason) VALUES ('ana', 'rui', 'Spam')");
  assert.equal((await call(P.reports.onRequestGet, 'ana')).status, 403);
  let { data } = await call(P.reports.onRequestGet, 'god');
  assert.deepEqual([data.reports.length, data.reports[0].reason, data.hidden.length], [1, 'Spam', 0]);
  await call(P.reports.onRequestPost, 'god', { id: 1, action: 'hide' });
  await call(P.profile.onRequestDelete, 'ana', undefined, 'DELETE'); // takes the report with it
  ({ data } = await call(P.reports.onRequestGet, 'god'));
  assert.deepEqual([data.reports.length, data.hidden.map((p) => p.id)], [0, ['rui']]);
  assert.equal((await call(P.reports.onRequestPost, 'ana', { targetId: 'rui', action: 'unhide' })).status, 403);
  await call(P.reports.onRequestPost, 'god', { targetId: 'rui', action: 'unhide' });
  assert.equal((await call(P.reports.onRequestGet, 'god')).data.hidden.length, 0);
});

test('quick swipes are saved when KV refuses a second write in the same second', async () => {
  await both();
  env.AUTH_KV.put = async () => { throw new Error('KV PUT failed: 429 Too Many Requests'); };
  assert.equal((await swipe('ana', 'rui', 'maybe')).status, 200);
  assert.equal((await call(P.shortlist.onRequestGet, 'ana')).data.people.length, 1);
  kv.set('rl:patch-swipe:user:ana', JSON.stringify({ count: 150, windowStart: Math.floor(Date.now() / 1000) }));
  assert.equal((await swipe('ana', 'rui', 'pass')).status, 429); // the limit still holds
});

test('only pictures are accepted as the account photo', () => {
  assert.equal(P.cleanAvatar(PHOTO), PHOTO);
  assert.equal(P.cleanAvatar(' https://x.pt/a.png '), 'https://x.pt/a.png');
  for (const empty of ['', null]) assert.equal(P.cleanAvatar(empty), '');
  for (const wrong of ['http://x.pt/a.png', 'javascript:alert(1)', 'data:image/svg+xml;base64,AAAA', 'data:text/html;base64,AAAA', 5, {}, PHOTO + 'A'.repeat(80_000)]) {
    assert.equal(P.cleanAvatar(wrong), null);
  }
});
