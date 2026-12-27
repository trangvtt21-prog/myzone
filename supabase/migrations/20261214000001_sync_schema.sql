-- Myzone: private cloud sync schema (Phase 5).
--
-- One table per synced entity, mirroring the app's local tables (SQLite on
-- Windows, IndexedDB in the browser). Every row belongs to exactly one
-- authenticated user; Row Level Security limits select, insert, update and
-- delete to auth.uid() = user_id on every table.
--
-- Row identity: (user_id, uuid). UUIDs are stable across devices (legacy ids
-- get deterministic UUIDs), so the same item never becomes two rows.
-- server_version comes from one sequence for all tables: it is the pull cursor.

create sequence if not exists public.sync_server_version_seq as bigint;

-- Shared trigger: stamp server_version / server_updated_at, keep owner fixed.
create or replace function public.sync_stamp_row()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
    raise exception 'user_id cannot change';
  end if;
  if tg_op = 'UPDATE' and new.uuid is distinct from old.uuid then
    raise exception 'uuid cannot change';
  end if;
  new.server_version := nextval('public.sync_server_version_seq');
  new.server_updated_at := now();
  return new;
end;
$$;

-- Creates one synced entity table with identical columns, indexes, trigger and RLS.
create or replace function public.sync_create_entity_table(t text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  execute format($f$
    create table if not exists public.%1$I (
      user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
      uuid uuid not null,
      local_id text not null check (length(local_id) between 1 and 200),
      -- kind (categories/folders), goal id (milestones) or habit id (habit_logs)
      scope text check (scope is null or length(scope) <= 200),
      position integer not null default 0,
      data jsonb check (data is null or jsonb_typeof(data) = 'object'),
      created_at timestamptz,
      updated_at timestamptz,
      deleted_at timestamptz,
      -- tombstone: the item was removed for good on some device
      deleted boolean not null default false,
      -- the client's row version when it pushed this row
      version bigint not null default 1,
      device_id text check (device_id is null or length(device_id) <= 100),
      server_version bigint not null default 0,
      server_updated_at timestamptz not null default now(),
      primary key (user_id, uuid),
      check (deleted or data is not null),
      check (pg_column_size(data) <= 2000000)
    )$f$, t);
  execute format('create index if not exists %1$I on public.%2$I (user_id, server_version)', t || '_user_server_version', t);
  execute format('drop trigger if exists sync_stamp on public.%1$I', t);
  execute format('create trigger sync_stamp before insert or update on public.%1$I for each row execute function public.sync_stamp_row()', t);
  execute format('alter table public.%1$I enable row level security', t);
  execute format('alter table public.%1$I force row level security', t);
  execute format('revoke all on public.%1$I from anon', t);
  execute format('grant select, insert, update, delete on public.%1$I to authenticated', t);
  execute format('drop policy if exists "own rows: select" on public.%1$I', t);
  execute format('drop policy if exists "own rows: insert" on public.%1$I', t);
  execute format('drop policy if exists "own rows: update" on public.%1$I', t);
  execute format('drop policy if exists "own rows: delete" on public.%1$I', t);
  execute format('create policy "own rows: select" on public.%1$I for select to authenticated using ((select auth.uid()) = user_id)', t);
  execute format('create policy "own rows: insert" on public.%1$I for insert to authenticated with check ((select auth.uid()) = user_id)', t);
  execute format('create policy "own rows: update" on public.%1$I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
  execute format('create policy "own rows: delete" on public.%1$I for delete to authenticated using ((select auth.uid()) = user_id)', t);
end;
$$;

select public.sync_create_entity_table(t)
from unnest(array[
  'categories', 'goals', 'milestones', 'tasks', 'habits', 'habit_logs',
  'events', 'external_events', 'notes', 'folders', 'documents'
]) as t;

-- Library files that the user explicitly chose to upload (Storage object paths).
alter table public.documents add column if not exists file_path text check (file_path is null or length(file_path) <= 500);
alter table public.documents add column if not exists file_sha256 text check (file_sha256 is null or file_sha256 ~ '^[0-9a-f]{64}$');
alter table public.documents add column if not exists file_size bigint check (file_size is null or file_size >= 0);

-- External calendar events stay unique per provider id for each user.
create unique index if not exists external_events_provider_id
  on public.external_events (user_id, (data ->> 'source_provider'), (data ->> 'external_event_id'))
  where not deleted;

-- Devices of the account and their sync status.
create table if not exists public.devices (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  device_id text not null check (length(device_id) between 8 and 100),
  name text check (name is null or length(name) <= 100),
  platform text check (platform is null or length(platform) <= 40),
  app_version text check (app_version is null or length(app_version) <= 40),
  last_sync_at timestamptz,
  last_pull_cursor bigint,
  last_error text check (last_error is null or length(last_error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, device_id)
);
alter table public.devices enable row level security;
alter table public.devices force row level security;
revoke all on public.devices from anon;
grant select, insert, update, delete on public.devices to authenticated;
create policy "own devices: select" on public.devices for select to authenticated using ((select auth.uid()) = user_id);
create policy "own devices: insert" on public.devices for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own devices: update" on public.devices for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own devices: delete" on public.devices for delete to authenticated using ((select auth.uid()) = user_id);

-- Applied push operations, so a retried push never applies twice (idempotency).
create table if not exists public.sync_ops (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  op_id uuid not null,
  result jsonb not null,
  applied_at timestamptz not null default now(),
  primary key (user_id, op_id)
);
alter table public.sync_ops enable row level security;
alter table public.sync_ops force row level security;
revoke all on public.sync_ops from anon;
grant select, insert, delete on public.sync_ops to authenticated;
create policy "own ops: select" on public.sync_ops for select to authenticated using ((select auth.uid()) = user_id);
create policy "own ops: insert" on public.sync_ops for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own ops: delete" on public.sync_ops for delete to authenticated using ((select auth.uid()) = user_id);

grant usage on sequence public.sync_server_version_seq to authenticated;
revoke all on sequence public.sync_server_version_seq from anon;

-- The helpers are for migrations only.
revoke execute on function public.sync_create_entity_table(text) from public, anon, authenticated;
revoke execute on function public.sync_stamp_row() from public, anon;

-- Realtime: devices get a nudge when another device changed something.
-- Realtime applies the same RLS, so a user only hears about their own rows.
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['categories','goals','milestones','tasks','habits','habit_logs','events','external_events','notes','folders','documents'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end;
$$;
