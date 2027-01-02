// Cron Worker: every minute, send a Web Push for each Moshly Days alert that is due.
//
// Reads the D1 database the Hub keeps, so it only touches users who turned notifications
// on (push_subscriptions, see functions/api/days/push.js). The alerts of an account on the
// shared database are in days_alerts (functions/api/days/_alerts.js); those of an account
// that never opened the new Days are still read from its JSON (days_sync).
import { buildPushHTTPRequest } from '@pushforge/builder';
import { dueAlerts, CATCH_UP_WINDOW_MS } from './alerts.js';
import { CREATE_PUSH_TABLES } from '../../../functions/api/days/_push-store.js';
import { CREATE_ALERTS_TABLE } from '../../../functions/api/days/_alerts.js';

const SENT_RETENTION_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_USERS_PER_RUN = 500;
const MAX_ALERTS_PER_RUN = 500;

async function sendOne(env, privateJWK, sub, alert) {
  const { endpoint, headers, body } = await buildPushHTTPRequest({
    privateJWK,
    subscription: { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    message: {
      payload: { title: alert.title, body: alert.body, tag: alert.key, url: '/todo' },
      adminContact: env.PUSH_CONTACT || 'mailto:hello@moshly.io',
      options: { ttl: 3600, urgency: 'high' },
    },
  });
  return fetch(endpoint, { method: 'POST', headers, body });
}

export async function runPush(env, now = Date.now()) {
  const db = env.MOSHLY_DB;
  if (!db || !env.VAPID_PRIVATE_JWK) return { skipped: 'not configured' };
  const privateJWK = JSON.parse(env.VAPID_PRIVATE_JWK);

  await db.batch([...CREATE_PUSH_TABLES, ...CREATE_ALERTS_TABLE].map((sql) => db.prepare(sql)));

  const users = await db
    .prepare(
      `SELECT d.user_id AS user_id, d.data AS data FROM days_sync d
       WHERE d.user_id IN (SELECT user_id FROM push_subscriptions)
         AND d.user_id NOT IN (SELECT user_id FROM days_alerts WHERE alert_key = '') LIMIT ?`
    )
    .bind(MAX_USERS_PER_RUN)
    .all();

  let sent = 0;
  /** Sends one alert to every device of a user, once. */
  const push = async (userId, alert) => {
    const subs = (await db.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?').bind(userId).all()).results ?? [];
    // Mark first: a crash must not turn into a notification every minute
    await db.prepare('INSERT OR IGNORE INTO push_sent (user_id, alert_key, sent_at) VALUES (?, ?, ?)').bind(userId, alert.key, now).run();
    for (const sub of subs) {
      try {
        const res = await sendOne(env, privateJWK, sub, alert);
        if (res.status === 404 || res.status === 410) {
          // the device unsubscribed or reinstalled: forget it
          await db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(sub.endpoint).run();
        } else if (res.ok) {
          sent++;
        } else {
          console.warn('push refused', res.status);
        }
      } catch (err) {
        console.error('push failed:', err instanceof Error ? err.message : err);
      }
    }
  };

  // Accounts still on the JSON of before the shared database
  for (const row of users.results ?? []) {
    let data;
    try { data = JSON.parse(row.data); } catch { continue; }

    const sentRows = await db.prepare('SELECT alert_key FROM push_sent WHERE user_id = ?').bind(row.user_id).all();
    const sentKeys = new Set((sentRows.results ?? []).map((r) => r.alert_key));
    for (const alert of dueAlerts(data, sentKeys, now)) await push(row.user_id, alert);
  }

  // Accounts on the shared database: the hub keeps their alerts in days_alerts
  const due = await db
    .prepare(
      `SELECT a.user_id AS user_id, a.alert_key AS key, a.at AS at, a.title AS title, a.body AS body FROM days_alerts a
       WHERE a.alert_key != '' AND a.at <= ? AND a.at >= ?
         AND a.user_id IN (SELECT user_id FROM push_subscriptions)
         AND NOT EXISTS (SELECT 1 FROM push_sent s WHERE s.user_id = a.user_id AND s.alert_key = a.alert_key)
       LIMIT ?`
    )
    .bind(now, now - CATCH_UP_WINDOW_MS, MAX_ALERTS_PER_RUN)
    .all();
  for (const alert of due.results ?? []) await push(alert.user_id, alert);

  await db.prepare('DELETE FROM push_sent WHERE sent_at < ?').bind(now - SENT_RETENTION_MS).run();
  return { users: (users.results?.length ?? 0) + new Set((due.results ?? []).map((a) => a.user_id)).size, sent };
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(runPush(env));
  },
};
