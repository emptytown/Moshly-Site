// Days' data in the shared database (schema `days`). Only the hub calls this
// (functions/api/days/_store.js), with a token it signs for one user and one minute.
// Every query runs as `days_app`, which can reach nothing outside `days`.
//   { op: "sync", since, items, money } → { items, money, cursor, more }
//       saves the rows the device changed, then answers every row changed after `since`
//       (the cursor of its last sync; null: everything). The newest `updatedAt` of a row wins.
//       A deleted row stays, empty, with `deletedAt`, so another device cannot bring it back.
//   { op: "wipe", since }  → { ok }; since (ms): a finished peek or a deleted account
// Rows are what functions/api/days/_rows.js lets through: the hub checks them, this only stores.
const MAX_ROWS_A_CALL = 1000;
const MAX_ROWS_A_USER = 40_000;
const PAGE = 2000;

const reply = (status, body) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const ms = (date) => (date ? date.getTime() : null);
const at = (value) => (value == null ? null : new Date(value));
const day = (value) => (value == null ? null : value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10));

const item = (r) => ({
  id: r.id, kind: r.kind, title: r.title, date: day(r.day), start: r.start_time, endDate: day(r.end_day), end: r.end_time,
  type: r.day_type, priority: r.priority, doneAt: ms(r.done_at), projectId: r.project_id, showId: r.show_id,
  data: r.data, updatedAt: ms(r.updated_at), deletedAt: ms(r.deleted_at),
});
const amount = (r) => ({
  id: r.id, itemId: r.item_id, direction: r.direction, amount: Number(r.amount), currency: r.currency, label: r.label,
  client: r.client, projectId: r.project_id, date: day(r.day), dueOn: day(r.due_on), paidOn: day(r.paid_on),
  data: r.data, updatedAt: ms(r.updated_at), deletedAt: ms(r.deleted_at),
});

const operations = {
  async sync(sql, userId, { since, items = [], money = [] }) {
    if (!Array.isArray(items) || !Array.isArray(money) || items.length + money.length > MAX_ROWS_A_CALL) return reply(400, { error: "invalid_body" });
    const cursor = since == null ? 0n : BigInt(since);
    // One sync at a time for a user: numbers are then handed out in the order they are saved.
    await sql`select pg_advisory_xact_lock(hashtextextended(${"days:" + userId}, 0))`;
    if (items.length + money.length) {
      const [{ rows }] = await sql`select (select count(*) from days.items where user_id = ${userId})
        + (select count(*) from days.money where user_id = ${userId}) as rows`;
      if (Number(rows) + items.length + money.length > MAX_ROWS_A_USER) return reply(409, { error: "too_many" });
    }
    for (const r of items) {
      const gone = r.deletedAt != null;
      await sql`insert into days.items as t (user_id, id, kind, title, day, start_time, end_day, end_time, day_type, priority,
          done_at, project_id, show_id, data, updated_at, deleted_at)
        values (${userId}, ${r.id}, ${r.kind}, ${gone ? "" : r.title}, ${gone ? null : r.date}, ${gone ? null : r.start}, ${gone ? null : r.endDate},
          ${gone ? null : r.end}, ${gone ? null : r.type}, ${gone ? null : r.priority}, ${gone ? null : at(r.doneAt)}, ${gone ? null : r.projectId},
          ${gone ? null : r.showId}, ${sql.json(gone ? {} : r.data)}, ${at(r.updatedAt)}, ${at(r.deletedAt)})
        on conflict (user_id, id) do update set kind = excluded.kind, title = excluded.title, day = excluded.day,
          start_time = excluded.start_time, end_day = excluded.end_day, end_time = excluded.end_time, day_type = excluded.day_type,
          priority = excluded.priority, done_at = excluded.done_at, project_id = excluded.project_id, show_id = excluded.show_id,
          data = excluded.data, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at, seq = nextval('days.change_seq')
        where excluded.updated_at > t.updated_at`;
    }
    for (const r of money) {
      const gone = r.deletedAt != null;
      await sql`insert into days.money as t (user_id, id, item_id, direction, amount, currency, label, client, project_id, day,
          due_on, paid_on, data, updated_at, deleted_at)
        values (${userId}, ${r.id}, ${gone ? null : r.itemId}, ${r.direction}, ${gone ? 0 : r.amount}, ${r.currency}, ${gone ? "" : r.label},
          ${gone ? null : r.client}, ${gone ? null : r.projectId}, ${r.date}, ${gone ? null : r.dueOn}, ${gone ? null : r.paidOn},
          ${sql.json(gone ? {} : r.data)}, ${at(r.updatedAt)}, ${at(r.deletedAt)})
        on conflict (user_id, id) do update set item_id = excluded.item_id, direction = excluded.direction, amount = excluded.amount,
          currency = excluded.currency, label = excluded.label, client = excluded.client, project_id = excluded.project_id,
          day = excluded.day, due_on = excluded.due_on, paid_on = excluded.paid_on, data = excluded.data,
          updated_at = excluded.updated_at, deleted_at = excluded.deleted_at, seq = nextval('days.change_seq')
        where excluded.updated_at > t.updated_at`;
    }
    // Oldest changes first, a page at a time: the device asks again from `cursor` while `more` is true.
    const changedItems = await sql`select * from days.items where user_id = ${userId} and seq > ${cursor} order by seq limit ${PAGE}`;
    const changedMoney = await sql`select * from days.money where user_id = ${userId} and seq > ${cursor} order by seq limit ${PAGE}`;
    const more = changedItems.length === PAGE || changedMoney.length === PAGE;
    // With a full page, stop at the lowest of the two last numbers so nothing in between is skipped.
    const ends = [changedItems, changedMoney].filter((rows) => rows.length === PAGE).map((rows) => BigInt(rows.at(-1).seq));
    const all = [...changedItems, ...changedMoney].map((r) => BigInt(r.seq));
    const upTo = ends.length ? ends.reduce((a, b) => (a < b ? a : b)) : all.reduce((a, b) => (a > b ? a : b), cursor);
    return reply(200, {
      items: changedItems.filter((r) => BigInt(r.seq) <= upTo).map(item),
      money: changedMoney.filter((r) => BigInt(r.seq) <= upTo).map(amount),
      cursor: String(upTo),
      more,
    });
  },

  async wipe(sql, userId, { since }) {
    if (!Number.isFinite(since) || since <= 0) return reply(400, { error: "invalid_body" });
    await sql`delete from days.items where user_id = ${userId} and created_at >= ${new Date(since)}`;
    await sql`delete from days.money where user_id = ${userId} and created_at >= ${new Date(since)}`;
    return reply(200, { ok: true });
  },
};

export function createStore({ sql, verify }) {
  return async (request) => {
    if (request.method !== "POST") return reply(405, { error: "method_not_allowed" });
    const userId = await verify((request.headers.get("Authorization") ?? "").replace(/^Bearer /, ""));
    if (!userId) return reply(401, { error: "unauthorized" });
    const body = await request.json().catch(() => null);
    if (!body || !Object.hasOwn(operations, body.op)) return reply(400, { error: "invalid_body" });
    if (body.op === "sync" && body.since != null && !/^\d{1,18}$/.test(String(body.since))) return reply(400, { error: "invalid_body" });
    try {
      return await sql.begin(async (tx) => {
        await tx`set local role days_app`;
        return operations[body.op](tx, userId, body);
      });
    } catch (err) {
      console.error("days-store", body.op, err.message);
      return reply(500, { error: "server_error" });
    }
  };
}
