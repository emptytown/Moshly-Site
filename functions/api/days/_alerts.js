// Reminders of Days, for the push Worker (workers/days-push), which only reads D1.
// Days' rows are in the shared database; every row a device saves or receives passes
// through POST /api/days/data, and the hub keeps here the alerts of those rows:
//   days_alerts (user_id, alert_key) → item_id, at (ms), title, body
// A row with alert_key '' marks an account that is on the shared database: the Worker then
// reads this table for it, and no longer the JSON of before (days_sync).
// Shared by functions/api/days/data.js and workers/days-push (same D1 database).

export const CREATE_ALERTS_TABLE = [
  `CREATE TABLE IF NOT EXISTS days_alerts (
    user_id TEXT NOT NULL,
    alert_key TEXT NOT NULL,
    item_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    PRIMARY KEY (user_id, alert_key)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_days_alerts_at ON days_alerts (at)`,
  `CREATE INDEX IF NOT EXISTS idx_days_alerts_item ON days_alerts (user_id, item_id)`,
];

/** Alerts older than this are not pushed any more, so they are not kept either. */
export const CATCH_UP_WINDOW_MS = 24 * 60 * 60 * 1000;
const IDS_PER_STATEMENT = 50;
const text = (value, max) => String(value ?? '').slice(0, max);

function toMs(value) {
  if (value == null) return NaN;
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : NaN;
}

/**
 * All alerts in a list of Days tasks, due or not. The alert `key` is also the notification
 * `tag` in the Days app (src/hooks/useChecklistReminders.ts), so a push and the app's own
 * local notification for the same alert replace each other instead of doubling.
 */
export function collectAlerts(data) {
  const alerts = [];
  for (const task of Array.isArray(data?.tasks) ? data.tasks : []) {
    if (!task || typeof task.id !== 'string') continue;
    const title = typeof task.title === 'string' ? task.title : 'Task';

    const at = toMs(task.alertDate);
    if (!task.isCompleted && Number.isFinite(at)) {
      alerts.push({ key: `${task.id}:${at}`, at, title, body: 'Due soon' });
    }
    for (const checklist of Array.isArray(task.checklists) ? task.checklists : []) {
      for (const item of Array.isArray(checklist?.items) ? checklist.items : []) {
        const itemAt = toMs(item?.alertDate);
        if (!item || item.isChecked || !Number.isFinite(itemAt)) continue;
        alerts.push({ key: `${task.id}:${item.id}:${itemAt}`, at: itemAt, title: `Reminder: ${item.text}`, body: title });
      }
    }
  }
  return alerts;
}

let ready = false;

/**
 * Keeps the alerts of the rows that just went through a sync (`items`: rows as the store
 * answers them, the newest copy of each). A deleted row loses its alerts.
 */
export async function saveAlerts(db, userId, items, now = Date.now()) {
  if (!ready) {
    await db.batch(CREATE_ALERTS_TABLE.map((sql) => db.prepare(sql)));
    ready = true;
  }
  const statements = [
    db.prepare("INSERT OR IGNORE INTO days_alerts (user_id, alert_key, item_id, at, title, body) VALUES (?, '', '', 0, '', '')").bind(userId),
  ];
  const ids = items.map((row) => row.id);
  for (let i = 0; i < ids.length; i += IDS_PER_STATEMENT) {
    const some = ids.slice(i, i + IDS_PER_STATEMENT);
    statements.push(db.prepare(`DELETE FROM days_alerts WHERE user_id = ? AND item_id IN (${some.map(() => '?').join(',')})`).bind(userId, ...some));
  }
  for (const row of items) {
    const task = row.deletedAt == null ? row.data?.task : null;
    if (!task || typeof task !== 'object') continue;
    for (const alert of collectAlerts({ tasks: [{ ...task, id: row.id }] })) {
      if (alert.at < now - CATCH_UP_WINDOW_MS) continue;
      statements.push(db.prepare('INSERT OR REPLACE INTO days_alerts (user_id, alert_key, item_id, at, title, body) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(userId, text(alert.key, 200), row.id, alert.at, text(alert.title, 300), text(alert.body, 300)));
    }
  }
  await db.batch(statements);
}
