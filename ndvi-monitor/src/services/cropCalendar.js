// Cambodia crop calendar (research-backed national reference).
//
// The catalogue is normally loaded from the `public.crops` table (managed in
// the admin console). The bundled dataset in src/data/cropCalendar.js is the
// offline / pre-login fallback and the seed source, so the app always has a
// crop list even before the DB query resolves.
//
// IMPORTANT: these are broad national planting/harvest windows, not farm-level
// prescriptions. They help the UI and the advisory text set expectations; they
// must never override the decision engine's action tier.

import { shallowRef } from 'vue'
import data from '../data/cropCalendar.js'

// Canonical key per dataset row. Keys stay compatible with the app's existing
// `crop_english` values where possible (rice variants all use "rice" because the
// stage model is rice-specific; anything not "rice" uses the generic cycle).
const KEY_OVERRIDES = {
  rice_non_aromatic: 'rice',
  rice_aromatic: 'rice',
  rice_glutinous: 'rice',
  upland_rice: 'rice',
  maize: 'maize',
  black_pepper: 'pepper',
  water_spinach: 'water spinach',
  sweet_potato: 'sweet potato',
}

// Common crops surface first when the picker is empty. Also used as the seed
// sort_priority. Everything else sorts after, alphabetically.
const PRIORITY = [
  'rice', 'maize', 'cassava', 'banana', 'mango', 'cashew', 'pepper',
  'soybean', 'coconut', 'rubber', 'sugarcane', 'sesame', 'water spinach',
  'cucumber', 'watermelon', 'cabbage', 'potato', 'tobacco', 'vegetables',
  'beans', 'pineapple', 'lotus',
]

export function cropSortRank(key) {
  const i = PRIORITY.indexOf(String(key || '').toLowerCase())
  return i < 0 ? 1000 : i
}

function keyFor(id) {
  return KEY_OVERRIDES[id] || String(id || '').replace(/_/g, ' ').trim()
}

function clampMonth(value) {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n : null
}

function toStringArray(value) {
  if (!Array.isArray(value)) return []
  return value.map((v) => String(v || '').trim()).filter(Boolean)
}

function normalizeWindows(list) {
  if (!Array.isArray(list)) return []
  return list.map((w) => ({
    season: w.season || null,
    startMonth: clampMonth(w.start_month),
    endMonth: clampMonth(w.end_month),
    activity: w.activity || null,
    confidence: w.confidence || null,
    note: w.note || null,
  }))
}

// Dataset row (src/data/cropCalendar.js) → internal entry.
function fromDataset(c) {
  const id = c.crop_id
  const key = keyFor(id)
  const dur = Array.isArray(c.typical_growing_duration_days) ? c.typical_growing_duration_days : []
  const yrs = Array.isArray(c.years_to_first_harvest) ? c.years_to_first_harvest : []
  return {
    id,
    key,
    en: c.name && c.name.en ? c.name.en : id,
    km: c.name && c.name.kh ? c.name.kh : null,
    scientificName: c.scientific_name || null,
    category: c.category || null,
    lifeCycle: c.life_cycle || null,
    durationDays: dur[0] != null ? [dur[0], dur[1] != null ? dur[1] : null] : null,
    yearsToFirstHarvest: yrs[0] != null ? [yrs[0], yrs[1] != null ? yrs[1] : null] : null,
    plantingWindows: normalizeWindows(c.planting_windows),
    harvestWindows: normalizeWindows(c.harvest_windows),
    confidence: c.calendar_confidence || 'low',
    notes: toStringArray(c.notes),
    aliasesEn: [],
    aliasesKm: [],
    sortPriority: cropSortRank(key),
  }
}

// public.crops row → internal entry.
export function cropRowToEntry(row) {
  if (!row) return null
  const id = row.id
  const key = row.key || keyFor(id)
  const dMin = row.duration_min_days
  const dMax = row.duration_max_days
  const yMin = row.years_min
  const yMax = row.years_max
  return {
    id,
    key,
    en: row.name_en || id,
    km: row.name_kh || null,
    scientificName: row.scientific_name || null,
    category: row.category || null,
    lifeCycle: row.life_cycle || null,
    durationDays: dMin != null ? [dMin, dMax != null ? dMax : null] : null,
    yearsToFirstHarvest: yMin != null ? [yMin, yMax != null ? yMax : null] : null,
    plantingWindows: normalizeWindows(row.planting_windows),
    harvestWindows: normalizeWindows(row.harvest_windows),
    confidence: row.calendar_confidence || 'low',
    notes: toStringArray(row.notes),
    aliasesEn: toStringArray(row.aliases_en),
    aliasesKm: toStringArray(row.aliases_km),
    sortPriority: row.sort_priority != null ? row.sort_priority : cropSortRank(key),
  }
}

const EN_SYNONYMS = {
  corn: 'maize',
  paddy: 'rice_non_aromatic',
  'paddy rice': 'rice_non_aromatic',
  'sticky rice': 'rice_glutinous',
  'glutinous rice': 'rice_glutinous',
  'fragrant rice': 'rice_aromatic',
  'aromatic rice': 'rice_aromatic',
  groundnut: 'peanut',
  'ground nut': 'peanut',
  chilli: 'chili',
  'chili pepper': 'chili',
  'hot pepper': 'chili',
  kangkong: 'water_spinach',
  'water convolvulus': 'water_spinach',
  'morning glory': 'water_spinach',
  'spring onion': 'green_garlic',
  'green onion': 'green_garlic',
  scallion: 'green_garlic',
  shallot: 'green_garlic',
  'winter squash': 'winter_squash',
  'java plum': 'jambolan',
  'black plum': 'jambolan',
  'betel nut': 'areca_nut',
  'areca palm': 'areca_nut',
  'oil palm': 'oil_palm',
}

function addEn(map, alias, entry) {
  const k = String(alias || '').trim().toLowerCase()
  if (!k) return
  if (!map.has(k)) map.set(k, entry)
}

function addKm(map, alias, entry) {
  const k = String(alias || '').trim()
  if (!k) return
  if (!map.has(k)) map.set(k, entry)
}

function buildState(entries) {
  const clean = (entries || []).filter((e) => e && e.id)
  const byId = new Map()
  const byKey = new Map()
  const enAliases = new Map()
  const kmAliases = new Map()

  for (const entry of clean) {
    byId.set(entry.id, entry)
    if (!byKey.has(entry.key)) byKey.set(entry.key, entry)

    // English aliases: full label, "a / b" parts, id, canonical key, explicit.
    addEn(enAliases, entry.en, entry)
    addEn(enAliases, entry.id, entry)
    addEn(enAliases, entry.key, entry)
    for (const part of String(entry.en || '').split('/')) addEn(enAliases, part, entry)
    for (const alias of entry.aliasesEn || []) addEn(enAliases, alias, entry)

    // Khmer aliases: full label, "a / b" parts, explicit.
    addKm(kmAliases, entry.km, entry)
    for (const part of String(entry.km || '').split('/')) addKm(kmAliases, part, entry)
    for (const alias of entry.aliasesKm || []) addKm(kmAliases, alias, entry)
  }

  for (const [alias, id] of Object.entries(EN_SYNONYMS)) {
    const entry = byId.get(id)
    if (entry) addEn(enAliases, alias, entry)
  }

  return { entries: clean, byId, byKey, enAliases, kmAliases }
}

let current = buildState((data.crops || []).map(fromDataset))

// Bumped whenever the catalogue is replaced, so Vue computed() consumers can
// recompute (picker options, field calendar card).
export const catalogVersion = shallowRef(0)

export function getCropCatalog() {
  return current.entries
}

// Replace the active catalogue with normalized entries (usually DB rows mapped
// through cropRowToEntry). Callers keep the static fallback on failure.
export function replaceCropCatalog(entries) {
  current = buildState(entries)
  catalogVersion.value++
}

const KHMER_RE = /[\u1780-\u17FF]/

// Resolve free text (Khmer or English) to a catalogue row.
export function findCropByInput(raw) {
  const s = String(raw || '').trim().replace(/\s+/g, ' ')
  if (!s) return null
  if (KHMER_RE.test(s)) {
    return current.kmAliases.get(s) || current.kmAliases.get(s.replace(/\s+/g, ' ')) || null
  }
  return current.enAliases.get(s.toLowerCase()) || null
}

export function findCropById(id) {
  return current.byId.get(id) || null
}

// Default row for a canonical crop key (used when only crop_english is known).
export function findCropByKey(key) {
  return current.byKey.get(String(key || '').trim().toLowerCase()) || null
}

// Resolve a field to a calendar row: prefer the user's typed crop_name (so
// "Aromatic rice" vs "Non-aromatic rice" stays specific), then crop_english.
export function resolveCalendarCrop(input) {
  const obj = input || {}
  const byName = findCropByInput(obj.cropName)
  if (byName) return byName
  return findCropByKey(obj.cropEnglish)
}

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_KM = ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ']

export function monthLabel(month, lang) {
  const n = Number(month)
  if (!Number.isInteger(n) || n < 1 || n > 12) return null
  return lang === 'km' ? MONTHS_KM[n - 1] : MONTHS_EN[n - 1]
}

export function windowLabel(window, lang) {
  if (!window || window.startMonth == null || window.endMonth == null) return null
  const a = monthLabel(window.startMonth, lang)
  const b = monthLabel(window.endMonth, lang)
  if (!a || !b) return null
  return a === b ? a : a + '–' + b
}

export function windowsLabel(windows, lang) {
  const parts = (windows || []).map((w) => windowLabel(w, lang)).filter(Boolean)
  const unique = Array.from(new Set(parts))
  return unique.length ? unique.join(', ') : null
}

export function durationLabel(entry, lang) {
  if (!entry) return null
  if (entry.durationDays && entry.durationDays[0] != null) {
    const [a, b] = entry.durationDays
    const unit = lang === 'km' ? 'ថ្ងៃ' : 'days'
    if (b != null && b !== a) return a + '–' + b + ' ' + unit
    return String(a) + ' ' + unit
  }
  if (entry.yearsToFirstHarvest && entry.yearsToFirstHarvest[0] != null) {
    const [a, b] = entry.yearsToFirstHarvest
    const unit = lang === 'km' ? 'ឆ្នាំ' : 'years'
    const range = b != null && b !== a ? a + '–' + b : String(a)
    return lang === 'km'
      ? 'ចេញផ្លែដំបូងបន្ទាប់ពី ' + range + ' ' + unit
      : 'first harvest after ' + range + ' ' + unit
  }
  return null
}

export function confidenceKey(entry) {
  const level = entry && entry.confidence ? String(entry.confidence).toLowerCase() : 'low'
  return 'calendar.confidence_' + (level === 'high' || level === 'medium' ? level : 'low')
}

// Is a calendar month inside one of the crop's planting windows? Handles
// windows that wrap the year end (e.g. 11–1 = Nov through Jan).
export function plantingWindowForMonth(entry, month) {
  const m = Number(month)
  if (!entry || !Number.isInteger(m) || m < 1 || m > 12) return null
  for (const w of entry.plantingWindows || []) {
    if (w.startMonth == null || w.endMonth == null) continue
    const inRange =
      w.startMonth <= w.endMonth
        ? m >= w.startMonth && m <= w.endMonth
        : m >= w.startMonth || m <= w.endMonth
    if (inRange) return w
  }
  return null
}

// Short English summary for the AI prompts. Broad national context only.
export function calendarSummaryForAI(entry) {
  if (!entry) return ''
  const parts = []
  const planting = windowsLabel(entry.plantingWindows, 'en')
  const harvest = windowsLabel(entry.harvestWindows, 'en')
  const duration = durationLabel(entry, 'en')
  if (planting) parts.push('usual planting window ' + planting)
  if (harvest) parts.push('usual harvest window ' + harvest)
  if (duration) parts.push('typical ' + duration)
  parts.push('calendar confidence ' + entry.confidence)
  let notes = (entry.notes || []).join(' ')
  if (notes.length > 420) notes = notes.slice(0, 417) + '...'
  return (
    entry.en +
    (entry.category ? ' (' + entry.category.replace(/_/g, ' ') + ')' : '') +
    ': ' +
    parts.join('; ') +
    '.' +
    (notes ? ' ' + notes : '')
  )
}
