-- Days in the shared database. Applied by hand to the Supabase project "moshly", before the
-- Edge Function `days-store` that uses it. Same pattern as the other tools: one schema, one
-- role that owns it and can reach nothing else, nothing for anon or authenticated.

do $$ begin
  if not exists (select from pg_roles where rolname = 'days_app') then create role days_app nologin; end if;
end $$;
grant days_app to postgres;

create schema if not exists days authorization days_app;
revoke all on schema days from public, anon, authenticated;

-- Every write takes the next number, so a device asks only for what changed since its last one.
create sequence if not exists days.change_seq;
alter sequence days.change_seq owner to days_app;

-- Events, tasks, deadlines and notes. Ids are made on the device (old ones look like
-- "task_1700000000000_abc", new ones are UUIDs). Dates and times are the user's local ones.
create table if not exists days.items (
  user_id text not null,
  id text not null check (length(id) between 1 and 64),
  kind text not null check (kind in ('event', 'task', 'deadline', 'note')),
  title text not null default '' check (length(title) <= 300),
  day date,
  start_time text check (start_time ~ '^\d\d:\d\d$'),
  end_day date,
  end_time text check (end_time ~ '^\d\d:\d\d$'),
  day_type text check (length(day_type) <= 24),
  priority smallint check (priority between 0 and 2),
  done_at timestamptz,
  project_id text,
  show_id uuid,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null,
  deleted_at timestamptz,
  seq bigint not null default nextval('days.change_seq'),
  primary key (user_id, id)
);
comment on column days.items.project_id is 'A Moshly project (hub D1 projects.id), or null';
comment on column days.items.show_id is 'The Moshly show (core.events.id) this was loaded from or saved to, or null';
comment on column days.items.data is 'What only some kinds have: description, checklists, alert, venue, deadline colour…';
comment on column days.items.updated_at is 'When the device changed it: the newest copy of a row wins';
create index if not exists items_changes_idx on days.items (user_id, seq);

-- Money in and out. `item_id` is the event it comes from, when there is one.
create table if not exists days.money (
  user_id text not null,
  id text not null check (length(id) between 1 and 64),
  item_id text,
  direction text not null check (direction in ('in', 'out')),
  amount numeric(12, 2) not null check (amount >= 0),
  currency char(3) not null default 'EUR',
  label text not null default '' check (length(label) <= 300),
  client text check (length(client) <= 200),
  project_id text,
  day date not null,
  due_on date,
  paid_on date,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null,
  deleted_at timestamptz,
  seq bigint not null default nextval('days.change_seq'),
  primary key (user_id, id)
);
create index if not exists money_changes_idx on days.money (user_id, seq);

alter table days.items owner to days_app;
alter table days.money owner to days_app;
alter table days.items enable row level security;
alter table days.money enable row level security;
revoke all on all tables in schema days from public, anon, authenticated;
revoke all on all sequences in schema days from public, anon, authenticated;
