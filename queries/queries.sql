-- Every SQL query causross runs on a database connected with Supabase OAuth.
-- They go through Supabase's read-only query endpoint. None of them reads rows
-- from your own tables; the last one reads the Supabase CLI's migration
-- list, the rest read Postgres catalogs. <table> and <role> come from the failing request and
-- are used only if they are plain identifiers (letters, digits, underscore).

-- 1. The policies of the table a failing request touched.
select policyname, cmd, roles, permissive, qual, with_check from pg_policies where schemaname = 'public' and tablename = '<table>' order by policyname;

-- 2. The column names of that table.
select column_name from information_schema.columns where table_schema = 'public' and table_name = '<table>' order by ordinal_position;

-- 3. The table names in the public schema.
select table_name from information_schema.tables where table_schema = 'public' order by table_name;

-- 4. One role's privileges on that table.
select privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name = '<table>' and grantee = '<role>';

-- 5. The security check: which public tables can be reached without signing in.
with t as (
  select c.oid, c.relname as name, c.relrowsecurity as rls, greatest(c.reltuples, 0)::bigint as rows,
    has_table_privilege('anon', c.oid, 'SELECT') as anon_read,
    has_table_privilege('anon', c.oid, 'INSERT') or has_table_privilege('anon', c.oid, 'UPDATE') or has_table_privilege('anon', c.oid, 'DELETE') as anon_write,
    has_table_privilege('authenticated', c.oid, 'SELECT') as auth_read
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p')
)
select t.name, t.rls, t.rows, t.anon_read, t.anon_write, t.auth_read,
  exists (
    select 1 from pg_policies p
    where p.schemaname = 'public' and p.tablename = t.name and p.cmd in ('SELECT', 'ALL')
      and p.roles && array['anon', 'public']::name[] and p.qual = 'true'
  ) as open_read
from t order by t.name;

-- 6. For a table whose reads came back empty: Postgres' own row estimate, whether RLS is on, and its policies.
select (select c.reltuples::bigint from pg_class c where c.oid = (select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = '<table>')) as rows,
  (select c.relrowsecurity from pg_class c where c.oid = (select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = '<table>')) as rls,
  has_table_privilege('<role>', (select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = '<table>'), 'SELECT') as can_select,
  coalesce((select json_agg(json_build_object('name', policyname, 'cmd', cmd, 'roles', roles, 'qual', qual) order by policyname) from pg_policies where schemaname = 'public' and tablename = '<table>'), '[]'::json) as policies;

-- 7. The structure snapshot, at most every 3 hours per project. Of each function only an md5 of its body.
select json_build_object(
  'policies', coalesce((select json_agg(json_build_object('table', tablename, 'name', policyname, 'cmd', cmd, 'roles', roles, 'permissive', permissive, 'qual', qual, 'with_check', with_check) order by tablename, policyname) from pg_policies where schemaname = 'public'), '[]'::json),
  'columns', coalesce((select json_agg(json_build_object('table', table_name, 'column', column_name, 'type', data_type) order by table_name, ordinal_position) from information_schema.columns where table_schema = 'public'), '[]'::json),
  'functions', coalesce((select json_agg(json_build_object('name', p.proname, 'args', pg_get_function_identity_arguments(p.oid), 'hash', md5(p.prosrc)) order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'), '[]'::json),
  'tables', coalesce((select json_agg(json_build_object('table', c.relname, 'rls', c.relrowsecurity, 'grants', json_build_object(
      'anon', array_remove(array[case when has_table_privilege('anon', c.oid, 'SELECT') then 'SELECT' end, case when has_table_privilege('anon', c.oid, 'INSERT') then 'INSERT' end, case when has_table_privilege('anon', c.oid, 'UPDATE') then 'UPDATE' end, case when has_table_privilege('anon', c.oid, 'DELETE') then 'DELETE' end], null),
      'authenticated', array_remove(array[case when has_table_privilege('authenticated', c.oid, 'SELECT') then 'SELECT' end, case when has_table_privilege('authenticated', c.oid, 'INSERT') then 'INSERT' end, case when has_table_privilege('authenticated', c.oid, 'UPDATE') then 'UPDATE' end, case when has_table_privilege('authenticated', c.oid, 'DELETE') then 'DELETE' end], null)
    )) order by c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p')), '[]'::json)
) as snapshot;

-- 8. Does the Supabase CLI migrations table exist?
select to_regclass('supabase_migrations.schema_migrations') is not null as present, exists (select 1 from information_schema.columns where table_schema = 'supabase_migrations' and table_name = 'schema_migrations' and column_name = 'name') as with_name;

-- 9. Which migration brought a change. Searches the migration texts inside your database; returns only version and name.
select version, name from supabase_migrations.schema_migrations where exists (select 1 from unnest(statements) s where lower(s) like '%<keyword>%' and lower(s) like '%<policy, column or table name>%') order by version desc limit 1;
