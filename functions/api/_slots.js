// Slot rules for paid apps. The only place they live; the dashboard only shows them.
//
// 1. A paid app connected to a slot holds it until the end of the billing cycle.
//    Taken out before that, the app is locked and the slot stays taken until then.
//    Its data is kept.
// 2. The Peek slot: one paid app at a time, 24 hours, on any plan. When it ends (time
//    or removed) that app cannot be peeked again until the cycle ends, and what was
//    created during the peek is wiped. Connecting the app to a paid slot is always
//    allowed; done before the wipe, it keeps the data.
//
// Free apps have no rules. God accounts open everything.
import { APP_TIERS, normalizeAppSlug, paidAppSlots } from './_plans.js';
import { nextUsagePeriodStart } from './_subscription.js';

export const PEEK_MS = 24 * 60 * 60 * 1000;

// Cycles are calendar months (UTC), like the quotas, until payments exist.
export function cycleEnd(now = Date.now()) {
  return nextUsagePeriodStart(new Date(now)).getTime();
}

const isPaid = (slug) => APP_TIERS[slug] === 'paid';

export function parseAppList(json) {
  try {
    const list = JSON.parse(json || '[]');
    return Array.isArray(list) ? [...new Set(list.map(normalizeAppSlug))] : [];
  } catch {
    return [];
  }
}

// Paid apps that open, oldest first: after a downgrade the extra ones stay closed.
function openPaidApps(connected, slots, locks) {
  return connected.filter(isPaid).slice(0, Math.max(0, slots - locks.length));
}

/**
 * What a change of the connected list does. Returns either
 * { error, status } or { list, added, toLock }.
 */
export function planAppChange({ current, wanted, slots, locks, unlimited = false }) {
  const kept = current.filter((slug) => wanted.includes(slug));
  const added = wanted.filter((slug) => !current.includes(slug));
  const list = [...kept, ...added]; // keeps the order of connection
  if (unlimited) return { list, added, toLock: [] };

  const lock = locks.find((l) => added.includes(l.app));
  if (lock) {
    return {
      status: 423,
      error: {
        error: 'app_locked',
        app: lock.app,
        until: lock.until,
        message: 'You removed this app in this billing cycle. You can connect it again when the next one starts.',
      },
    };
  }

  // Extra apps after a downgrade were closed already: removing them locks nothing.
  const open = openPaidApps(current, slots, locks);
  const toLock = open.filter((slug) => !wanted.includes(slug));
  const used = list.filter(isPaid).length + locks.length + toLock.length;
  if (added.some(isPaid) && used > slots) {
    const plural = slots === 1 ? '' : 's';
    return {
      status: 403,
      error: {
        error: 'app_slots_exceeded',
        slots,
        message: slots === 0
          ? 'Your plan has no slots for paid apps. Upgrade your plan to connect them.'
          : locks.length + toLock.length > 0
            ? `Your plan has ${slots} slot${plural} for paid apps. The slot of an app you removed is free again in the next billing cycle.`
            : `Your plan has ${slots} slot${plural} for paid apps.`,
      },
    };
  }
  return { list, added, toLock };
}

export async function lockRemovedApps(env, userId, apps, now = Date.now()) {
  if (!apps.length) return;
  await env.MOSHLY_DB.batch(apps.map((app) => env.MOSHLY_DB
    .prepare(`INSERT INTO app_locks (user_id, app, locked_until, created_at) VALUES (?, ?, ?, ?)
              ON CONFLICT(user_id, app) DO UPDATE SET locked_until = excluded.locked_until, created_at = excluded.created_at`)
    .bind(userId, app, cycleEnd(now), now)));
}

/** Everything the hub needs to know about a user's paid apps right now. */
export async function getAppAccess(env, { userId, role, plan, connected }, now = Date.now()) {
  const db = env.MOSHLY_DB;
  await endExpiredPeeks(env, now, userId);
  const [lockRows, peekRows] = await Promise.all([
    db.prepare('SELECT app, locked_until AS until FROM app_locks WHERE user_id = ? AND locked_until > ?').bind(userId, now).all(),
    db.prepare('SELECT app, ends_at, ended_at FROM app_peeks WHERE user_id = ?').bind(userId).all(),
  ]);
  const locks = role === 'god' ? [] : lockRows.results ?? [];
  const peeks = peekRows.results ?? [];
  const active = peeks.find((p) => p.ended_at === null);
  return {
    cycleEndsAt: cycleEnd(now),
    open: role === 'god' ? connected.filter(isPaid) : openPaidApps(connected, paidAppSlots(plan, role), locks),
    locks,
    peek: active ? { app: active.app, endsAt: active.ends_at } : null,
    peeked: peeks
      .filter((p) => p.ended_at !== null && cycleEnd(p.ended_at) > now)
      .map((p) => ({ app: p.app, until: cycleEnd(p.ended_at) })),
  };
}

// --- Peek slot ---

/** Puts an app in the Peek slot. Returns { peek } or { error, message, status }. */
export async function startPeek(env, { userId, app, connected, access }, now = Date.now()) {
  const refuse = (status, error, message) => ({ status, error, message });
  if (!isPaid(app)) return refuse(400, 'not_a_paid_app', 'This app is free: connect it and use it as long as you like.');
  if (connected.includes(app)) return refuse(409, 'already_connected', 'This app is already connected.');
  if (access.peek) return refuse(409, 'peek_in_use', 'You are already trying an app. Take it out of the Peek slot first.');
  if (access.locks.some((l) => l.app === app)) {
    return refuse(423, 'app_locked', 'You removed this app in this billing cycle. You can use it again when the next one starts.');
  }
  if (access.peeked.some((p) => p.app === app)) {
    return refuse(423, 'already_peeked', 'You already tried this app in this billing cycle. Connect it to a paid slot to keep using it.');
  }

  const db = env.MOSHLY_DB;
  // A wipe still waiting from an earlier peek must not run during this one: this
  // peek takes it over, with the date from which data may be wiped.
  const pending = await db
    .prepare('SELECT MIN(data_since) AS since FROM app_peeks WHERE user_id = ? AND app = ? AND wiped_at IS NULL AND keep_data = 0')
    .bind(userId, app).first();
  const keepData = app === 'days' && pending?.since == null && await hasDaysData(env, userId) ? 1 : 0;
  const peek = { app, endsAt: now + PEEK_MS };
  try {
    await db.batch([
      db.prepare('UPDATE app_peeks SET keep_data = 1 WHERE user_id = ? AND app = ? AND wiped_at IS NULL').bind(userId, app),
      db.prepare('INSERT INTO app_peeks (id, user_id, app, started_at, ends_at, data_since, keep_data) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(crypto.randomUUID(), userId, app, now, peek.endsAt, pending?.since ?? now, keepData),
    ]);
  } catch (err) {
    // The unique index allows one active peek: another request got there first.
    if (/UNIQUE/i.test(String(err?.message))) return refuse(409, 'peek_in_use', 'You are already trying an app.');
    throw err;
  }
  return { peek };
}

export async function endPeek(env, userId, now = Date.now()) {
  await env.MOSHLY_DB.prepare('UPDATE app_peeks SET ended_at = ? WHERE user_id = ? AND ended_at IS NULL').bind(now, userId).run();
  await wipeDaysPeeks(env, now, userId);
}

/** The user connected these apps to a slot: end their peek and keep the data. */
export async function keepPeekData(env, userId, apps, now = Date.now()) {
  await env.MOSHLY_DB.batch(apps.map((app) => env.MOSHLY_DB
    .prepare('UPDATE app_peeks SET keep_data = 1, ended_at = COALESCE(ended_at, ?) WHERE user_id = ? AND app = ? AND wiped_at IS NULL')
    .bind(now, userId, app)));
}

/** Ends peeks whose 24 hours are over: one user's, or everybody's without userId. */
export async function endExpiredPeeks(env, now = Date.now(), userId = null) {
  const sql = 'UPDATE app_peeks SET ended_at = ends_at WHERE ended_at IS NULL AND ends_at <= ?';
  await (userId
    ? env.MOSHLY_DB.prepare(`${sql} AND user_id = ?`).bind(now, userId)
    : env.MOSHLY_DB.prepare(sql).bind(now)).run();
  await wipeDaysPeeks(env, now, userId);
}

// --- Wiping what a peek created ---
// Apps with their own database ask GET /api/internal/peek/wipes what to wipe and
// confirm it. Days keeps its data here, so the hub wipes it.

export async function pendingWipes(env, app, userId = null) {
  const { results } = await env.MOSHLY_DB
    .prepare(`SELECT id, user_id AS userId, data_since AS dataSince,
                (SELECT email FROM users WHERE users.id = app_peeks.user_id) AS email FROM app_peeks
              WHERE app = ?1 AND ended_at IS NOT NULL AND keep_data = 0 AND wiped_at IS NULL AND (?2 IS NULL OR user_id = ?2)
              ORDER BY ended_at LIMIT 100`)
    .bind(app, userId).all();
  return results ?? [];
}

export async function confirmWipe(env, app, id, now = Date.now()) {
  const res = await env.MOSHLY_DB
    .prepare('UPDATE app_peeks SET wiped_at = ? WHERE id = ? AND app = ? AND ended_at IS NOT NULL AND keep_data = 0 AND wiped_at IS NULL')
    .bind(now, id, app).run();
  return (res?.meta?.changes ?? 0) === 1;
}

async function hasDaysTable(env) {
  return !!await env.MOSHLY_DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'days_sync'").first();
}

async function hasDaysData(env, userId) {
  if (env.AUTH_KV && await env.AUTH_KV.get(`days:data:${userId}`)) return true;
  if (!await hasDaysTable(env)) return false;
  return !!await env.MOSHLY_DB.prepare('SELECT 1 AS found FROM days_sync WHERE user_id = ?').bind(userId).first();
}

async function wipeDaysPeeks(env, now, userId) {
  const wipes = await pendingWipes(env, 'days', userId);
  if (!wipes.length) return;
  const db = env.MOSHLY_DB;
  const daysTable = await hasDaysTable(env);
  for (const wipe of wipes) {
    if (daysTable) await db.prepare('DELETE FROM days_sync WHERE user_id = ?').bind(wipe.userId).run();
    await confirmWipe(env, 'days', wipe.id, now);
  }
}
