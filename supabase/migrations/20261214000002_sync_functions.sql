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
