-- Security hardening before the code moves to the company's own infra (audit of 30 Nov 2026).
--
-- 1. 2FA in the database, not only in the apps. Both apps send every account through a TOTP check
--    before letting it in, but the policies only asked "is this an active team member", so a stolen
--    password alone could read and write island data straight through the API. Now:
--      - a RESTRICTIVE policy on every RLS table says an authenticated caller must be at aal2;
--        the one exception is reading your OWN profile row, which both apps do before the 2FA step;
--      - is_team_member / is_manager / is_lead (the gates inside security-definer RPCs, which skip
--        RLS) also require aal2.
--    Service-role callers (edge functions, the AO bot) and pg_cron are not affected: they bypass RLS
--    and auth.uid() is null for them.
-- 2. profiles: readable only by active staff (and your own row), not by any signed-in account.
-- 3. anon (the public key in the web bundle) loses its default table, sequence and function grants.
--    No anon policy exists, so RLS already blocked the tables; this closes the functions, e.g.
--    purge_old_orders(), which anyone could call over /rest/v1/rpc. Functions keep the grants that
--    authenticated / service_role / supabase_auth_admin had (including those they had only through
--    PUBLIC), so nothing the apps call changes.
-- 4. Customer LINE registration: line_user_id may now be null, for a first-time registration that
--    waits for a manager (register-line-contact stores it as pending).
-- 5. Claim photo uploads: every upload URL handed to a customer is recorded (claim_upload_grants),
--    so photo-upload-url can cap them per order and submit-claim accepts only keys it handed out.
--    Grants never used by a claim are queued for deletion from R2 by the nightly purge.

-- ---- 1. 2FA -------------------------------------------------------------------------------------

create or replace function public.is_team_member() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.profiles where id = auth.uid() and is_active
                 and store_code = '76' and role::text not in ('sale', 'floor', 'driver', 'area', 'branch'))
$$;

create or replace function public.is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.profiles
                 where id = auth.uid() and is_active and role::text in ('manager', 'admin'))
$$;

create or replace function public.is_lead() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.profiles
                 where id = auth.uid() and is_active and role::text in ('manager', 'admin', 'online'))
$$;

-- Any active staff account past 2FA (definer: reading profiles from a profiles policy must not
-- recurse into that policy).
create or replace function public.is_active_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.profiles where id = auth.uid() and is_active)
$$;

do $$
declare t record;
begin
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity and c.relname <> 'profiles'
  loop
    execute format('drop policy if exists mfa_required on public.%I', t.relname);
    execute format(
      'create policy mfa_required on public.%I as restrictive for all to authenticated '
      'using (coalesce(auth.jwt() ->> ''aal'', '''') = ''aal2'') '
      'with check (coalesce(auth.jwt() ->> ''aal'', '''') = ''aal2'')', t.relname);
  end loop;
end $$;

-- profiles: own row readable before 2FA (both apps load role / must_change_password first);
-- every write needs aal2.
drop policy if exists mfa_required_select on public.profiles;
drop policy if exists mfa_required_insert on public.profiles;
drop policy if exists mfa_required_update on public.profiles;
drop policy if exists mfa_required_delete on public.profiles;
create policy mfa_required_select on public.profiles as restrictive for select to authenticated
  using (id = auth.uid() or coalesce(auth.jwt() ->> 'aal', '') = 'aal2');
create policy mfa_required_insert on public.profiles as restrictive for insert to authenticated
  with check (coalesce(auth.jwt() ->> 'aal', '') = 'aal2');
create policy mfa_required_update on public.profiles as restrictive for update to authenticated
  using (coalesce(auth.jwt() ->> 'aal', '') = 'aal2') with check (coalesce(auth.jwt() ->> 'aal', '') = 'aal2');
create policy mfa_required_delete on public.profiles as restrictive for delete to authenticated
  using (coalesce(auth.jwt() ->> 'aal', '') = 'aal2');

-- ---- 2. profiles readable by staff only -----------------------------------------------------------

drop policy if exists team_read_profiles on public.profiles;
create policy team_read_profiles on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_active_staff());

-- ---- 4. first-time LINE registrations wait for a manager ------------------------------------------

alter table public.line_contacts alter column line_user_id drop not null;

-- ---- 5. claim upload grants ----------------------------------------------------------------------

create table if not exists public.claim_upload_grants (
  r2_key text primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists claim_upload_grants_order on public.claim_upload_grants (order_id, created_at);
alter table public.claim_upload_grants enable row level security;
-- no policies: only the edge functions (service role) touch it
drop policy if exists mfa_required on public.claim_upload_grants;
create policy mfa_required on public.claim_upload_grants as restrictive for all to authenticated
  using (coalesce(auth.jwt() ->> 'aal', '') = 'aal2') with check (coalesce(auth.jwt() ->> 'aal', '') = 'aal2');

-- The nightly purge (pg_cron 03:00, before r2-cleanup at 03:10) also drops upload grants older than a
-- day; a granted key that no claim used is queued for deletion from R2.
create or replace function public.purge_old_orders() returns void
language plpgsql security definer set search_path = public as $$
declare cutoff date := current_date - 30;
begin
  insert into r2_delete_queue (r2_key)
  select g.r2_key from claim_upload_grants g
  where g.created_at < now() - interval '1 day'
    and not exists (select 1 from claim_photos p where p.r2_key = g.r2_key);
  delete from claim_upload_grants where created_at < now() - interval '1 day';

  delete from orders where ship_date < cutoff;
  delete from audit_logs where created_at < now() - interval '30 days';
end $$;

-- ---- 3. anon loses its default grants ------------------------------------------------------------

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig,
           has_function_privilege('authenticated', p.oid, 'execute') as auth_ok,
           has_function_privilege('service_role', p.oid, 'execute') as svc_ok,
           has_function_privilege('supabase_auth_admin', p.oid, 'execute') as gotrue_ok
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    if f.auth_ok then execute format('grant execute on function %s to authenticated', f.sig); end if;
    if f.svc_ok then execute format('grant execute on function %s to service_role', f.sig); end if;
    if f.gotrue_ok then execute format('grant execute on function %s to supabase_auth_admin', f.sig); end if;
    execute format('revoke execute on function %s from public, anon', f.sig);
  end loop;
end $$;

-- the purge is pg_cron's job only
revoke execute on function public.purge_old_orders() from authenticated;

alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke execute on functions from public, anon;
