// Who wants news from Moshly by email: one row per account that ever said yes.
// Both dates are kept, so we can show when someone agreed and when they changed their mind.
// Created on first use, like days_sync: no migration to run before deploying.
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS newsletter (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  subscribed INTEGER NOT NULL,
  source TEXT NOT NULL,          -- where they said yes: 'signup' or 'account'
  subscribed_at INTEGER NOT NULL, -- ms
  unsubscribed_at INTEGER         -- ms
)`;

const ensureTable = (db) => db.prepare(CREATE_TABLE).run();

export async function isSubscribed(db, userId) {
  await ensureTable(db);
  const row = await db.prepare('SELECT subscribed FROM newsletter WHERE user_id = ?').bind(userId).first();
  return row?.subscribed === 1;
}

/** Saying yes twice keeps the first date; saying no without ever having said yes leaves no row. */
export async function setSubscribed(db, userId, subscribed, source, now = Date.now()) {
  await ensureTable(db);
  if (!subscribed) {
    await db.prepare('UPDATE newsletter SET subscribed = 0, unsubscribed_at = ? WHERE user_id = ? AND subscribed = 1')
      .bind(now, userId).run();
    return;
  }
  await db.prepare(`
    INSERT INTO newsletter (user_id, subscribed, source, subscribed_at) VALUES (?, 1, ?, ?)
    ON CONFLICT (user_id) DO UPDATE SET subscribed = 1, source = excluded.source,
      subscribed_at = excluded.subscribed_at, unsubscribed_at = NULL
    WHERE newsletter.subscribed = 0`).bind(userId, source, now).run();
}

/** Only confirmed addresses: anyone can type somebody else's email in the sign-up form. */
export async function listSubscribers(db) {
  await ensureTable(db);
  const { results } = await db.prepare(`
    SELECT u.email, u.name, u.email_verified AS verified, n.source, n.subscribed_at AS since
    FROM newsletter n JOIN users u ON u.id = n.user_id
    WHERE n.subscribed = 1 ORDER BY n.subscribed_at DESC`).all();
  const rows = results ?? [];
  return {
    subscribers: rows.filter((r) => r.verified).map(({ email, name, source, since }) => ({
      email, name: name || '', source, since: new Date(since).toISOString(),
    })),
    waiting: rows.filter((r) => !r.verified).length,
  };
}
