# Ceres / NDVI Crop Monitor — AI Context Handoff

**Use this file first.** If a future AI session needs to understand the app quickly, point it here. It is the shortest accurate map of the product, the code, the current state, and the rules for changing it.

**Last updated:** 2026-12-11  
**Repo:** `D:\SAAS\NDVI`  
**App root:** `D:\SAAS\NDVI\ndvi-monitor`  
**Supabase project ref:** `wopwwtnvqyomiwbsxiks`  
**Remote note:** GitHub reports the canonical repo as `https://github.com/MrChetra007/ceres.git`.  
**Audit fix branch:** `fix/audit-2026-11` (see `git log` for the latest commit). Read `docs/FIX_REPORT.md` for the exact changes, SQL/deploy order and verification status.

---

## 1. What the app is

Ceres is a satellite crop-health monitor for farmers in Cambodia, built around real Sentinel-2 data and Supabase. It launched with a rice focus, but it is **not rice-only**: users can monitor many crops — corn/maize, beans/soybean, cassava, mango, cashew, banana, vegetables, and anything else they type. Rice gets a dedicated growth-stage model; every other crop uses a generic vegetative cycle.

Core user flow:

1. Sign in with email/password (Supabase Auth).
2. Draw a field polygon/rectangle on a Leaflet map.
3. Set crop and planting date.
4. View monthly NDVI / NDWI / LSWI / SAVI / EVI / GNDVI / GCI / NDRE / RVI / true-color layers.
5. Get a field health status, trend chart, rainfall context, stress alert, and AI-written advisory.
6. Receive Telegram alerts.
7. For CamDX: tag the field with official Province > District > Commune > Village codes, optionally consent to share anonymized health, and let extension officers see commune-level summaries at `/government`.

The important product distinction: **Ceres is not just a map viewer.** It is a field record system + satellite pipeline + alerting system + (now) a two-sided CamDX data exchange.

### Crop support

- **Any crop is allowed.** The field form accepts free text (Khmer or English) and keeps what the user typed in `crop_name`; `crop_english` is the normalized English key that drives growth stages and AI prompts (`src/services/crops.js`).
- **Known crops** (autocomplete chips) come from the managed `public.crops` table (`migrations/027_crop_calendar.sql`, seeded from `docs/reference/ceres_cambodia_crop_calendar.json`): 63 crops + a few legacy extras (potato, tobacco, vegetables, beans, pineapple, lotus), bilingual Khmer/English. A `super_admin` manages them in Admin → Crops (add/edit/delete/active). On sign-in the app loads the table via `src/services/cropCatalogApi.js`; the bundled `src/data/cropCalendar.js` remains the offline/pre-login fallback. The picker shows the usual planting window and typical duration while you choose. Free text is still accepted for any unlisted crop.
- **Crop calendar in the field panel:** `src/services/cropCalendar.js` resolves the field's crop (specific rice variety from `crop_name`, else `crop_english`) against the loaded catalogue (DB first, bundled dataset fallback) and shows planting/harvest windows, duration and confidence as broad national context — never a decision input. `Consult AI` receives a compact calendar summary (`cropCalendar`); the model may use it as context but must never change the DECISION tier.
- **Stage models:** rice (or no crop set — the historical default) uses `RICE_GROWTH_STAGES`; every other crop uses `GENERIC_GROWTH_STAGES` in `src/data/stages.js` (re-exported by `src/config.js`), selected through `isRiceCrop()`.
- **Season tips** already ship rice vs generic wording (`season.tip_<phase>_<rice|generic>`), so non-rice crops get generic timing guidance rather than paddy-specific advice.
- **Brand:** the UI, page title and manifest now present the app as "NDVI Crop Monitor". Older docs/filenames may still say "NDVI Rice Monitor" — that is legacy, not a functional limit.

---

## 2. Current state (as of 2026-12-11)

### Working / complete

- NDVI / NDWI / LSWI / SAVI / EVI / GNDVI / GCI / NDRE / RVI / true-color map layers
- Time slider, latest view, scene counts, cloud-blocked and radar fallback states
- Field draw/save/edit/delete and dashboard
- Growth-stage-aware health status
- Trend chart, PNG/PDF export
- CHIRPS rainfall context and dry-month markers
- Open-Meteo 5-day forecast
- Telegram linking + scheduled `ee-alerts-worker`
- Email/password auth
- Multi-crop support (2026-11-25, expanded 2026-12-11):
  - free-text crop picker backed by the managed `public.crops` catalogue (63 crops + legacy extras); rice uses the 6-stage model, everything else a generic 3-stage cycle
  - UI, page title, manifest and docs are crop-neutral ("NDVI Crop Monitor")
- Super-admin console + managed crop calendar (2026-12-11):
  - `/admin` (super_admin only): users/roles, subscriptions, fields, crops, alerts + worker trigger, audit log
  - `public.crops` table seeded from the research calendar; admin can add/edit/activate/delete crops; the client loads it on sign-in with the bundled dataset as fallback
  - see §6.1 and `docs/features/super-admin-role-plan.md`
- Time-lapse performance (2026-11-25):
  - load-aware playback with 3-month prefetch, in-flight prefetch reuse and a stale-response guard
  - playback also waits for Leaflet's visible tiles to finish loading, not just the `ee-data` response
  - `ee-data` month cache now serves any cached mode (not just optical), and cold tiles run the scene-count + valid-fraction evaluations in parallel
  - persistent IndexedDB tile cache (`src/services/tileCache.js`) reuses resolved month tiles across reloads within a 2h/20min TTL
- CamDX Phase 0–6 implementation:
  - admin-boundary tables + 36-file seed
  - location picker + consent
  - DataEF current conditions
  - extension-viewer role + commune summary RPC
  - demo shared fields
  - `/government` dashboard
  - DataEF province aliases
- Decision engine (Phase 1 — 2026-11-24):
  - deterministic `monitor` / `scout` / `act` recommendation from existing signals
  - in-app "What to do" card, decision-aware Consult AI, and tiered Telegram advisories
  - see the “Decision engine (Phase 1)” subsection below
- Feedback loop (Phase 2 — 2026-11-24):
  - "I checked my field" observations (tags / outcome / notes / photo) → `field_observations`
  - append-only action + feedback log → `field_actions` (done / snoozed / dismissed / rated)
  - Done / Snooze / Dismiss suppress repeat Telegram alerts; usefulness ratings are stored
  - see the “Feedback loop (Phase 2)” subsection below
- Today triage (Phase 3 — 2026-11-24, slice 1):
  - ranked top-3 "where to look first" list in the sidebar, reusing `buildDecision`
  - ranks by action tier, signal score and hectares, and shows the decision headline
- Telegram digest (Phase 3 — 2026-11-24, slice 2):
  - `ee-alerts-worker` sends one message per chat instead of one per optical field
- Seasonal timing nudges (Phase 3 — 2026-11-24, slice 3):
  - stage-timed "Season note" in the field panel + prompt context for AI/Telegram
  - timing only — never changes the action tier
- Clean exports (2026-11-24):
  - per-field JSON (`ceres.field.v2`) from the field panel and the export menu
  - readable PNG chart (white frame + title) and a multi-page PDF field report
- Audit fixes (2026-11-27, branch `fix/audit-2026-11`):
  - security: consult-ai field-ownership check; `migrations/023_lock_subscription_security.sql` closes self-service billing/role edits and privileged RPC calls; `testcommand.txt` untracked/ignored
  - indices: SAVI/EVI now scale Sentinel-2 B8/B4/B2 to reflectance; EVI clamped `[-1, 1]`; old SAVI/EVI caches invalidated by code/DB SQL
  - trend: one shared `calcTrendChange()` (`src/services/trend.js` + `_shared/trend.ts`) — latest clean point vs. closest-to-14-days, only in a 10–24 day window, cloud-blocked rows dropped
  - stages: the CLIENT rice table (`src/data/stages.js`, re-exported by `src/config.js`) is the single source; `_shared/growthStage.ts` is a parity-tested copy
  - harvest: `migrations/024_harvest_date.sql` adds `fields.harvest_date`; harvested fields show "Harvested", hide health/action surfaces, and are skipped by triage/alerts; earlier months stay viewable
  - freshness: hero always shows image date + age; maturity season note has a timing-only disclaimer; rainfall distinguishes loading / not loaded / unavailable / real 0 mm
  - export: `ceres.field.v2` adds normalized vs. raw AIM values, trend comparison dates/gap, harvest state, and `weather.rainfall_status`
  - tests: `npm test` (22 tests at the time) + `npm run build` pass on this branch

### Decision engine (Phase 1 — 2026-11-24)

Turns the metrics the app already has into one **actionable** recommendation instead of leaving the farmer to interpret indices.

- **Files (keep in sync):** `src/services/decision.js` (browser) and `supabase/functions/_shared/decision.ts` (Deno) are verbatim ports with the same rules — same pattern as `_shared/growthStage.ts` vs `src/config.js`. Change both together.
- **Output:** a structured card `{ tier, severity, urgency, timeWindow, headline, hypotheses, actions, verify, reason, flags, score }`. Text items are `{ key, params }` resolved through `decision.*` i18n keys (en/km) in the UI and an English map for LLM prompts.
- **Tiers:**
  - `monitor` — no evidence of a problem; keep normal practices and re-check next pass.
  - `scout` — uncertain/early signal; check the field before spending money. Includes below-expected, radar, no-data, and all low-confidence cases.
  - `act` — deliberately narrow: only a **stressed** field with a clear time-sensitive reason (high severity, a sensitive stage, or dry/wet at a water-hungry stage).
- **Hard rules:** low confidence, radar, and no-data never exceed `scout`; below-expected never reaches `act`; rain within ~3 days relieves a dry, non-stressed field (advises waiting). Hypotheses are always framed as possibilities, never diagnoses.
- **Where it is used:**
  - `FieldDetailPanel.vue` — "What to do" card on the NDVI tab (tier, action window, next steps; collapsible field-check / causes / why).
  - `consult-ai` — recomputes the decision server-side from `statusKey` + forecast + trend and injects a `DECISION` block into the prompt. The LLM may only **phrase** it.
  - `ee-alerts-worker` — computes the decision, prefixes every Telegram message with an authoritative `[Monitor]/[Check field]/[Act now]` tag (Khmer too), and appends a deterministic next step when the LLM falls back.
- **LLM contract:** the model must never upgrade/downgrade the tier, urgency, or recommended step. Thresholds live in `DECISION_THRESHOLDS` inside both decision files.
- **Verification:** `npm run build`, plus a Node parity test that runs the client and Deno modules over the same scenarios and asserts identical output.

### Feedback loop (Phase 2 — 2026-11-24)

Closes the loop between an advisory and what the farmer actually sees and does.

- **Migration:** `migrations/020_feedback_loop.sql` (run it before testing). Adds:
  - `field_observations` — one "field check": `tags` (`water`/`weed`/`pest`/`disease`/`nutrient`/`other`/`none`), `outcome` (`improved`/`same`/`worse`/`unknown`), `notes`, optional `photo_path` in the existing private `field-photos` bucket, `source`.
  - `field_actions` — append-only log: `status` (`done` / `snoozed` / `dismissed` / `rated`), `decision_tier`, `action_key`, `useful`, `reason`, `snooze_until`, optional `alert_id`.
  - Owner-only RLS. Inserts require the field to be owned by `auth.uid()` (and, when set, the alert to belong to the same owner).
- **UI**
  - `FieldObservationModal.vue` + the "Field checks" card in `FieldDetailPanel.vue`: record a check with a camera photo; the last 3 are shown with tags/outcome/notes.
  - Decision card footer: **Done** / **Snooze 3 days** / **Dismiss**, plus a usefulness rating (thumbs up/down, optional reason).
- **Worker suppression:** `ee-alerts-worker` reads the latest `done` / `snoozed` / `dismissed` row per field before doing any Earth Engine work and skips the message:
  - `snoozed` → skip until `snooze_until`
  - `dismissed` → skip for 7 days
  - `done` → skip for 3 days
  - `rated` → never suppresses
- **Notes:** a later rating does not cancel a snooze/dismiss — the worker filters to the three acknowledgement statuses. If migration 020 is not applied, the worker treats it as "no acknowledgement" (non-fatal) and the UI inserts fail.

### Today triage (Phase 3 — slice 1, 2026-11-24)

`TodayTriage.vue` (rendered at the top of `Sidebar.vue` when there are 2+ fields) closes the "which field should I look at first?" gap.

- Reuses `buildDecision` per field from data already in memory: `fieldStatus`, `fieldTrends`, growth stage, confidence and area. **No extra Earth Engine calls** — it deliberately omits per-field rainfall/forecast; open the field for the full decision.
- Ranks actionable fields (`act` > `scout`, then signal score, then capped hectares) and shows the top 3 with the decision headline and tier.
- Shows a calm "all fields look normal" state when every field is `monitor`; hidden for single-field users.
- Seasonal timing nudges are still pending for Phase 3.

### Telegram digest (Phase 3 — slice 2, 2026-11-24)

`ee-alerts-worker` now buffers optical NDVI advisories per Telegram chat and sends:

- one message as before when a farmer has a single optical field;
- one digest — `Today's field update (N fields):` followed by `• [tier] Field: …` — when there are several.

Details:

- Each item is capped at 500 chars, the whole digest at 3,800 (Telegram's limit is 4,096). Overflow becomes `…and N more field(s)`; fields omitted from an over-long digest are logged with `telegram_sent = false` because they were not delivered.
- `alerts_log` still gets one row per field with that field's **individual** message (per-field history/audit) plus the real delivery flag.
- `no_data` and radar-only messages still send individually — those branches are separate; the digest currently covers the optical NDVI path.

### Seasonal timing nudges (Phase 3 — slice 3, 2026-11-24)

Stage-based timing guidance shown as a "Season note" card in `FieldDetailPanel.vue` and fed to the AI prompts.

- `src/services/season.js` + `supabase/functions/_shared/season.ts` classify the stage into `establishment` / `vegetative` / `reproductive` / `grainfill` / `maturity`, with rice vs generic wording. Keep the two files in sync.
- Examples: first top-dressing/weeding window, water-sensitive weeks, maintain moisture during grain fill, drain 1–2 weeks before harvest.
- `consult-ai` and `ee-alerts-worker` add a `SEASON NOTE` block to the prompt; the model may phrase it but must never let it override the `DECISION` block. The deterministic Telegram fallback does not append it.
- i18n keys: `season.heading`, `season.window_*`, `season.tip_<phase>_<rice|generic>`.
- Hidden pre-planting, when there is no planting date (no stage to time), and when the viewed month is harvested.

### Exports (2026-11-24)

- **Per-field JSON:** `src/services/fieldExport.js` builds a clean `ceres.field.v2` document: field metadata + location names/codes + centroid, `harvest_date`, current index/status/stage/confidence, `current.harvested`, decision (tier + localized next steps/checks), season note, AIM (when the panel has it), rainfall + forecast + official current conditions, the trend series, and field-check observations. Exposed from the field-panel header download icon and the export menu (menu path exports the canonical NDVI trend without panel-only extras).
  - `aim.components` are normalized 0..1; `aim.raw_values` are the un-normalized index readings.
  - `trend` includes `change_14d_pct`, `compared_from`, `compared_to`, `gap_days`, `points`.
  - `weather` includes `rainfall_21d_mm` + `rainfall_status` (`ready` / `unavailable` / `not_loaded`).
  - When the field is harvested: `current.status = 'harvested'`, `decision = null`, `season_note = null`, `aim = null`; the trend/points remain.
- **PNG:** `store.exportChart` composites the active chart canvas (large modal if open, else the panel) onto a white page with the field name/index title, so it is readable outside the dark UI.
- **PDF:** `store.exportPdf` writes a multi-page field report (field/crop/area/planting/location, latest value + status + confidence, 21-day rainfall, chart, index explanation, data-source footer). It checks page space before each block.
- **Notes:** both PNG/PDF use the chart currently on screen (`state.chartData`); without a loaded chart they show a toast. PDF text is English because jsPDF's built-in font cannot render Khmer.

### Operational steps still required when testing CamDX

If not already done on the target database:

1. Run `migrations/019_roles_and_commune_summary.sql`.
2. Grant the extension role:

```sql
update public.profiles
set role = 'extension_viewer'
where id = '<extension-viewer-user-uuid>';
```

3. Run `migrations/seed/demo_shared_fields.sql`.
4. Deploy `dataef-weather` and `ee-alerts-worker` if not already deployed.
5. Test `/government` as the extension viewer and as a normal farmer.

### Known project status

- `018_admin_boundaries.sql` applied.
- Admin seed is split into `migrations/seed/` because the single 1.3 MB SQL file exceeded the Supabase SQL Editor limit.
- Expected seed counts: **25 provinces, 210 districts, 1,661 communes, 14,512 villages**.
  - DataEF source has 14,576 villages but contains 54 duplicate codes, one malformed code (`0506140-`), and 9 orphan villages under missing commune `120913`.
  - Duplicates/malformed/orphan rows are intentionally skipped.
- `ee-data` **v70** was deployed 2026-11-25 with GCI + NDRE (both visual-only) plus all v68/v69 tile-cache and parallel-evaluation work. That note is historical: the audit branch adds the SAVI/EVI reflectance fix, the shared trend helper and the `s2Collection` bulk-trend mask; **those changes are not verified as deployed from this environment**. Deploys use `supabase/functions/ee-data/index.ts`; the stale `index.js` has all caching disabled.
- `migrations/021_add_gci_index.sql` and `022_add_ndre_index.sql` applied: both `ee_tile_cache` and `ee_trend_cache` index CHECK constraints now include `gci` and `ndre`.
- Audit migrations **023** (subscription/security) and **024** (harvest date) are in the repo but were **not applied here**. Apply 023/024, deploy `ee-data` + `consult-ai` + `ee-alerts-worker` + the matching client build, then invalidate the SAVI/EVI cache rows — see `docs/FIX_REPORT.md` §7 for the order.
- **Admin console (`super_admin`):** `migrations/025_super_admin.sql` adds the role, `profiles.email`, `admin_audit_log` and the guarded `admin_*` RPCs; `027_crop_calendar.sql` adds the managed `crops` table. The `/admin` UI (users/roles, subscriptions, fields, crops, alerts, audit) is built on the client. **025/026/027 are not applied here** — apply 025, promote the first admin, then 026/027 and deploy the client build. See `docs/features/super-admin-role-plan.md`.
- Tests: `npm test` runs `tests/trend.test.js`, `tests/stages.test.js`, `tests/harvest.test.js`, `tests/crops.test.js` (31 tests). `npm run build` is still the frontend smoke check; it does not type-check Edge Functions.
- Stale `index.js` duplicates still exist beside `ee-data`, `consult-ai` and `ee-alerts-worker`; which entrypoint is live is **unverified**. Deploy/verify the `.ts` files explicitly.
- PWA files exist but are **disabled** intentionally.

---

## 3. Tech stack

| Layer | Tool |
|---|---|
| Frontend | Vue 3 + Vite |
| Map | Leaflet 1.9.4 + leaflet-draw 1.0.4 (CDN globals) |
| Charts | Chart.js |
| PDF | jsPDF |
| Geocoding | Nominatim |
| Auth/DB | Supabase (Postgres + email/password Auth) |
| Satellite compute | Google Earth Engine via `ee-data` Edge Function |
| Alerts | `ee-alerts-worker` + Telegram Bot API |
| AI advisory | `_shared/llm.ts` → Gemini → DeepSeek → Qwen fallback |
| Weather | Open-Meteo (forecast), CHIRPS/IMERG (rainfall), DataEF (official current conditions) |
| Admin data | DataEF 2025 lists, seeded into Supabase |

---

## 4. Repo layout

```text
ndvi-monitor/
├── index.html
├── vite.config.js
├── src/
│   ├── main.js
│   ├── App.vue
│   ├── store.js                 # all app state + business logic
│   ├── config.js                # indices, thresholds, URLs, presets (re-exports stages)
│   ├── data/stages.js           # rice + generic growth-stage source of truth
│   ├── data/cropCalendar.js     # bundled crop catalogue fallback (generated)
│   ├── router/index.js          # /, /map, /government, /admin, /pricing, /billing
│   ├── components/              # map, panels, sidebar, modals, pickers
│   ├── views/                   # public/, farmer/, government/, admin/, legacy/ (role-grouped)
│   ├── services/
│   │   ├── earthEngine.js       # thin client for ee-data
│   │   ├── supabase.js          # Supabase client + auth + field/area CRUD
│   │   ├── admin.js             # admin_* RPC / crops client wrappers
│   │   ├── crops.js             # crop-name normalization + picker options
│   │   ├── cropCalendar.js      # crop calendar catalogue + window helpers
│   │   ├── cropCatalogApi.js    # loads public.crops on sign-in
│   │   ├── tileCache.js         # persistent IndexedDB tile cache (IndexedDB → ee-data)
│   │   ├── idbCache.js          # generic IndexedDB TTL cache (bundle/AIM/weather/observations)
│   │   ├── adminBoundaries.js   # Province/District/Commune/Village lookups
│   │   ├── dataefService.js     # DataEF current-conditions proxy client
│   │   ├── weatherService.js    # Open-Meteo forecast
│   │   ├── decision.js          # Phase 1 decision engine (client mirror)
│   │   ├── trend.js             # bounded 14-day trend helper (client mirror)
│   │   ├── harvest.js           # harvest-date state helpers
│   │   ├── season.js            # Phase 3 seasonal timing (client mirror)
│   │   ├── fieldExport.js       # per-field JSON export (ceres.field.v2)
│   │   └── geocode.js           # Nominatim reverse geocode
│   ├── i18n/en.js               # English
│   ├── i18n/km.js               # Khmer
│   └── styles/                  # design tokens + component CSS
├── supabase/functions/
│   ├── ee-data/                 # Earth Engine proxy for map/trends/status
│   ├── ee-alerts-worker/        # nightly Telegram advisories
│   ├── dataef-weather/          # JWT proxy for DataEF current conditions
│   ├── consult-ai/              # AI agronomist
│   ├── telegram-webhook/        # bot linking/photos
│   ├── trigger-alerts-worker/   # service-role-only manual trigger
│   └── _shared/                 # llm, weather, dataef, cloudMask, growthStage, decision, trend, season
├── migrations/                  # schema + feature migrations
│   └── seed/                    # admin data, demo data, verify_seed.sql
└── docs/                        # project docs
```

---

## 5. Architecture / data flow

```text
Browser (Vue)
  ├── Supabase Auth / Postgres / RLS
  ├── supabase.functions.invoke('consult-ai')
  ├── supabase.functions.invoke('dataef-weather')
  └── fetch ee-data with Supabase JWT
          ├── Earth Engine (Sentinel-2 / Sentinel-1)
          └── Supabase service-role caches

ee-data
  ├── authenticates with EE_SERVICE_ACCOUNT_KEY
  ├── computes index tiles/trends/status/observations/rainfall
  └── writes ee_tile_cache / ee_trend_cache / ee_observation_cache

ee-alerts-worker
  ├── service-role read of all fields with linked Telegram
  ├── reads admin_provinces for DataEF names
  ├── calls EE for status + radar fallback
  ├── calls CHIRPS for 21-day rainfall
  ├── calls Open-Meteo for 5-day forecast
  ├── calls DataEF for official current conditions
  ├── builds LLM advisory
  └── sends one Telegram message/digest per chat + logs alerts_log
```

The **decision engine** sits beside this flow: it consumes the same status/confidence/growth-stage/rainfall/forecast/trend values and produces the `monitor` / `scout` / `act` recommendation used by the field-detail card, Consult AI, and the alerts worker. The browser and Edge Functions must use the matching modules (`src/services/decision.js` and `_shared/decision.ts`). The recent-trend input uses `src/services/trend.js` / `_shared/trend.ts`; the alerts worker skips fields whose `harvest_date` has arrived before spending Earth Engine work.

The browser never authenticates directly with Earth Engine.

---

## 6. Auth, roles, and privacy

- Auth is **email/password**, not magic link.
- Google OAuth is disabled/commented out.
- `profiles` extends `auth.users`.
- Roles:
  - `farmer` (default)
  - `extension_viewer`
  - `super_admin` (admin console — see §6.1)
- Role changes are manual in SQL; users cannot change their own role.
- RLS is owner-only for `fields`, `aois`, `alerts_log`, `profiles`, and `billing_events`.
- `get_commune_stress_summary()` is a `security definer` RPC:
  - only callable by `extension_viewer` or `super_admin` (widened in migration 026)
  - returns commune aggregates only
  - suppresses groups with fewer than 3 shared fields
  - returns `includes_demo` instead of demo field names
  - never returns names, owner IDs, geometry, or coordinates
- The `/government` route guard is UX only; the database RPC is the real boundary.
- Self-service billing/role edits: `migrations/023_lock_subscription_security.sql` adds the `protect_profile_billing` trigger and revokes the privileged RPCs (`set_subscription_tier`, `upgrade_my_subscription`, `finalize_aba_payment`, `redeem_link_code`, `cleanup_expired_link_codes`) down to `service_role`; `cancel_my_subscription` stays available to authenticated users. **Apply 023** — until then the old “update own profile” hole remains. `consult-ai` also verifies the JWT user owns the requested `fieldId` before any service-role read/write.
- The role guard from 019 remains: users cannot change their own `role`.

### 6.1 Admin console (`super_admin`) — built, migration not applied

- `/admin` (lazy route) is guarded to `super_admin`; the link appears in the TopBar menu. `super_admin` may also view `/government` — `migrations/026_admin_government_access.sql` widens the `get_commune_stress_summary()` role check from `extension_viewer` to include `super_admin`.
- All admin data access goes through guarded `SECURITY DEFINER` RPCs from `migrations/025_super_admin.sql`: users/roles, subscriptions + billing history, fields view/edit/delete, alerts list + worker trigger, and the audit log. Every RPC re-checks `is_super_admin()`; no broad RLS was added and no service-role key reaches the browser.
- **Crop calendar management:** `migrations/027_crop_calendar.sql` adds the readable `public.crops` table (authenticated SELECT only) plus guarded `admin_upsert_crop` / `admin_set_crop_active` / `admin_delete_crop` RPCs. Admin → Crops edits the catalogue; saving refreshes the client catalogue via `src/services/cropCatalogApi.js`.
- `profiles.role` now allows `super_admin`; `profiles.email` is added/backfilled; `admin_audit_log` records every mutation. The role/email guard was switched from `auth.role()` to `current_user` so definer RPCs can write while direct user edits stay blocked.
- **025 / 026 / 027 are in the repo but NOT applied here.** Apply 025, promote the first admin with `update public.profiles set role='super_admin' where id='<uuid>';`, then apply 026 and 027. The worker button also needs the Vault `service_role_key` secret (003).
- Frontend: `src/services/admin.js` wrappers + `src/views/admin/AdminDashboard.vue` (`AdminSubscriptionModal`, `AdminFieldModal`, `AdminCropModal`); EN/KM `admin.*` strings.
- Plan/build log: `docs/features/super-admin-role-plan.md`.

---

## 7. Field data model (important columns)

`fields`:

```text
id, owner_id, name, geojson, area_ha, planting_date, planting_date_source,
harvest_date,
notes, created_at, updated_at, aoi_id,
centroid_lat, centroid_lng, next_expected_pass, imagery_source,
crop_name, crop_english,
province_code, district_code, commune_code, village_code,
share_with_authorities
```

There are **no address columns** (no province/district name stored). Location is official codes + centroid. Human-readable names are resolved from `admin_*` tables at read time.

Crop rules:

- `crop_name` is exactly what the user typed; `crop_english` is the normalized key (`null` when an unrecognized Khmer name has no English mapping).
- A null/empty crop is treated as rice for growth stages (the historical default). This is a fallback, not a product restriction.
- Any crop string is accepted. The picker/autocomplete is the `public.crops` catalogue managed in Admin → Crops (migration `027_crop_calendar.sql`), with the bundled `src/data/cropCalendar.js` as the fallback. `KNOWN_CROPS` is gone; use `getKnownCrops()` from `src/services/crops.js`.

Location rules:

- `share_with_authorities` defaults false.
- It can only be true when `commune_code` is set.
- Clearing commune clears consent.
- Old fields with null location remain valid.

Harvest rules:

- `harvest_date` is nullable; if both dates are set, it must be `>= planting_date` (migration 024 CHECK constraint).
- Once `today >= harvest_date`, the field is harvested: the hero shows **Harvested**, AIM/decision/stress/season/stage/confidence/benchmark are hidden, and triage + the alerts worker skip it. Earlier-month views remain in the normal health view.
- A future planned harvest date does not mark the field harvested yet.
- JSON export exposes `field.harvest_date` and `current.harvested`; `decision`, `season_note` and `aim` are `null` when harvested.
- `get_commune_stress_summary()` does **not** filter harvested fields (they still count in `field_count` and their last alert status). Add `(f.harvest_date is null or f.harvest_date > current_date)` to the `shared` CTE if the government summary should exclude them; see `FIX_REPORT` §6.

Phase 2 feedback tables:

```text
field_observations (id, field_id, owner_id, observed_on, tags text[], outcome, notes, photo_path, source, created_at)
field_actions      (id, field_id, owner_id, alert_id, decision_tier, action_key, status, useful, reason, snooze_until, notes, created_at)
```

Admin tables:

```text
admin_provinces (code, name_kh, name_en)
admin_districts (code, province_code, name_kh, name_en)
admin_communes  (code, district_code, province_code, name_kh, name_en)
admin_villages  (code, commune_code, district_code, province_code, name_kh, name_en)
```

Codes are TEXT with leading zeros. Never convert them to numbers.

---

## 8. Satellite/status pipeline

- `ee-data` is the only Earth Engine compute path.
- Indices: `ndvi`, `ndwi`, `lswi`, `savi`, `evi`, `gndvi`, `gci`, `ndre`, `rvi`, `truecolor`. GCI = (NIR / Green) − 1 and NDRE = (NIR − RedEdge) / (NIR + RedEdge) are **visual-only** (not in decisions/alerts/health score). NDRE uses B5 (20 m), so its effective detail is 20 m.
- **SAVI/EVI scaling:** Sentinel-2 SR is DN; SAVI/EVI contain additive terms, so `applyIndex` divides B8/B4/B2 by `10000` before the expressions and clamps EVI to `[-1, 1]`. Ratio indices (NDVI/NDWI/LSWI/GNDVI) are scale-invariant and deliberately untouched. Invalidate SAVI/EVI cache rows after deploying this `ee-data`.
- Cloud policy: Sentinel-2 scene cloud cover < 40% is “clean”; radar fallback uses Sentinel-1 RVI.
- **Recent trend:** `src/services/trend.js` + `_shared/trend.ts` (`calcTrendChange`) compare the latest **clean** point with the clean point **closest to 14 days** earlier, only if the gap is 10–24 days. Cloud-blocked rows (`cloudPct >= 40` or `status === 'blocked'`) are dropped first; otherwise return null. Used by export, field panel, triage, consult-ai and the alerts worker (which keeps its “positive = fall” prompt wording). Export includes `compared_from` / `compared_to` / `gap_days`.
- Radar substitution is **NDVI-only**. NDWI/LSWI/SAVI/EVI/GNDVI/GCI/NDRE return honest no-data.
- Field status comes from shared growth-stage logic:
  - `_shared/growthStage.ts`
  - `src/data/stages.js` (re-exported by `src/config.js`)
- Rice (or no crop set) uses `RICE_GROWTH_STAGES`; every other crop uses the day-based `GENERIC_GROWTH_STAGES`. The switch is `isRiceCrop(cropEnglish)` from `src/services/crops.js`. Non-rice crops never get paddy-specific stages or rice season tips. The client tables in `src/data/stages.js` (re-exported by `src/config.js`) are the source of truth; `_shared/growthStage.ts` is a parity-tested copy (`tests/stages.test.js` asserts both rice and generic tables plus `stageForDay` for days 0–200).
- `ee-alerts-worker` tries a 14-day window first, widens to 90 days, then radar.
- Harvested fields are skipped by the worker before any Earth Engine call or Telegram message (and by `TodayTriage`), based on `harvest_date <= today`.
- `alerts_log.status` values: `healthy`, `below_expected`, `stressed`, `radar_flag`, `no_data`.
- Decision engine (Phase 1): `src/services/decision.js` + `_shared/decision.ts` convert that status + confidence + stage + rainfall + forecast + NDVI trend into `monitor` / `scout` / `act`. `act` requires a stressed reading with a clear time-sensitive reason; radar, no-data and low-confidence cap at `scout`.

---

## 9. Weather sources

- **Open-Meteo** — 5-day forecast at field centroid. Frontend + worker.
- **CHIRPS** — 21-day rainfall total in worker; monthly dry-month flags in `ee-data`.
- **GPM IMERG** — trailing rainfall in `ee-data` for the field panel.
- **Rainfall UI state:** `state.rainfallStatus` is `idle` (not requested), `loading`, `ready` (a number, including `0 mm`) or `unavailable`. The field panel shows these honestly; the menu JSON export fetches if not loaded and writes `weather.rainfall_status` (`ready` / `unavailable` / `not_loaded`).
- **DataEF** — official **current province conditions** only. Not a forecast.
  - `_shared/dataef.ts`
  - `dataef-weather` Edge Function
  - 30-minute cache, 8-second timeout, stale fallback
  - aliases for mismatched province names
  - `Stung Treng` currently has no working DataEF weather spelling

Never describe DataEF current conditions as a forecast. Open-Meteo is the only forecast.

---

## 10. CamDX layer

Admin lists are **static yearly reference data** seeded into Supabase. Do not call DataEF admin endpoints from the UI. Weather is live and goes through `dataef-weather`.

Seed workflow:

1. Run `migrations/018_admin_boundaries.sql` (already done on the current project).
2. Run files in `migrations/seed/` in numeric order.
3. Use `migrations/seed/verify_seed.sql` to identify MISSING/PARTIAL files.
4. Demo data: `migrations/seed/demo_shared_fields.sql`.
5. Role: `migrations/019_roles_and_commune_summary.sql`.

The SQL Editor rejects very large queries, so seed files are split into small chunks. Each file is an upsert by `code` and safe to re-run.

Demo data caveat: the demo seed is owned by the first `extension_viewer` profile. It creates `[DEMO]`-prefixed fields, all shared, with matching `alerts_log` rows. The summary function returns `includes_demo` so the UI can show “Includes demo data” without exposing names.

Harvest caveat: `get_commune_stress_summary()` has no harvest filter, so harvested shared fields still count in `field_count` and contribute their latest `alerts_log` status. Add `(f.harvest_date is null or f.harvest_date > current_date)` to its `shared` CTE if the ministry/NGO summary should exclude them.

---

## 11. Mobile/UI conventions

- Dark theme with design tokens in `src/styles/design-tokens.css`.
- Panels use the `.panel` pattern.
- Mobile rule: **one surface at a time**.
  - Selecting a field closes the fields drawer.
  - Opening observations closes drawers.
  - Opening the fields drawer closes detail/observations.
- Time panel defaults collapsed on phones.
- Drawers are full-width on phones.
- Field detail is static inside `CollapsibleDrawer`; do not reintroduce a nested fixed/blur panel.
- `env(safe-area-inset-bottom)` and `55dvh` are used for the bottom sheet.
- Keep both `en.js` and `km.js` updated. Do not hard-code English in components.
- The government dashboard is lazy-loaded from the router.
- Harvest date is edited from the field-panel metadata row (`FieldHarvestModal.vue`); the date picker's minimum is the planting date. The modal supports **Save** and **Clear**.
- Harvested view: the hero says **Harvested**, and AIM/decision/stress/season/stage/confidence/benchmark are hidden; chart, value, rainfall, forecast and observations remain. Earlier months stay in the normal health view.
- The hero always shows the image date + age (`field.image_date_age`); the maturity season note includes the timing-only disclaimer; rainfall shows loading / not loaded / unavailable / real `0 mm`.

---

## 12. Known gotchas / recent fixes

Do not reintroduce these:

- **Add-field bug:** `submitFieldForm` must pass `geojson` correctly to `saveField(name, geojson, plantingDate, cropRaw, location)`. This was broken and fixed.
- **Leaflet race:** Leaflet/leaflet-draw load from deferred CDN scripts. `LeafletMap.vue` waits for `window.L` and `L.Draw` before setup. Tile callbacks must tolerate `mapReg.map === null`.
- **Area switch:** selecting an AOI must detach the current field selection; otherwise the tile keeps rendering the field geometry.
- **Mobile overlay stacking:** do not auto-open the observations sheet and detail drawer together on phones.
- **Vite scan:** `vite.config.js` restricts `optimizeDeps.entries` to `index.html`; otherwise legacy prototype HTML causes a missing `three` dependency warning.
- **Caches:** `ee-data` server caches are split into three flags: `USE_EE_TILE_CACHE = true` (safe — keyed by `geometry_hash`), `USE_EE_TREND_CACHE = false` and `USE_EE_OBS_CACHE = false` (both keyed by `field_id` only; would serve stale values after a boundary edit until they gain a geometry hash or an edit-invalidation hook). Closed-month tile TTL is 2h, open-month 20min. Client caches are on: `USE_CHART_CACHE = true` (cleared on edit), weather 15-min cache, and `USE_AIM_CACHE = true` (key includes a geometry hash). Verify `ee_tile_cache` exists (run the `select`s in `015/016`) before relying on the tile cache. The audit branch bumped the IndexedDB tile cache to `DB_VERSION=2` and added `AIM_CACHE_VERSION='v2'`; the v1 SAVI/EVI values are dropped on the next load. After deploying the SAVI/EVI fix, also delete the server rows: `delete from ee_tile_cache where index in ('savi','evi'); delete from ee_trend_cache where index in ('savi','evi');`.
- **Decision engine duplication + LLM contract:** `src/services/decision.js` and `supabase/functions/_shared/decision.ts` must stay identical (same pattern as `growthStage.ts`). The LLM may only phrase the result; it must never change the tier, urgency, or next step. `act` requires a stressed field; low-confidence/radar/no-data cap at `scout`.
- **Phase 1 deploy order:** deploy `consult-ai` and `ee-alerts-worker` together with the client build so the Telegram tier tag, AI prompt and the "What to do" card agree. For the 2026-11 audit, deploy `ee-data` as well, and apply **024 before the new worker** (it selects `harvest_date`). Stale `consult-ai/index.js` and `ee-alerts-worker/index.js` duplicates still exist — confirm Supabase deploys the `.ts` entrypoints.
- **Phase 2 migration required:** run `migrations/020_feedback_loop.sql` before testing field checks or alert suppression. Without it, `field_observations` / `field_actions` inserts fail and the worker silently treats every field as unacknowledged.
- **Suppression is by latest acknowledgement:** the worker queries `field_actions` filtered to `done` / `snoozed` / `dismissed`, so a later `rated` row never cancels a snooze. Keep that filter when adding new statuses.
- **Triage uses cached client state:** `TodayTriage.vue` ranks from `fieldStatus` / `fieldTrends` already loaded and intentionally skips rainfall/forecast to avoid an Earth Engine fan-out, so a field's full decision can differ slightly until opened.
- **Telegram digest scope:** only the optical NDVI path is digested (one message per chat); `no_data` and radar messages still send individually. Item cap is 500 chars, total 3,800; omitted fields log `telegram_sent = false`.
- **Time-lapse playback is load-aware:** `TimeControl.vue` advances only after `state.mainTileLoading` clears **and** Leaflet's visible overlay tiles finish (`mapReg.ndviLayer.isLoading()`), then holds the frame for a minimum time. It prefetches 3 months ahead via `prefetchIndexForMonth()`; `loadIndexForMonth` reuses an in-flight prefetch and uses `mainTileSeq` to drop out-of-order/stale responses. The 20s cap prevents one stuck tile from freezing playback, but do not replace this with a fixed `setInterval` — that is what made months skip before they loaded.
- **Persistent client tile cache:** `src/services/tileCache.js` stores whole-month tile responses in IndexedDB (60-entry cap, keyed by `index | year | month | geometry hash`). TTL matches `ee-data`: **2h closed / 20min open**. Do not cache pinned `sceneDate` requests or true-color, do not extend the TTL (signed EE URLs expire), and do not reuse a row after a geometry edit — the changed geometry produces a new key.
- **Server-side tile cache:** `ee_tile_cache` reads the newest cached mode (optical / radar_fallback / cloud_blocked / no_data) for month scrubs, `buildMaskedComposite` runs the scene count + valid-fraction evaluates in parallel, and the valid-fraction sample uses 20 m (not 10 m) because validity comes from 60 m s2cloudless + 20 m SCL.
- **Adding a new index:** update `src/config.js` (`INDICES` + VIS), `ee-data` (`BANDS`, `VIS`, `applyIndex`), `BandPanel.vue` tabs/tips, `MapLegend.vue` scale labels, `en.js`/`km.js` (`band.tip_*`, `index.*_title`, `aim.p_*`), `_shared/indexTranslations.ts`, and a migration extending the `index` CHECK constraints on `ee_tile_cache` and `ee_trend_cache`. GCI (migration 021) and NDRE (migration 022) are the worked examples; both are visual-only.
- **Season note is timing-only:** `src/services/season.js` and `_shared/season.ts` must stay in sync. It never changes tier/urgency; only the LLM prompts include it, not the deterministic Telegram fallback.
- **Chart sizing/range:** the field-panel canvas must stay inside `.chart-canvas-wrap` (not directly under `.chart-card`). Chart.js measures the canvas parent, so a direct child overflows below the header. The y-axis is per-index via `resolveYRange()` — never hard-code `0..1`, because NDWI/LSWI (and negative NDVI) would clip off the frame.
- **Exports:** PNG/PDF read the on-screen chart canvas (`trend-chart-large` when the modal is open, else `trend-chart`) and `state.chartData`; if either is empty they fail with a toast. The PNG is composited on white for readability. The JSON export is `ceres.field.v2`; it attempts rainfall when `state.rainfallStatus` is not ready (`ready`/`unavailable`/`not_loaded` is recorded in `weather.rainfall_status`) and remains best-effort for async weather/location/observations, never blocking the download.
- **PWA disabled intentionally:** manifest link and `attachPwa()` are commented out. Do not enable without dealing with stale service workers.
- **Secrets:** do not add service-role keys, bot tokens, or JWTs to code. `testcommand.txt` is now untracked and gitignored, but it remains in git history with a Telegram bot token + anon JWT. Rotate the bot token and purge the file from history (`git filter-repo --path ndvi-monitor/testcommand.txt --invert-paths`, then force-push); old clones still contain it.
- **Env mismatch:** `.env` uses `SUPABASE_URL` / `SUPABASE_ANON_KEY` without `VITE_`; `src/config.js` reads `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`, so hardcoded fallbacks are used.
- **Trend window (2026-11-27):** do not reintroduce “latest vs. the last point >=14 days earlier”. Use `calcTrendChange()` from `src/services/trend.js` / `_shared/trend.ts`: latest clean point vs. closest-to-14-days, accepted only when the gap is 10–24 days, cloud-blocked rows dropped. Export/panel/triage/consult-ai/worker all use it; export writes `compared_from`, `compared_to`, `gap_days`.
- **SAVI/EVI scaling (2026-11-27):** S2 bands are DN. `ee-data` `applyIndex` must divide B8/B4/B2 by 10000 for SAVI/EVI and clamp EVI to `[-1,1]`; ratio indices stay untouched. Re-run the SAVI/EVI cache delete after the ee-data deploy.
- **Stage tables (2026-11-27):** `src/data/stages.js` (re-exported by `src/config.js`) is the source of truth for rice + generic stages. `_shared/growthStage.ts` is a verbatim copy; `tests/stages.test.js` asserts table and `stageForDay` parity for days 0–200. Generic stage is `Flowering / Fruiting` on both sides. `primaryIndex` treats `Transplanting`/`Tillering` as early (SAVI).
- **Harvest state (2026-11-27):** migration 024 adds `fields.harvest_date`. Once `today >= harvest_date`, the panel shows Harvested and hides health/action surfaces; triage + alerts skip the field; earlier months stay viewable. `getFieldBundle`/export include the field. The government summary still counts harvested fields unless you add the optional filter from §10/`FIX_REPORT` §6.
- **Rainfall states (2026-11-27):** use `state.rainfallStatus` (`idle`/`loading`/`ready`/`unavailable`); a numeric `0` is `ready`, not a missing reading. The menu JSON export fetches rainfall if not loaded and writes `weather.rainfall_status`. Keep the offline/`Not loaded` vs `Data unavailable` distinction.
- **Export v2 (2026-11-27):** `ceres.field.v2` uses `aim.components` = normalized and `aim.raw_values` = raw; `trend` adds comparison dates/gap; harvested fields export `current.status='harvested'` with `decision`/`season_note`/`aim` null; `weather.rainfall_status` is present.
- **Consult-ai ownership:** do not remove the field-ownership check before its service-role reads/writes; it returns 403 for another user’s field id.

---

## 13. Commands

```powershell
cd D:\SAAS\NDVI\ndvi-monitor

npm install
npm run dev
npm run build
npm test

# Edge Function deploys (account must have access to project wopwwtnvqyomiwbsxiks)
# Deploy the .ts entrypoints; stale index.js duplicates still exist.
supabase functions deploy ee-data
supabase functions deploy dataef-weather
supabase functions deploy consult-ai
supabase functions deploy ee-alerts-worker
supabase functions deploy trigger-alerts-worker

# Audit migrations (owner runs; not applied by the AI)
psql -v ON_ERROR_STOP=1 -f .\migrations\023_lock_subscription_security.sql
psql -v ON_ERROR_STOP=1 -f .\migrations\024_harvest_date.sql
psql -v ON_ERROR_STOP=1 -f .\migrations\025_super_admin.sql
psql -v ON_ERROR_STOP=1 -f .\migrations\026_admin_government_access.sql
psql -v ON_ERROR_STOP=1 -f .\migrations\027_crop_calendar.sql

# Invalidate pre-fix SAVI/EVI server caches AFTER deploying ee-data
psql -v ON_ERROR_STOP=1 -c "delete from public.ee_tile_cache where index in ('savi','evi'); delete from public.ee_trend_cache where index in ('savi','evi');"

# Phase 2 feedback loop migration (run once on each database)
psql -v ON_ERROR_STOP=1 -f .\migrations\020_feedback_loop.sql

# Seed via psql, if using direct SQL
psql -v ON_ERROR_STOP=1 -f .\migrations\seed\001_admin_provinces.sql
# ... then 002, 003_*, 004_*
```

`npm test` (Node test runner, 31 tests) covers trend, stage parity, harvest state and the crop catalogue; `npm run build` is the frontend verification. Neither type-checks the Deno Edge Functions. Deploy `ee-data` + `consult-ai` + `ee-alerts-worker` with the matching client build; apply 024 before the new worker (it selects `harvest_date`).

---

## 14. Doc map

| File | Purpose |
|---|---|
| `ndvi-monitor/README.md` | Product overview / user-facing feature guide |
| `ndvi-monitor/docs/README.md` | Docs index |
| `ndvi-monitor/docs/PROJECT_CONTEXT.md` | This handoff |
| `ndvi-monitor/docs/roadmaps/CAMDX_HACKATHON_SPEC.md` | CamDX build spec |
| `ndvi-monitor/docs/reference/PROCESS.md` | Full build/phase log |
| `ndvi-monitor/docs/reference/current-process.md` | Recent debugging/deploy log |
| `ndvi-monitor/docs/reference/codebase-audit.md` | Deep read-only audit (2026-11-20) |
| `ndvi-monitor/docs/INVESTIGATION_REPORT.md` | 2026-11-27 evidence-backed investigation (23 questions) |
| `ndvi-monitor/docs/fixes/ceres-fix-prompt.md` | Owner-approved fix scope for Phases 1–4 |
| `ndvi-monitor/docs/FIX_REPORT.md` | What changed, test output, unverified items, SQL/deploy order, manual checklist |
| `ndvi-monitor/docs/prompts/camdx-slide-deck-prompt.md` | Hackathon slide-deck prompt pack |

---

## 15. How to work with the owner

- Prefer full-file rewrites when replacing a file, and copy-paste-ready commands.
- Read the relevant file in full before changing it.
- Do not refactor unrelated code.
- Do not silently “fix” things outside the requested scope; report them at the end.
- Do not claim something is deployed/tested unless it was actually verified.
- Before schema changes, check the next free migration number.
- Before adding a new index, location field, or page, check RLS and role boundaries.
- Keep changes mobile-safe and bilingual.

---

## 16. Quick smoke test

After any significant change:

```text
1. npm run build
2. Sign in with email/password.
3. Confirm map loads and slider changes months.
4. Open a field; confirm detail panel, chart, rainfall and forecast.
5. Save a new field with location + consent; confirm codes in `fields`.
6. Switch areas; confirm the field deselects and the area renders.
7. As extension_viewer, open /government; confirm summary + demo notice.
8. As farmer, confirm /government redirects to /map.
9. Confirm a field with no province hides the DataEF card.
10. Confirm mobile shows one overlay at a time.
11. On the NDVI tab, confirm the "What to do" card shows a tier, action window and next steps; confirm a cloud-blocked/radar month never shows "Act now".
12. Run the alerts worker; confirm Telegram messages start with a `[Monitor]` / `[Check field]` / `[Act now]` tag.
13. Open a field → "I checked my field"; add a tag, an outcome and a photo; confirm it appears under "Field checks".
14. Tap "Snooze 3 days"; run the alerts worker and confirm that field is skipped while other fields still send.
15. Rate the card (thumbs up/down); confirm the feedback row is stored and does not cancel a snooze.
16. With 2+ fields, open the sidebar and confirm "Today" lists the top actionable fields; clicking one opens it.
17. With 2+ optical fields linked to the same Telegram chat, run the worker; confirm one combined digest message instead of one message per field.
18. Open a field with a planting date; confirm the "Season note" window matches the growth stage (e.g. top-dressing while tillering, pre-harvest drain near maturity). Near maturity, confirm the timing-only disclaimer is shown.
19. Open a field → header download icon → confirm a readable JSON file with `field`, `current`, `decision`/`null`, `weather`, `trend`, and `observations`; confirm `schema = ceres.field.v2`, `aim.components` are 0..1, `aim.raw_values` are raw, and `weather.rainfall_status` is present.
20. Export PNG and PDF from the menu; confirm both are non-blank/readable and produce no console error.
21. Confirm SAVI/EVI are in the normal 0..1 range after the ee-data deploy; confirm old SAVI/EVI server/client caches were invalidated.
22. Open a field → metadata pencil → set a harvest date; confirm the hero shows Harvested and AIM/decision/stress/season/stage/confidence/benchmark disappear, while chart/rainfall/forecast/observations stay. Clear it and confirm health returns.
23. Scrub to a month before harvest: health/AIM/decision return. Harvest month/later: Harvested. Confirm Today triage and the alerts worker skip the harvested field; JSON export has `field.harvest_date` + `current.harvested`.
24. Confirm the hero always shows “Image <date> · N days old” (or “Image date unavailable”), and rainfall distinguishes loading / not loaded / unavailable / `0 mm`.
25. Security: with 023 applied, a direct `profiles` PATCH of `subscription_*`/`max_*` fails; privileged RPCs fail for authenticated; `consult-ai` returns 403 for another user’s field id.
26. `npm test` passes (trend, stage parity, harvest); `npm run build` succeeds.
27. As `super_admin`, open `/admin`; confirm overview stats, user search/role change, subscription edit, field edit/delete, crop add/edit/active/delete, alerts list + worker queue, and audit rows. As `farmer`/`extension_viewer`, confirm `/admin` redirects to `/map` and admin RPCs are rejected.
28. After editing a crop in Admin → Crops, confirm the crop picker / field calendar card reflects the change (the catalogue reloads from `public.crops`).
```
