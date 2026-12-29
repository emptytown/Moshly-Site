// Slot rules (functions/api/_slots.js) on a real SQLite database.
// Run: npm run test:slots (after npm install)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { APP_TIERS, PLAN_LIMITS, STARTER_APPS } from '../../functions/api/_plans.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { outputFiles } = await build({
  entryPoints: [`${root}functions/api/_slots.js`], bundle: true, format: 'esm', platform: 'node', write: false,
});
const S = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

// The parts of the D1 API that _slots.js uses.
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

const DEC_10 = Date.UTC(2026, 11, 10, 12);
const JAN_1 = Date.UTC(2027, 0, 1);
const HOUR = 3600_000;
let env, sqlite;
beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT); INSERT INTO users VALUES ('u', 'u@example.com'), ('v', 'v@example.com');");
  sqlite.exec(readFileSync(`${root}drizzle/migrations/0009_app_slots.sql`, 'utf8'));
  sqlite.exec('CREATE TABLE days_sync (user_id TEXT PRIMARY KEY, data TEXT, version INTEGER, updated_at INTEGER)');
  env = { MOSHLY_DB: d1(sqlite) };
});

const access = (now, over = {}) => S.getAppAccess(env, { userId: 'u', role: 'user', plan: 'solo', connected: [], ...over }, now);
const peek = async (app, now, connected = []) =>
  S.startPeek(env, { userId: 'u', app, connected, access: await access(now, { connected }) }, now);

test('a removed app frees its slot at once and is locked until the cycle ends', async () => {
  const current = ['quote', 'run', 'rank', 'tonic'];
  const removed = S.planAppChange({ current, wanted: ['run', 'rank', 'tonic'], slots: 3, locks: [] });
  assert.deepEqual(removed.toLock, ['quote']);
  await S.lockRemovedApps(env, 'u', removed.toLock, DEC_10);

  const { locks, open } = await access(DEC_10, { connected: removed.list });
  assert.deepEqual(open, ['run', 'rank']);
  const change = (from, app) => S.planAppChange({ current: from, wanted: [...from, app], slots: 3, locks });
  assert.equal(change(removed.list, 'quote').error.error, 'app_locked');
  const swapped = change(removed.list, 'days');
  assert.deepEqual((await access(DEC_10, { connected: swapped.list })).open, ['run', 'rank', 'days']);
  assert.equal(change(swapped.list, 'merchpad').error.error, 'app_slots_exceeded');
  assert.ok(change(swapped.list, 'hz').list); // free apps have no rules

  assert.deepEqual((await access(JAN_1, { connected: removed.list })).locks, []);
});

test('swapping two apps in one change locks the one that leaves', () => {
  const r = S.planAppChange({ current: ['quote', 'run', 'rank'], wanted: ['quote', 'run', 'days'], slots: 3, locks: [] });
  assert.deepEqual(r.list, ['quote', 'run', 'days']);
  assert.deepEqual(r.toLock, ['rank']);
});

test('after a downgrade only the oldest apps open, and removing an extra one locks nothing', async () => {
  const connected = ['quote', 'run', 'rank', 'days', 'merchpad'];
  assert.deepEqual((await access(DEC_10, { connected })).open, ['quote', 'run', 'rank']);
  assert.deepEqual((await access(DEC_10, { connected, plan: 'collective' })).open, connected);
  assert.deepEqual((await access(DEC_10, { connected, plan: 'free' })).open, []);
  assert.deepEqual(S.planAppChange({ current: connected, wanted: connected.slice(0, 4), slots: 3, locks: [] }).toLock, []);
});

test('one app at a time in the Peek slot, for 24 hours, once per cycle', async () => {
  assert.equal((await peek('quote', DEC_10)).peek.endsAt, DEC_10 + 24 * HOUR);
  assert.equal((await peek('run', DEC_10 + HOUR)).error, 'peek_in_use');
  assert.equal((await access(DEC_10 + 23 * HOUR)).peek.app, 'quote');

  const after = await access(DEC_10 + 24 * HOUR);
  assert.equal(after.peek, null);
  assert.equal((await peek('quote', DEC_10 + 25 * HOUR)).error, 'already_peeked');
  assert.ok((await peek('run', DEC_10 + 25 * HOUR)).peek);
  assert.ok((await S.endPeek(env, 'u', DEC_10 + 26 * HOUR), await peek('quote', JAN_1)).peek);
});

test('two peeks at the same moment: only one starts', async () => {
  const before = await access(DEC_10);
  const start = (app) => S.startPeek(env, { userId: 'u', app, connected: [], access: before }, DEC_10);
  assert.ok((await start('quote')).peek);
  assert.equal((await start('run')).error, 'peek_in_use');
});

test('free, connected and locked apps cannot be peeked', async () => {
  assert.equal((await peek('hz', DEC_10)).error, 'not_a_paid_app');
  assert.equal((await peek('run', DEC_10, ['run'])).error, 'already_connected');
  await S.lockRemovedApps(env, 'u', ['run'], DEC_10);
  assert.equal((await peek('run', DEC_10)).error, 'app_locked');
});

test('an ended peek is wiped once, by its own app only', async () => {
  await peek('quote', DEC_10);
  assert.deepEqual(await S.pendingWipes(env, 'quote'), []);
  await S.endExpiredPeeks(env, DEC_10 + 24 * HOUR);
  const [wipe] = await S.pendingWipes(env, 'quote');
  assert.equal(wipe.userId, 'u');
  assert.equal(wipe.email, 'u@example.com');
  assert.equal(wipe.dataSince, DEC_10);
  assert.deepEqual(await S.pendingWipes(env, 'run'), []);
  assert.equal(await S.confirmWipe(env, 'run', wipe.id), false);
  assert.equal(await S.confirmWipe(env, 'quote', wipe.id), true);
  assert.deepEqual(await S.pendingWipes(env, 'quote'), []);
});

test('a peeked app can go to a paid slot at once, and keeps its data', async () => {
  await peek('quote', DEC_10);
  await S.endPeek(env, 'u', DEC_10 + HOUR);
  const { locks } = await access(DEC_10 + 2 * HOUR);
  assert.deepEqual(S.planAppChange({ current: [], wanted: ['quote'], slots: 3, locks }).added, ['quote']);
  await S.keepPeekData(env, 'u', ['quote'], DEC_10 + 2 * HOUR);
  assert.deepEqual(await S.pendingWipes(env, 'quote'), []);
});

test('a new peek takes over a wipe that is still waiting', async () => {
  await peek('quote', DEC_10);
  await S.endPeek(env, 'u', DEC_10 + HOUR);
  await peek('quote', JAN_1);
  assert.deepEqual(await S.pendingWipes(env, 'quote'), []);
  await S.endPeek(env, 'u', JAN_1 + HOUR);
  const wipes = await S.pendingWipes(env, 'quote');
  assert.equal(wipes.length, 1);
  assert.equal(wipes[0].dataSince, DEC_10);
});

test('Days: the hub wipes what the peek created, never data from before', async () => {
  const add = (user) => sqlite.prepare("INSERT INTO days_sync VALUES (?, '{}', 1, 1)").run(user);
  const rows = () => sqlite.prepare('SELECT user_id FROM days_sync').all().map((r) => r.user_id);
  await peek('days', DEC_10);
  add('u'); add('v');
  await S.endPeek(env, 'u', DEC_10 + HOUR);
  assert.deepEqual(rows(), ['v']);

  add('u');
  await peek('days', JAN_1);
  await S.endPeek(env, 'u', JAN_1 + HOUR);
  assert.deepEqual(rows(), ['u', 'v']);
});

test('the tools of a new account are free ones, as many as the plan promises, and can be swapped at any time', () => {
  assert.equal(STARTER_APPS.length, PLAN_LIMITS.free.freeAppsLimit);
  for (const slug of STARTER_APPS) assert.equal(APP_TIERS[slug], 'free', slug);
  const wanted = [...STARTER_APPS.slice(1), 'fifthsense'];
  assert.deepEqual(S.planAppChange({ current: [...STARTER_APPS], wanted, slots: 0, locks: [] }), { list: wanted, added: ['fifthsense'], toLock: [] });
});
