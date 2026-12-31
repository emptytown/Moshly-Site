// GET /api/internal/library: the projects and shows that every tool loads, on a real SQLite database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { generateKeyPairSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { outputFiles } = await build({
  entryPoints: [`${root}functions/api/internal/library.js`], bundle: true, format: 'esm', platform: 'node', write: false,
});
const L = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

const sqlite = new DatabaseSync(':memory:');
sqlite.exec(`CREATE TABLE projects (id TEXT, owner_id TEXT, name TEXT, type TEXT, genre TEXT, location TEXT, description TEXT, notes TEXT, extra_fields TEXT, team TEXT);
  INSERT INTO projects VALUES
    ('p1', 'ana', 'Os Barcos', 'band', 'Folk', NULL, NULL, 'private', '[{"active":true,"key":"Website","value":"https://osbarcos.pt"}]', '[{"name":"Rita","fee":"500"}]'),
    ('p2', 'rui', 'Duo', 'band', NULL, NULL, NULL, NULL, NULL, NULL);`);
const addImages = () => sqlite.exec(`CREATE TABLE project_images (project_id TEXT PRIMARY KEY, image TEXT); INSERT INTO project_images VALUES ('p1', 'data:image/png;base64,AA=='), ('p2', 'data:image/png;base64,BB==')`);
const prepare = (sql) => ({ bind: (...args) => ({ raw: async () => sqlite.prepare(sql).all(...args).map(Object.values) }) });
const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const env = { MOSHLY_DB: { prepare }, MOSHLY_INTERNAL_SECRET: 'secret', JWT_PRIVATE_KEY: privateKey };
const get = (query, secret = 'secret') => L.onRequestGet({ env, request: new Request(`https://moshly.io/api/internal/library${query}`, {
  headers: { Authorization: `Bearer ${secret}`, 'X-Moshly-App': 'run' },
}) });

test("gives only that user's projects and shows, without the team or the notes", async () => {
  globalThis.fetch = async () => Response.json({ shows: [{ id: 's1', projectId: 'p1' }] });
  const res = await get('?userId=ana');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, {
    projects: [{ id: 'p1', name: 'Os Barcos', type: 'band', genre: 'Folk', location: '', description: '', website: 'https://osbarcos.pt', image: '', color: '' }],
    shows: [{ id: 's1', projectId: 'p1' }],
    projectsLeft: null, // no workspace here to tell
  });
});

test("the project's image comes with it once there are images", async () => {
  addImages();
  const { projects } = await (await get('?userId=ana')).json();
  assert.deepEqual(projects.map((p) => p.image), ['data:image/png;base64,AA==']);
});

test('the projects still load when the shows cannot be read', async () => {
  globalThis.fetch = async () => new Response('', { status: 500 });
  const body = await (await get('?userId=ana')).json();
  assert.equal(body.shows, null);
  assert.equal(body.projects.length, 1);
});

test('refuses a wrong secret and a missing user', async () => {
  assert.equal((await get('?userId=ana', 'wrong')).status, 401);
  assert.equal((await get('')).status, 400);
});

test('the website is the field named so, and only a real web address', () => {
  const field = (key, value, active = true) => ({ active, key, value });
  assert.equal(L.websiteOf(JSON.stringify([field('Instagram', 'https://instagram.com/x'), field('Site', ' https://x.pt ')])), 'https://x.pt');
  assert.equal(L.websiteOf(JSON.stringify([field('Site', 'javascript:alert(1)'), field('Web', 'https://off.pt', false)])), '');
  assert.equal(L.websiteOf('broken'), '');
  assert.equal(L.websiteOf(null), '');
});
