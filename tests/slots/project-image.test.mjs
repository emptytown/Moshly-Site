// A project's image, through the user's own API, on a real SQLite database with the real migration.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { outputFiles } = await build({
  stdin: {
    contents: `export * as list from './functions/api/projects.js'; export * as one from './functions/api/projects/[id].js'; export { cleanProjectImage } from './functions/api/_project-image.js';`,
    resolveDir: root,
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{ name: 'signed-in', setup(b) {
    b.onLoad({ filter: /_middleware_auth/ }, () => ({ contents: "export const verifyJWT = async () => ({ userId: 'ana' });" }));
  } }],
});
const { list, one, cleanProjectImage } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

const A = 'data:image/png;base64,AAAA', B = 'data:image/jpeg;base64,BBBB';
let sqlite, env;
beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE users (id TEXT PRIMARY KEY, role TEXT);
    CREATE TABLE workspaces (id TEXT, owner_id TEXT, name TEXT, created_at INTEGER);
    CREATE TABLE projects (id TEXT PRIMARY KEY, workspace_id TEXT, owner_id TEXT REFERENCES users(id) ON DELETE CASCADE, name TEXT, type TEXT, genre TEXT, location TEXT,
      description TEXT, notes TEXT, ai_context_rules TEXT, extra_fields TEXT, team TEXT, created_at INTEGER, updated_at INTEGER);
    INSERT INTO users VALUES ('ana', 'user'), ('rui', 'user');
    INSERT INTO projects (id, owner_id, name, type) VALUES ('p1', 'ana', 'Os Barcos', 'band'), ('p2', 'rui', 'Duo', 'band');`);
  const prepare = (sql) => {
    const bound = (...args) => ({
      raw: async () => sqlite.prepare(sql).all(...args).map(Object.values),
      all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
      run: async () => sqlite.prepare(sql).run(...args),
    });
    return { bind: bound, ...bound() };
  };
  const batch = async (statements) => {
    sqlite.exec('BEGIN');
    try {
      const done = [];
      for (const s of statements) done.push(await s.all());
      sqlite.exec('COMMIT');
      return done;
    } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  };
  env = { MOSHLY_DB: { prepare, batch } };
});
const migrate = () => sqlite.exec(readFileSync(`${root}drizzle/migrations/0010_project_images.sql`, 'utf8'));
const patch = (id, body) => one.onRequestPatch({ env, params: { id }, request: new Request('https://moshly.io/', { method: 'PATCH', body: JSON.stringify({ name: 'Os Barcos', type: 'band', ...body }) }) });
const imageNow = async () => (await (await list.onRequestGet({ env, request: new Request('https://moshly.io/') })).json()).projects[0].image;

test('added, changed, left alone when not sent, and removed', async () => {
  migrate();
  assert.equal(await imageNow(), '');
  assert.equal((await patch('p1', { image: A })).status, 200);
  assert.equal(await imageNow(), A);
  await patch('p1', { image: B });
  assert.equal(await imageNow(), B);
  await patch('p1', { notes: 'x' });
  assert.equal(await imageNow(), B);
  await patch('p1', { image: '' });
  assert.equal(await imageNow(), '');
});

test("another user's project and a file that is no picture are refused", async () => {
  migrate();
  assert.equal((await patch('p2', { image: A })).status, 404);
  assert.equal((await patch('p1', { image: 'https://example.com/x.png' })).status, 400);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM project_images').get().n, 0);
});

test('projects still load and save before the migration', async () => {
  assert.equal(await imageNow(), '');
  assert.equal((await patch('p1', { name: 'Barcos' })).status, 200);
  assert.equal(sqlite.prepare("SELECT name FROM projects WHERE id = 'p1'").get().name, 'Barcos');
});

test('the image goes with the project or the account', async () => {
  migrate();
  await patch('p1', { image: A });
  sqlite.exec("DELETE FROM users WHERE id = 'ana'");
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM project_images').get().n, 0);
});

test('only small jpeg, png or webp data URLs', () => {
  assert.equal(cleanProjectImage(A), A);
  assert.equal(cleanProjectImage(''), '');
  assert.equal(cleanProjectImage('data:image/svg+xml;base64,AAAA'), null);
  assert.equal(cleanProjectImage(`data:image/png;base64,${'A'.repeat(42_000)}`), null);
  assert.equal(cleanProjectImage(7), null);
});
