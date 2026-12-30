// POST /api/internal/projects (a tool makes a project with only its name) and the plan's limit, on a real SQLite database.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { outputFiles } = await build({
  stdin: { contents: "export * as tool from './functions/api/internal/projects.js'; export * as page from './functions/api/projects.js'; export * as one from './functions/api/projects/[id].js'; export * as library from './functions/api/internal/library.js'; export { projectSlots } from './functions/api/_plans.js';", resolveDir: root },
  bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{ name: 'signed-in', setup(b) {
    b.onLoad({ filter: /_middleware_auth/ }, () => ({ contents: "export const verifyJWT = async () => ({ userId: 'ana' });" }));
  } }],
});
const { tool, page, one, library, projectSlots } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

let sqlite, env;
beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, role TEXT);
    CREATE TABLE workspaces (id TEXT, owner_id TEXT, name TEXT, slug TEXT, created_at INTEGER);
    CREATE TABLE projects (id TEXT PRIMARY KEY, workspace_id TEXT, owner_id TEXT, name TEXT, type TEXT, genre TEXT, location TEXT,
      description TEXT, notes TEXT, ai_context_rules TEXT, extra_fields TEXT, team TEXT, created_at INTEGER, updated_at INTEGER);
    INSERT INTO users VALUES ('ana', 'user'), ('rui', 'user');
    INSERT INTO workspaces (id, owner_id) VALUES ('w1', 'ana');
    INSERT INTO projects (id, owner_id, name, type) VALUES ('p2', 'rui', 'Pongo', 'band');`);
  const prepare = (sql) => {
    const bound = (...args) => ({
      raw: async () => (sql.includes('"subscriptions"') ? [] : sqlite.prepare(sql).all(...args).map(Object.values)),
      all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
      run: async () => sqlite.prepare(sql).run(...args),
    });
    return { bind: bound, ...bound() };
  };
  env = { MOSHLY_DB: { prepare, batch: async (all) => { const done = []; for (const s of all) done.push(await s.all()); return done; } }, MOSHLY_INTERNAL_SECRET: 'secret' };
});
const post = (body, secret = 'secret') => tool.onRequestPost({ env, request: new Request('https://moshly.io/', {
  method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'X-Moshly-App': 'run' }, body: JSON.stringify(body),
}) });
const mine = () => sqlite.prepare("SELECT id, name, type, workspace_id FROM projects WHERE owner_id = 'ana'").all().map((row) => ({ ...row }));

test('makes the project once, also when asked twice', async () => {
  const first = await post({ userId: 'ana', name: '  Pongo ' });
  assert.equal(first.status, 201);
  const { project } = await first.json();
  assert.deepEqual(mine(), [{ id: project.id, name: 'Pongo', type: 'artist', workspace_id: 'w1' }]);
  const again = await post({ userId: 'ana', name: 'PONGO' });
  assert.equal(again.status, 200);
  assert.equal((await again.json()).project.id, project.id);
  assert.equal(mine().length, 1);
});

test('refuses a wrong secret and a project with no name or no owner', async () => {
  assert.equal((await post({ userId: 'ana', name: 'Pongo' }, 'wrong')).status, 401);
  for (const wrong of [{ userId: 'ana' }, { userId: 'ana', name: '  ' }, { userId: 'ana', name: 7 }, { name: 'Pongo' }]) assert.equal((await post(wrong)).status, 400);
  assert.equal((await post({ userId: 'rui', name: 'Another' })).status, 404); // no workspace
  assert.equal(mine().length, 0);
});

test("the plan's limit counts in a tool and on the Account page", async () => {
  const limit = projectSlots('free', 'user');
  for (let n = 0; n < limit; n++) assert.equal((await post({ userId: 'ana', name: `Band ${n}` })).status, 201);
  const over = await post({ userId: 'ana', name: 'One more' });
  assert.equal(over.status, 403);
  const { error, message } = await over.json();
  assert.equal(error, 'project_limit_reached');
  assert.match(message, new RegExp(`includes ${limit} project`));
  const onPage = await page.onRequestPost({ env, request: new Request('https://moshly.io/', { method: 'POST', body: JSON.stringify({ name: 'One more', type: 'band' }) }) });
  assert.equal(onPage.status, 403);
  assert.equal((await onPage.json()).limit, limit);
  assert.equal(mine().length, limit);
});

const listed = async () => (await (await page.onRequestGet({ env, request: new Request('https://moshly.io/') })).json()).projects;
const forTools = async () => (await library.onRequestGet({ env, request: new Request('https://moshly.io/?userId=ana', { headers: { Authorization: 'Bearer secret', 'X-Moshly-App': 'run' } }) })).json();

test('Fast Create keeps the colour and the note, and the reminder lasts until the project is saved on the page', async () => {
  const { project } = await (await post({ userId: 'ana', name: 'Pongo', color: '#c026d3', notes: ' Kuduro ' })).json();
  let [mine] = await listed();
  assert.deepEqual([mine.color, mine.notes, mine.unfinished], ['#C026D3', 'Kuduro', true]);
  const save = (body) => one.onRequestPatch({ env, params: { id: project.id }, request: new Request('https://moshly.io/', { method: 'PATCH', body: JSON.stringify({ name: 'Pongo', type: 'artist', ...body }) }) });
  assert.equal((await save({ color: 'red' })).status, 400);
  assert.equal((await save({ color: '#4ADE80' })).status, 200);
  [mine] = await listed();
  assert.deepEqual([mine.color, mine.unfinished], ['#4ADE80', false]);
});

test('refuses a colour or a note that is not one', async () => {
  assert.equal((await post({ userId: 'ana', name: 'Pongo', color: 'red' })).status, 400);
  assert.equal((await post({ userId: 'ana', name: 'Pongo', notes: {} })).status, 400);
  assert.equal(mine().length, 0);
});

test('tools are told how many more projects the plan takes', async () => {
  const limit = projectSlots('free', 'user');
  assert.equal((await forTools()).projectsLeft, limit);
  for (let n = 0; n < limit; n++) await post({ userId: 'ana', name: `Band ${n}`, color: '#4ADE80' });
  const full = await forTools();
  assert.equal(full.projectsLeft, 0);
  assert.equal(full.projects[0].color, '#4ADE80');
});
