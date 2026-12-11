// Thin client for the guarded admin_* RPCs (migration 025).
//
// Every call goes through Supabase's RPC endpoint with the signed-in user's
// JWT; the database function re-checks is_super_admin() server-side, so these
// wrappers are convenience only — never a security boundary.

import { sb } from './supabase'

async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args || {})
  if (error) throw new Error(error.message || 'admin request failed')
  return data
}

// ── Overview ────────────────────────────────────────────────────────────────
export function adminStats() {
  return rpc('admin_stats')
}

// ── Users & roles ───────────────────────────────────────────────────────────
export function listUsers({ search = null, limit = 25, offset = 0 } = {}) {
  return rpc('admin_list_users', {
    p_search: search || null,
    p_limit: limit,
    p_offset: offset,
  })
}

export function setUserRole(userId, role) {
  return rpc('admin_set_user_role', { p_user_id: userId, p_role: role })
}

// ── Subscriptions ───────────────────────────────────────────────────────────
export function setSubscription({
  userId,
  tier,
  status,
  source,
  renewsAt = null,
  maxAois = null,
  maxHectares = null,
  consultAi = null,
}) {
  return rpc('admin_set_subscription', {
    p_user_id: userId,
    p_tier: tier,
    p_status: status,
    p_source: source,
    p_renews_at: renewsAt,
    p_max_aois: maxAois,
    p_max_hectares: maxHectares,
    p_consult_ai: consultAi,
  })
}

export function listBillingEvents({ userId = null, limit = 25, offset = 0 } = {}) {
  return rpc('admin_list_billing_events', {
    p_user_id: userId,
    p_limit: limit,
    p_offset: offset,
  })
}

export function listPayments({ userId = null, limit = 25, offset = 0 } = {}) {
  return rpc('admin_list_payments', {
    p_user_id: userId,
    p_limit: limit,
    p_offset: offset,
  })
}

// ── Fields ──────────────────────────────────────────────────────────────────
export function listFields({ search = null, limit = 25, offset = 0 } = {}) {
  return rpc('admin_list_fields', {
    p_search: search || null,
    p_limit: limit,
    p_offset: offset,
  })
}

export function updateField({
  fieldId,
  name,
  cropName = null,
  cropEnglish = null,
  plantingDate = null,
  plantingDateSource = null,
  harvestDate = null,
  provinceCode = null,
  districtCode = null,
  communeCode = null,
  villageCode = null,
  shareWithAuthorities = false,
}) {
  return rpc('admin_update_field', {
    p_field_id: fieldId,
    p_name: name,
    p_crop_name: cropName,
    p_crop_english: cropEnglish,
    p_planting_date: plantingDate,
    p_planting_date_source: plantingDateSource,
    p_harvest_date: harvestDate,
    p_province_code: provinceCode,
    p_district_code: districtCode,
    p_commune_code: communeCode,
    p_village_code: villageCode,
    p_share_with_authorities: shareWithAuthorities,
  })
}

export function deleteField(fieldId) {
  return rpc('admin_delete_field', { p_field_id: fieldId })
}

// ── Alerts & worker ─────────────────────────────────────────────────────────
export function listAlerts({ search = null, limit = 25, offset = 0 } = {}) {
  return rpc('admin_list_alerts', {
    p_search: search || null,
    p_limit: limit,
    p_offset: offset,
  })
}

export function triggerAlertsWorker() {
  return rpc('admin_trigger_alerts_worker')
}

// ── Audit log ───────────────────────────────────────────────────────────────
export function listAuditLog({ limit = 50, offset = 0 } = {}) {
  return rpc('admin_list_audit_log', { p_limit: limit, p_offset: offset })
}

// ── Crop calendar ───────────────────────────────────────────────────────────
export async function listCrops() {
  const { data, error } = await sb
    .from('crops')
    .select('*')
    .order('sort_priority', { ascending: true })
    .order('name_en', { ascending: true })
  if (error) throw new Error(error.message || 'could not load crops')
  return data || []
}

export function upsertCrop(payload) {
  return rpc('admin_upsert_crop', { p_crop: payload })
}

export function setCropActive(id, active) {
  return rpc('admin_set_crop_active', { p_id: id, p_active: !!active })
}

export function deleteCrop(id) {
  return rpc('admin_delete_crop', { p_id: id })
}
