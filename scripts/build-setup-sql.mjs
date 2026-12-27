// Joins supabase/migrations into supabase/setup.sql, for pasting once into the
// SQL editor of a new Supabase project. Run after adding a migration.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'supabase');
const files = fs.readdirSync(path.join(dir, 'migrations')).filter((f) => f.endsWith('.sql')).sort();
const head = `-- Myzone cloud setup. Paste into the SQL editor of a NEW, EMPTY Supabase project
-- made only for Myzone, and run it once. Generated from supabase/migrations.
do $$
begin
  if to_regclass('public.goals') is not null then
    raise exception 'This project already has app tables. Use a new project just for Myzone; nothing was changed.';
  end if;
end;
$$;
`;
fs.writeFileSync(path.join(dir, 'setup.sql'), [head, ...files.map((f) => `-- ===== ${f} =====\n${fs.readFileSync(path.join(dir, 'migrations', f), 'utf8').trim()}\n`)].join('\n'));
console.log(`supabase/setup.sql: ${files.length} migrations`);
