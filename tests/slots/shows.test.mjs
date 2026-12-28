// The Shows page's API, from the hub down to the Edge Function. The database part runs when
// SHOWS_TEST_DB is the URL of an empty Postgres database; without it, only the hub's checks run.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { generateKeyPairSync } from 'node:crypto';
import { decodeJwt, SignJWT, importPKCS8 } from 'jose';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createShows } from '../../supabase/functions/moshly-shows/shows.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { outputFiles } = await build({
  stdin: { contents: "export * as page from './functions/api/shows.js'; export * as tools from './functions/api/internal/shows.js'; export { cleanShow } from './functions/api/_shows.js';", resolveDir: root },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { page, tools, cleanShow } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

const sqlite = new DatabaseSync(':memory:');
sqlite.exec("CREATE TABLE projects (id TEXT, owner_id TEXT, name TEXT); INSERT INTO projects VALUES ('p1', 'ana', 'Os Barcos'), ('p2', 'rui', 'Duo')");
const prepare = (query) => ({ bind: (...args) => ({
  raw: async () => sqlite.prepare(query).all(...args).map(Object.values),
  first: async () => sqlite.prepare(query).get(...args) ?? null,
}) });
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const env = { MOSHLY_DB: { prepare }, JWT_PRIVATE_KEY: privateKey, JWT_PUBLIC_KEY: publicKey, MOSHLY_INTERNAL_SECRET: 'secret' };

const key = await importPKCS8(privateKey, 'RS256');
const session = (userId) => new SignJWT({ userId }).setProtectedHeader({ alg: 'RS256' })
  .setIssuer('https://moshly.io').setAudience('moshly-api').setExpirationTime('5m').sign(key);
const HANDLER = { GET: 'onRequestGet', PUT: 'onRequestPut', PATCH: 'onRequestPatch', DELETE: 'onRequestDelete' };
async function send(api, method, headers, body, query = '') {
  const res = await api[HANDLER[method]]({ env, request: new Request(`https://moshly.io/api/shows${query}`, { method, headers, body: body && JSON.stringify(body) }) });
  return { status: res.status, body: await res.json() };
}
const as = async (user, method, body) => send(page, method, { Authorization: `Bearer ${await session(user)}` }, body);
const from = (tool, method, body, query) => send(tools, method, { Authorization: 'Bearer secret', 'X-Moshly-App': tool }, body, query);

const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const show = (n, more) => ({ id: id(n), title: 'Release party', projectId: 'p1', date: '2027-01-16', time: '22:00', location: 'B.Leza, Lisbon', status: 'confirmed', ...more });

test('refuses what is not a show', () => {
  assert.ok(cleanShow(show(1)).show);
  for (const bad of [{ title: ' ' }, { date: '2027-02-30' }, { time: '25:00' }, { status: 'done' }, { id: 'x' }, { image: 'https://x.pt/a.png' }, { projectId: '' }]) {
    assert.ok(cleanShow(show(1, bad)).error, JSON.stringify(bad));
  }
});

test('nothing reaches the shows without a session, the word delete or a project of the user', async () => {
  globalThis.fetch = async () => assert.fail('asked the Edge Function');
  assert.equal((await send(page, 'GET', {})).status, 401);
  assert.equal((await as('ana', 'DELETE', { ids: [id(1)] })).status, 400);
  assert.equal((await as('ana', 'DELETE', { ids: [], confirm: 'delete' })).status, 400);
  assert.equal((await as('ana', 'PUT', { create: true, show: show(1, { projectId: 'p2' }) })).status, 400);
  assert.equal((await send(tools, 'GET', {}, undefined, '?deleted=1')).status, 401);
});

test('from creating a show to the tools deleting their details', { skip: !process.env.SHOWS_TEST_DB }, async () => {
  const { default: postgres } = await import('postgres');
  const sql = postgres(process.env.SHOWS_TEST_DB, { prepare: false, max: 2, onnotice: () => {} });
  after(() => sql.end());
  await sql.unsafe(`create schema core; create role anon; create role authenticated;
    create table core.places (id uuid primary key default gen_random_uuid(), project_id text not null, owner_id text not null, name text not null, created_at timestamptz default now(), deleted_at timestamptz);
    create table core.events (id uuid primary key, project_id text not null, owner_id text not null, title text not null, type text not null, status text not null, starts_at timestamptz not null, has_time boolean not null, timezone text not null, place_id uuid references core.places(id), created_by_tool text not null, deleted_at timestamptz);
    create table core.money (event_id uuid, owner_id text, deleted_at timestamptz);`);
  await sql.unsafe(readFileSync(`${root}supabase/migrations/20261228_core_show_tools.sql`, 'utf8'));
  const edge = createShows({ sql, verify: async (token) => decodeJwt(token).sub });
  globalThis.fetch = (url, init) => edge(new Request(url, init));
  const shows = async (user) => (await as(user, 'GET')).body.shows;
  const image = 'data:image/png;base64,AA==';

  assert.equal((await as('ana', 'PUT', { create: true, show: show(1, { image }) })).status, 200);
  assert.equal((await as('ana', 'PUT', { create: true, show: show(1) })).status, 200); // a retry
  assert.equal((await from('run', 'PUT', { userId: 'ana', create: true, show: show(2, { time: '', location: '' }) })).status, 200);
  assert.equal((await as('ana', 'PUT', { create: false, show: show(9) })).status, 404);
  const list = await shows('ana');
  assert.deepEqual(list.map((s) => [s.id, s.date, s.time, s.location, s.image]).sort(),
    [[id(1), '2027-01-16', '22:00', 'B.Leza, Lisbon', image], [id(2), '2027-01-16', '', '', '']]);

  // Details: saved without `image`, the picture stays
  await as('ana', 'PUT', { show: show(1, { title: 'New name', date: '2027-07-01' }) });
  const edited = (await shows('ana')).find((s) => s.id === id(1));
  assert.deepEqual([edited.title, edited.date, edited.time, edited.image], ['New name', '2027-07-01', '22:00', image]);
  assert.equal((await sql`select 1 from core.places`).length, 1);

  // Which tools hold details
  assert.equal((await from('run', 'PATCH', { userId: 'ana', id: id(1), ref: 'run-1' })).status, 200);
  assert.equal((await from('quote', 'PATCH', { userId: 'ana', id: id(1), ref: '42' })).status, 200);
  assert.equal((await from('quote', 'PATCH', { userId: 'rui', id: id(1), ref: '43' })).status, 404);
  assert.deepEqual((await shows('ana')).find((s) => s.id === id(1)).tools, [{ tool: 'run', ref: 'run-1' }, { tool: 'quote', ref: '42' }]);

  // Another user can neither see, change nor delete them
  assert.deepEqual(await shows('rui'), []);
  assert.equal((await as('rui', 'PUT', { show: show(1, { projectId: 'p2' }) })).status, 404);
  assert.equal((await as('rui', 'PUT', { create: true, show: show(1, { projectId: 'p2' }) })).status, 404);
  assert.equal((await as('rui', 'DELETE', { ids: [id(1)], confirm: 'delete' })).status, 404);

  // Deleting several at once, then each tool deletes its part
  assert.deepEqual((await from('run', 'GET', undefined, '?deleted=1')).body, { deleted: [] });
  const gone = await as('ana', 'DELETE', { ids: [id(1), id(2)], confirm: 'delete' });
  assert.deepEqual(gone.body.deleted.sort(), [id(1), id(2)]);
  assert.deepEqual(await shows('ana'), []);
  assert.deepEqual((await from('run', 'GET', undefined, '?deleted=1')).body, { deleted: [{ id: id(1), ref: 'run-1', userId: 'ana' }] });
  assert.equal((await from('run', 'PATCH', { userId: 'ana', id: id(1), ref: null })).status, 200);
  assert.deepEqual((await from('run', 'GET', undefined, '?deleted=1')).body, { deleted: [] });
  assert.equal((await from('quote', 'GET', undefined, '?deleted=1')).body.deleted.length, 1);
  // A user's own token never lists what others deleted
  assert.equal((await edge(new Request('https://x/?deleted=run', { headers: { Authorization: `Bearer ${await new SignJWT({ sub: 'ana' }).setProtectedHeader({ alg: 'RS256' }).sign(key)}` } }))).status, 403);
});
