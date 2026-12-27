// GET → { shows: [{ id, title, projectId, date, time, location, status }] }, the next ones first.
// The shows a user saved to Moshly (schema `core`), for the hub (functions/api/_shows.js).
// Date and time are local to where the show is; `time` is "" when only the date is known.
// Fees are not sent. The transaction is read only: this function can change nothing.
const reply = (status, body) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export function createShows({ sql, verify }) {
  return async (request) => {
    if (request.method !== "GET") return reply(405, { error: "method_not_allowed" });
    const userId = await verify((request.headers.get("Authorization") ?? "").replace(/^Bearer /, ""));
    if (!userId) return reply(401, { error: "unauthorized" });
    try {
      const shows = await sql.begin("read only", (tx) => tx`
        select e.id, e.title, e.project_id as "projectId", e.status, coalesce(p.name, '') as location,
          to_char(e.starts_at at time zone e.timezone, 'YYYY-MM-DD') as date,
          case when e.has_time then to_char(e.starts_at at time zone e.timezone, 'HH24:MI') else '' end as time
        from core.events e left join core.places p on p.id = e.place_id and p.owner_id = e.owner_id and p.deleted_at is null
        where e.owner_id = ${userId} and e.type = 'show' and e.status in ('tentative', 'confirmed') and e.deleted_at is null
        order by e.starts_at < now() - interval '1 day', abs(extract(epoch from e.starts_at - now()))
        limit 200`);
      return reply(200, { shows: [...shows] });
    } catch (err) {
      console.error("shows not read", err.message);
      return reply(500, { error: "server_error" });
    }
  };
}
