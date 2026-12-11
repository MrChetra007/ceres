# Super-admin role — build plan

**Status:** Phase A complete (migration generated) · Phase B complete (frontend shell) · Phase C complete (users & roles) · Phase D complete (subscriptions & billing) · Phase E complete (fields view/edit) · Phase F complete (alerts & worker) · Phase G complete (audit log) · Phase H docs complete (DB apply + live smoke still pending)
**Created:** 2026-12-11
**Depends on:** `012_subscription_tiers.sql`, `014_aba_payway_integration.sql`, `019_roles_and_commune_summary.sql`, `023_lock_subscription_security.sql`
**Next free migration:** `025_super_admin.sql`

---

## 1. Goal

Add a real **`super_admin`** role and an `/admin` dashboard so a trusted operator can
manage other users without touching the database. Everything is enforced
**server-side**; the browser never receives a service-role key.

Scope the owner approved:

- **Users & roles** — list/search users, view profile + plan, change role.
- **Subscriptions & billing** — change tier/status/limits/renewal, view billing history + payments.
- **Fields (view/edit)** — list all users' fields, edit metadata, delete with confirm.
- **Alerts & worker** — view `alerts_log`, trigger the alerts worker on demand.
- **Audit log** — record every admin action and show it in the dashboard.

Decisions taken:

- **One new role:** `super_admin` (no separate `admin` level). `extension_viewer` stays read-only.
- **Enforcement:** `SECURITY DEFINER` RPCs with an `is_super_admin()` guard (same pattern as
  `get_commune_stress_summary`). No broad RLS policies, no new Edge Function required.
- **Role changes:** SQL-bootstrapped for the first admin, then through guarded RPCs.

---

## 2. Current state (why this is needed)

- Roles today: `farmer` (default) and `extension_viewer` — `migrations/019_roles_and_commune_summary.sql:14-15`.
- `extension_viewer` can only read `/government` (privacy-safe commune aggregates). No editing.
- Role is SQL-only and user-locked by `profiles_protect_role` (019) and `profiles_protect_billing` (023).
- There is **no admin UI**, no user/role/subscription/field management.
- `store.js` only maps `extension_viewer` vs `farmer` (`src/store.js` `loadSubscription`).

---

## 3. Database — `migrations/025_super_admin.sql`

### 3.1 Role model
- Extend the role check constraint to `('farmer','extension_viewer','super_admin')`.
- Add `profiles.email text`, backfilled from `auth.users`, so the admin user list does not
  need `auth.users` access at read time.
- Update `handle_new_user()` to store `NEW.email` on signup.

### 3.2 Fix the role trigger (critical)
`protect_profile_role()` currently blocks any role change when `auth.role() = 'authenticated'`.
That remains true inside a `SECURITY DEFINER` RPC, so it would block admin role edits.
Replace it with the `current_user in ('anon','authenticated')` pattern already used by
`protect_profile_billing` (023). Direct user edits stay blocked; definer RPCs (owner =
`postgres`) can write.

### 3.3 Helpers
- `public.is_super_admin() returns boolean` — `security definer stable`,
  `profiles.role='super_admin' and id=auth.uid()`.
- `public.admin_log(action, target_type, target_id, details)` — inserts into the audit table
  with `auth.uid()` + email. Not client-executable.

### 3.4 Audit table
`admin_audit_log(id, admin_id, admin_email, action, target_type, target_id, details jsonb, created_at)`.
RLS enabled, no public policies; read only through an admin RPC.

### 3.5 Read RPCs (all guarded by `is_super_admin()`)
| RPC | Returns |
|---|---|
| `admin_stats()` | users, fields, paid users, alerts 24h, super_admins |
| `admin_list_users(search, limit, offset)` | email, name, co-op, role, plan, limits, telegram, field count, created_at, total |
| `admin_list_fields(search, limit, offset)` | field metadata + owner email/name + crop/area/codes/dates |
| `admin_list_alerts(search, limit, offset)` | alerts_log + field name + owner email |
| `admin_list_billing_events(user_id, limit, offset)` | billing_events + user email |
| `admin_list_payments(user_id, limit, offset)` | payment_transactions + user email |
| `admin_list_audit_log(limit, offset)` | admin_audit_log rows |

### 3.6 Mutation RPCs (guard + audit, one transaction each)
| RPC | Notes |
|---|---|
| `admin_set_user_role(user_id, role)` | validates role; refuses demoting the last `super_admin` |
| `admin_set_subscription(user_id, tier, status, source, renews_at, max_aois, max_hectares, consult_ai)` | validates enums; writes `billing_events`; optional limit overrides |
| `admin_update_field(...)` | name, crop, planting/harvest, location codes, share flag; enforces harvest ≥ planting and consent rules |
| `admin_delete_field(field_id)` | confirm-only hard delete (cascades), audited |
| `admin_trigger_alerts_worker()` | `pg_net.http_post` to `ee-alerts-worker` using Vault `service_role_key`; clear error if not configured |

### 3.7 Grants
- `revoke all ... from public, anon` for every admin function; `grant execute ... to authenticated`
  (the internal guard is the boundary).
- `is_super_admin()` and `admin_log()` are revoked from clients (internal use only).
- No changes to existing owner-only RLS policies.

### 3.8 Bootstrap
```sql
-- run once in the SQL editor as postgres
update public.profiles set role = 'super_admin' where id = '<your-user-uuid>';
```

---

## 4. Frontend

| File | Change |
|---|---|
| `src/store.js` | map `super_admin` in `loadSubscription`; add `goToAdmin()` |
| `src/router/index.js` | add lazy `/admin` route; guard to `super_admin`; let `super_admin` also view `/government` |
| `src/components/TopBar.vue` | add "Admin" menu item for `super_admin` (desktop + mobile) |
| `src/services/admin.js` *(new)* | thin `sb.rpc('admin_*')` wrappers |
| `src/views/admin/AdminDashboard.vue` *(new)* | Overview / Users / Subscriptions / Fields / Crops / Alerts / Audit sections |
| `src/views/admin/AdminSubscriptionModal.vue` *(new)* | edit tier, status, renewal, limits |
| `src/views/admin/AdminFieldModal.vue` *(new)* | edit field metadata + location codes |
| `src/views/admin/AdminCropModal.vue` *(new)* | add/edit crops, names, aliases, planting/harvest windows |
| `src/i18n/en.js`, `src/i18n/km.js` | `admin.*` keys |
| `src/styles/admin.css` *(new, optional)* | admin page styling (design tokens) |

The dashboard follows `GovernmentDashboard.vue`'s page layout (dark theme, back-to-map,
language + sign-out) and stays mobile-safe.

---

## 5. Security rules

- Every RPC re-checks `is_super_admin()`; there is no anonymous path.
- No service-role key or broad RLS in the browser; data comes only through guarded functions.
- Cannot demote the last `super_admin`; role/subscription/field mutations are audited.
- Normal users still cannot edit their own `role`, billing, or entitlement columns.
- Emails are exposed only through admin RPCs.
- Admin account *deletion* is out of scope (auth accounts are not managed here).

---

## 6. Verification checklist

1. Apply `025_super_admin.sql` on a test DB; promote a test admin.
2. As `farmer` / `extension_viewer`: every admin RPC raises `not authorized`; `/admin` redirects.
3. As `super_admin`:
   - list/search users, change a role;
   - change a subscription (tier/status/limits), confirm a `billing_events` row;
   - edit a field (crop/planting/harvest/location), confirm `harvest >= planting`;
   - delete a test field; run the alerts worker; confirm `admin_audit_log` rows.
4. `/government` still works for `extension_viewer` and now `super_admin`.
5. `npm run build` and `npm test` (22 tests) pass.

---

## 7. Build phases

- [x] **Phase A — Database:** `migrations/025_super_admin.sql` (generated, not applied).
- [x] **Phase B — Frontend shell:** `super_admin` role mapping, `/admin` route + guard, TopBar entry, `AdminDashboard` shell (overview stats + tab placeholders), `admin.*` i18n (EN/KM).
- [x] **Phase C — Users & roles:** `src/services/admin.js` wrappers + Users tab (search, pagination, role change with confirm; self-role locked).
- [x] **Phase D — Subscriptions & billing:** plan table + `AdminSubscriptionModal` (tier/status/source/renewal/limits/AI) with per-user billing events + payments.
- [x] **Phase E — Fields view/edit:** Fields tab (search/pagination) + `AdminFieldModal` (name/crop/dates/location/consent) + delete with confirm.
- [x] **Phase F — Alerts list + worker trigger:** Alerts tab (search/pagination) + "Run alerts now" via `admin_trigger_alerts_worker` (pg_net + Vault).
- [x] **Phase G — Audit log UI:** read-only, paginated `admin_audit_log` table in the Admin console.
- [x] **Phase H — Verification & docs:** build + tests pass, `PROJECT_CONTEXT.md` updated; applying 025 and the live smoke test remain the owner's step.

---

## 9. Rollout (when applying)

1. Apply the migrations: `psql -v ON_ERROR_STOP=1 -f .\migrations\025_super_admin.sql`, then `psql -v ON_ERROR_STOP=1 -f .\migrations\026_admin_government_access.sql` (lets `super_admin` open `/government`).
2. Promote the first admin: `update public.profiles set role = 'super_admin' where id = '<uuid>';`.
3. Confirm the Vault `service_role_key` secret exists (used by the alerts cron in `003`) before using "Run alerts now".
4. Deploy the frontend build (`npm run build` → upload `dist/`). No Edge Function deploy is required.
5. Smoke test as `farmer` / `extension_viewer` (redirect + RPC rejection) and as `super_admin` (users, subscriptions, fields, alerts, audit).
6. Optional: verify `admin_audit_log` receives a row after each mutation.

---

## 8. Open items / follow-ups

- Khmer copy for the `admin.*` keys (can ship English-first with TODO keys).
- Confirm the Vault `service_role_key` secret exists before enabling the worker button.
- No Edge Function deploy is required for Phase A; only a frontend build at the end.
- Optional later: pagination totals/overview charts, CSV export, bulk actions.
