// PATCH /api/internal/projects (a tool saves a project's usual team) on a real SQLite database.
// Run: npm run test:slots (after npm install)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { outputFiles } = await build({
  entryPoints: [`${root}functions/api/internal/projects.js`], bundle: true, format: 'esm', platform: 'node', write: false,
});
const P = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

let env, sqlite;
beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE projects (id TEXT PRIMARY KEY, owner_id TEXT, name TEXT, team TEXT, updated_at INTEGER);
    INSERT INTO projects (id, owner_id, name, team) VALUES ('p1', 'ana', 'Banda', NULL), ('p2', 'rui', 'Duo', '[]');`);
  // The part of the D1 API that drizzle uses for UPDATE ... RETURNING
  const prepare = (sql) => ({ bind: (...args) => ({ raw: async () => sqlite.prepare(sql).all(...args).map(Object.values) }) });
  env = { MOSHLY_DB: { prepare }, MOSHLY_INTERNAL_SECRET: 'secret' };
});

const patch = (body, secret = 'secret') => P.onRequestPatch({ env, request: new Request('https://moshly.io/api/internal/projects', {
  method: 'PATCH', headers: { Authorization: `Bearer ${secret}`, 'X-Moshly-App': 'quote' }, body: JSON.stringify(body),
}) });
const teamOf = (id) => sqlite.prepare('SELECT team FROM projects WHERE id = ?').get(id).team;
const team = [{ active: true, name: ' Ana ', role: 'Voz', fee: 450.5, other: 'x' }, { active: false, name: 'Rui', role: '', fee: 0 }, { name: '', role: '' }];

test('saves the team as the dashboard stores it, and only that project', async () => {
  assert.equal((await patch({ userId: 'ana', projectId: 'p1', team })).status, 200);
  assert.deepEqual(JSON.parse(teamOf('p1')), [
    { active: true, name: 'Ana', role: 'Voz', fee: '450.5' }, { active: false, name: 'Rui', role: '', fee: '' },
  ]);
  assert.equal(teamOf('p2'), '[]');
});

test("refuses somebody else's project, a wrong secret and what is not a team", async () => {
  assert.equal((await patch({ userId: 'ana', projectId: 'p2', team })).status, 404);
  assert.equal((await patch({ userId: 'ana', projectId: 'p1', team }, 'wrong')).status, 401);
  for (const wrong of [undefined, 'x', [null], [{ name: 'A', fee: -1 }], [{ name: 'A', fee: 'abc' }], Array(101).fill({ name: 'A' })]) {
    assert.equal((await patch({ userId: 'ana', projectId: 'p1', team: wrong })).status, 400);
  }
  assert.equal(teamOf('p1'), null);
  assert.equal(teamOf('p2'), '[]');
});
