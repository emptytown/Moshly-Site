// Deleting an account: the hub's own data at once, the tools' data right after.
//
// Quote, MerchPad, Run and Rank keep data in their own databases. For each one the hub
// leaves a row in `account_wipes`, listed in GET /api/internal/peek/wipes next to the
// finished peeks: every tool already reads that list (when it starts, then every 2 minutes),
// deletes what the user created from `dataSince` on, and confirms. For a deleted account
// `dataSince` is the beginning of time, so everything goes. The row is deleted when the
// tool confirms: nothing about the account is kept. Days has no server: the hub wipes its rows
// in the shared database itself (wipeDaysAccounts), at once and again until it works.
import { ensurePushTables } from './days/_push-store.js';
import { wipeDaysStore } from './days/_store.js';
import { CREATE_ALERTS_TABLE } from './days/_alerts.js';

// url: opening it wakes the tool's server (Fly stops idle ones), which then reads the list.
// lookup: how the tool finds its user (Run only knows the email).
const TOOLS_WITH_DATA = Object.freeze({
  quote:    { url: 'https://quote.moshly.io/',    lookup: 'id' },
  merchpad: { url: 'https://merchpad.moshly.io/', lookup: 'id' },
  rank:     { url: 'https://rank.moshly.io/',     lookup: 'id' },
  run:      { url: 'https://run.moshly.io/',      lookup: 'email' },
});

// A session already open in a tool outlives the account (7 days at most, in MerchPad and
// Rank) and could write again, so those tools wipe a second time once it is over. Not Run:
// by then the same email may belong to a new account.
const SECOND_WIPE_MS = 8 * 24 * 60 * 60 * 1000;
const EVERYTHING = 1; // ms since 1970; the tools refuse 0

// Created on first use, like days_sync: no migration to run before deploying.
const CREATE_TABLES = [
  `CREATE TABLE IF NOT EXISTS account_wipes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    email TEXT,
    app TEXT NOT NULL,
    due_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_account_wipes_app ON account_wipes (app, due_at)',
  // Same as in days/sync.js: it may not exist yet, and the delete below needs it.
  `CREATE TABLE IF NOT EXISTS days_sync (
    user_id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    version INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  ...CREATE_ALERTS_TABLE,
];

async function ensureTables(db) {
  await db.batch(CREATE_TABLES.map((sql) => db.prepare(sql)));
}

/** Deletes the account. Returns false if there is no such user. */
export async function deleteAccount(env, userId, now = Date.now()) {
  const db = env.MOSHLY_DB;
  const user = await db.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first();
  if (!user) return false;
  await ensureTables(db);
  await ensurePushTables(db);

  // Sign out everywhere first (Days sync included), so nothing is written back meanwhile.
  if (env.AUTH_KV) {
    await env.AUTH_KV.put(`rv:${userId}`, String(now), { expirationTtl: 31 * 24 * 3600 });
    await env.AUTH_KV.delete(`days:data:${userId}`);
  }

  const wipe = (app, dueAt) => db
    .prepare('INSERT INTO account_wipes (id, user_id, email, app, due_at) VALUES (?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), userId, user.email, app, dueAt);
  // One transaction: the account never goes without leaving the wipes behind.
  await db.batch([
    ...Object.entries(TOOLS_WITH_DATA).flatMap(([app, { lookup }]) => (
      lookup === 'id' ? [wipe(app, now), wipe(app, now + SECOND_WIPE_MS)] : [wipe(app, now)]
    )),
    wipe('days', now),
    db.prepare('DELETE FROM days_sync WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM push_sent WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM days_alerts WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM users WHERE id = ?').bind(userId), // the rest goes by cascade
  ]);
  await wipeDaysAccounts(env);
  return true;
}

/** Deletes from the shared database what deleted accounts had in Days. One that fails stays on the list. */
export async function wipeDaysAccounts(env) {
  for (const { id, userId } of await pendingAccountWipes(env, 'days')) {
    if (await wipeDaysStore(env, userId, EVERYTHING)) await confirmAccountWipe(env, 'days', id);
  }
}

// Accounts nobody confirmed: there is no reason to keep the email of someone who never came in
// (the login refuses them), and it may have been typed by somebody else.
const UNCONFIRMED_DAYS = 30;
const CLEANUP_KEY = 'cleanup:unconfirmed';
const CLEANUP_EVERY_S = 3600;
const CLEANUP_BATCH = 5; // each account takes several queries, and a request may only make so many

/** Never confirmed, and 30 days since both the sign-up and the last link. Dates in `users` are in seconds. */
export async function unconfirmedAccounts(db, now = Date.now(), limit = CLEANUP_BATCH) {
  const cutoff = Math.floor(now / 1000) - UNCONFIRMED_DAYS * 24 * 3600;
  const { results } = await db.prepare(`
    SELECT id FROM users
    WHERE email_verified = 0 AND role = 'user' AND created_at < ?1 AND COALESCE(verification_expires, 0) < ?1
      AND NOT EXISTS (SELECT 1 FROM projects WHERE projects.owner_id = users.id)
    ORDER BY created_at LIMIT ?2`).bind(cutoff, limit).all();
  return (results ?? []).map((row) => row.id);
}

/**
 * Deletes a few of those accounts, once an hour at most. Pages has no cron, so it runs when a
 * tool asks for its wipes. Never throws: the tool gets its list even if this fails.
 */
export async function cleanUnconfirmedAccounts(env, now = Date.now()) {
  try {
    if (await env.AUTH_KV.get(CLEANUP_KEY)) return 0;
    await env.AUTH_KV.put(CLEANUP_KEY, String(now), { expirationTtl: CLEANUP_EVERY_S });
    let deleted = 0;
    for (const id of await unconfirmedAccounts(env.MOSHLY_DB, now)) {
      if (await deleteAccount(env, id, now)) deleted++;
    }
    if (deleted) console.log('[cleanup] unconfirmed accounts deleted:', deleted);
    return deleted;
  } catch (error) {
    console.error('[cleanup] unconfirmed accounts:', error.message);
    return 0;
  }
}

/** Opens each tool once so that a stopped one starts and wipes now, not on its next visit. */
export async function wakeTools(fetcher = fetch) {
  await Promise.allSettled(Object.values(TOOLS_WITH_DATA)
    .map(({ url }) => fetcher(url, { signal: AbortSignal.timeout(25_000) })));
}

/** Deleted accounts whose data this tool must wipe, in the shape of a peek wipe. */
export async function pendingAccountWipes(env, app, now = Date.now()) {
  const db = env.MOSHLY_DB;
  await ensureTables(db);
  const { results } = await db
    .prepare('SELECT id, user_id AS userId, email FROM account_wipes WHERE app = ? AND due_at <= ? ORDER BY due_at LIMIT 100')
    .bind(app, now).all();
  return (results ?? []).map((row) => ({ ...row, dataSince: EVERYTHING, accountDeleted: true }));
}

export async function confirmAccountWipe(env, app, id) {
  await ensureTables(env.MOSHLY_DB);
  const res = await env.MOSHLY_DB.prepare('DELETE FROM account_wipes WHERE id = ? AND app = ?').bind(id, app).run();
  return (res?.meta?.changes ?? 0) === 1;
}
