// Days in the shared database, from the hub's endpoint down to the Edge Function. The database
// part runs when DAYS_TEST_DB is the URL of an empty Postgres database; without it, only the
// hub's checks run.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { decodeJwt, SignJWT, importPKCS8 } from 'jose';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createStore } from '../../supabase/functions/days-store/store.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { outputFiles } = await build({
  stdin: { contents: "export * as data from './functions/api/days/data.js'; export { cleanItem, cleanMoney } from './functions/api/days/_rows.js'; export { wipeDaysStore } from './functions/api/days/_store.js'; export * as shows from './functions/api/days/shows.js';", resolveDir: root },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { data, cleanItem, cleanMoney, wipeDaysStore, shows } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const kv = { get: async () => null, put: async () => {} };
const env = { AUTH_KV: kv, JWT_PRIVATE_KEY: privateKey, JWT_PUBLIC_KEY: publicKey };
const key = await importPKCS8(privateKey, 'RS256');
const token = (userId, audience = 'moshly-days-sync') => new SignJWT({}).setProtectedHeader({ alg: 'RS256' })
  .setIssuer('https://moshly.io').setAudience(audience).setSubject(userId).setIssuedAt().setExpirationTime('5m').sign(key);
async function sync(user, body, audience) {
  const res = await data.onRequestPost({ env, request: new Request('https://moshly.io/api/days/data', {
    method: 'POST', headers: { Authorization: `Bearer ${await token(user, audience)}`, Origin: 'https://days.moshly.io' }, body: JSON.stringify(body),
  }) });
  return { status: res.status, body: await res.json() };
}

const NOW = Date.now();
const gig = (more) => ({ id: 'task_1_abc', kind: 'event', title: 'Gig Hard Club', date: '2027-01-08', start: '22:00', type: 'show', data: { venue: 'Hard Club' }, updatedAt: NOW - 5000, ...more });
const fee = (more) => ({ id: 'm1', itemId: 'task_1_abc', direction: 'in', amount: 400, label: 'Gig Hard Club', date: '2027-01-08', dueOn: '2027-02-07', updatedAt: NOW - 5000, ...more });

test('only well-formed rows pass', () => {
  assert.equal(cleanItem(gig()).title, 'Gig Hard Club');
  assert.equal(cleanItem(gig({ showId: 'ABCDEF00-0000-4000-8000-000000000001' })).showId, 'abcdef00-0000-4000-8000-000000000001');
  assert.equal(cleanItem(gig({ updatedAt: NOW + 3_600_000 }), NOW).updatedAt, NOW + 300_000); // a clock running ahead
  assert.ok(cleanItem({ id: 't', kind: 'task', title: 'Call João', priority: 0, updatedAt: NOW }));
  assert.ok(cleanItem({ id: 't', kind: 'event', deletedAt: NOW, updatedAt: NOW })); // a deleted row needs no date
  for (const bad of [{ id: '' }, { id: 'a b' }, { kind: 'party' }, { date: '2027-02-30' }, { date: null }, { start: '25:00' }, { endDate: '2027-01-01' },
    { updatedAt: 'now' }, { data: [] }, { data: { notes: 'x'.repeat(20_001) } }]) {
    assert.equal(cleanItem(gig(bad)), null, JSON.stringify(bad).slice(0, 60));
  }
  assert.equal(cleanMoney(fee({ amount: '400.499' })).amount, 400.5);
  assert.equal(cleanMoney(fee()).currency, 'EUR');
  for (const bad of [{ direction: 'up' }, { amount: -1 }, { amount: 'x' }, { date: '' }, { paidOn: '2027-13-01' }]) {
    assert.equal(cleanMoney(fee(bad)), null, JSON.stringify(bad));
  }
});

test('nothing reaches the database without the Days token or with a bad row', async () => {
  globalThis.fetch = async () => assert.fail('asked the Edge Function');
  assert.equal((await sync('ana', {}, 'moshly-brain')).status, 401);
  assert.equal((await sync('ana', { since: 'abc' })).status, 400);
  assert.equal((await sync('ana', { items: new Array(1001).fill(gig()) })).status, 400);
  const refused = await sync('ana', { items: [gig(), gig({ kind: 'x' })] });
  assert.deepEqual([refused.status, refused.body.error, refused.body.index], [400, 'invalid_row', 1]);
});

test('a database that cannot be reached is an error the device can retry, and a wipe waits', async () => {
  globalThis.fetch = async () => new Response('', { status: 500 });
  assert.equal((await sync('ana', { items: [gig()] })).status, 502);
  assert.equal(await wipeDaysStore(env, 'ana', 1), false);
  globalThis.fetch = async () => new Response('', { status: 404 }); // not deployed yet: nothing to delete
  assert.equal(await wipeDaysStore(env, 'ana', 1), true);
});

test('two devices, deletes, another user and a wipe', { skip: !process.env.DAYS_TEST_DB }, async () => {
  const { default: postgres } = await import('postgres');
  const sql = postgres(process.env.DAYS_TEST_DB, { prepare: false, max: 2, onnotice: () => {} });
  after(() => sql.end());
  await sql.unsafe('create role anon; create role authenticated;').catch(() => {});
  await sql.unsafe(readFileSync(`${root}supabase/migrations/20270102_days.sql`, 'utf8'));
  await sql.unsafe(readFileSync(`${root}supabase/migrations/20270102_days.sql`, 'utf8')); // applying it twice changes nothing
  const edge = createStore({ sql, verify: async (t) => (decodeJwt(t).aud === 'moshly-days-store' ? decodeJwt(t).sub : null) });
  globalThis.fetch = (url, init) => edge(new Request(url, init));

  // Phone saves a gig and its fee; laptop, starting from nothing, gets both
  const first = await sync('ana', { since: null, items: [gig()], money: [fee()] });
  assert.equal(first.status, 200);
  assert.deepEqual([first.body.items.length, first.body.money.length, first.body.more], [1, 1, false]);
  const laptop = await sync('ana', { since: null });
  assert.deepEqual(laptop.body.items[0], { id: 'task_1_abc', kind: 'event', title: 'Gig Hard Club', date: '2027-01-08', start: '22:00', endDate: null, end: null,
    type: 'show', priority: null, doneAt: null, projectId: null, showId: null, data: { venue: 'Hard Club' }, updatedAt: NOW - 5000, deletedAt: null });
  assert.deepEqual([laptop.body.money[0].amount, laptop.body.money[0].dueOn, laptop.body.money[0].itemId], [400, '2027-02-07', 'task_1_abc']);

  // Nothing new since then
  const idle = await sync('ana', { since: laptop.body.cursor });
  assert.deepEqual([idle.body.items, idle.body.money, idle.body.cursor], [[], [], laptop.body.cursor]);

  // The newest change of a row wins, whoever sends last
  await sync('ana', { since: laptop.body.cursor, items: [gig({ title: 'Gig Hard Club (sold out)', updatedAt: NOW - 1000 })] });
  const stale = await sync('ana', { since: laptop.body.cursor, items: [gig({ title: 'Old name', updatedAt: NOW - 3000 })] });
  assert.deepEqual(stale.body.items.map((i) => i.title), ['Gig Hard Club (sold out)']);

  // Paid, then deleted: the row stays, empty, and an older copy cannot bring it back
  await sync('ana', { money: [fee({ paidOn: '2027-01-20', updatedAt: NOW - 900 })] });
  await sync('ana', { items: [gig({ deletedAt: NOW - 500, updatedAt: NOW - 500 })] });
  await sync('ana', { items: [gig({ updatedAt: NOW - 800 })] });
  const end = await sync('ana', { since: null });
  assert.deepEqual([end.body.items[0].deletedAt, end.body.items[0].title, end.body.items[0].data], [NOW - 500, '', {}]);
  assert.equal(end.body.money[0].paidOn, '2027-01-20');

  // Another user sees nothing, and can use the same ids
  assert.deepEqual((await sync('rui', { since: null })).body.items, []);
  assert.equal((await sync('rui', { items: [gig({ title: 'Mine' })] })).body.items[0].title, 'Mine');
  assert.equal((await sync('ana', { since: null })).body.items[0].title, '');

  // The function runs as days_app, which reaches nothing else
  await sql.unsafe('create schema if not exists core; create table if not exists core.events (id int)');
  await assert.rejects(sql.begin(async (tx) => { await tx`set local role days_app`; await tx`select * from core.events`; }), /permission denied/);

  // A tool's token, or a user's own, is not the hub's
  assert.equal((await edge(new Request('https://x/', { method: 'POST', headers: { Authorization: `Bearer ${await token('ana')}` }, body: '{"op":"sync"}' }))).status, 401);

  // A peek that ended wipes what was made since; a deleted account, everything
  assert.equal(await wipeDaysStore(env, 'rui', Date.now() + 60_000), true);
  assert.equal((await sync('rui', { since: null })).body.items.length, 1);
  assert.equal(await wipeDaysStore(env, 'rui', 1), true);
  assert.deepEqual((await sync('rui', { since: null })).body, { items: [], money: [], cursor: '0', more: false });
});

test('projects and shows: only with the Days token, and only a show of one of your projects is saved', async () => {
  const sent = [];
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body ?? 'null')); return Response.json({ show: { id: 'x' } }); };
  const db = { prepare: () => ({ bind: (projectId, owner) => ({ first: async () => (projectId === 'p1' && owner === 'ana' ? { id: 'p1' } : null) }) }) };
  const put = async (user, body, audience) => {
    const res = await shows.onRequestPut({ env: { ...env, MOSHLY_DB: db }, request: new Request('https://moshly.io/api/days/shows', {
      method: 'PUT', headers: { Authorization: `Bearer ${await token(user, audience)}` }, body: JSON.stringify(body),
    }) });
    return res.status;
  };
  const show = { id: 'abcdef00-0000-4000-8000-000000000001', title: 'Gig Hard Club', projectId: 'p1', date: '2027-01-08', time: '22:00', location: 'Porto', status: 'confirmed' };
  assert.equal(await put('ana', { create: true, show }, 'moshly-brain'), 401);
  assert.equal(await put('ana', { create: true, show: { ...show, date: 'soon' } }), 400);
  assert.equal(await put('bea', { create: true, show }), 400); // not her project
  assert.equal(sent.length, 0);
  assert.equal(await put('ana', { create: true, show }), 200);
  assert.deepEqual([sent[0].tool, sent[0].create, sent[0].show.title], ['days', true, 'Gig Hard Club']);
  const get = await shows.onRequestGet({ env, request: new Request('https://moshly.io/api/days/shows') });
  assert.equal(get.status, 401);
});
