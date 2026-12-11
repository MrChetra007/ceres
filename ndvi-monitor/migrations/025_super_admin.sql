-- ============================================================================
-- 025_super_admin.sql
-- Adds the `super_admin` role, an admin audit log, and the SECURITY DEFINER
-- RPCs that back the /admin dashboard.
--
-- Security model: every admin RPC re-checks public.is_super_admin(). No broad
-- RLS policies are added — admin data is read/written only through these
-- guarded functions, and the browser never receives a service-role key.
--
-- Apply AFTER 012 (subscription columns), 014 (payment_transactions) and 019
-- (role column); 023 is recommended (billing guard). Safe to re-run: additive
-- + create-or-replace.
--
-- Bootstrap the first admin by hand once this migration is applied:
--   update public.profiles set role = 'super_admin' where id = '<user-uuid>';
-- ============================================================================

begin;

create extension if not exists pg_net;

-- ---------------------------------------------------------------------------
-- 1. profiles: email column + extended role constraint
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists email text;

-- Backfill from auth.users when run with sufficient privileges (SQL editor /
-- postgres). Silently skipped otherwise; run manually if needed.
do $$
begin
  update public.profiles p
  set email = u.email
  from auth.users u
  where u.id = p.id
    and (p.email is null or p.email is distinct from u.email);
exception
  when insufficient_privilege then
    raise notice 'Could not backfill profiles.email (no auth.users access); run manually.';
end $$;

-- Keep new signups' email in sync.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end $$;

-- Drop any existing role check constraint (name may vary), then re-add with
-- the new super_admin value.
do $$
declare
  c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace n on n.oid = rel.relnamespace
    where n.nspname = 'public'
      and rel.relname = 'profiles'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%role%'
  loop
    execute format('alter table public.profiles drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('farmer', 'extension_viewer', 'super_admin'));

create index if not exists profiles_role_idx on public.profiles (role);

-- ---------------------------------------------------------------------------
-- 2. Role guard: allow SECURITY DEFINER RPCs (owner) to change role while
--    direct authenticated/anon updates stay blocked.
--    019 used auth.role(), which is still 'authenticated' inside a definer
--    function; current_user is the function owner (postgres), so this passes
--    for admin RPCs and blocks direct client updates — same approach as 023.
-- ---------------------------------------------------------------------------
create or replace function public.protect_profile_role()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated')
     and (
       new.role is distinct from old.role
       or new.email is distinct from old.email
     ) then
    raise exception 'role and email cannot be changed by the user';
  end if;
  return new;
end $$;

drop trigger if exists profiles_protect_role on public.profiles;
create trigger profiles_protect_role
  before update on public.profiles
  for each row execute function public.protect_profile_role();

-- ---------------------------------------------------------------------------
-- 3. Admin helpers + audit log
-- ---------------------------------------------------------------------------
create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'super_admin'
  );
$$;

revoke all on function public.is_super_admin() from public, anon, authenticated;

create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid references public.profiles(id) on delete set null,
  admin_email text,
  action text not null,
  target_type text,
  target_id uuid,
  details jsonb,
  created_at timestamptz not null default now()
);

create index if not exists admin_audit_log_created_idx
  on public.admin_audit_log (created_at desc);

alter table public.admin_audit_log enable row level security;
revoke all on public.admin_audit_log from public, anon, authenticated;

create or replace function public.admin_log(
  p_action text,
  p_target_type text,
  p_target_id uuid,
  p_details jsonb default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
begin
  select email into v_email from public.profiles where id = auth.uid();
  insert into public.admin_audit_log
    (admin_id, admin_email, action, target_type, target_id, details)
  values
    (auth.uid(), v_email, p_action, p_target_type, p_target_id, p_details);
end $$;

revoke all on function public.admin_log(text, text, uuid, jsonb)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Read RPCs
-- ---------------------------------------------------------------------------
create or replace function public.admin_stats()
returns table (
  total_users bigint,
  total_fields bigint,
  paid_users bigint,
  alerts_24h bigint,
  super_admins bigint
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_super_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select
    (select count(*) from public.profiles),
    (select count(*) from public.fields),
    (select count(*) from public.profiles where subscription_tier <> 'free'),
    (select count(*) from public.alerts_log where sent_at > now() - interval '24 hours'),
    (select count(*) from public.profiles where role = 'super_admin');
end $$;

create or replace function public.admin_list_users(
  p_search text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid,
  email text,
  full_name text,
  co_op_name text,
  role text,
  subscription_tier text,
  subscription_status text,
  subscription_source text,
  subscription_renews_at timestamptz,
  max_aois integer,
  max_hectares numeric,
  consult_ai_enabled boolean,
  telegram_linked boolean,
  field_count bigint,
  created_at timestamptz,
  total_count bigint
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_super_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select
    p.id, p.email, p.full_name, p.co_op_name, p.role,
    p.subscription_tier, p.subscription_status, p.subscription_source, p.subscription_renews_at,
    p.max_aois, p.max_hectares, p.consult_ai_enabled,
    (p.telegram_chat_id is not null) as telegram_linked,
    (select count(*) from public.fields f where f.owner_id = p.id) as field_count,
    p.created_at,
    count(*) over () as total_count
  from public.profiles p
  where p_search is null
     or p_search = ''
     or p.email ilike '%' || p_search || '%'
     or p.full_name ilike '%' || p_search || '%'
     or p.co_op_name ilike '%' || p_search || '%'
  order by p.created_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 500)
  offset greatest(coalesce(p_offset, 0), 0);
end $$;

create or replace function public.admin_list_fields(
  p_search text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid,
  name text,
  owner_id uuid,
  owner_email text,
  owner_name text,
  co_op_name text,
  crop_name text,
  crop_english text,
  area_ha numeric,
  planting_date date,
  planting_date_source text,
  harvest_date date,
  province_code text,
  district_code text,
  commune_code text,
  village_code text,
  share_with_authorities boolean,
  created_at timestamptz,
  total_count bigint
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_super_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select
    f.id, f.name, f.owner_id, o.email, o.full_name, o.co_op_name,
    f.crop_name, f.crop_english, f.area_ha,
    f.planting_date, f.planting_date_source, f.harvest_date,
    f.province_code, f.district_code, f.commune_code, f.village_code,
    f.share_with_authorities, f.created_at,
    count(*) over () as total_count
  from public.fields f
  left join public.profiles o on o.id = f.owner_id
  where p_search is null
     or p_search = ''
     or f.name ilike '%' || p_search || '%'
     or f.crop_name ilike '%' || p_search || '%'
     or o.email ilike '%' || p_search || '%'
     or o.full_name ilike '%' || p_search || '%'
  order by f.created_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 500)
  offset greatest(coalesce(p_offset, 0), 0);
end $$;

create or replace function public.admin_list_alerts(
  p_search text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid,
  field_id uuid,
  field_name text,
  owner_email text,
  status text,
  ndvi_value numeric,
  telegram_sent boolean,
  message text,
  sent_at timestamptz,
  total_count bigint
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_super_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select
    a.id, a.field_id, f.name, o.email, a.status, a.ndvi_value,
    a.telegram_sent, a.message, a.sent_at,
    count(*) over () as total_count
  from public.alerts_log a
  left join public.fields f on f.id = a.field_id
  left join public.profiles o on o.id = f.owner_id
  where p_search is null
     or p_search = ''
     or a.status ilike '%' || p_search || '%'
     or f.name ilike '%' || p_search || '%'
     or o.email ilike '%' || p_search || '%'
  order by a.sent_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 500)
  offset greatest(coalesce(p_offset, 0), 0);
end $$;

create or replace function public.admin_list_billing_events(
  p_user_id uuid default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid,
  user_id uuid,
  user_email text,
  event_type text,
  tier text,
  source text,
  aba_transaction_id text,
  amount numeric,
  currency text,
  notes text,
  created_at timestamptz,
  total_count bigint
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_super_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select
    b.id, b.profile_id, p.email, b.event_type, b.tier, b.source,
    b.aba_transaction_id, b.amount, b.currency, b.notes, b.created_at,
    count(*) over () as total_count
  from public.billing_events b
  left join public.profiles p on p.id = b.profile_id
  where p_user_id is null or b.profile_id = p_user_id
  order by b.created_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 500)
  offset greatest(coalesce(p_offset, 0), 0);
end $$;

create or replace function public.admin_list_payments(
  p_user_id uuid default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid,
  user_id uuid,
  user_email text,
  tier text,
  tran_id text,
  amount numeric,
  currency text,
  status text,
  apv text,
  created_at timestamptz,
  total_count bigint
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_super_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select
    t.id, t.profile_id, p.email, t.tier, t.tran_id, t.amount, t.currency,
    t.status, t.apv, t.created_at,
    count(*) over () as total_count
  from public.payment_transactions t
  left join public.profiles p on p.id = t.profile_id
  where p_user_id is null or t.profile_id = p_user_id
  order by t.created_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 500)
  offset greatest(coalesce(p_offset, 0), 0);
end $$;

create or replace function public.admin_list_audit_log(
  p_limit integer default 100,
  p_offset integer default 0
)
returns table (
  id uuid,
  admin_id uuid,
  admin_email text,
  action text,
  target_type text,
  target_id uuid,
  details jsonb,
  created_at timestamptz,
  total_count bigint
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_super_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select
    l.id, l.admin_id, l.admin_email, l.action, l.target_type, l.target_id,
    l.details, l.created_at,
    count(*) over () as total_count
  from public.admin_audit_log l
  order by l.created_at desc
  limit least(greatest(coalesce(p_limit, 100), 1), 500)
  offset greatest(coalesce(p_offset, 0), 0);
end $$;

-- ---------------------------------------------------------------------------
-- 5. Mutation RPCs
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_user_role(
  p_user_id uuid,
  p_role text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old_role text;
  v_email text;
  v_super_count integer;
begin
  if not public.is_super_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_role not in ('farmer', 'extension_viewer', 'super_admin') then
    raise exception 'invalid role: %', p_role;
  end if;

  select role, email into v_old_role, v_email
  from public.profiles where id = p_user_id for update;

  if not found then
    raise exception 'user not found';
  end if;

  if v_old_role = 'super_admin' and p_role <> 'super_admin' then
    select count(*) into v_super_count
    from public.profiles where role = 'super_admin';
    if v_super_count <= 1 then
      raise exception 'cannot demote the last super admin';
    end if;
  end if;

  update public.profiles set role = p_role where id = p_user_id;

  perform public.admin_log(
    'set_user_role', 'user', p_user_id,
    jsonb_build_object('email', v_email, 'from', v_old_role, 'to', p_role)
  );
end $$;

create or replace function public.admin_set_subscription(
  p_user_id uuid,
  p_tier text,
  p_status text,
  p_source text,
  p_renews_at timestamptz,
  p_max_aois integer,
  p_max_hectares numeric,
  p_consult_ai boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old_tier text;
  v_event text;
  v_source text;
begin
  if not public.is_super_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_tier not in ('free', 'individual', 'coop') then
    raise exception 'invalid tier: %', p_tier;
  end if;
  if p_status not in ('active', 'trialing', 'past_due', 'canceled') then
    raise exception 'invalid status: %', p_status;
  end if;
  if p_source not in ('none', 'manual_grant', 'aba_payway') then
    raise exception 'invalid source: %', p_source;
  end if;

  select subscription_tier into v_old_tier
  from public.profiles where id = p_user_id for update;

  if not found then
    raise exception 'user not found';
  end if;

  v_event := case
    when p_tier = 'free' and coalesce(v_old_tier, 'free') <> 'free' then 'downgrade'
    when p_tier <> 'free' and coalesce(v_old_tier, 'free') = 'free' then 'grant'
    else 'renewal'
  end;
  v_source := case when p_source = 'none' then 'manual_grant' else p_source end;

  update public.profiles set
    subscription_tier = p_tier,
    subscription_status = p_status,
    subscription_source = p_source,
    subscription_renews_at = p_renews_at,
    max_aois = coalesce(p_max_aois, max_aois),
    max_hectares = coalesce(p_max_hectares, max_hectares),
    consult_ai_enabled = coalesce(p_consult_ai, consult_ai_enabled)
  where id = p_user_id;

  insert into public.billing_events (profile_id, event_type, tier, source, notes)
  values (p_user_id, v_event, p_tier, v_source, 'admin:' || auth.uid()::text);

  perform public.admin_log(
    'set_subscription', 'user', p_user_id,
    jsonb_build_object(
      'tier', p_tier, 'status', p_status, 'source', p_source,
      'renews_at', p_renews_at, 'max_aois', p_max_aois,
      'max_hectares', p_max_hectares, 'consult_ai', p_consult_ai
    )
  );
end $$;

create or replace function public.admin_update_field(
  p_field_id uuid,
  p_name text,
  p_crop_name text,
  p_crop_english text,
  p_planting_date date,
  p_planting_date_source text,
  p_harvest_date date,
  p_province_code text,
  p_district_code text,
  p_commune_code text,
  p_village_code text,
  p_share_with_authorities boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_share boolean;
begin
  if not public.is_super_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'field name is required';
  end if;
  if p_planting_date_source is not null
     and p_planting_date_source not in ('manual', 'estimated') then
    raise exception 'invalid planting date source: %', p_planting_date_source;
  end if;
  if p_harvest_date is not null
     and p_planting_date is not null
     and p_harvest_date < p_planting_date then
    raise exception 'harvest date must be on or after the planting date';
  end if;

  -- Consent requires an official commune; clearing the commune clears consent.
  v_share := coalesce(p_share_with_authorities, false);
  if p_commune_code is null then
    v_share := false;
  end if;

  update public.fields set
    name = p_name,
    crop_name = p_crop_name,
    crop_english = p_crop_english,
    planting_date = p_planting_date,
    planting_date_source = coalesce(p_planting_date_source, 'manual'),
    harvest_date = p_harvest_date,
    province_code = p_province_code,
    district_code = p_district_code,
    commune_code = p_commune_code,
    village_code = p_village_code,
    share_with_authorities = v_share
  where id = p_field_id;

  if not found then
    raise exception 'field not found';
  end if;

  perform public.admin_log(
    'update_field', 'field', p_field_id,
    jsonb_build_object(
      'name', p_name, 'crop', p_crop_name, 'planting', p_planting_date,
      'harvest', p_harvest_date, 'commune', p_commune_code, 'shared', v_share
    )
  );
end $$;

create or replace function public.admin_delete_field(p_field_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_owner uuid;
begin
  if not public.is_super_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select name, owner_id into v_name, v_owner
  from public.fields where id = p_field_id;

  if not found then
    raise exception 'field not found';
  end if;

  delete from public.fields where id = p_field_id;

  perform public.admin_log(
    'delete_field', 'field', p_field_id,
    jsonb_build_object('name', v_name, 'owner_id', v_owner)
  );
end $$;

create or replace function public.admin_trigger_alerts_worker()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text;
begin
  if not public.is_super_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select decrypted_secret into v_key
  from vault.decrypted_secrets
  where name = 'service_role_key'
  limit 1;

  if v_key is null then
    raise exception 'service_role_key vault secret is not configured';
  end if;

  perform net.http_post(
    url := 'https://wopwwtnvqyomiwbsxiks.functions.supabase.co/ee-alerts-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_key
    ),
    body := '{}'::jsonb
  );

  perform public.admin_log('trigger_alerts_worker', 'system', null, null);
end $$;

-- ---------------------------------------------------------------------------
-- 6. Grants
--    Every admin_* RPC is executable by any authenticated user at the SQL
--    privilege layer, but the is_super_admin() guard inside each function is
--    the real boundary. Helpers stay owner-only.
-- ---------------------------------------------------------------------------
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'admin_stats',
        'admin_list_users',
        'admin_list_fields',
        'admin_list_alerts',
        'admin_list_billing_events',
        'admin_list_payments',
        'admin_list_audit_log',
        'admin_set_user_role',
        'admin_set_subscription',
        'admin_update_field',
        'admin_delete_field',
        'admin_trigger_alerts_worker'
      )
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;

-- ============================================================================
-- Verify (run after applying):
--   select public.admin_stats();                    -- as super_admin only
--   select * from public.admin_list_users(null, 10, 0);
--   select * from public.admin_list_audit_log(10, 0);
-- ============================================================================
