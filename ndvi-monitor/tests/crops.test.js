import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeCrop, isRiceCrop, getKnownCrops } from '../src/services/crops.js'
import {
  resolveCalendarCrop,
  windowsLabel,
  durationLabel,
  calendarSummaryForAI,
  plantingWindowForMonth,
  cropRowToEntry,
} from '../src/services/cropCalendar.js'

test('known crops include the calendar catalogue', () => {
  const crops = getKnownCrops()
  assert.ok(crops.length >= 60)
  assert.ok(crops.some((c) => c.key === 'rice'))
  assert.ok(crops.some((c) => c.key === 'maize'))
})

test('normalizes rice variants to the rice key', () => {
  assert.equal(normalizeCrop('rice').english, 'rice')
  assert.equal(normalizeCrop('Aromatic rice').english, 'rice')
  assert.equal(normalizeCrop('ស្រូវក្រអូប').english, 'rice')
  assert.equal(normalizeCrop('ស្រូវ').english, 'rice')
})

test('normalizes common synonyms and labels', () => {
  assert.equal(normalizeCrop('corn').english, 'maize')
  assert.equal(normalizeCrop('Maize / Corn').english, 'maize')
  assert.equal(normalizeCrop('Groundnut').english, 'peanut')
  assert.equal(normalizeCrop('sticky rice').english, 'rice')
})

test('keeps unknown free-text crops and legacy Khmer names', () => {
  assert.equal(normalizeCrop('dragon fruit').english, 'dragon fruit')
  assert.equal(normalizeCrop('ស្វាយ').english, 'mango')
  assert.equal(normalizeCrop('ដំឡូង').english, 'potato')
  assert.equal(normalizeCrop('បន្លែ').english, 'vegetables')
})

test('rice detection treats rice and empty crop as rice', () => {
  assert.equal(isRiceCrop('rice'), true)
  assert.equal(isRiceCrop(null), true)
  assert.equal(isRiceCrop('maize'), false)
})

test('calendar resolves a specific rice variant from crop_name', () => {
  const aromatic = resolveCalendarCrop({ cropName: 'aromatic rice', cropEnglish: 'rice' })
  assert.equal(aromatic.id, 'rice_aromatic')
  const generic = resolveCalendarCrop({ cropName: 'rice', cropEnglish: 'rice' })
  assert.equal(generic.id, 'rice_non_aromatic')
})

test('calendar windows and AI summary are populated', () => {
  const rice = resolveCalendarCrop({ cropName: 'rice', cropEnglish: 'rice' })
  const planting = windowsLabel(rice.plantingWindows, 'en')
  assert.ok(planting && planting.includes('May'))
  assert.ok(durationLabel(rice, 'en').includes('days'))
  assert.ok(calendarSummaryForAI(rice).includes('planting window'))
})

test('maps a database crop row into the catalogue shape', () => {
  const entry = cropRowToEntry({
    id: 'test_crop',
    key: 'test crop',
    name_en: 'Test crop',
    name_kh: 'សាកល្បង',
    category: 'vegetable',
    life_cycle: 'annual',
    duration_min_days: 30,
    duration_max_days: 40,
    planting_windows: [{ start_month: 5, end_month: 6, confidence: 'high' }],
    harvest_windows: [],
    notes: ['note'],
    aliases_en: ['tester'],
    aliases_km: [],
    calendar_confidence: 'medium',
    sort_priority: 5,
  })
  assert.equal(entry.id, 'test_crop')
  assert.equal(entry.en, 'Test crop')
  assert.equal(entry.plantingWindows[0].startMonth, 5)
  assert.equal(entry.sortPriority, 5)
})

test('planting window handles a year-end wrap', () => {
  const rice = resolveCalendarCrop({ cropName: 'rice', cropEnglish: 'rice' })
  assert.ok(plantingWindowForMonth(rice, 12)) // dry_irrigated Nov–Jan
  assert.equal(plantingWindowForMonth(rice, 2), null)
})
