// Static checks of the database: every table in public has RLS on (and forced),
// every personal table has select/insert/update/delete policies on auth.uid(),
// and the Storage bucket is private. Uses psql against the local stack.
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { env } from './helpers';

const DB_URL = process.env.SUPABASE_TEST_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const sql = (q: string) => execFileSync('psql', [DB_URL, '-At', '-F', '|', '-c', q], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
let psqlOk = false;
try { sql('select 1'); psqlOk = true; } catch { /* no local db */ }

describe.skipIf(!env || !psqlOk)('database security policies', () => {
  it('every public table has RLS enabled and forced', () => {
    const rows = sql("select c.relname, c.relrowsecurity, c.relforcerowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'");
    expect(rows.length).toBeGreaterThanOrEqual(13);
    for (const r of rows) expect(r, r).toMatch(/\|t\|t$/);
  });

  it('every personal table restricts all four commands to auth.uid() = user_id', () => {
    const tables = sql("select tablename from pg_tables where schemaname = 'public'");
    for (const t of tables) {
      const pol = sql(`select cmd, coalesce(qual, ''), coalesce(with_check, ''), array_to_string(roles, ',') from pg_policies where schemaname = 'public' and tablename = '${t}'`);
      const cmds = new Set(pol.map((p) => p.split('|')[0]));
      expect([...cmds].sort(), t).toEqual(t === 'sync_ops' ? ['DELETE', 'INSERT', 'SELECT'] : ['DELETE', 'INSERT', 'SELECT', 'UPDATE']);
      for (const p of pol) {
        const [cmd, qual, check, roles] = p.split('|');
        expect(roles, `${t} ${cmd}`).toBe('authenticated');
        for (const expr of [qual, check].filter(Boolean)) expect(expr.replace(/\s+/g, ' '), `${t} ${cmd}`).toMatch(/auth\.uid\(\).*= user_id/);
      }
    }
  });

  it('anon has no table privileges in public', () => {
    const grants = sql("select table_name, privilege_type from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public'");
    expect(grants).toEqual([]);
  });

  it('the files bucket is private with owner-folder policies', () => {
    expect(sql("select public from storage.buckets where id = 'user-files'")).toEqual(['f']);
    const pol = sql("select cmd from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'user-files:%' order by cmd");
    expect(pol).toEqual(['DELETE', 'INSERT', 'SELECT', 'UPDATE']);
    const quals = sql("select coalesce(qual, with_check) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'user-files:%'");
    for (const q of quals) expect(q).toMatch(/foldername\(name\)\)\[1\] = \(.*auth\.uid\(\)/);
  });

  it('sync functions run as the caller (RLS applies), not as owner', () => {
    const rows = sql("select proname, prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'sync_%'");
    for (const r of rows) expect(r, r).toMatch(/\|f$/);
  });
});
