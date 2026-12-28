// The shows kept in Moshly (schema `core`), for the hub only (functions/api/_shows.js).
//   GET                 → { shows: [{ id, title, projectId, date, time, location, status }] }, the next ones first
//   GET ?view=manage    → the same, each with its `image` and `tools: [{ tool, ref }]`
//   GET ?deleted=<tool> → { deleted: [{ id, ref, userId }] }: details the tool still has to delete, for every user
//   PUT { create, tool, show } → saves a show; `show.image` only when it changes ("" removes it)
//   PATCH { id, tool, ref }    → the tool holds details on this show, or no longer does (ref: null)
//   DELETE { ids }             → deletes these shows; the tools read ?deleted and delete their details
// Date and time are local to where the show is; `time` is "" when only the date is known.
// Fees are not sent. The hub checks what it sends (cleanShow) and that the project is the user's.
const reply = (status, body) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const notFound = () => reply(404, { error: "not_found" });
const TIMEZONE = "Europe/Lisbon";
/** The subject of the hub's token when it asks on behalf of a tool's server, not of a user. */
const HUB = "moshly:hub";

export function createShows({ sql, verify }) {
  const list = (userId, manage) => sql.begin("read only", (tx) => tx`
    select e.id, e.title, e.project_id as "projectId", e.status, coalesce(p.name, '') as location,
      to_char(e.starts_at at time zone e.timezone, 'YYYY-MM-DD') as date,
      case when e.has_time then to_char(e.starts_at at time zone e.timezone, 'HH24:MI') else '' end as time
      ${manage ? tx`, coalesce(e.image, '') as image, coalesce((
        select json_agg(json_build_object('tool', t.tool, 'ref', t.ref) order by t.created_at)
        from core.event_tools t where t.event_id = e.id), '[]') as tools` : tx``}
    from core.events e left join core.places p on p.id = e.place_id and p.owner_id = e.owner_id and p.deleted_at is null
    where e.owner_id = ${userId} and e.type = 'show' and e.status in ('tentative', 'confirmed') and e.deleted_at is null
    order by e.starts_at < now() - interval '1 day', abs(extract(epoch from e.starts_at - now()))
    limit ${manage ? 500 : 200}`);

  const save = (userId, { create, tool, show }) => sql.begin(async (tx) => {
    let placeId = null;
    if (show.location) {
      const [place] = await tx`select id from core.places where owner_id = ${userId} and project_id = ${show.projectId}
        and lower(name) = lower(${show.location}) and deleted_at is null order by created_at limit 1`;
      placeId = (place ?? (await tx`insert into core.places (project_id, owner_id, name)
        values (${show.projectId}, ${userId}, ${show.location}) returning id`)[0]).id;
    }
    const startsAt = `${show.date} ${show.time || "00:00"}`;
    // A repeated "create" with the same id (a retry) changes nothing.
    const [saved] = create
      ? await tx`insert into core.events as e (id, project_id, owner_id, title, type, status, starts_at, has_time, timezone, place_id, created_by_tool, image)
          values (${show.id}, ${show.projectId}, ${userId}, ${show.title}, 'show', ${show.status},
            ${startsAt}::text::timestamp at time zone ${TIMEZONE}, ${!!show.time}, ${TIMEZONE}, ${placeId}, ${tool}, ${show.image || null})
          on conflict (id) do update set id = excluded.id where e.owner_id = excluded.owner_id and e.deleted_at is null
          returning id`
      : await tx`update core.events set project_id = ${show.projectId}, title = ${show.title}, status = ${show.status},
            starts_at = ${startsAt}::text::timestamp at time zone timezone, has_time = ${!!show.time}, place_id = ${placeId}
            ${show.image === undefined ? tx`` : tx`, image = ${show.image || null}`}
          where id = ${show.id} and owner_id = ${userId} and type = 'show' and deleted_at is null returning id`;
    if (!saved) throw new NotFound(); // undoes the place
    return reply(200, { id: saved.id });
  });

  async function mark(userId, { id, tool, ref }) {
    if (ref === null) {
      await sql`delete from core.event_tools where event_id = ${id} and tool = ${tool} and owner_id = ${userId}`;
      return reply(200, { id });
    }
    const [row] = await sql`insert into core.event_tools (event_id, tool, owner_id, ref)
      select id, ${tool}, owner_id, ${ref} from core.events
      where id = ${id} and owner_id = ${userId} and type = 'show' and deleted_at is null
      on conflict (event_id, tool) do update set ref = excluded.ref returning event_id`;
    return row ? reply(200, { id }) : notFound();
  }

  const remove = (userId, { ids }) => sql.begin(async (tx) => {
    const rows = await tx`update core.events set deleted_at = now(), image = null
      where id = any(${ids}::uuid[]) and owner_id = ${userId} and type = 'show' and deleted_at is null returning id`;
    if (!rows.length) return notFound();
    const deleted = rows.map((row) => row.id);
    await tx`update core.money set deleted_at = now() where event_id = any(${deleted}::uuid[]) and owner_id = ${userId} and deleted_at is null`;
    return reply(200, { deleted });
  });

  const toDelete = (tool) => sql`select t.event_id as id, t.ref, t.owner_id as "userId"
    from core.event_tools t join core.events e on e.id = t.event_id
    where t.tool = ${tool} and e.deleted_at is not null order by e.deleted_at limit 100`;

  return async (request) => {
    const userId = await verify((request.headers.get("Authorization") ?? "").replace(/^Bearer /, ""));
    if (!userId) return reply(401, { error: "unauthorized" });
    try {
      if (request.method === "GET") {
        const query = new URL(request.url).searchParams;
        const tool = query.get("deleted");
        if (tool) return userId === HUB ? reply(200, { deleted: [...await toDelete(tool)] }) : reply(403, { error: "forbidden" });
        return reply(200, { shows: [...await list(userId, query.get("view") === "manage")] });
      }
      const action = { PUT: save, PATCH: mark, DELETE: remove }[request.method];
      if (!action) return reply(405, { error: "method_not_allowed" });
      return await action(userId, await request.json());
    } catch (err) {
      if (err instanceof NotFound) return notFound();
      console.error("shows failed", request.method, err.message);
      return reply(500, { error: "server_error" });
    }
  };
}

class NotFound extends Error {}
