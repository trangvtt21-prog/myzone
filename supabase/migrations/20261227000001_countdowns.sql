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
