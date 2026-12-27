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
