-- The Shows page (/shows). Applied by hand to the Supabase project "moshly", before the
-- Edge Function `moshly-shows` that uses it.

-- A show's own picture: 128 px square, same rules as a project's. Null: the project's is used.
alter table core.events add column if not exists image text;
alter table core.events drop constraint if exists events_image_length;
alter table core.events add constraint events_image_length check (length(image) <= 42000);

-- Which tools hold details on a show. The details themselves stay in the tool.
-- When the show is deleted the rows stay until each tool has deleted its part and says so.
create table if not exists core.event_tools (
  event_id uuid not null references core.events (id) on delete cascade,
  tool text not null check (tool ~ '^[a-z0-9-]{1,32}$'),
  owner_id text not null,
  ref text not null check (length(ref) between 1 and 64),
  created_at timestamptz not null default now(),
  primary key (event_id, tool)
);
comment on column core.event_tools.ref is 'The id of the tool''s own show, budget, etc., to open it there';
create index if not exists event_tools_tool_idx on core.event_tools (tool);
alter table core.event_tools enable row level security;
revoke all on core.event_tools from anon, authenticated;
