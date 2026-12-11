-- ============================================================================
-- 026_admin_government_access.sql
-- Allow super_admin (not just extension_viewer) to read the commune summary.
--
-- 019's get_commune_stress_summary() raises 'not authorized' for a super_admin,
-- so /government returned HTTP 400 after an admin was promoted (the frontend
-- now intentionally lets super_admin view that page too).
--
-- Safe to re-run: create or replace. Depends on 018 (admin_* tables) and 019.
-- ============================================================================

begin;

create or replace function public.get_commune_stress_summary(p_province_code text default null)
returns table (
  commune_code text,
  commune_name_en text,
  commune_name_kh text,
  district_code text,
  province_code text,
  field_count integer,
  healthy_count integer,
  below_expected_count integer,
  stressed_count integer,
  radar_flag_count integer,
  no_data_count integer,
  last_alert_at timestamptz,
  suppressed boolean,
  includes_demo boolean
)
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Matches the /government guard: extension officers and platform admins.
  if not exists (
    select 1 from profiles p
    where p.id = auth.uid()
      and p.role in ('extension_viewer', 'super_admin')
  ) then
    raise exception 'not authorized';
  end if;

  return query
  with latest as (
    select distinct on (a.field_id) a.field_id, a.status, a.sent_at
    from alerts_log a
    order by a.field_id, a.sent_at desc
  ),
  shared as (
    select f.commune_code as ccode,
           f.name as field_name,
           l.status,
           l.sent_at
    from fields f
    left join latest l on l.field_id = f.id
    where f.share_with_authorities = true
      and f.commune_code is not null
      and (p_province_code is null or f.province_code = p_province_code)
  ),
  agg as (
    select s.ccode,
           count(*)::int as n,
           count(*) filter (where s.status = 'healthy')::int as healthy,
           count(*) filter (where s.status = 'below_expected')::int as below_expected,
           count(*) filter (where s.status = 'stressed')::int as stressed,
           count(*) filter (where s.status = 'radar_flag')::int as radar_flag,
           count(*) filter (where s.status is null or s.status = 'no_data')::int as no_data,
           max(s.sent_at) as last_alert,
           bool_or(s.field_name like '[DEMO]%') as includes_demo
    from shared s
    group by s.ccode
  )
  select c.code, c.name_en, c.name_kh, c.district_code, c.province_code,
         case when a.n >= 3 then a.n end,
         case when a.n >= 3 then a.healthy end,
         case when a.n >= 3 then a.below_expected end,
         case when a.n >= 3 then a.stressed end,
         case when a.n >= 3 then a.radar_flag end,
         case when a.n >= 3 then a.no_data end,
         case when a.n >= 3 then a.last_alert end,
         (a.n < 3),
         coalesce(a.includes_demo, false)
  from agg a
  join admin_communes c on c.code = a.ccode
  order by c.province_code, c.district_code, c.code;
end;
$$;

revoke all on function public.get_commune_stress_summary(text) from public, anon;
grant execute on function public.get_commune_stress_summary(text) to authenticated;

notify pgrst, 'reload schema';

commit;

-- Verify (as super_admin or extension_viewer):
--   select * from public.get_commune_stress_summary();
