// Deleting an account (functions/api/me.js, _account-deletion.js, internal/peek/wipes.js) on a real SQLite database.
// Run: npm run test:slots (after npm install)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { outputFiles } = await build({
  stdin: {
    contents: `export * from './functions/api/_account-deletion.js';
               export { onRequestGet as listWipes, onRequestPost as confirm } from './functions/api/internal/peek/wipes.js';`,
    resolveDir: root,
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`;

function d1(sqlite) {
  const prepare = (sql) => {
    const statement = (args) => ({
      bind: (...values) => statement(values),
      first: async () => sqlite.prepare(sql).get(...args) ?? null,
      all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
      run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }),
    });
    return statement([]);
  };
  const batch = async (statements) => {
    sqlite.exec('BEGIN');
    try {
      const out = [];
      for (const s of statements) out.push(await s.run());
      sqlite.exec('COMMIT');
      return out;
    } catch (err) { sqlite.exec('ROLLBACK'); throw err; }
  };
  return { prepare, batch };
}

const DAY = 86_400_000;
let A, env, sqlite, kv, run = 0;
beforeEach(async () => {
  A = await import(`${moduleUrl}#${run++}`); // a fresh copy: it remembers which tables it has already created
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec("PRAGMA foreign_keys = ON; CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT); INSERT INTO users VALUES ('u', 'u@example.com'), ('v', 'v@example.com');");
  sqlite.exec(readFileSync(`${root}drizzle/migrations/0009_app_slots.sql`, 'utf8'));
  kv = new Map([['days:data:u', '{}'], ['appsecret:s-run', 'run'], ['appsecret:s-quote', 'quote']]);
  env = {
    MOSHLY_DB: d1(sqlite),
    AUTH_KV: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); } },
  };
});

const call = async (handler, app, body) => {
  const request = new Request('https://moshly.io/api/internal/peek/wipes', {
    method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer s-${app}` }, body: body && JSON.stringify(body),
  });
  const res = await handler({ request, env });
  return { status: res.status, ...(await res.json()) };
};
const count = (table) => sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = 'u'`).get().n;

test('the hub deletes the account, its Days data and its sessions, and nobody else', async () => {
  await A.pendingAccountWipes(env, 'run'); // creates days_sync
  sqlite.exec("INSERT INTO days_sync VALUES ('u', '{}', 1, 1), ('v', '{}', 1, 1); INSERT INTO app_locks VALUES ('u', 'run', 9, 1)");
  assert.equal(await A.deleteAccount(env, 'u'), true);
  assert.deepEqual(sqlite.prepare('SELECT id FROM users').all().map((r) => r.id), ['v']);
  assert.equal(count('days_sync') + count('app_locks') + count('push_subscriptions'), 0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM days_sync').get().n, 1);
  assert.ok(kv.has('rv:u'));
  assert.ok(!kv.has('days:data:u'));
  assert.equal(await A.deleteAccount(env, 'u'), false);
});

test('each tool is told to wipe everything, once, and nothing is kept after it confirms', async () => {
  await A.deleteAccount(env, 'u');
  const { wipes } = await call(A.listWipes, 'run');
  assert.equal(wipes.length, 1);
  const { id, ...wipe } = wipes[0];
  assert.deepEqual(wipe, { userId: 'u', email: 'u@example.com', dataSince: 1, accountDeleted: true });

  assert.equal((await call(A.confirm, 'quote', { id })).status, 404); // not Quote's to confirm
  assert.equal((await call(A.confirm, 'run', { id })).status, 200);
  assert.deepEqual((await call(A.listWipes, 'run')).wipes, []);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM account_wipes WHERE app = 'run'").get().n, 0);
});

test('tools that know the user by id wipe again after open sessions end; Run, by email, does not', async () => {
  const now = Date.now();
  await A.deleteAccount(env, 'u', now);
  for (const app of ['quote', 'merchpad', 'rank']) {
    assert.equal((await A.pendingAccountWipes(env, app, now + 7 * DAY)).length, 1, app);
    assert.equal((await A.pendingAccountWipes(env, app, now + 8 * DAY)).length, 2, app);
  }
  assert.equal((await A.pendingAccountWipes(env, 'run', now + 30 * DAY)).length, 1);
});

test('a tool that does not answer does not stop the others from waking up', async () => {
  const opened = [];
  await A.wakeTools(async (url) => { opened.push(url); if (url.includes('quote')) throw new Error('down'); });
  assert.equal(opened.length, 4);
});

test('accounts never confirmed go after 30 days, and only those', async () => {
  const now = Date.now();
  const ago = (days) => Math.floor((now - days * DAY) / 1000);
  sqlite.exec(`ALTER TABLE users ADD COLUMN email_verified INTEGER DEFAULT 0; ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'user';
    ALTER TABLE users ADD COLUMN created_at INTEGER; ALTER TABLE users ADD COLUMN verification_expires INTEGER;
    CREATE TABLE projects (owner_id TEXT); DELETE FROM users;`);
  const add = (id, verified, role, created, expires) => sqlite
    .prepare('INSERT INTO users (id, email, email_verified, role, created_at, verification_expires) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, `${id}@example.com`, verified, role, created, expires);
  add('old', 0, 'user', ago(31), ago(31));
  add('email-failed', 0, 'user', ago(40), 0);
  add('confirmed', 1, 'user', ago(90), null);
  add('recent', 0, 'user', ago(29), ago(29));
  add('new-link', 0, 'user', ago(60), ago(5));
  add('admin', 0, 'god', ago(60), null);
  add('no-date', 0, 'user', null, null);
  add('with-project', 0, 'user', ago(60), ago(60));
  sqlite.exec("INSERT INTO projects VALUES ('with-project')");

  const { status, wipes } = await call(A.listWipes, 'run');
  assert.equal(status, 200);
  assert.deepEqual(wipes.map((w) => w.userId).sort(), ['email-failed', 'old']);
  const left = () => sqlite.prepare('SELECT id FROM users ORDER BY id').all().map((r) => r.id);
  assert.deepEqual(left(), ['admin', 'confirmed', 'new-link', 'no-date', 'recent', 'with-project']);

  // Once an hour at most, and five at a time
  for (let i = 0; i < 7; i++) add(`x${i}`, 0, 'user', ago(50), ago(50));
  assert.equal(await A.cleanUnconfirmedAccounts(env, now), 0);
  kv.delete('cleanup:unconfirmed');
  assert.equal(await A.cleanUnconfirmedAccounts(env, now), 5);
});

test('if the clean-up fails, the tool still gets its list', async () => {
  // The users table here has no email_verified column, so the query fails
  assert.equal((await call(A.listWipes, 'run')).status, 200);
});
