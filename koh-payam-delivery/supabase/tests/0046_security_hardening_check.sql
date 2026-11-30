-- Run after 0046 (read-only): every query must return zero rows.
-- Re-run whenever a migration adds a table or function: a new table needs its own mfa_required
-- policy (copy the one in 0046), a new function inherits no anon grant (default privileges).

-- RLS tables without the 2FA restrictive policy
select c.relname as table_missing_mfa_policy
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
  and not exists (select 1 from pg_policies p
                  where p.schemaname = 'public' and p.tablename = c.relname
                    and p.permissive = 'RESTRICTIVE' and p.policyname like 'mfa_required%');

-- tables / functions anon can still reach
select c.relname as anon_table
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
  and has_table_privilege('anon', c.oid, 'select, insert, update, delete');

select p.oid::regprocedure as anon_function
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
  and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');

-- the purge is pg_cron's only
select 'purge_old_orders callable by authenticated' as problem
where has_function_privilege('authenticated', 'public.purge_old_orders()'::regprocedure, 'execute');
