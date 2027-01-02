import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { webcrypto as crypto } from 'node:crypto';
import { runPush } from './src/index.js';

// Minimal D1 facade over node:sqlite
const sqlite = new DatabaseSync(':memory:');
const db = {
  prepare(sql) {
    let args = [];
    const stmt = {
      bind(...a) { args = a; return stmt; },
      async all() { return { results: sqlite.prepare(sql).all(...args) }; },
      async run() { sqlite.prepare(sql).run(...args); return { meta: { changes: 1 } }; },
      _exec() { if (args.length) sqlite.prepare(sql).run(...args); else sqlite.exec(sql); },
    };
    return stmt;
  },
  async batch(stmts) { stmts.forEach((s) => s._exec()); },
};

const now = Date.now();
sqlite.exec(`CREATE TABLE days_sync (user_id TEXT PRIMARY KEY, data TEXT NOT NULL, version INTEGER, updated_at INTEGER)`);
const tasks = [{ id: 't1', title: 'Pay rent', isCompleted: false, alertDate: new Date(now - 60_000).toISOString() }];
sqlite.prepare('INSERT INTO days_sync VALUES (?,?,?,?)').run('u1', JSON.stringify({ tasks }), 1, now);
sqlite.prepare('INSERT INTO days_sync VALUES (?,?,?,?)').run('u2', JSON.stringify({ tasks }), 1, now); // no subscription

// a real subscription key pair so the payload can be encrypted
const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
const raw = Buffer.from(await crypto.subtle.exportKey('raw', kp.publicKey)).toString('base64url');
const auth = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url');
const vapid = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
const jwk = await crypto.subtle.exportKey('jwk', vapid.privateKey);

const calls = [];
globalThis.fetch = async (url, init) => { calls.push({ url, init }); return new Response(null, { status: url.includes('gone') ? 410 : 201 }); };

await runPush({ MOSHLY_DB: db, VAPID_PRIVATE_JWK: JSON.stringify(jwk) }, now); // creates tables, no subs yet
sqlite.prepare('INSERT INTO push_subscriptions VALUES (?,?,?,?,?)').run('https://push.example/ok', 'u1', raw, auth, now);
sqlite.prepare('INSERT INTO push_subscriptions VALUES (?,?,?,?,?)').run('https://push.example/gone', 'u1', raw, auth, now);

const r1 = await runPush({ MOSHLY_DB: db, VAPID_PRIVATE_JWK: JSON.stringify(jwk) }, now);
assert.equal(calls.length, 2, 'one push per device');
assert.equal(r1.sent, 1);
assert.equal(sqlite.prepare('SELECT COUNT(*) c FROM push_subscriptions').get().c, 1, '410 subscription removed');
assert.ok(calls[0].init.headers.get('authorization')?.startsWith('vapid'), 'VAPID auth header');

const r2 = await runPush({ MOSHLY_DB: db, VAPID_PRIVATE_JWK: JSON.stringify(jwk) }, now + 60_000);
assert.equal(calls.length, 2, 'not repeated the next minute');

// An account on the shared database: its alerts come from days_alerts, and its old JSON is ignored
const { saveAlerts } = await import('../../functions/api/days/_alerts.js');
const t = now + 120_000;
const row = (id, task, deletedAt = null) => ({ id, deletedAt, data: deletedAt ? {} : { task } });
await saveAlerts(db, 'u1', [
  row('n1', { title: 'Call the venue', isCompleted: false, alertDate: new Date(t - 30_000).toISOString() }),
  row('n2', { title: 'Done already', isCompleted: true, alertDate: new Date(t - 30_000).toISOString() }),
  row('n3', { title: 'Pack', isCompleted: false, checklists: [{ id: 'c', items: [{ id: 'i1', text: 'Cables', isChecked: false, alertDate: new Date(t - 10_000).toISOString() }] }] }),
  row('n4', { title: 'Later', isCompleted: false, alertDate: new Date(t + 3_600_000).toISOString() }),
], t);
sqlite.prepare("UPDATE days_sync SET data = ? WHERE user_id = 'u1'").run(JSON.stringify({ tasks: [{ id: 'old', title: 'From the old copy', isCompleted: false, alertDate: new Date(t - 5_000).toISOString() }] }));
const r3 = await runPush({ MOSHLY_DB: db, VAPID_PRIVATE_JWK: JSON.stringify(jwk) }, t);
assert.equal(r3.sent, 2, 'the task and the checklist item, not the done one, the later one or the old copy');
assert.equal((await runPush({ MOSHLY_DB: db, VAPID_PRIVATE_JWK: JSON.stringify(jwk) }, t + 60_000)).sent, 0, 'once');
// the row changes: its alert moves; a deleted row loses its alerts
await saveAlerts(db, 'u1', [row('n4', { title: 'Later', isCompleted: false, alertDate: new Date(t + 90_000).toISOString() }), row('n3', null, t)], t);
assert.equal(sqlite.prepare("SELECT COUNT(*) c FROM days_alerts WHERE user_id = 'u1' AND item_id = 'n3'").get().c, 0);
assert.equal((await runPush({ MOSHLY_DB: db, VAPID_PRIVATE_JWK: JSON.stringify(jwk) }, t + 120_000)).sent, 1);
console.log('run ok', r1, r2, r3);
