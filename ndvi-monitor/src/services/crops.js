// Crop-name handling. Users type a plant name in Khmer or English — we store
// exactly what they typed (crop_name) plus a normalized English key
// (crop_english) that drives the growth-stage engine and the AI prompt.
//
// The known-crop list comes from the crop calendar catalogue, which is loaded
// from the `crops` table at runtime (src/services/cropCatalogApi.js) with the
// bundled dataset as fallback. Users can still type any crop that isn't listed;
// normalizeCrop keeps the free text as the key and the app falls back to the
// generic vegetative cycle.

import { getCropCatalog, findCropByInput, cropSortRank } from './cropCalendar.js'

const KHMER_PATTERN = /[\u1780-\u17FF]/

// Legacy Khmer names for crops that are not in the calendar catalogue, plus a
// couple of common shorthands the dataset doesn't include verbatim.
const KHMER_CROP_MAP = {
  'ស្រូវ': 'rice',
  'ដំណាំស្រូវ': 'rice',
  'ស្វាយ': 'mango',
  'ស្វាយចន្ទី': 'cashew',
  'ដំឡូងមី': 'cassava',
  'ដំឡូង': 'potato',
  'ពោត': 'maize',
  'ចេក': 'banana',
  'ម្រេច': 'pepper',
  'កៅស៊ូ': 'rubber',
  'ដូង': 'coconut',
  'ថ្នាំជក់': 'tobacco',
  'បន្លែ': 'vegetables',
  'ស្ពៃ': 'cabbage',
  'ត្រសក់': 'cucumber',
  'ឪឡឹក': 'watermelon',
  'គ្រាប់សណ្តែក': 'beans',
  // Legacy picker names that the calendar catalogue spells differently.
  'ម្នាស់': 'pineapple',
  'ផ្កាឈូក': 'lotus',
  'ពោតលឿង': 'maize',
  'ត្របែកទឹក': 'water spinach',
}

// Returns { typed, khmer, english }:
//   typed   – the raw string the user entered (normalized spacing/case)
//   khmer   – the raw string when it contains Khmer script, else null
//   english – canonical English key when recognized, free text otherwise
export function normalizeCrop(raw) {
  const s = String(raw || '').trim().replace(/\s+/g, ' ').toLowerCase()
  if (!s) return { typed: '', khmer: null, english: null }
  const hit = findCropByInput(s)
  if (KHMER_PATTERN.test(s)) {
    return { typed: s, khmer: s, english: (hit && hit.key) || KHMER_CROP_MAP[s] || null }
  }
  return { typed: s, khmer: null, english: (hit && hit.key) || s }
}

export function isRiceCrop(english) {
  return !english || english === 'rice' || english === 'paddy'
}

// Extra crops the old picker offered that the calendar dataset doesn't cover.
// Kept as their own canonical keys (free-text behaviour, generic stages).
const EXTRA_CROPS = [
  { en: 'potato', km: 'ដំឡូង' },
  { en: 'tobacco', km: 'ថ្នាំជក់' },
  { en: 'vegetables', km: 'បន្លែ' },
  { en: 'beans', km: 'គ្រាប់សណ្តែក' },
  { en: 'pineapple', km: 'ម្នាស់' },
  { en: 'lotus', km: 'ផ្កាឈូក' },
]

// Picker options. `en` / `km` are display labels; `key` is what gets stored as
// crop_english. Multiple rice variants intentionally share key "rice" while
// keeping distinct labels, so the calendar can still resolve the variant from
// the stored crop_name.
export function getKnownCrops() {
  const catalogOptions = getCropCatalog().map((c) => ({
    key: c.key,
    en: c.en,
    km: c.km,
    calendarId: c.id,
    sortPriority: c.sortPriority != null ? c.sortPriority : cropSortRank(c.key),
  }))
  const extraOptions = EXTRA_CROPS.map((c) => ({
    key: c.en,
    en: c.en,
    km: c.km,
    calendarId: null,
    sortPriority: cropSortRank(c.en),
  }))
  return [...catalogOptions, ...extraOptions].sort(
    (a, b) => a.sortPriority - b.sortPriority || a.en.localeCompare(b.en),
  )
}
