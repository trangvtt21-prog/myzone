-- Myzone cloud setup. Paste into the SQL editor of a NEW, EMPTY Supabase project
-- made only for Myzone, and run it once. Generated from supabase/migrations.
do $$
begin
  if to_regclass('public.goals') is not null then
    raise exception 'This project already has app tables. Use a new project just for Myzone; nothing was changed.';
  end if;
end;
$$;

-- ===== 20261214000001_sync_schema.sql =====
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

-- ===== 20261214000002_sync_functions.sql =====
-- Push / pull for the sync engine. SECURITY INVOKER (the default): every
-- statement runs as the signed-in user, so Row Level Security still applies.

create or replace function public.sync_tables()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['categories','goals','milestones','tasks','habits','habit_logs','events','external_events','notes','folders','documents']
$$;

-- Apply a batch of changes from one device.
-- Each change: { op_id, table, uuid, local_id, scope, position, data, created_at,
--   updated_at, deleted_at, deleted, version, base_server_version,
--   file_path, file_sha256, file_size (documents only) }
-- Result per change: { op_id, status: applied|duplicate|unchanged|conflict|error,
--   server_version, row (on conflict: the server's row), error }
create or replace function public.sync_push(p_device_id text, p_changes jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  c jsonb;
  t text;
  prev jsonb;
  cur jsonb;
  res jsonb;
  results jsonb := '[]'::jsonb;
  base bigint;
  sv bigint;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) > 500 then
    raise exception 'expected an array of at most 500 changes';
  end if;
  if p_device_id is null or length(p_device_id) not between 8 and 100 then
    raise exception 'invalid device id';
  end if;

  for c in select * from jsonb_array_elements(p_changes) loop
    begin
      t := c ->> 'table';
      if t is null or not (t = any (public.sync_tables())) then
        results := results || jsonb_build_object('op_id', c ->> 'op_id', 'status', 'error', 'error', 'unknown table');
        continue;
      end if;

      -- Idempotency: the same operation is never applied twice.
      select o.result into prev from public.sync_ops o where o.user_id = me and o.op_id = (c ->> 'op_id')::uuid;
      if prev is not null then
        results := results || (prev || jsonb_build_object('status', 'duplicate'));
        continue;
      end if;

      execute format('select to_jsonb(r) from public.%I r where r.user_id = $1 and r.uuid = $2 for update', t)
        into cur using me, (c ->> 'uuid')::uuid;
      base := nullif(c ->> 'base_server_version', '')::bigint;

      if cur is not null and (base is null or (cur ->> 'server_version')::bigint <> base) then
        -- Same content already there (e.g. default categories on two devices): nothing to do.
        if (cur -> 'data') is not distinct from (c -> 'data')
           and (cur ->> 'deleted')::boolean = coalesce((c ->> 'deleted')::boolean, false) then
          res := jsonb_build_object('op_id', c ->> 'op_id', 'status', 'unchanged', 'server_version', (cur ->> 'server_version')::bigint);
          insert into public.sync_ops (user_id, op_id, result) values (me, (c ->> 'op_id')::uuid, res);
          results := results || res;
        else
          -- Someone else changed it since this device last saw it.
          results := results || jsonb_build_object('op_id', c ->> 'op_id', 'status', 'conflict', 'row', cur - 'user_id');
        end if;
        continue;
      end if;

      execute format($f$
        insert into public.%I as r (user_id, uuid, local_id, scope, position, data, created_at, updated_at, deleted_at, deleted, version, device_id)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        on conflict (user_id, uuid) do update set
          local_id = excluded.local_id, scope = excluded.scope, position = excluded.position, data = excluded.data,
          created_at = excluded.created_at, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at,
          deleted = excluded.deleted, version = excluded.version, device_id = excluded.device_id
        returning r.server_version$f$, t)
        into sv
        using me, (c ->> 'uuid')::uuid, c ->> 'local_id', c ->> 'scope', coalesce((c ->> 'position')::integer, 0),
              case when coalesce((c ->> 'deleted')::boolean, false) then null else c -> 'data' end,
              nullif(c ->> 'created_at', '')::timestamptz, nullif(c ->> 'updated_at', '')::timestamptz, nullif(c ->> 'deleted_at', '')::timestamptz,
              coalesce((c ->> 'deleted')::boolean, false), coalesce((c ->> 'version')::bigint, 1), p_device_id;

      if t = 'documents' then
        update public.documents d set
          file_path = case when coalesce((c ->> 'deleted')::boolean, false) then d.file_path else c ->> 'file_path' end,
          file_sha256 = case when coalesce((c ->> 'deleted')::boolean, false) then d.file_sha256 else c ->> 'file_sha256' end,
          file_size = case when coalesce((c ->> 'deleted')::boolean, false) then d.file_size else nullif(c ->> 'file_size', '')::bigint end
        where d.user_id = me and d.uuid = (c ->> 'uuid')::uuid
        returning d.server_version into sv;
      end if;

      res := jsonb_build_object('op_id', c ->> 'op_id', 'status', 'applied', 'server_version', sv);
      insert into public.sync_ops (user_id, op_id, result) values (me, (c ->> 'op_id')::uuid, res);
      results := results || res;
    exception when others then
      results := results || jsonb_build_object('op_id', c ->> 'op_id', 'status', 'error', 'error', left(sqlerrm, 300));
    end;
  end loop;
  return results;
end;
$$;

-- Everything of the signed-in user changed after a cursor, oldest first.
create or replace function public.sync_pull(p_since bigint, p_limit integer default 500)
returns table (tbl text, sv bigint, item jsonb)
language plpgsql
stable
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  q text := '';
  t text;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  foreach t in array public.sync_tables() loop
    q := q || case when q = '' then '' else ' union all ' end
      || format('select %L::text as tbl, r.server_version as sv, to_jsonb(r) - ''user_id'' as item from public.%I r where r.user_id = $1 and r.server_version > $2', t, t);
  end loop;
  return query execute q || ' order by 2 limit $3' using me, coalesce(p_since, 0), least(greatest(coalesce(p_limit, 500), 1), 1000);
end;
$$;

-- Remove all of the signed-in user's synced rows (the "delete my cloud data"
-- part of disconnecting). Files in Storage are removed by the app separately.
create or replace function public.sync_delete_my_data()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  t text;
  n integer := 0;
  k integer;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  foreach t in array public.sync_tables() loop
    execute format('delete from public.%I where user_id = $1', t) using me;
    get diagnostics k = row_count;
    n := n + k;
  end loop;
  delete from public.sync_ops where user_id = me;
  delete from public.devices where user_id = me;
  return n;
end;
$$;

revoke execute on function public.sync_push(text, jsonb) from public, anon;
revoke execute on function public.sync_pull(bigint, integer) from public, anon;
revoke execute on function public.sync_delete_my_data() from public, anon;
grant execute on function public.sync_push(text, jsonb) to authenticated;
grant execute on function public.sync_pull(bigint, integer) to authenticated;
grant execute on function public.sync_delete_my_data() to authenticated;
grant execute on function public.sync_tables() to authenticated;

-- ===== 20261214000003_storage.sql =====
-- Private Storage for library files the user explicitly chose to sync.
-- The bucket is not public; objects live under "<user id>/..." and only that
-- user can read, add, replace or remove them.

insert into storage.buckets (id, name, public, file_size_limit)
values ('user-files', 'user-files', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

create policy "user-files: read own"
  on storage.objects for select to authenticated
  using (bucket_id = 'user-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "user-files: add own"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'user-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "user-files: update own"
  on storage.objects for update to authenticated
  using (bucket_id = 'user-files' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'user-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "user-files: delete own"
  on storage.objects for delete to authenticated
  using (bucket_id = 'user-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ===== 20261222000004_growth_tables.sql =====
-- Myzone 2.0: goal progress history, history of deleted items and
-- reflections. Adds three tables with the same columns, indexes, triggers and
-- owner-only Row Level Security as the existing ones. Nothing existing changes.
-- Safe to run twice.

select public.sync_create_entity_table(t)
from unnest(array['goal_progress', 'activity_log', 'reviews']) as t;

create or replace function public.sync_tables()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['categories','goals','milestones','tasks','habits','habit_logs','events','external_events','notes','folders','documents',
    'goal_progress','activity_log','reviews']
$$;

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['goal_progress','activity_log','reviews'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end;
$$;

-- ===== 20261227000001_countdowns.sql =====
-- Myzone: stand-alone countdowns. Same columns, indexes, triggers and owner-only
-- Row Level Security as every other synced table. Safe to run twice.

select public.sync_create_entity_table('countdowns');

create or replace function public.sync_tables()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['categories','goals','milestones','tasks','habits','habit_logs','events','external_events','notes','folders','documents',
    'goal_progress','activity_log','reviews','countdowns']
$$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'countdowns') then
    alter publication supabase_realtime add table public.countdowns;
  end if;
end;
$$;
