-- ============================================================================
-- 028_crop_varieties.sql
-- Add the research-backed crop-variety catalogue from
-- docs/reference/cambodia_crop_catalog_expanded_all_crop_varieties.json
-- (56 variety records across rice, maize, cassava, mung bean, soybean, sesame
-- and peanut). The 63-crop `public.crops` catalogue from 027 is unchanged.
--
-- Depends on 025_super_admin.sql (is_super_admin(), admin_log()) and
-- 027_crop_calendar.sql (public.crops). Safe to re-run: table/index/policy are
-- idempotent and the seed uses "on conflict (variety_id) do nothing" so it
-- never overwrites admin edits.
--
-- Variety records are reference context only. Per the dataset's own
-- implementation notes they must not change Ceres deterministic NDVI decision
-- thresholds or trigger alerts.
-- ============================================================================

begin;

create table if not exists public.crop_varieties (
  variety_id text primary key,
  crop_id text not null references public.crops (id) on update cascade on delete cascade,
  name_en text not null,
  name_kh text,
  khmer_name_status text,
  general_group text,
  maturity_group text,
  photoperiod_sensitive boolean,
  seasons jsonb not null default '[]'::jsonb,
  variety_status text,
  duration_min_days integer,
  duration_max_days integer,
  confidence text not null default 'low'
    check (confidence in ('high', 'medium', 'low')),
  notes jsonb not null default '[]'::jsonb,
  synonyms jsonb not null default '[]'::jsonb,
  evidence_source_ids jsonb not null default '[]'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.crop_varieties enable row level security;

drop policy if exists "crop_varieties_read_authenticated" on public.crop_varieties;
create policy "crop_varieties_read_authenticated" on public.crop_varieties
  for select to authenticated using (true);

-- Writes only through the SECURITY DEFINER RPCs below.
revoke insert, update, delete on public.crop_varieties from anon, authenticated;
grant select on public.crop_varieties to authenticated;

create index if not exists crop_varieties_crop_id_idx on public.crop_varieties (crop_id);
create index if not exists crop_varieties_active_idx on public.crop_varieties (active);

drop trigger if exists crop_varieties_set_updated_at on public.crop_varieties;
create trigger crop_varieties_set_updated_at
  before update on public.crop_varieties
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Seed from the expanded research catalogue (56 varieties). Re-running never
-- overwrites rows an admin has since edited.
-- ---------------------------------------------------------------------------
insert into public.crop_varieties (
  variety_id, crop_id, name_en, name_kh, khmer_name_status,
  general_group, maturity_group, photoperiod_sensitive, seasons,
  variety_status, duration_min_days, duration_max_days, confidence,
  notes, synonyms, evidence_source_ids, active
)
select
  x.variety_id, x.crop_id, x.name_en, x.name_kh, x.khmer_name_status,
  x.general_group, x.maturity_group, x.photoperiod_sensitive,
  coalesce(x.seasons, '[]'::jsonb),
  x.variety_status, x.duration_min_days, x.duration_max_days,
  coalesce(x.confidence, 'low'),
  coalesce(x.notes, '[]'::jsonb),
  coalesce(x.synonyms, '[]'::jsonb),
  coalesce(x.evidence_source_ids, '[]'::jsonb),
  coalesce(x.active, true)
from jsonb_to_recordset($seed$
[{"variety_id":"phka_rumduol","crop_id":"rice_aromatic","name_en":"Phka Rumduol","name_kh":"ផ្ការំដួល","khmer_name_status":"source_name_transliteration_reviewed","general_group":"premium_aromatic","maturity_group":"medium","photoperiod_sensitive":true,"seasons":["main_wet"],"variety_status":"officially_released","duration_min_days":120,"duration_max_days":150,"confidence":"high","notes":["Premium fragrant Cambodian rice; long slender grain and soft cooked texture. Photoperiod-sensitive; do not treat the observed flowering calendar as a fixed number of days."],"synonyms":[],"evidence_source_ids":["EUROCHAM_CAMBODIA_RICE_2023","JICA_CAMBODIA_RICE_2012","IRRI_RICE_TODAY_2026","MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"phka_rumdeng","crop_id":"rice_aromatic","name_en":"Phka Rumdeng","name_kh":"ផ្ការំដេង","khmer_name_status":"needs_local_verification","general_group":"premium_aromatic","maturity_group":"medium","photoperiod_sensitive":true,"seasons":["main_wet"],"variety_status":"officially_released","duration_min_days":120,"duration_max_days":150,"confidence":"medium","notes":["Member of the premium fragrant Phka Malis family; medium-duration and photoperiod-sensitive in published variety classifications."],"synonyms":[],"evidence_source_ids":["EUROCHAM_CAMBODIA_RICE_2023","JICA_CAMBODIA_RICE_2012","MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"phka_romeat","crop_id":"rice_aromatic","name_en":"Phka Romeat","name_kh":"ផ្ការំអាត","khmer_name_status":"needs_local_verification","general_group":"premium_aromatic","maturity_group":"medium","photoperiod_sensitive":true,"seasons":["main_wet"],"variety_status":"officially_released","duration_min_days":120,"duration_max_days":150,"confidence":"medium","notes":["Member of the premium fragrant Phka Malis family; medium-duration and photoperiod-sensitive in published variety classifications."],"synonyms":[],"evidence_source_ids":["EUROCHAM_CAMBODIA_RICE_2023","JICA_CAMBODIA_RICE_2012","MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"neang_malis","crop_id":"rice_aromatic","name_en":"Neang Malis","name_kh":"នាងម៉ាលីស","khmer_name_status":"needs_local_verification","general_group":"premium_aromatic","maturity_group":"unknown","photoperiod_sensitive":null,"seasons":["main_wet"],"variety_status":"market_listed","duration_min_days":null,"duration_max_days":null,"confidence":"low","notes":["Listed as part of the Phka Malis premium fragrant family in market material; a reliable variety-specific duration and photoperiod classification were not found."],"synonyms":[],"evidence_source_ids":["EUROCHAM_CAMBODIA_RICE_2023"]},{"variety_id":"sen_kra_ob","crop_id":"rice_aromatic","name_en":"Sen Kra Ob","name_kh":"សែនក្រអូប","khmer_name_status":"needs_local_verification","general_group":"fragrant","maturity_group":"short","photoperiod_sensitive":false,"seasons":["dry_irrigated"],"variety_status":"improved_variety","duration_min_days":102,"duration_max_days":112,"confidence":"high","notes":["Fragrant long-grain rice associated with dry-season production; Cambodian field study reported 102–112 days from sowing to harvest."],"synonyms":[],"evidence_source_ids":["EUROCHAM_CAMBODIA_RICE_2023","MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"sen_pidao","crop_id":"rice_aromatic","name_en":"Sen Pidao","name_kh":"សែនពិដោរ","khmer_name_status":"needs_local_verification","general_group":"fragrant","maturity_group":"short","photoperiod_sensitive":false,"seasons":["dry_irrigated"],"variety_status":"officially_released","duration_min_days":105,"duration_max_days":111,"confidence":"high","notes":["Fragrant variety associated with dry-season systems; field study reported 105–111 days from sowing to harvest."],"synonyms":[],"evidence_source_ids":["EUROCHAM_CAMBODIA_RICE_2023","JICA_CAMBODIA_RICE_2012","MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"phka_khey","crop_id":"rice_non_aromatic","name_en":"Phka Khey","name_kh":"ផ្កាខ្ញី","khmer_name_status":"needs_local_verification","general_group":"premium_white","maturity_group":"unknown","photoperiod_sensitive":null,"seasons":["main_wet"],"variety_status":"market_listed","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Medium-grain, non-fragrant premium white rice; source romanization is Phka Khey. Variety-specific duration was not established in the sources."],"synonyms":[],"evidence_source_ids":["EUROCHAM_CAMBODIA_RICE_2023"]},{"variety_id":"phka_chan_sen_sar","crop_id":"rice_non_aromatic","name_en":"Phka Chan Sen Sar","name_kh":"ផ្កាចន្ទសែនសារ","khmer_name_status":"needs_local_verification","general_group":"premium_white","maturity_group":"medium","photoperiod_sensitive":null,"seasons":["main_wet"],"variety_status":"officially_released","duration_min_days":120,"duration_max_days":150,"confidence":"medium","notes":["Non-fragrant premium white rice. Listed as a medium-duration Cambodian variety; published sources vary slightly in romanized spelling (Chan Sen Sar / Chansensar / Chan Sen Sor)."],"synonyms":[],"evidence_source_ids":["EUROCHAM_CAMBODIA_RICE_2023","JICA_CAMBODIA_RICE_2012","MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"chulsa","crop_id":"rice_non_aromatic","name_en":"Chul\u0027sa / Chulasa","name_kh":"ចុលសា","khmer_name_status":"needs_local_verification","general_group":"short_duration","maturity_group":"short","photoperiod_sensitive":false,"seasons":["dry_irrigated","main_wet"],"variety_status":"officially_released","duration_min_days":99,"duration_max_days":99,"confidence":"high","notes":["Early-maturing variety; field study reported 99 days from sowing to harvest."],"synonyms":[],"evidence_source_ids":["JICA_CAMBODIA_RICE_2012","MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"ir504","crop_id":"rice_non_aromatic","name_en":"IR504","name_kh":null,"khmer_name_status":"not_verified_in_sources","general_group":"short_duration","maturity_group":"short","photoperiod_sensitive":false,"seasons":["dry_irrigated","main_wet"],"variety_status":"introduced_variety","duration_min_days":105,"duration_max_days":138,"confidence":"high","notes":["Introduced variety used in Cambodian rice systems; field study reported a 105–138 day sowing-to-harvest range."],"synonyms":[],"evidence_source_ids":["MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"ir66","crop_id":"rice_non_aromatic","name_en":"IR66","name_kh":null,"khmer_name_status":"not_verified_in_sources","general_group":"short_duration","maturity_group":"short","photoperiod_sensitive":false,"seasons":["dry_irrigated","main_wet"],"variety_status":"officially_released","duration_min_days":94,"duration_max_days":94,"confidence":"high","notes":["Early-maturing, non-aromatic variety; field study reported 94 days from sowing to harvest."],"synonyms":[],"evidence_source_ids":["JICA_CAMBODIA_RICE_2012","MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"car14","crop_id":"rice_non_aromatic","name_en":"CAR14","name_kh":null,"khmer_name_status":"not_verified_in_sources","general_group":"improved_stress_tolerant","maturity_group":"unknown","photoperiod_sensitive":null,"seasons":["main_wet","dry_irrigated"],"variety_status":"officially_released","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Improved variety bred for blast and drought resistance. A dependable variety-specific sowing-to-harvest duration was not established in the sources used here."],"synonyms":[],"evidence_source_ids":["IRRI_RICE_TODAY_2026"]},{"variety_id":"car15","crop_id":"rice_non_aromatic","name_en":"CAR15","name_kh":null,"khmer_name_status":"not_verified_in_sources","general_group":"short_duration","maturity_group":"short","photoperiod_sensitive":false,"seasons":["main_wet","dry_irrigated"],"variety_status":"officially_released","duration_min_days":93,"duration_max_days":107,"confidence":"high","notes":["Short-duration improved variety; field study reported 93–107 days from sowing to harvest. IRRI reports blast resistance and moderate brown planthopper resistance."],"synonyms":[],"evidence_source_ids":["IRRI_RICE_TODAY_2026","MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"jasmine_85","crop_id":"rice_aromatic","name_en":"Jasmine 85","name_kh":null,"khmer_name_status":"not_verified_in_sources","general_group":"fragrant","maturity_group":"short","photoperiod_sensitive":false,"seasons":["dry_irrigated","main_wet"],"variety_status":"introduced_variety","duration_min_days":107,"duration_max_days":107,"confidence":"medium","notes":["Recorded in Cambodian field research; 107 days from sowing to harvest in the cited study. Do not assume the same calendar in every province."],"synonyms":[],"evidence_source_ids":["MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"om5451","crop_id":"rice_non_aromatic","name_en":"OM5451","name_kh":null,"khmer_name_status":"not_verified_in_sources","general_group":"short_duration","maturity_group":"short","photoperiod_sensitive":false,"seasons":["dry_irrigated","main_wet"],"variety_status":"introduced_variety","duration_min_days":95,"duration_max_days":102,"confidence":"high","notes":["Field study reported 95–102 days from sowing to harvest."],"synonyms":[],"evidence_source_ids":["MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"srop_ngar","crop_id":"rice_non_aromatic","name_en":"Srop Ngar","name_kh":null,"khmer_name_status":"not_verified_in_sources","general_group":"traditional_local","maturity_group":"medium","photoperiod_sensitive":null,"seasons":["main_wet"],"variety_status":"traditional_local","duration_min_days":129,"duration_max_days":129,"confidence":"medium","notes":["Traditional/improved local variety recorded in Cambodian field research; 129 days from sowing to harvest in the cited study."],"synonyms":[],"evidence_source_ids":["MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"thmor_krim","crop_id":"rice_non_aromatic","name_en":"Thmor Krim","name_kh":"ថ្មរក្រម","khmer_name_status":"needs_local_verification","general_group":"traditional_local","maturity_group":"medium","photoperiod_sensitive":null,"seasons":["main_wet"],"variety_status":"traditional_local","duration_min_days":128,"duration_max_days":128,"confidence":"medium","notes":["Traditional variety recorded in Cambodian field research; 128 days from sowing to harvest in the cited study."],"synonyms":[],"evidence_source_ids":["MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"ka_ngork_pong","crop_id":"rice_non_aromatic","name_en":"Ka Ngork Pong","name_kh":"កាណកពង","khmer_name_status":"needs_local_verification","general_group":"traditional_local","maturity_group":"medium","photoperiod_sensitive":null,"seasons":["main_wet"],"variety_status":"traditional_local","duration_min_days":125,"duration_max_days":152,"confidence":"medium","notes":["Traditional variety recorded in Cambodian field research; study reported 125–152 days from sowing to harvest."],"synonyms":[],"evidence_source_ids":["MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"krasang_teap","crop_id":"rice_non_aromatic","name_en":"Krasang Teap","name_kh":"ក្រសាំងទាប","khmer_name_status":"needs_local_verification","general_group":"traditional_local","maturity_group":"long","photoperiod_sensitive":true,"seasons":["main_wet"],"variety_status":"traditional_local","duration_min_days":154,"duration_max_days":158,"confidence":"medium","notes":["Traditional variety recorded in Cambodian field research; study reported 154–158 days from sowing to harvest."],"synonyms":[],"evidence_source_ids":["MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"malis_chin","crop_id":"rice_aromatic","name_en":"Malis Chin","name_kh":null,"khmer_name_status":"not_verified_in_sources","general_group":"traditional_local","maturity_group":"medium","photoperiod_sensitive":null,"seasons":["main_wet"],"variety_status":"traditional_local","duration_min_days":123,"duration_max_days":123,"confidence":"medium","notes":["Traditional variety recorded in Cambodian field research; study reported 123 days from sowing to harvest."],"synonyms":[],"evidence_source_ids":["MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"neang_krim","crop_id":"rice_non_aromatic","name_en":"Neang Krim","name_kh":"នាងគ្រីម","khmer_name_status":"needs_local_verification","general_group":"traditional_local","maturity_group":"medium","photoperiod_sensitive":null,"seasons":["main_wet"],"variety_status":"traditional_local","duration_min_days":130,"duration_max_days":130,"confidence":"medium","notes":["Traditional variety recorded in Cambodian field research; study reported 130 days from sowing to harvest."],"synonyms":[],"evidence_source_ids":["MDPI_CAMBODIA_RICE_2022"]},{"variety_id":"riang_chey","crop_id":"rice_non_aromatic","name_en":"Riang Chey","name_kh":"រៀងជ័យ","khmer_name_status":"needs_local_verification","general_group":"long_duration","maturity_group":"long","photoperiod_sensitive":true,"seasons":["main_wet"],"variety_status":"officially_released","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Officially promoted medium/late-to-late variety in Cambodian rice references; photoperiod-sensitive lowland type. Do not assign a universal fixed duration from the sources available."],"synonyms":[],"evidence_source_ids":["JICA_CAMBODIA_RICE_2012","CARDI_RICE_VARIETIES"]},{"variety_id":"car4","crop_id":"rice_non_aromatic","name_en":"CAR4","name_kh":null,"khmer_name_status":"not_verified_in_sources","general_group":"long_duration","maturity_group":"long","photoperiod_sensitive":true,"seasons":["main_wet"],"variety_status":"officially_released","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Officially listed late-maturing Cambodian variety; exact duration not assigned here."],"synonyms":[],"evidence_source_ids":["JICA_CAMBODIA_RICE_2012","CARDI_RICE_VARIETIES"]},{"variety_id":"car6","crop_id":"rice_non_aromatic","name_en":"CAR6","name_kh":null,"khmer_name_status":"not_verified_in_sources","general_group":"long_duration","maturity_group":"long","photoperiod_sensitive":true,"seasons":["main_wet"],"variety_status":"officially_released","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Officially listed late-maturing Cambodian variety; exact duration not assigned here."],"synonyms":[],"evidence_source_ids":["JICA_CAMBODIA_RICE_2012","CARDI_RICE_VARIETIES"]},{"variety_id":"phka_rumchek","crop_id":"rice_aromatic","name_en":"Phka Rumchek","name_kh":null,"khmer_name_status":"not_verified_in_sources","general_group":"aromatic_medium","maturity_group":"medium","photoperiod_sensitive":true,"seasons":["main_wet"],"variety_status":"improved_variety","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["CARDI reference groups this among medium-duration, photoperiod-sensitive aromatic wet-season varieties; no fixed day range assigned."],"synonyms":[],"evidence_source_ids":["CARDI_RICE_VARIETIES"]},{"variety_id":"phka_rumchang","crop_id":"rice_aromatic","name_en":"Phka Rumchang","name_kh":null,"khmer_name_status":"not_verified_in_sources","general_group":"aromatic_medium","maturity_group":"medium","photoperiod_sensitive":true,"seasons":["main_wet"],"variety_status":"improved_variety","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["CARDI reference groups this among medium-duration, photoperiod-sensitive aromatic wet-season varieties; no fixed day range assigned."],"synonyms":[],"evidence_source_ids":["CARDI_RICE_VARIETIES"]},{"variety_id":"sar_chey","crop_id":"maize","name_en":"Sar Chey","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"trial_evaluated","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Listed in a Cambodia upland-crop variety evaluation; the cited trial reports days to flowering, not a validated sowing-to-harvest duration."],"synonyms":[],"evidence_source_ids":["ACIAR_CAMBODIA_UPLAND_TECH_2007"]},{"variety_id":"loeung_mongkul","crop_id":"maize","name_en":"Loeung Mongkul","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"trial_evaluated","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Listed in a Cambodia upland-crop variety evaluation; do not infer a full maturity duration from flowering data."],"synonyms":[],"evidence_source_ids":["ACIAR_CAMBODIA_UPLAND_TECH_2007"]},{"variety_id":"bnt_5666","crop_id":"maize","name_en":"BNT-5666","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"historically_reported","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Reported as a Cambodian-developed hybrid maize line in 2018; verify current seed registration and availability locally."],"synonyms":[],"evidence_source_ids":["CAMBODIA_MAIZE_BNT5666_2018"]},{"variety_id":"bh_3577","crop_id":"maize","name_en":"BH-3577","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"announced_pending_release","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["MAFF announcement in March 2026 described this as a homegrown hybrid expected to be officially released; do not label it officially released without updated confirmation."],"synonyms":[],"evidence_source_ids":["AKP_MAFF_MAIZE_2026"]},{"variety_id":"bh_4187","crop_id":"maize","name_en":"BH-4187","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"announced_pending_release","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["MAFF announcement in March 2026 described this as a homegrown hybrid expected to be officially released; do not label it officially released without updated confirmation."],"synonyms":[],"evidence_source_ids":["AKP_MAFF_MAIZE_2026"]},{"variety_id":"pacific_999","crop_id":"maize","name_en":"Pacific-999","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"historically_reported_imported","duration_min_days":null,"duration_max_days":null,"confidence":"low","notes":["Mentioned as an imported hybrid in 2018 reporting; current Cambodian availability and adoption are unverified."],"synonyms":[],"evidence_source_ids":["CAMBODIA_MAIZE_BNT5666_2018"]},{"variety_id":"lvn_10","crop_id":"maize","name_en":"LVN-10","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"historically_reported_imported","duration_min_days":null,"duration_max_days":null,"confidence":"low","notes":["Mentioned as an imported hybrid in 2018 reporting; current Cambodian availability and adoption are unverified."],"synonyms":[],"evidence_source_ids":["CAMBODIA_MAIZE_BNT5666_2018"]},{"variety_id":"ku50","crop_id":"cassava","name_en":"KU50","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"reported_in_cambodia","duration_min_days":null,"duration_max_days":null,"confidence":"high","notes":["Widely reported in northwest Cambodia. KM94 is a name used in Vietnam; the review notes farmers in Cambodia commonly call KU50 \u0027Malay\u0027. Confirm planting-material identity with suppliers."],"synonyms":["Kasetsart 50","KM94","Malay"],"evidence_source_ids":["CASSAVA_ASIA_REVIEW_2020","CAMBODIA_CASSAVA_HANDBOOK_2015"]},{"variety_id":"huay_bong_60","crop_id":"cassava","name_en":"Huay Bong 60","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"reported_in_cambodia","duration_min_days":null,"duration_max_days":null,"confidence":"high","notes":["Thai-origin variety reported among varieties used in northwest Cambodia."],"synonyms":["HB60"],"evidence_source_ids":["CASSAVA_ASIA_REVIEW_2020","CAMBODIA_CASSAVA_HANDBOOK_2015"]},{"variety_id":"rayong_5","crop_id":"cassava","name_en":"Rayong 5","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"reported_in_cambodia","duration_min_days":null,"duration_max_days":null,"confidence":"high","notes":["Thai-origin variety reported among varieties used in northwest Cambodia."],"synonyms":[],"evidence_source_ids":["CASSAVA_ASIA_REVIEW_2020"]},{"variety_id":"rayong_72","crop_id":"cassava","name_en":"Rayong 72","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"reported_in_cambodia","duration_min_days":null,"duration_max_days":null,"confidence":"high","notes":["Thai-origin variety reported among varieties used in northwest Cambodia."],"synonyms":[],"evidence_source_ids":["CASSAVA_ASIA_REVIEW_2020"]},{"variety_id":"rayong_60","crop_id":"cassava","name_en":"Rayong 60","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"reported_in_cambodia","duration_min_days":null,"duration_max_days":null,"confidence":"high","notes":["Reported as Rayong 60/KM60 in the Cambodia variety review."],"synonyms":["KM60"],"evidence_source_ids":["CASSAVA_ASIA_REVIEW_2020"]},{"variety_id":"rayong_9","crop_id":"cassava","name_en":"Rayong 9","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"reported_in_cambodia","duration_min_days":null,"duration_max_days":null,"confidence":"high","notes":["Thai-origin variety reported among varieties used in northwest Cambodia."],"synonyms":[],"evidence_source_ids":["CASSAVA_ASIA_REVIEW_2020"]},{"variety_id":"rayong_11","crop_id":"cassava","name_en":"Rayong 11","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"reported_in_cambodia","duration_min_days":null,"duration_max_days":null,"confidence":"high","notes":["Thai-origin variety reported among varieties used in northwest Cambodia."],"synonyms":[],"evidence_source_ids":["CASSAVA_ASIA_REVIEW_2020"]},{"variety_id":"km419","crop_id":"cassava","name_en":"KM419","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"reported_in_cambodia","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Vietnam-origin variety reported as used mainly in northeast Cambodia."],"synonyms":[],"evidence_source_ids":["CASSAVA_ASIA_REVIEW_2020"]},{"variety_id":"damloung_kor","crop_id":"cassava","name_en":"Damloung Kor","name_kh":"ដំឡូងករ","khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"local_landrace","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Local cassava landrace mentioned in the Cambodia and Laos review; Khmer spelling should be locally checked."],"synonyms":[],"evidence_source_ids":["CASSAVA_ASIA_REVIEW_2020"]},{"variety_id":"damloung_mi","crop_id":"cassava","name_en":"Damloung Mi","name_kh":"ដំឡូងមី","khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"local_landrace","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Local cassava landrace mentioned in the Cambodia and Laos review; Khmer spelling should be locally checked and distinguished from the generic crop name."],"synonyms":[],"evidence_source_ids":["CASSAVA_ASIA_REVIEW_2020"]},{"variety_id":"kps_2","crop_id":"mung_bean","name_en":"KPS-2","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"commonly_grown_in_battambang","duration_min_days":null,"duration_max_days":null,"confidence":"high","notes":["The 2023 northwest Cambodia study identifies KPS-2 as one of the two varieties most commonly grown in Battambang. The study reports pod-shattering resistance but smaller seed size than DX-208."],"synonyms":[],"evidence_source_ids":["CAMBODIA_MUNGBEAN_TRIAL_2023"]},{"variety_id":"dx_208","crop_id":"mung_bean","name_en":"DX-208","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"commonly_grown_in_battambang","duration_min_days":null,"duration_max_days":null,"confidence":"high","notes":["The 2023 northwest Cambodia study identifies DX-208 as one of the two varieties most commonly grown in Battambang. It reports larger seed size but greater pod-shattering tendency than KPS-2."],"synonyms":[],"evidence_source_ids":["CAMBODIA_MUNGBEAN_TRIAL_2023"]},{"variety_id":"cmb_1","crop_id":"mung_bean","name_en":"CMB-1","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"trial_evaluated","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Included among released mungbean varieties evaluated in the northwest Cambodia study."],"synonyms":[],"evidence_source_ids":["CAMBODIA_MUNGBEAN_TRIAL_2023","ACIAR_CAMBODIA_UPLAND_TECH_2007"]},{"variety_id":"cmb_2","crop_id":"mung_bean","name_en":"CMB-2","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"trial_evaluated","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Included among released mungbean varieties evaluated in the northwest Cambodia study."],"synonyms":[],"evidence_source_ids":["CAMBODIA_MUNGBEAN_TRIAL_2023"]},{"variety_id":"cmb_3","crop_id":"mung_bean","name_en":"CMB-3","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"trial_evaluated","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Included among released mungbean varieties evaluated in the northwest Cambodia study."],"synonyms":[],"evidence_source_ids":["CAMBODIA_MUNGBEAN_TRIAL_2023"]},{"variety_id":"cardi_chey","crop_id":"mung_bean","name_en":"CARDI Chey","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"released_variety_evaluated","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["A CARDI mungbean variety name appearing in Cambodian variety trial references; verify current seed availability."],"synonyms":[],"evidence_source_ids":["CAMBODIA_MUNGBEAN_TRIAL_2023","ACIAR_CAMBODIA_UPLAND_TECH_2007"]},{"variety_id":"ag_314","crop_id":"soybean","name_en":"AG-314","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"trial_evaluated","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Listed in Cambodia upland-crop variety evaluation; the cited source reports days to flowering, not a confirmed full crop duration."],"synonyms":[],"evidence_source_ids":["ACIAR_CAMBODIA_UPLAND_TECH_2007"]},{"variety_id":"nakorn_sawan_1","crop_id":"soybean","name_en":"Nakorn Sawan No. 1","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"trial_evaluated","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Listed in Cambodia upland-crop variety evaluation; current commercial use is not established by this source."],"synonyms":[],"evidence_source_ids":["ACIAR_CAMBODIA_UPLAND_TECH_2007"]},{"variety_id":"sukhothai_2","crop_id":"soybean","name_en":"Sukhothai No. 2","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"trial_evaluated","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Listed in Cambodia upland-crop variety evaluation; current commercial use is not established by this source."],"synonyms":[],"evidence_source_ids":["ACIAR_CAMBODIA_UPLAND_TECH_2007"]},{"variety_id":"kum_5016","crop_id":"sesame","name_en":"KUM-5016","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"trial_evaluated","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Listed in Cambodia upland-crop variety evaluation; days to flowering in the trial should not be mistaken for total maturity duration."],"synonyms":[],"evidence_source_ids":["ACIAR_CAMBODIA_UPLAND_TECH_2007"]},{"variety_id":"lngor_sar","crop_id":"sesame","name_en":"Lngor Sar","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"trial_evaluated","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Listed in Cambodia upland-crop variety evaluation; local spelling and current seed availability should be confirmed."],"synonyms":[],"evidence_source_ids":["ACIAR_CAMBODIA_UPLAND_TECH_2007"]},{"variety_id":"kbal_rolong","crop_id":"peanut","name_en":"Kbal Rolong","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"trial_evaluated","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Listed in Cambodia upland-crop variety evaluation; source reports days to flowering, not total maturity duration."],"synonyms":[],"evidence_source_ids":["ACIAR_CAMBODIA_UPLAND_TECH_2007"]},{"variety_id":"kbal_chruohn","crop_id":"peanut","name_en":"Kbal Chruohn","name_kh":null,"khmer_name_status":null,"general_group":null,"maturity_group":null,"photoperiod_sensitive":null,"seasons":[],"variety_status":"trial_evaluated","duration_min_days":null,"duration_max_days":null,"confidence":"medium","notes":["Listed in Cambodia upland-crop variety evaluation; source reports days to flowering, not total maturity duration."],"synonyms":[],"evidence_source_ids":["ACIAR_CAMBODIA_UPLAND_TECH_2007"]}]
$seed$::jsonb) as x(
  variety_id text, crop_id text, name_en text, name_kh text,
  khmer_name_status text, general_group text, maturity_group text,
  photoperiod_sensitive boolean, seasons jsonb, variety_status text,
  duration_min_days integer, duration_max_days integer, confidence text,
  notes jsonb, synonyms jsonb, evidence_source_ids jsonb, active boolean
)
on conflict (variety_id) do nothing;

-- ---------------------------------------------------------------------------
-- Admin RPCs
-- ---------------------------------------------------------------------------
create or replace function public.admin_upsert_crop_variety(p_variety jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text;
  v_crop_id text;
  v_name_en text;
  v_conf text;
begin
  if not public.is_super_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  v_id := nullif(trim(coalesce(p_variety->>'variety_id', '')), '');
  v_crop_id := nullif(trim(coalesce(p_variety->>'crop_id', '')), '');
  v_name_en := nullif(trim(coalesce(p_variety->>'name_en', '')), '');
  v_conf := coalesce(nullif(trim(coalesce(p_variety->>'confidence', '')), ''), 'low');

  if v_id is null then raise exception 'variety id is required'; end if;
  if v_crop_id is null then raise exception 'crop id is required'; end if;
  if v_name_en is null then raise exception 'variety name (English) is required'; end if;
  if v_conf not in ('high', 'medium', 'low') then
    raise exception 'invalid confidence: %', v_conf;
  end if;
  if not exists (select 1 from public.crops where id = v_crop_id) then
    raise exception 'crop not found: %', v_crop_id;
  end if;

  insert into public.crop_varieties (
    variety_id, crop_id, name_en, name_kh, khmer_name_status,
    general_group, maturity_group, photoperiod_sensitive, seasons,
    variety_status, duration_min_days, duration_max_days, confidence,
    notes, synonyms, evidence_source_ids, active, updated_at
  ) values (
    v_id, v_crop_id, v_name_en,
    nullif(trim(coalesce(p_variety->>'name_kh', '')), ''),
    nullif(trim(coalesce(p_variety->>'khmer_name_status', '')), ''),
    nullif(trim(coalesce(p_variety->>'general_group', '')), ''),
    nullif(trim(coalesce(p_variety->>'maturity_group', '')), ''),
    nullif(p_variety->>'photoperiod_sensitive', '')::boolean,
    coalesce(nullif(p_variety->'seasons', 'null'::jsonb), '[]'::jsonb),
    nullif(trim(coalesce(p_variety->>'variety_status', '')), ''),
    nullif(p_variety->>'duration_min_days', '')::integer,
    nullif(p_variety->>'duration_max_days', '')::integer,
    v_conf,
    coalesce(nullif(p_variety->'notes', 'null'::jsonb), '[]'::jsonb),
    coalesce(nullif(p_variety->'synonyms', 'null'::jsonb), '[]'::jsonb),
    coalesce(nullif(p_variety->'evidence_source_ids', 'null'::jsonb), '[]'::jsonb),
    coalesce((p_variety->>'active')::boolean, true),
    now()
  )
  on conflict (variety_id) do update set
    crop_id = excluded.crop_id,
    name_en = excluded.name_en,
    name_kh = excluded.name_kh,
    khmer_name_status = excluded.khmer_name_status,
    general_group = excluded.general_group,
    maturity_group = excluded.maturity_group,
    photoperiod_sensitive = excluded.photoperiod_sensitive,
    seasons = excluded.seasons,
    variety_status = excluded.variety_status,
    duration_min_days = excluded.duration_min_days,
    duration_max_days = excluded.duration_max_days,
    confidence = excluded.confidence,
    notes = excluded.notes,
    synonyms = excluded.synonyms,
    evidence_source_ids = excluded.evidence_source_ids,
    active = excluded.active,
    updated_at = now();

  perform public.admin_log(
    'upsert_crop_variety', 'crop_variety', null,
    jsonb_build_object('variety_id', v_id, 'crop_id', v_crop_id, 'name', v_name_en)
  );
end $$;

create or replace function public.admin_set_crop_variety_active(p_id text, p_active boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_super_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  update public.crop_varieties set active = coalesce(p_active, true) where variety_id = p_id;
  if not found then raise exception 'variety not found'; end if;
  perform public.admin_log(
    'set_crop_variety_active', 'crop_variety', null,
    jsonb_build_object('variety_id', p_id, 'active', coalesce(p_active, true))
  );
end $$;

create or replace function public.admin_delete_crop_variety(p_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  if not public.is_super_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select name_en into v_name from public.crop_varieties where variety_id = p_id;
  if not found then raise exception 'variety not found'; end if;
  delete from public.crop_varieties where variety_id = p_id;
  perform public.admin_log(
    'delete_crop_variety', 'crop_variety', null,
    jsonb_build_object('variety_id', p_id, 'name', v_name)
  );
end $$;

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('admin_upsert_crop_variety', 'admin_set_crop_variety_active', 'admin_delete_crop_variety')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;

-- Verify:
--   select count(*) from public.crop_varieties;   -- 56 after the first run
--   select crop_id, count(*) from public.crop_varieties group by crop_id order by crop_id;
--   select variety_id, name_en, crop_id from public.crop_varieties order by crop_id, name_en limit 10;