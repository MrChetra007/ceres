import { reactive, shallowRef } from 'vue'
import turfArea from '@turf/area'
import {
  MONTHS, DEFAULT_AOI, DEFAULT_PRESETS,
  RICE_GROWTH_STAGES, GENERIC_GROWTH_STAGES, EVENTS, EVENT_COLORS, INDICES, TRUE_COLOR, MAP_CENTER, MAP_ZOOM,
  TELEGRAM_BOT_USERNAME, TELEGRAM_LINK_TTL_MS, SEASON_PRESETS,
} from './config'
import * as ee from './services/earthEngine'
import { loadTrueColor, rectGeometry, polygonGeometry, pointGeometry } from './services/earthEngine'
import { normalizeCrop, isRiceCrop } from './services/crops'
import { getCachedTile, putCachedTile, cachedTileKey, geometryHash } from './services/tileCache'
import { getCached as getApiCache, putCached as putApiCache } from './services/idbCache'
import { reverseGeocode } from './services/geocode'
import { loadCropCatalogFromDb } from './services/cropCatalogApi'
import {
  toKhmerDigits, stageName, statusLabel, futurePlantingText, noReadingText,
  observationCount, confReason, daySinceLabel,
} from './services/format'
import { sb } from './services/supabase'
import * as supabase from './services/supabase'

let _router = null
let _routerReady = null
function getRouter() {
  if (_router) return Promise.resolve(_router)
  if (!_routerReady) {
    _routerReady = import('./router/index.js').then((m) => { _router = m.default; return _router })
  }
  return _routerReady
}

// ---------------------------------------------------------------------------
// Idle-time deferral — pushes non-critical background work after the map load
// the user is actually waiting on (Earth Engine's JS client throttles calls).
// ---------------------------------------------------------------------------
function deferIdle(fn) {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 3000 })
  else setTimeout(fn, 50)
}

// Background batches (field statuses/trends, dry-month markers) must not race
// the first map tile: Earth Engine throttles concurrent interactive calls, so a
// tile that could take ~5s was taking 10-20s when three batches started with
// it. Wait for the main tile to settle (bounded, so a bad request can't hang
// them forever), then run at idle.
function deferAfterMainTile(fn, tries) {
  tries = tries || 0
  if (state.mainTileLoading && tries < 150) {
    setTimeout(() => deferAfterMainTile(fn, tries + 1), 100)
    return
  }
  deferIdle(fn)
}

// One-surface-at-a-time rule for phones. Desktop can keep the fields drawer,
// detail drawer and observations sheet open together; a 360px viewport cannot.
export function isMobileViewport() {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 780px)').matches
}

// Fold EXACTLY-identical concurrent Earth Engine tile loads into one request.
// On sign-in the map tiles the default area (beginSessionWork) and then the
// user's first saved area loads (loadAoisFromSupabase -> applyAoiBounds) with
// the same index, month, date and geometry — without this the same composite
// is computed twice back-to-back. The key is released when the shared response
// arrives (the layer is applied once); any real change makes a different key.
const inflightTiles = new Map()

// Time-lapse prefetch: while the current month is on screen, the player can
// resolve the NEXT month in the background and stash its tile metadata here.
// The browser image cache is warmed too, so advancing paints immediately
// instead of waiting for a fresh ee-data round-trip. Keyed exactly like
// inflightTiles (index, month, scene date and geometry) and capped in size.
const PREFETCH_TTL_MS = 5 * 60 * 1000
const PREFETCH_MAX = 16
const prefetchedTiles = new Map()
const prefetchPromises = new Map()

let mainTileSeq = 0

function tileKeyFor(idx, geometry, sceneKey) {
  return state.currentIndex + '|' + idx + '|' + (sceneKey || '') + '|' + JSON.stringify(geometry)
}

// IndexedDB key for whole-month scrubs only. A pinned scene (sceneDate) must
// never reuse a month row, and true-color is a different data path.
function persistentTileKey(idx, geometry) {
  const m = MONTHS[idx]
  return m ? cachedTileKey(state.currentIndex, m.year, m.month, geometry) : null
}

function rememberPrefetchedTile(key, res) {
  if (!res || res.mode === 'error') return
  prefetchedTiles.set(key, { res, at: Date.now() })
  if (res.url && typeof Image !== 'undefined') {
    // Warm the browser's image cache for Leaflet.
    const img = new Image()
    img.src = res.url
  }
  while (prefetchedTiles.size > PREFETCH_MAX) {
    const oldest = prefetchedTiles.keys().next().value
    prefetchedTiles.delete(oldest)
  }
}

function takePrefetchedTile(key) {
  const hit = prefetchedTiles.get(key)
  if (!hit) return null
  prefetchedTiles.delete(key)
  if (Date.now() - hit.at > PREFETCH_TTL_MS) return null
  return hit.res
}

let dryMonthsFetchedKey = null

// ---------------------------------------------------------------------------
// Leaflet map registry (non-reactive — Leaflet instances must not be proxied)
// ---------------------------------------------------------------------------
export const mapReg = {
  map: null,
  mapRight: null,
  baseLayer: null,
  baseLayerRight: null,
  ndviLayer: null,
  ndviLayerRight: null,
  aoiRectangle: null,
  drawnItems: null,
  drawControl: null,
  syncing: false,
}


// ---------------------------------------------------------------------------
// Language preference. Persisted locally so the UI language sticks even for
// users who haven't signed in; the DB value (if logged in) overrides on load.
// ---------------------------------------------------------------------------
const LANG_KEY = 'ndvi_lang'

function readPrefLang() {
  try {
    const v = localStorage.getItem(LANG_KEY)
    if (v === 'en' || v === 'km') return v
  } catch (e) {}
  return 'km'
}

function writePrefLang(lang) {
  try { localStorage.setItem(LANG_KEY, lang === 'en' ? 'en' : 'km') } catch (e) {}
}

// ---------------------------------------------------------------------------
// Shared state
// ---------------------------------------------------------------------------
export const state = reactive({
  eeReady: false,
  currentIndex: 'ndvi',
  // Default to the CURRENT month (not the last complete one): the
  // cloud-blocked/radar fallbacks handle a sparse early-month composite, and
  // users expect the freshest view after sign-in.
  mainMonth: Math.max(0, MONTHS.length - 1),
  rightMonth: Math.max(0, MONTHS.length - 5),
  compareMode: false,
  currentBase: 'satellite',
  trueColorDate: null,
  trueColorDateRight: null,
  // Exact scene the user last clicked in the Observations strip. When set, the
  // field card shows THAT scene's reading/date (within its month) instead of the
  // month's lowest-cloud scene; cleared when the user scrubs the slider or loads
  // a different field.
  selectedObservationDate: null,
  // The actual observation date currently rendered in the sidebar reading/growth stage.
  // When a cloud-blocked or no-data scene is selected, this points to the fallback scene.
  displayedObservationDate: null,
  trueColorScenes: [],
  trueColorScenesRight: [],
  latestView: null,
  latestViewLoading: false,
  currentFieldId: null,
  currentFieldName: null,
  lastClickPoint: null,
  chartData: null,
  // NDVI-anchored per-scene series for the current field/point. Populated only
  // from the optical (Sentinel-2) fetch path, never from the RVI path, so date
  // resolution that must stay band-independent (growth stage / day-since-
  // planting) keeps reading the SAME scene dates no matter which tab is active.
  ndviChartData: null,
  // Server answer for the EXACT clicked observation date (sidebar fix-fallback):
  //   null               -> no scene queried yet (cleared on field change/no pick)
  //   { mode: 'optical', ndviValue, ... }   clean scene that date
  //   { mode: 'radar',   rviValue, ... }    no clean optical, radar within ±15d
  //   { mode: 'no_data' }                  neither (honest, no re-anchor)
  selectedSceneStatus: null,
  chartIndex: 'ndvi',
  chartSubtitle: '\u2014',
  infoPanelVisible: false,
  stressAlert: null,
  fields: [],
  supabaseUser: null,
  role: 'farmer',
  roleLoaded: false,
  authOverlayVisible: true,
  helpVisible: false,
  presetEditorVisible: false,
  aoiEditorVisible: false,
  chartModalVisible: false,
  presets: [],
  dryMonthSet: new Set(),
  sceneCount: { main: 0, right: 0 },
  cloudBlock: { main: null, right: null },
  radarFallback: { main: null, right: null },
  // Cloud-resilience: optical composite metadata the server returns so the UI
  // can label honesty (clear scene count, field valid-pixel fraction, the ACTUAL
  // window used). null when the current month isn't a clear optical reading.
  opticalMeta: { main: null, right: null },
  observationsVisible: false,
  observationsLoading: false,
  observations: [],
  rangeStart: null,
  rangeEnd: null,
  rangePresetId: null,
  rangeMonths: [],
  rainfallMm: null,
  // 'idle' (not requested) | 'loading' | 'ready' (0 mm is ready) | 'unavailable'
  rainfallStatus: 'idle',
  benchmarkValue: null,
  isDrawing: false,
  isAoiDraw: false,
  aoiDraftCoords: null,
  aoiPolygonDraft: null,
  aoiEditMode: false,
  aoiEditorCloseForDraw: false,
  aoiEditorEditId: null,
  editingFieldId: null,
  loading: false,
  // True only while the MAIN index tile for the selected month is resolving.
  // The time-lapse player waits on this so it never advances before the month
  // it just asked for has been applied.
  mainTileLoading: false,
  statusState: 'idle',
  statusText: '',
  toasts: [],
  aoiCoords: DEFAULT_AOI.slice(),
  aois: [],
  selectedAoiId: null,
  telegramChatId: null,
  telegramModalVisible: false,
  telegramLinking: false,
  preferredLanguage: readPrefLang(),
  settingsVisible: false,
  // Current user's subscription/limits, loaded from profiles. Defaults mirror
  // the Free tier so limit checks work before the profile fetch resolves.
  subscription: {
    tier: 'free',
    status: 'active',
    source: 'none',
    renewsAt: null,
    maxAois: 1,
    maxHectares: 10,
    consultAiEnabled: false,
  },
  // Upgrade paywall modal. reason: 'aoi' | 'hectare' | 'ai'.
  paywall: { visible: false, reason: 'aoi' },
  // Placeholder checkout modal. null = closed, else 'individual' | 'coop'.
  checkoutTier: null,
  photosLightboxIndex: null,
  // Health Zone Breakdown panel (default closed). `view` tracks which band
  // family the breakdown describes: 'ndvi' | 'rvi' | 'other' (ndwi/lswi/truecolor
  // have no zone breakdown — the UI shows a note instead).
  healthZone: {
    visible: false,
    loading: false,
    view: 'ndvi',
    buckets: null,
    totalAreaSqm: 0,
    monthKey: '',
    err: null,
  },
  landingVisible: (() => {
    try { return !localStorage.getItem('ndvi_landing_done') } catch { return true }
  })(),
})

export const currentGeometry = shallowRef(null)
export const fieldStatus = reactive({})
export const fieldTrends = reactive({})
// Trend-chart cache for the currently open chart, keyed by
// subject ('field:<id>' or 'point:<lat>,<lng>') + index + date-range. Extends
// the same skip-on-hit pattern fetchHealthZone()/fetchObservations() already
// use: switching NDVI -> NDWI -> NDVI reuses the first result instead of
// re-running the ~14-image reduceRegion batch every toggle. Deliberately NOT
// fieldTrends (that one is NDVI+fields-only for dashboard sparklines).
const chartCache = new Map()
const CHART_CACHE_TTL_MS = 15 * 60 * 1000
// Enabled: safe because invalidateChartCacheForField() clears a field's entries
// on every boundary edit, so a reshaped field never reads old-geometry series.
const USE_CHART_CACHE = true

// A field edit reshapes its geometry, so every cached series for that field
// (all indices, all ranges) describes the old boundary. Planting-date edits do
// NOT go through here — they only reinterpret values, they don't change them.
function invalidateChartCacheForField(fieldId) {
  if (!fieldId) return
  const prefix = 'field:' + fieldId + '|'
  for (const k of Array.from(chartCache.keys())) {
    if (k.startsWith(prefix)) chartCache.delete(k)
  }
}
export const datePicker = reactive({ visible: false, currentDate: null })
export const cropPicker = reactive({ visible: false, currentValue: null })
export const fieldModal = reactive({ visible: false, currentName: null, currentDate: null, currentCrop: null })
// App-wide confirmation dialog (rendered once in App.vue). askConfirm() returns
// a Promise<boolean> so callers can `if (!(await askConfirm(...))) return`.
export const confirmDialog = reactive({
  visible: false,
  title: '',
  message: '',
  confirmText: '',
  cancelText: '',
  danger: true,
})
let confirmResolve = null
let infoChart = null
let loadingCount = 0
const toastTimers = new Map()
let pendingDateCallback = null
let pendingCropCallback = null
let pendingFieldFormGeojson = null
// Only surface the cloud-blocked toast ONCE per session (then rely on the
// persistent "☁️ cloud-blocked" pill + its tooltip). Prevents toast spam when
// the user scrubs across several cloud-heavy months.
let cloudToastShown = false

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function getGeometry() {
  if (currentGeometry.value) return currentGeometry.value
  if (state.aoiPolygon && state.aoiPolygon.length >= 3) {
    return polygonGeometry([[...state.aoiPolygon, state.aoiPolygon[0]]])
  }
  return rectGeometry(state.aoiCoords)
}

export function setStatus(s, text) {
  state.statusState = s
  state.statusText = text
}

export function showToast(msg, duration = 5000, actions = null) {
  const id = crypto.randomUUID()
  state.toasts.push({ id, msg, actions })
  if (state.toasts.length > 3) {
    const dropped = state.toasts.shift()
    clearTimeout(toastTimers.get(dropped.id))
    toastTimers.delete(dropped.id)
  }
  toastTimers.set(
    id,
    setTimeout(() => {
      state.toasts = state.toasts.filter((t) => t.id !== id)
      toastTimers.delete(id)
    }, duration),
  )
}

// Pulls a toast out immediately (used by action buttons that shouldn't leave a
// dangling auto-dismiss timer behind).
export function dismissToast(id) {
  clearTimeout(toastTimers.get(id))
  toastTimers.delete(id)
  state.toasts = state.toasts.filter((t) => t.id !== id)
}

// Open the styled confirmation dialog. Resolves true when confirmed, false when
// cancelled/dismissed. A second call resolves the pending one as false first.
export function askConfirm(options) {
  const opts = options || {}
  if (confirmResolve) {
    confirmResolve(false)
    confirmResolve = null
  }
  confirmDialog.title = opts.title || ''
  confirmDialog.message = opts.message || ''
  confirmDialog.confirmText = opts.confirmText || ''
  confirmDialog.cancelText = opts.cancelText || ''
  confirmDialog.danger = opts.danger !== false
  confirmDialog.visible = true
  return new Promise((resolve) => {
    confirmResolve = resolve
  })
}

export function resolveConfirm(value) {
  confirmDialog.visible = false
  const resolve = confirmResolve
  confirmResolve = null
  if (resolve) resolve(!!value)
}

// A request reached Supabase without a valid user JWT (stale/expired session).
export function isAuthError(err) {
  const msg = (err && err.message) || ''
  return /No active session|Session expired|Please sign in/.test(msg)
}

function handleAuthError(err) {
  if (isAuthError(err)) {
    state.authOverlayVisible = true
    showToast(err.message)
    return true
  }
  return false
}

function beginLoading() {
  loadingCount++
  state.loading = true
}
function endLoading() {
  loadingCount = Math.max(0, loadingCount - 1)
  if (loadingCount === 0) state.loading = false
}

export function setInfoChart(ch) { infoChart = ch }

export function getGrowthStage(daysSincePlanting, field) {
  // Rice (or no crop set — the historical default) keeps the exact stage
  // tables; every other crop ages through the generic vegetative cycle.
  const table = isRiceCrop(field && field.cropEnglish) ? RICE_GROWTH_STAGES : GENERIC_GROWTH_STAGES
  for (let i = 0; i < table.length; i++) {
    if (daysSincePlanting <= table[i].maxDay) return table[i]
  }
  return table[table.length - 1]
}

export function getFieldAreaHectares(geojson) {
  return turfArea(geojson) / 10000
}

export function formatHectares(ha, lang) {
  const isKm = (lang || state.preferredLanguage) === 'km'
  const txt = ha < 0.1 ? ha.toFixed(3) : ha.toFixed(1)
  if (isKm) return toKhmerDigits(txt) + ' ហិកតា'
  return txt + ' ha'
}

function getOrComputeArea(field) {
  if (typeof field.areaHectares === 'number') return field.areaHectares
  return getFieldAreaHectares(field.geojson)
}

function getAreaWarning(hectares, lang) {
  if (hectares > 50) {
    if (lang === 'km') return 'ធំខុសពីធម្មតាសម្រាប់វាលមួយ — សូមពិនិត្យរាងដែលបានគូស?'
    return 'Unusually large for one field \u2014 check the drawn shape?'
  }
  return null
}

export { getOrComputeArea, getAreaWarning }

export function escapeHtml(str) {
  const div = document.createElement('div')
  div.appendChild(document.createTextNode(str))
  return div.innerHTML
}

// ---------------------------------------------------------------------------
// AOI (Supabase-backed, per-user areas)
// ---------------------------------------------------------------------------
export function getAois() { return state.aois }

export function updateAoiRectangle() {
  if (!mapReg.map) return
  if (mapReg.aoiRectangle) mapReg.map.removeLayer(mapReg.aoiRectangle)
  mapReg.aoiRectangle = null
  if (state.aoiPolygon && state.aoiPolygon.length >= 3) {
    const ring = [...state.aoiPolygon, state.aoiPolygon[0]].map((p) => [p[1], p[0]])
    mapReg.aoiRectangle = window.L.polygon(ring, { color: '#ff4444', weight: 2, fill: false, dashArray: '4 4' }).addTo(mapReg.map)
    return
  }
  if (!state.aoiCoords) return
  mapReg.aoiRectangle = window.L.rectangle(
    [[state.aoiCoords[1], state.aoiCoords[0]], [state.aoiCoords[3], state.aoiCoords[2]]],
    { color: '#ff4444', weight: 2, fill: false, dashArray: '4 4' }
  ).addTo(mapReg.map)
}

function updateAoiViewport() {
  if (!mapReg.map) return
  if (state.aoiPolygon && state.aoiPolygon.length >= 3) {
    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity
    for (const p of state.aoiPolygon) {
      if (p[1] < minLat) minLat = p[1]
      if (p[1] > maxLat) maxLat = p[1]
      if (p[0] < minLng) minLng = p[0]
      if (p[0] > maxLng) maxLng = p[0]
    }
    if (minLat !== Infinity) mapReg.map.fitBounds([[minLat, minLng], [maxLat, maxLng]], { padding: [40, 40] })
    return
  }
  mapReg.map.setView([(state.aoiCoords[1] + state.aoiCoords[3]) / 2, (state.aoiCoords[0] + state.aoiCoords[2]) / 2], 14)
}

export function clearAoiPolygon() {
  state.aoiPolygon = null
  updateAoiRectangle()
}

// A selected field clips rendering to its own polygon — the broad AOI
// rectangle should not linger as a visual overlay once a field is active.
function hideAoiRectangle() {
  if (mapReg.aoiRectangle) {
    if (mapReg.map) mapReg.map.removeLayer(mapReg.aoiRectangle)
    mapReg.aoiRectangle = null
  }
}

export function normalizeAoiBounds(bounds) {
  if (Array.isArray(bounds) && bounds.length === 4) return { rect: bounds.slice() }
  if (bounds && typeof bounds === 'object' && Array.isArray(bounds.polygon) && bounds.polygon.length >= 3) {
    return { polygon: bounds.polygon.map((p) => [p[0] * 1, p[1] * 1]) }
  }
  return { rect: DEFAULT_AOI.slice() }
}

export function applyAoiPolygon(points, label) {
  state.aoiPolygon = points && points.length >= 3 ? points.map((p) => [p[0] * 1, p[1] * 1]) : null
  state.aoiCoords = DEFAULT_AOI.slice()
  updateAoiRectangle()
  updateAoiViewport()
  setStatus('computing', 'Reloading NDVI for ' + (label || 'area') + '...')
  fetchDryMonths()
  loadIndexForMonth(state.mainMonth, null)
  if (state.compareMode) loadIndexForMonthRight(state.rightMonth)
}

function applyAoiBounds(bounds, label) {
  const norm = normalizeAoiBounds(bounds)
  if (norm.polygon) {
    applyAoiPolygon(norm.polygon, label)
    return
  }
  state.aoiCoords = norm.rect
  state.aoiPolygon = null
  updateAoiRectangle()
  updateAoiViewport()
  setStatus('computing', 'Reloading NDVI for ' + (label || 'area') + '...')
  fetchDryMonths()
  loadIndexForMonth(state.mainMonth, null)
  if (state.compareMode) loadIndexForMonthRight(state.rightMonth)
}

// Drop a selected field without repainting the old AOI. Switching areas calls
// this first so the next tile request uses the NEW area geometry, not the
// field geometry still held in currentGeometry.
function detachFieldSelection() {
  state.currentFieldId = null
  state.currentFieldName = null
  state.editingFieldId = null
  currentGeometry.value = null
  state.rainfallMm = null
  state.rainfallStatus = 'idle'
  state.infoPanelVisible = false
  state.selectedObservationDate = null
  state.displayedObservationDate = null
  state.trueColorDate = null
  state.selectedSceneStatus = null
  if (mapReg.drawnItems) mapReg.drawnItems.clearLayers()
  updateDrawEditVisibility()
  setBaseLayer(state.currentBase)
  updateAoiRectangle()
}

export function selectAoi(id) {
  const aoi = state.aois.find((a) => a.id === id)
  if (!aoi) return
  detachFieldSelection()
  state.selectedAoiId = id
  applyAoiBounds(aoi.bounds, aoi.name)
}

export async function loadAoisFromSupabase() {
  if (!state.supabaseUser) {
    state.aois = []
    state.selectedAoiId = null
    state.aoiCoords = DEFAULT_AOI.slice()
    return
  }
  try {
    state.aois = await supabase.loadAois()
  } catch (err) {
    showToast('Failed to load areas: ' + err.message)
    return
  }
  if (state.aois.length === 0) {
    try {
      const def = await supabase.insertAoi({ name: 'Battambang (default)', bounds: DEFAULT_AOI.slice() })
      state.aois.push(def)
    } catch (err) {
      showToast('Failed to create default area: ' + err.message)
    }
  }
  const first = state.aois[0]
  if (first) {
    state.selectedAoiId = first.id
    applyAoiBounds(first.bounds, first.name)
  }
}

export function openAoiEditorEdit(id) {
  state.aoiEditorEditId = id || null
  state.aoiEditorVisible = true
}

export async function createAoi(name, bounds) {
  if (!state.supabaseUser) { showToast('Sign in to save areas'); return null }
  const maxAois = state.subscription.maxAois
  if (state.aois.length >= maxAois) { showPaywall('aoi'); return null }
  try {
    const aoi = await supabase.insertAoi({ name, bounds })
    state.aois.push(aoi)
    selectAoi(aoi.id)
    return aoi
  } catch (err) {
    if (handleAuthError(err)) return null
    // The enforce_aoi_limit DB trigger caught it server-side too — route that
    // to the friendly upgrade prompt instead of the raw Postgres error text.
    if (/AOI limit reached|limit|exceeded|maximum|violates|cap/i.test(err.message || '')) {
      showPaywall('aoi')
      return null
    }
    showToast('Failed to save area: ' + err.message)
    return null
  }
}

export async function updateAoi(id, patch) {
  if (!state.supabaseUser) { showToast('Sign in to update areas'); return false }
  try {
    await supabase.updateAoi(id, patch)
    const aoi = state.aois.find((a) => a.id === id)
    if (aoi) {
      if ('name' in patch) aoi.name = patch.name
      if ('bounds' in patch) aoi.bounds = patch.bounds
      if (id === state.selectedAoiId) {
        detachFieldSelection()
        applyAoiBounds(aoi.bounds, aoi.name)
      }
    }
    return true
  } catch (err) {
    showToast('Failed to update area: ' + err.message)
    return false
  }
}

export async function deleteAoi(id) {
  if (!state.supabaseUser) { showToast('Sign in to manage areas'); return }
  try {
    await supabase.deleteAoi(id)
    state.aois = state.aois.filter((a) => a.id !== id)
    if (id === state.selectedAoiId) {
      state.selectedAoiId = null
      if (state.aois.length > 0) {
        selectAoi(state.aois[0].id)
      } else {
        state.aoiCoords = DEFAULT_AOI.slice()
        updateAoiRectangle()
        setStatus('computing', 'Reloading NDVI over the default area...')
        fetchDryMonths()
        loadIndexForMonth(state.mainMonth, null)
        if (state.compareMode) loadIndexForMonthRight(state.rightMonth)
      }
    }
  } catch (err) {
    showToast('Failed to delete area: ' + err.message)
  }
}

// ---------------------------------------------------------------------------
// AOI draw-on-map (define the area rectangle on the map instead of typing
// coordinates). Uses the same leaflet-draw toolbar so the UX matches field
// drawing, then drops the captured bounds back into the AoiEditor form.
// ---------------------------------------------------------------------------
export function startAoiDraw() {
  if (!mapReg.map || !window.L.Draw) { showToast('Map not ready'); return }
  if (state.isAoiDraw) {
    cancelAoiDraw()
    return
  }
  state.aoiEditorCloseForDraw = true
  state.aoiEditMode = true
  state.aoiEditorVisible = false
  state.aoiPolygonDraft = null
  state.aoiDraftCoords = null
  try {
    const draw = new window.L.Draw.Polygon(mapReg.map, {
      shapeOptions: { color: '#ff4444', weight: 2 },
      showArea: true,
      metric: ['ha'],
    })
    mapReg.activeDraw = draw
    state.isAoiDraw = true
    draw.enable()
    showToast('Click points on the map to draw the area \u2014 tap the first point to finish \u2014 Esc to cancel')
  } catch (e) {
    showToast('Drawing unavailable')
  }
}

export function cancelAoiDraw() {
  if (mapReg.activeDraw) {
    try { mapReg.activeDraw.disable() } catch (e) {}
    mapReg.activeDraw = null
  }
  state.isAoiDraw = false
  state.aoiEditMode = false
}

function layerGeomToPolygon(layer) {
  let ll = null
  try { ll = layer.getLatLngs() } catch (e) {}
  if (!ll) {
    try { ll = [layer.getLatLng()] } catch (e) {}
  }
  if (!ll) return null
  // leaflet-draw polygon: getLatLngs() returns a ring of LatLng (no holes).
  let ring = Array.isArray(ll) && Array.isArray(ll[0]) ? ll[0] : ll
  if (!Array.isArray(ring)) return null
  if (Array.isArray(ring[0]) && typeof ring[0][0] === 'number') ring = ring[0]
  return ring.map((p) => [p.lng, p.lat])
}

export function onAoiRectangleCreated(layer) {
  cancelAoiDraw()
  const pts = layerGeomToPolygon(layer)
  if (!pts || pts.length < 3) {
    showToast('Could not read the drawn area')
    return
  }
  // dedupe closing point
  const p0 = pts[0], pLast = pts[pts.length - 1]
  const ring = (Math.abs(p0[0] - pLast[0]) < 1e-9 && Math.abs(p0[1] - pLast[1]) < 1e-9) ? pts.slice(0, -1) : pts
  state.aoiPolygonDraft = ring
  state.aoiEditorVisible = true
  showToast('Drawn area captured \u2014 name it below to save')
}

// ---------------------------------------------------------------------------
// AOI polygon point editing — the AoiEditor lets the user drag vertices on the
// map (add / remove / move) instead of typing coordinate numbers. The working
// copy lives in `state.aoiPolygonDraft`, the on-map preview outline is drawn
// by the editor, NDVI re-fetches only when the user saves (Apply).
// ---------------------------------------------------------------------------
export function getAoiWorkingPolygon(id) {
  const editAoi = id ? state.aois.find((a) => a.id === id) : null
  if (state.aoiPolygonDraft && state.aoiPolygonDraft.length >= 3) return state.aoiPolygonDraft
  if (state.isAoiDraw) return null
  if (editAoi && editAoi.bounds) {
    const norm = normalizeAoiBounds(editAoi.bounds)
    if (norm.polygon) return norm.polygon
    const [w, s, e, n] = norm.rect
    return [[w, s], [e, s], [e, n], [w, n]]
  }
  return null
}

export function setAoiPolygonDraft(points) {
  state.aoiPolygonDraft = points && points.length >= 3 ? points.map((p) => [p[0] * 1, p[1] * 1]) : null
}

export function clearAoiPolygonDraft() {
  state.aoiPolygonDraft = null
}

export async function saveAoiPolygon(id, name, points) {
  if (!points || points.length < 3) { showToast('Area needs at least 3 points'); return false }
  const bounds = { polygon: points.map((p) => [p[0] * 1, p[1] * 1]) }
  if (id) {
    const ok = await updateAoi(id, { name: name || 'Untitled area', bounds })
    if (ok) state.aoiPolygonDraft = null
    return ok
  }
  const aoi = await createAoi(name || 'Untitled area', bounds)
  if (aoi) state.aoiPolygonDraft = null
  return !!aoi
}

// ---------------------------------------------------------------------------
// Telegram linking (Phase 8.3)
// ---------------------------------------------------------------------------
let telegramPollTimer = null

export async function loadTelegramChatId() {
  if (!state.supabaseUser) {
    state.telegramChatId = null
    return
  }
  try {
    const profile = await supabase.getMyProfile()
    state.telegramChatId = profile?.telegram_chat_id || null
    state.preferredLanguage = profile?.preferred_language || readPrefLang()
    writePrefLang(state.preferredLanguage)
  } catch (err) {
    state.telegramChatId = null
  }
}

export async function setLanguage(lang) {
  const next = lang === 'en' ? 'en' : 'km'
  state.preferredLanguage = next
  writePrefLang(next)
  if (!state.supabaseUser) {
    showToast('Language set to ' + (next === 'km' ? 'Khmer' : 'English'))
    return true
  }
  try {
    await supabase.setPreferredLanguage(next)
    showToast('Language set to ' + (next === 'km' ? 'Khmer' : 'English'))
    return true
  } catch (err) {
    showToast('Failed to update language: ' + err.message)
    return false
  }
}

// ---------------------------------------------------------------------------
// Subscription / billing UI
// ---------------------------------------------------------------------------
const FREE_DEFAULTS = {
  tier: 'free',
  status: 'active',
  source: 'none',
  renewsAt: null,
  maxAois: 1,
  maxHectares: 10,
  consultAiEnabled: false,
}

export async function loadSubscription() {
  if (!state.supabaseUser) {
    Object.assign(state.subscription, FREE_DEFAULTS)
    state.role = 'farmer'
    state.roleLoaded = true
    return
  }
  // Non-blocking: load the managed crop catalogue; the bundled dataset is the
  // fallback until this resolves (and if the `crops` table is unavailable).
  loadCropCatalogFromDb().catch(() => {})
  try {
    const p = await supabase.getMyProfile()
    Object.assign(state.subscription, {
      tier: p.subscription_tier || 'free',
      status: p.subscription_status || 'active',
      source: p.subscription_source || 'none',
      renewsAt: p.subscription_renews_at || null,
      maxAois: p.max_aois != null ? p.max_aois : 1,
      maxHectares: p.max_hectares != null ? p.max_hectares : 10,
      consultAiEnabled: !!p.consult_ai_enabled,
    })
    state.role = p.role === 'extension_viewer'
      ? 'extension_viewer'
      : p.role === 'super_admin'
        ? 'super_admin'
        : 'farmer'
    state.roleLoaded = true
  } catch (err) {
    // Non-fatal — limits fall back to Free-tier defaults.
    state.role = 'farmer'
    state.roleLoaded = true
  }
}

// Re-read everything a plan switch governs so upgraded/downgraded limits apply
// immediately — no manual page refresh needed. A plan switch updates profiles
// on the server without firing a supabase auth event, so the UI has to poll it
// back. This is the single helper both the checkout approval, the cancel flow
// and the app-regains-focus handler call.
export async function refreshPlanState() {
  await loadSubscription()
  if (state.supabaseUser) {
    await Promise.all([
      loadFieldsFromSupabase(),
      loadAoisFromSupabase(),
    ])
  }
}

// Total area of all saved fields in hectares — displayed as usage against
// max_hectares. UI-only for now: the backend does NOT enforce the hectare cap
// (see migrations/012_subscription_tiers.sql "NOT covered"). TODO(backend): enforce
// hectares server-side, then keep this display but stop blocking on it alone.
export function getTotalFieldHectares() {
  let total = 0
  for (const f of state.fields) total += getOrComputeArea(f)
  return total
}

// Hexagonal-reference number formatting for renewal/history dates.
export function formatDateLong(iso, lang) {
  if (!iso) return null
  const locale = (lang || state.preferredLanguage) === 'km' ? 'km-KH' : 'en-US'
  try {
    return new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(iso))
  } catch (e) {
    return String(iso)
  }
}

export function showPaywall(reason) {
  state.paywall = { visible: true, reason: reason || 'aoi' }
}

export function hidePaywall() {
  state.paywall.visible = false
}

export function openPlanBillingModal() {
  if (!state.supabaseUser) { goToMap(); return }
  state.settingsVisible = true
  loadSubscription()
}
export function closePlanBillingModal() {
  state.settingsVisible = false
}

export function openCheckout(tier) {
  if (!state.supabaseUser) {
    // AuthOverlay only mounts on /map — route there, the router guard shows it.
    goToMap()
    return
  }
  state.checkoutTier = tier
}

export function closeCheckout() {
  state.checkoutTier = null
}

export async function cancelMySubscription() {
  await supabase.cancelSubscription()
  await refreshPlanState()
}

function goToPricing() {
  getRouter().then((r) => r.push('/pricing'))
}

function goToMap() {
  getRouter().then((r) => r.push('/map'))
}

function goToGovernment() {
  getRouter().then((r) => r.push('/government'))
}

function goToAdmin() {
  getRouter().then((r) => r.push('/admin'))
}

export { goToPricing, goToMap, goToGovernment, goToAdmin }

function generateLinkCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let code = ''
  const rand = new Uint32Array(1)
  for (let i = 0; i < 6; i++) {
    crypto.getRandomValues(rand)
    code += chars[rand[0] % chars.length]
  }
  return code
}

export function openTelegramModal() {
  state.telegramModalVisible = true
  loadTelegramChatId()
}

export function closeTelegramModal() {
  state.telegramModalVisible = false
  stopTelegramPolling()
}

export async function connectTelegram() {
  if (!state.supabaseUser) { showToast('Sign in to connect Telegram'); return null }
  const code = generateLinkCode()
  const expiresAt = new Date(Date.now() + TELEGRAM_LINK_TTL_MS).toISOString()
  try {
    await supabase.insertLinkCode(code, state.supabaseUser.id, expiresAt)
  } catch (err) {
    showToast('Failed to start linking: ' + err.message)
    return null
  }
  state.telegramLinking = true
  startTelegramPolling()
  return {
    code,
    link: 'https://t.me/' + TELEGRAM_BOT_USERNAME + '?start=' + code,
    expiresAt,
  }
}

function startTelegramPolling() {
  stopTelegramPolling()
  telegramPollTimer = setInterval(async () => {
    await loadTelegramChatId()
    if (state.telegramChatId) {
      stopTelegramPolling()
      state.telegramLinking = false
      showToast('Telegram linked \u2014 alerts will arrive there')
    }
  }, 3000)
}

export function stopTelegramPolling() {
  if (telegramPollTimer) {
    clearInterval(telegramPollTimer)
    telegramPollTimer = null
  }
}

export async function disconnectTelegram() {
  if (!state.supabaseUser) return
  try {
    await supabase.clearTelegramChatId()
    state.telegramChatId = null
    showToast('Telegram disconnected')
  } catch (err) {
    showToast('Failed to disconnect: ' + err.message)
  }
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------
export function loadPresets() {
  const saved = localStorage.getItem('ndvi_presets')
  state.presets = saved ? JSON.parse(saved) : DEFAULT_PRESETS.slice()
}
export function savePresets() {
  localStorage.setItem('ndvi_presets', JSON.stringify(state.presets))
}
loadPresets()

export function flyToPreset(preset) {
  mapReg.map.setView([preset.lat, preset.lng], preset.zoom || 14)
  setStatus('ready', 'Flying to ' + preset.label)
}

export function savePresetList(list) {
  state.presets = list
  savePresets()
}

export function resetPresets() {
  localStorage.removeItem('ndvi_presets')
  loadPresets()
}

// ---------------------------------------------------------------------------
// Basemap
// ---------------------------------------------------------------------------
export function setBaseLayer(type) {
  state.currentBase = type
  const url = type === 'satellite'
    ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
    : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
  const attr = type === 'satellite' ? 'Tiles &copy; Esri' : '&copy; OpenStreetMap contributors'
  if (!mapReg.map) return

  if (mapReg.baseLayer) mapReg.map.removeLayer(mapReg.baseLayer)
  mapReg.baseLayer = window.L.tileLayer(url, { attribution: attr, maxZoom: 19 }).addTo(mapReg.map)
  // Re-adding the base layer puts it last in the tile stacking order (on top of
  // the NDVI/NDWI/LSWI overlay). Bring any overlay back to the front so a
  // basemap switch never hides the rendered index for a selected field.
  if (mapReg.ndviLayer) mapReg.ndviLayer.bringToFront()
  mapReg.map.invalidateSize()

  if (mapReg.mapRight && mapReg.baseLayerRight) {
    mapReg.mapRight.removeLayer(mapReg.baseLayerRight)
    mapReg.baseLayerRight = window.L.tileLayer(url, { attribution: attr, maxZoom: 19 }).addTo(mapReg.mapRight)
    if (mapReg.ndviLayerRight) mapReg.ndviLayerRight.bringToFront()
    mapReg.mapRight.invalidateSize()
  }
}

// ---------------------------------------------------------------------------
// Index layers
// ---------------------------------------------------------------------------
export function updateSceneCount(count, isRight) {
  state.sceneCount[isRight ? 'right' : 'main'] = count
}

// Leaflet's TileLayer default maxZoom is 18, but the basemap is configured for
// 19. Without matching maxZoom here, the index overlay silently stops
// requesting tiles at zoom 19 (the basemap keeps zooming, the layer vanishes).
// maxNativeZoom 18 makes Leaflet upscale the z18 tiles instead of asking Earth
// Engine for over-zoomed (wasteful) z19 tiles.
const OVERLAY_MAX_ZOOM = 19
const OVERLAY_MAX_NATIVE_ZOOM = 18

function applyTileLayer(map, layer, url, opacity) {
  // The Leaflet map can still be waiting on its deferred CDN scripts when an
  // ee-data response lands. Nothing to attach to yet; the map-ready path will
  // request the current month again.
  if (!map) return layer
  const opts = {
    opacity: opacity || 0.8,
    zIndex: 950,
    maxZoom: OVERLAY_MAX_ZOOM,
    maxNativeZoom: OVERLAY_MAX_NATIVE_ZOOM,
  }
  // Reuse the existing overlay layer where possible: swapping the URL with
  // setUrl() avoids Leaflet tearing down and re-creating the whole tile pane on
  // every slider/month change (which re-downloads tiles and causes flicker).
  if (layer && layer.setUrl) {
    // Keep an overlay created before this option existed consistent too.
    layer.options.maxZoom = OVERLAY_MAX_ZOOM
    layer.options.maxNativeZoom = OVERLAY_MAX_NATIVE_ZOOM
    layer.setUrl(url)
    layer.setOpacity(opts.opacity)
    layer.setZIndex(opts.zIndex)
    return layer
  }
  return window.L.tileLayer(url, {
    attribution: 'Sentinel-2 / Google Earth Engine',
    ...opts,
  }).addTo(map)
}

// True Color photo layers are fully-opaque (a real photograph, not a
// semi-transparent index overlay) and must stay above the basemap.
function applyTrueColorLayer(map, layer, url) {
  if (!map) return layer
  const opts = {
    opacity: 1,
    zIndex: 951,
    maxZoom: OVERLAY_MAX_ZOOM,
    maxNativeZoom: OVERLAY_MAX_NATIVE_ZOOM,
  }
  if (layer && layer.setUrl) {
    layer.options.maxZoom = OVERLAY_MAX_ZOOM
    layer.options.maxNativeZoom = OVERLAY_MAX_NATIVE_ZOOM
    layer.setUrl(url)
    layer.setOpacity(opts.opacity)
    layer.setZIndex(opts.zIndex)
    return layer
  }
  const l = window.L.tileLayer(url, {
    attribution: 'Sentinel-2 / Google Earth Engine',
    ...opts,
  }).addTo(map)
  return l
}

// The band the UI should display right now. When the main map is showing a
// radar fallback (a cloud-blocked month/date resolved to Sentinel-1 RVI), the
// user's tab is still their pick but the tile, switcher and legends must
// describe RVI. Only an explicit "rvi" tab is a radar view in its own right.
export function effectiveIndex() {
  if (state.currentIndex === 'truecolor') return 'truecolor'
  if (state.currentIndex === 'rvi') return 'rvi'
  return state.radarFallback.main ? 'rvi' : state.currentIndex
}

export function loadIndexForMonth(idx, geometry, silent) {
  const m = MONTHS[idx]
  if (!m || !state.eeReady) return
  // beginSessionWork() retries once the map exists, so an early AOI load that
  // races the deferred Leaflet scripts can safely be skipped here.
  if (!mapReg.map) return
  const geom = geometry || getGeometry()
  const sceneKey = state.currentIndex === 'truecolor' ? (state.trueColorDate || '') : (state.selectedObservationDate || '')
  const tileKey = tileKeyFor(idx, geom, sceneKey)
  const persistentKey = state.currentIndex === 'truecolor' || sceneKey ? null : persistentTileKey(idx, geom)
  if (inflightTiles.has(tileKey)) return
  const cached = state.currentIndex === 'truecolor' ? null : takePrefetchedTile(tileKey)
  const pending = cached ? null : prefetchPromises.get(tileKey)
  if (!cached) inflightTiles.set(tileKey, true)
  const seq = ++mainTileSeq
  state.mainTileLoading = true
  state.latestView = null
  state.latestViewLoading = false
  const cfg = INDICES[state.currentIndex]
  state.mainMonth = idx
  state.sceneCount.main = 0
  state.cloudBlock.main = null
  state.radarFallback.main = null
  state.opticalMeta.main = null
  beginLoading()
  if (state.currentIndex === 'truecolor') {
    loadTrueColor(m, geom, state.trueColorDate, (res) => {
      inflightTiles.delete(tileKey)
      if (seq !== mainTileSeq) { endLoading(); return }
      state.mainTileLoading = false
      endLoading()
      state.sceneCount.main = res.count
      state.trueColorScenes = res.scenes || []
      if (res.mode === 'error') {
        if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }
        showToast('Satellite request failed \u2014 ' + (res.err || 'please try again'))
        setStatus('error', 'Satellite request failed for ' + m.label)
        return
      }
      if (res.mode === 'no_data' || !res.url) {
        if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }
        setStatus('error', 'No Sentinel-2 scenes yet for ' + m.label + ' \u2014 check back later in the month')
        return
      }
      // Remember which single scene is being displayed, so the picker
      // highlights it and re-selection keeps per-scene precision.
      state.trueColorDate = res.chosen ? res.chosen.date : null
      // Explicitly mark the view cloud-blocked when the picked scene is heavy
      // so the ☁️ badge stays visible — on true color the clouds themselves are
      // the demo signal for why that date is unreliable.
      if (res.chosen && res.chosen.cloudPct != null && res.chosen.cloudPct >= 40) {
        state.cloudBlock.main = { month: m.label, cloudPct: res.chosen.cloudPct, lastValidDate: res.chosen.date }
      }
      mapReg.ndviLayer = applyTrueColorLayer(mapReg.map, mapReg.ndviLayer, res.url)
      setStatus('ready', TRUE_COLOR.name + ' photo \u2014 ' + m.label + (state.trueColorDate ? ' \u00b7 ' + state.trueColorDate : ''))
    })
    return
  }
  // Pass the pinned observation date (if any) so the NDVI/index tile renders
  // that exact scene rather than the month's clearest-date composite. This is
  // NEVER nulled out for a cloud-blocked date anymore: the backend's per-scene
  // branch (ee-data actionGetIndexTile step 0) now handles that case itself —
  // clean optical for that exact date, else Sentinel-1 RVI centered on that
  // date, else an honest "no data for this scene". Nulling it here used to
  // pre-empt that logic and silently show the month composite instead, which
  // is the bug we're fixing.
  const sceneDate = state.currentIndex !== 'truecolor' ? state.selectedObservationDate : null
  const onResult = (res, fromCache) => {
    inflightTiles.delete(tileKey)
    if (seq !== mainTileSeq) { endLoading(); return }
    state.mainTileLoading = false
    if (persistentKey && !fromCache) {
      putCachedTile(persistentKey, res, m.year, m.month)
    }
    state.sceneCount.main = res.count
    state.opticalMeta.main = null // set only by the clear-optical branch below
    if (res.mode === 'error') {
      endLoading()
      if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }
      showToast('Satellite request failed \u2014 ' + (res.err || 'please try again'))
      setStatus('error', 'Satellite request failed for ' + m.label)
      return
    }
    if (res.mode === 'radar_fallback') {
      endLoading()
      if (res.url) mapReg.ndviLayer = applyTileLayer(mapReg.map, mapReg.ndviLayer, res.url, 1)
      else if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }
      state.radarFallback.main = { month: m.label, indexUsed: res.indexUsed || 'RVI' }
      setStatus('ready', 'Radar view (RVI) for ' + m.label + ' \u2014 clouds blocked optical view')
      return
    }
    // Direct RVI band selection (Sentinel-1 radar) — the radar view IS the
    // requested index, so it is NOT a fallback: no cloud badge, no 'other'
    // health zone. Just apply the tile and report the radar scene count.
    if (res.mode === 'radar_index') {
      endLoading()
      if (res.url) mapReg.ndviLayer = applyTileLayer(mapReg.map, mapReg.ndviLayer, res.url, 1)
      else if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }
      setStatus('ready', cfg.name + ' radar layer loaded \u2014 ' + m.label)
      return
    }
    // Per-scene radar fallback: the clicked date had no clean optical scene,
    // so the backend rendered Sentinel-1 RVI centered on THAT exact date
    // (not the month). Distinct from 'radar_fallback' (month-level auto
    // fallback) so the UI can say "this specific date" rather than "this month".
    if (res.mode === 'radar_scene_fallback') {
      endLoading()
      if (res.url) mapReg.ndviLayer = applyTileLayer(mapReg.map, mapReg.ndviLayer, res.url, 1)
      else if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }
      const sceneLabel = res.sceneDate
        ? new Date(res.sceneDate + 'T00:00:00').toLocaleDateString(state.preferredLanguage === 'km' ? 'km-KH' : 'en', { month: 'short', day: 'numeric', year: 'numeric' })
        : m.label
      state.radarFallback.main = { month: m.label, indexUsed: res.indexUsed || 'RVI', sceneDate: res.sceneDate, cloudPct: res.cloudPct }
      const pctText = res.cloudPct != null ? Math.round(res.cloudPct) + '% cloud' : 'cloud-covered'
      setStatus('ready', sceneLabel + ' \u2014 ' + pctText + ', showing Sentinel-1 radar (RVI)')
      return
    }
    // The clicked date has neither a clean optical scene nor any Sentinel-1
    // pass nearby — be honest instead of silently showing a different date.
    if (res.mode === 'no_data_for_scene') {
      endLoading()
      state.radarFallback.main = null
      if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }
      const sceneLabel = res.sceneDate
        ? new Date(res.sceneDate + 'T00:00:00').toLocaleDateString(state.preferredLanguage === 'km' ? 'km-KH' : 'en', { month: 'short', day: 'numeric', year: 'numeric' })
        : m.label
      const idxName = cfg.name
      const pctText = res.cloudPct != null ? Math.round(res.cloudPct) + '% cloud' : 'cloud-covered'
      // RVI is only a defensible stand-in for NDVI; for NDWI/LSWI/SAVI/EVI/GNDVI
      // we never substituted, so say so instead of a generic error.
      const substNote = state.currentIndex === 'ndvi'
        ? 'no radar pass nearby either.'
        : 'radar substitution is NDVI-only \u2014 nothing to show for ' + idxName + '.'
      setStatus('error', 'No ' + idxName + ' data for ' + sceneLabel + ' \u2014 ' + pctText)
      showToast('\u26a0\uFE0F No ' + idxName + ' data for ' + sceneLabel + ' (' + pctText + ') \u2014 ' + substNote, 4500)
      return
    }
    if (res.mode === 'cloud_blocked') {
      endLoading()
      if (res.url) mapReg.ndviLayer = applyTileLayer(mapReg.map, mapReg.ndviLayer, res.url, 1)
      else if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }

      // Distinguish "this month IS cloudy" from "this month has no capture yet,
      // showing an older clear one" — same res.mode, different real reason.
      const sameMonth = res.lastValidDate
        ? isSameMonth(res.lastValidDate, m)
        : true // no date at all — treat as the original cloudy case
      state.cloudBlock.main = {
        month: m.label,
        cloudPct: res.cloudPct,
        lastValidDate: res.lastValidDate,
        sameMonth,
      }
      if (!silent && !cloudToastShown) {
        cloudToastShown = true
        if (sameMonth) {
          const pctText = res.cloudPct != null ? Math.round(res.cloudPct) + '%' : 'high'
          const lastText = res.lastValidDate
            ? 'Last valid reading: ' + res.lastValidDate
            : 'No cloud-free imagery available in the last 90 days.'
          showToast('\u2601\uFE0F Cloud-covered on ' + m.label + ' (' + pctText + ' cloud) \u2014 showing true-color image. NDVI can\u2019t be reliably calculated. ' + lastText, 4000)
        } else {
          showToast('\ud83d\udcf7 No capture yet for ' + m.label + ' \u2014 showing the most recent available image (' + res.lastValidDate + ')', 4000)
        }
      }
      setStatus('ready', sameMonth
        ? 'Cloud-blocked ' + m.label + ' \u2014 true-color shown'
        : 'No capture yet for ' + m.label + ' \u2014 showing ' + res.lastValidDate)
      return
    }
    if (res.mode === 'no_data' || !res.url) {
      endLoading()
      if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }
      setStatus('error', 'No cloud-free imagery yet for ' + m.label + ' \u2014 check back later in the month')
      return
    }
    mapReg.ndviLayer = applyTileLayer(mapReg.map, mapReg.ndviLayer, res.url)
    endLoading()
    const sceneLabel = sceneDate
      ? new Date(sceneDate + 'T00:00:00').toLocaleDateString(state.preferredLanguage === 'km' ? 'km-KH' : 'en', { month: 'short', day: 'numeric', year: 'numeric' })
      : m.label
    state.opticalMeta.main = {
      clearSceneCount: res.clearSceneCount ?? res.count,
      validFraction: res.validFraction ?? null,
      compositeStart: res.compositeStart || null,
      compositeEnd: res.compositeEnd || null,
      sceneDate: sceneDate || null,
    }
    const metaBits = []
    if (state.opticalMeta.main.compositeStart) {
      metaBits.push('composite ' + state.opticalMeta.main.compositeStart + ' \u2013 ' + (state.opticalMeta.main.compositeEnd || ''))
    }
    if (res.validFraction != null) {
      metaBits.push(Math.round(res.validFraction * 100) + '% valid')
    }
    metaBits.push(state.opticalMeta.main.clearSceneCount + ' ' + (state.opticalMeta.main.clearSceneCount === 1 ? 'scene' : 'scenes'))
    setStatus('ready', cfg.name + ' layer \u2014 ' + sceneLabel + (metaBits.length ? ' \u00b7 ' + metaBits.join(' \u00b7 ') : ''))
  }
  if (cached) onResult(cached, true)
  else if (pending) pending.then((res) => { takePrefetchedTile(tileKey); onResult(res, true) })
  else if (persistentKey) {
    getCachedTile(persistentKey).then((persisted) => {
      if (seq !== mainTileSeq) { inflightTiles.delete(tileKey); endLoading(); return }
      if (persisted) onResult(persisted, true)
      else ee.loadIndexTile(m, state.currentIndex, geom, onResult, sceneDate)
    })
  } else ee.loadIndexTile(m, state.currentIndex, geom, onResult, sceneDate)
}

// Resolve a month's tile ahead of time for the time-lapse player. The result is
// stashed for loadIndexForMonth (instant advance) and the browser image cache is
// warmed. Errors are not cached, so a later real load can retry honestly.
export function prefetchIndexForMonth(idx, geometry) {
  const m = MONTHS[idx]
  if (!m || !state.eeReady || !mapReg.map || state.currentIndex === 'truecolor') return
  const geom = geometry || getGeometry()
  const sceneDate = state.selectedObservationDate || null
  const key = tileKeyFor(idx, geom, sceneDate)
  if (prefetchedTiles.has(key) || prefetchPromises.has(key) || inflightTiles.has(key)) return
  const persistentKey = sceneDate ? null : persistentTileKey(idx, geom)
  const promise = (async () => {
    if (persistentKey) {
      const persisted = await getCachedTile(persistentKey)
      if (persisted) {
        rememberPrefetchedTile(key, persisted)
        return persisted
      }
    }
    return new Promise((resolve) => {
      ee.loadIndexTile(m, state.currentIndex, geom, (res) => {
        rememberPrefetchedTile(key, res)
        if (persistentKey) putCachedTile(persistentKey, res, m.year, m.month)
        resolve(res)
      }, sceneDate)
    })
  })()
  prefetchPromises.set(key, promise)
  promise.finally(() => prefetchPromises.delete(key))
}

export function loadIndexForMonthRight(idx, silent) {
  const m = MONTHS[idx]
  if (!m || !state.eeReady || !mapReg.mapRight) return
  state.latestView = null
  state.latestViewLoading = false
  const cfg = INDICES[state.currentIndex]
  state.rightMonth = idx
  state.sceneCount.right = 0
  state.cloudBlock.right = null
  state.radarFallback.right = null
  beginLoading()
  const geom = getGeometry()
  if (state.currentIndex === 'truecolor') {
    loadTrueColor(m, geom, state.trueColorDateRight, (res) => {
      if (!mapReg.mapRight) { endLoading(); return }
      endLoading()
      state.sceneCount.right = res.count
      state.trueColorScenesRight = res.scenes || []
      if (res.mode === 'error') {
        if (mapReg.ndviLayerRight) { mapReg.mapRight.removeLayer(mapReg.ndviLayerRight); mapReg.ndviLayerRight = null }
        showToast('Satellite request failed \u2014 ' + (res.err || 'please try again'))
        return
      }
      if (res.mode === 'no_data' || !res.url) {
        if (mapReg.ndviLayerRight) { mapReg.mapRight.removeLayer(mapReg.ndviLayerRight); mapReg.ndviLayerRight = null }
        return
      }
      state.trueColorDateRight = res.chosen ? res.chosen.date : null
      if (res.chosen && res.chosen.cloudPct != null && res.chosen.cloudPct >= 40) {
        state.cloudBlock.right = { month: m.label, cloudPct: res.chosen.cloudPct, lastValidDate: res.chosen.date }
      }
      mapReg.ndviLayerRight = applyTrueColorLayer(mapReg.mapRight, mapReg.ndviLayerRight, res.url)
    })
    return
  }
  // Compare view renders the same (index, month, geometry) tile as the main
  // map, so it can share the persistent tile cache instead of re-running Earth
  // Engine on every right-slider scrub. Pinned scenes are excluded like the
  // main path. Read cache first; only fall back to EE on a miss.
  const persistentKey = state.selectedObservationDate ? null : persistentTileKey(idx, geom)
  const onResult = (res, fromCache) => {
    if (!mapReg.mapRight) { endLoading(); return }
    if (persistentKey && !fromCache) putCachedTile(persistentKey, res, m.year, m.month)
    state.sceneCount.right = res.count
    state.opticalMeta.right = null // set only by the clear-optical branch below
    if (res.mode === 'error') {
      endLoading()
      if (mapReg.ndviLayerRight) { mapReg.mapRight.removeLayer(mapReg.ndviLayerRight); mapReg.ndviLayerRight = null }
      showToast('Satellite request failed \u2014 ' + (res.err || 'please try again'))
      return
    }
    if (res.mode === 'radar_fallback') {
      endLoading()
      if (res.url) mapReg.ndviLayerRight = applyTileLayer(mapReg.mapRight, mapReg.ndviLayerRight, res.url, 1)
      else if (mapReg.ndviLayerRight) { mapReg.mapRight.removeLayer(mapReg.ndviLayerRight); mapReg.ndviLayerRight = null }
      state.radarFallback.right = { month: m.label, indexUsed: res.indexUsed || 'RVI' }
      return
    }
    if (res.mode === 'radar_index') {
      endLoading()
      if (res.url) mapReg.ndviLayerRight = applyTileLayer(mapReg.mapRight, mapReg.ndviLayerRight, res.url, 1)
      else if (mapReg.ndviLayerRight) { mapReg.mapRight.removeLayer(mapReg.ndviLayerRight); mapReg.ndviLayerRight = null }
      return
    }
    // Per-scene radar fallback (compare view): the clicked date had no clean
    // optical scene, so the backend rendered Sentinel-1 RVI centered on THAT
    // exact date. Distinct from 'radar_fallback' (month-level auto fallback).
    if (res.mode === 'radar_scene_fallback') {
      endLoading()
      if (res.url) mapReg.ndviLayerRight = applyTileLayer(mapReg.mapRight, mapReg.ndviLayerRight, res.url, 1)
      else if (mapReg.ndviLayerRight) { mapReg.mapRight.removeLayer(mapReg.ndviLayerRight); mapReg.ndviLayerRight = null }
      state.radarFallback.right = { month: m.label, indexUsed: res.indexUsed || 'RVI', sceneDate: res.sceneDate, cloudPct: res.cloudPct }
      return
    }
    // The clicked date has neither a clean optical scene nor any Sentinel-1
    // pass nearby — be honest instead of silently showing a different date.
    if (res.mode === 'no_data_for_scene') {
      endLoading()
      if (mapReg.ndviLayerRight) { mapReg.mapRight.removeLayer(mapReg.ndviLayerRight); mapReg.ndviLayerRight = null }
      return
    }
    if (res.mode === 'cloud_blocked') {
      endLoading()
      if (res.url) mapReg.ndviLayerRight = applyTileLayer(mapReg.mapRight, mapReg.ndviLayerRight, res.url, 1)
      else if (mapReg.ndviLayerRight) { mapReg.mapRight.removeLayer(mapReg.ndviLayerRight); mapReg.ndviLayerRight = null }
      const sameMonth = res.lastValidDate
        ? isSameMonth(res.lastValidDate, m)
        : true
      state.cloudBlock.right = {
        month: m.label,
        cloudPct: res.cloudPct,
        lastValidDate: res.lastValidDate,
        sameMonth,
      }
      if (!silent && !cloudToastShown) {
        cloudToastShown = true
        if (sameMonth) {
          showToast('\u2601\uFE0F Compare view cloud-covered on ' + m.label + ' \u2014 showing true-color image', 4000)
        } else {
          showToast('\ud83d\udcf7 Compare view \u2014 no capture yet for ' + m.label + ' \u2014 showing the most recent available image (' + res.lastValidDate + ')', 4000)
        }
      }
      return
    }
    if (res.mode === 'no_data' || !res.url) {
      endLoading()
      if (mapReg.ndviLayerRight) { mapReg.mapRight.removeLayer(mapReg.ndviLayerRight); mapReg.ndviLayerRight = null }
      return
    }
    mapReg.ndviLayerRight = applyTileLayer(mapReg.mapRight, mapReg.ndviLayerRight, res.url)
    endLoading()
    state.opticalMeta.right = {
      clearSceneCount: res.clearSceneCount ?? res.count,
      validFraction: res.validFraction ?? null,
      compositeStart: res.compositeStart || null,
      compositeEnd: res.compositeEnd || null,
      sceneDate: state.selectedObservationDate || null,
    }
  }
  if (persistentKey) {
    getCachedTile(persistentKey).then((persisted) => {
      if (persisted) onResult(persisted, true)
      else ee.loadIndexTile(m, state.currentIndex, geom, (res) => onResult(res, false), state.selectedObservationDate)
    })
  } else {
    ee.loadIndexTile(m, state.currentIndex, geom, (res) => onResult(res, false), state.selectedObservationDate)
  }
}

// "Today" quick-jump — snap the slider to the current real calendar date and
// run the EXACT SAME per-date pipeline as a manual scrub (loadIndexForMonth →
// loadIndexTile's cloud_blocked/radar/no_data branches, or loadTrueColor).
// `state.chartData` (per-scene series) and `asOfDate` (the scene-exact fix)
// then drive the hero/growth/stress surfaces with NO special-casing.
export function jumpToToday() {
  if (!state.eeReady) return
  const now = new Date()
  let idx = MONTHS.findIndex((m) => m.year === now.getFullYear() && m.month === now.getMonth() + 1)
  if (idx < 0) idx = MONTHS.length - 1 // current month always ends the window
  // If a date-range hides today's month, clear the range first so the full
  // (always-today-ending) MONTHS window is available again.
  if (state.rangeStart && state.rangeEnd) {
    const b = sliderBounds()
    if (idx < b.min || idx > b.max) {
      state.mainMonth = idx
      clearDateRange()
      return // clearDateRange already reloads the current month
    }
  }
  state.mainMonth = idx
  // True Color mode renders the scene the picker selected; today means "today",
  // so hand loadTrueColor the exact captures (nearest clean scene or the least
  // cloudy fallback that loadTrueColor already picks when no exact date exists).
  if (state.currentIndex === 'truecolor') state.trueColorDate = toISODate(now)
  loadIndexForMonth(idx, currentGeometry.value)
  if (state.compareMode) {
    state.rightMonth = idx
    if (state.currentIndex === 'truecolor') state.trueColorDateRight = toISODate(now)
    loadIndexForMonthRight(idx)
  }
}

// Part 8 follow-up — move the time slider to the month containing the last
// cloud-free reading, turning a cloud-obscured view into an actionable jump.
export function jumpToLastValidReading(side = 'main') {
  const block = state.cloudBlock[side]
  if (!block || !block.lastValidDate) return
  const d = new Date(block.lastValidDate)
  if (isNaN(d.getTime())) return
  let target = -1
  for (let i = 0; i < MONTHS.length; i++) {
    const start = new Date(MONTHS[i].year, MONTHS[i].month - 1, 1)
    const end = new Date(MONTHS[i].year, MONTHS[i].month, 1)
    if (d >= start && d < end) { target = i; break }
  }
  if (target < 0) return
  if (side === 'right') loadIndexForMonthRight(target)
  else loadIndexForMonth(target, currentGeometry.value)
}

// ---------------------------------------------------------------------------
// Date-range scoping (demo presets) — filters ALL date-driven surfaces
// (slider bounds, observations, trend chart, map snap) by reusing the existing
// month-index / EE-filter machinery. No parallel data path.
// ---------------------------------------------------------------------------
export function toISODate(d) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return y + '-' + m + '-' + dd
}

function isSameMonth(dateStr, m) {
  const d = new Date(dateStr)
  return d.getFullYear() === m.year && d.getMonth() + 1 === m.month
}

function monthWindow(m) {
  const start = new Date(m.year, m.month - 1, 1)
  const end = new Date(m.year, m.month, 1)
  return { start, end }
}

function monthOverlaps(m, startTime, endTime) {
  const w = monthWindow(m)
  return w.start.getTime() <= endTime && w.end.getTime() - 1 >= startTime
}

export function rangeStartMs() {
  return state.rangeStart ? new Date(state.rangeStart + 'T00:00:00').getTime() : 0
}
export function rangeEndMs() {
  return state.rangeEnd ? new Date(state.rangeEnd + 'T23:59:59').getTime() : Infinity
}

// The month list every date-driven query uses. When a range is active this is
// the filtered subset; otherwise the full rolling MONTHS window — so callers
// don't need their own branching. (Calendar-placeholder vs range comparisons
// are all done in ms against the actual month starts, which is what the EE
// trend-family functions already key off.)
export function activeMonths() {
  if (state.rangeStart && state.rangeEnd && state.rangeMonths.length) return state.rangeMonths
  return MONTHS
}

export function sliderBounds() {
  const months = state.rangeMonths.length ? state.rangeMonths : MONTHS
  const min = MONTHS.indexOf(months[0])
  const max = MONTHS.indexOf(months[months.length - 1])
  return { min: min >= 0 ? min : 0, max: max >= 0 ? max : MONTHS.length - 1 }
}

function applyMainMonthToRange() {
  if (state.rangeStart && state.rangeEnd) {
    const b = sliderBounds()
    if (state.mainMonth < b.min) state.mainMonth = b.min
    if (state.mainMonth > b.max) state.mainMonth = b.max
  }
}

function reloadChartForActiveRange() {
  if (!state.eeReady) return
  if (state.currentFieldId && currentGeometry.value) {
    loadChartForGeometry(currentGeometry.value, state.currentIndex, state.currentFieldName)
    if (state.compareMode) loadIndexForMonthRight(state.rightMonth)
  } else {
    reloadChartForIndex()
  }
}

// Applies a persisted/selected range to all scoped views. startISO/endISO are
// 'YYYY-MM-DD', presetId is optional for URL/bookmark labelling.
export function applyDateRange(startISO, endISO, presetId) {
  const startValid = startISO && !isNaN(new Date(startISO + 'T00:00:00'))
  const endValid = endISO && !isNaN(new Date(endISO + 'T23:59:59'))
  if (!startValid && !endValid) { clearDateRange(); return }
  state.rangeStart = startValid ? startISO : null
  state.rangeEnd = endValid ? endISO : null
  state.rangePresetId = presetId || null
  state.rangeMonths = MONTHS.filter((m) => monthOverlaps(m, rangeStartMs(), rangeEndMs()))
  applyMainMonthToRange()
  syncRangeUrl()
  if (state.eeReady) {
    loadIndexForMonth(state.mainMonth, currentGeometry.value || null)
    if (state.compareMode) loadIndexForMonthRight(state.rightMonth)
    fetchDryMonths()
    refreshAllFieldStatuses()
    refreshAllFieldTrends()
    reloadChartForActiveRange()
    if (state.currentFieldId) fetchObservations() // scoped to range
  }
}

export function clearDateRange() {
  state.rangeStart = null
  state.rangeEnd = null
  state.rangePresetId = null
  state.rangeMonths = []
  syncRangeUrl()
  if (state.eeReady) {
    loadIndexForMonth(state.mainMonth, currentGeometry.value || null)
    if (state.compareMode) loadIndexForMonthRight(state.rightMonth)
    fetchDryMonths()
    refreshAllFieldStatuses()
    refreshAllFieldTrends()
    reloadChartForActiveRange()
    if (state.currentFieldId) fetchObservations()
  }
}

export function setRangePreset(id) {
  const preset = SEASON_PRESETS.find((p) => p.id === id)
  if (!preset) return
  if (preset.kind === 'days') {
    const end = new Date()
    const start = new Date(end.getTime() - preset.days * 86400000)
    applyDateRange(toISODate(start), toISODate(end), id)
    return
  }
  if (preset.kind === 'current') {
    const f = state.fields.find((x) => x.id === state.currentFieldId)
    const begin = f && f.plantingDate ? new Date(f.plantingDate) : new Date(Date.now() - 30 * 86400000)
    if (begin.getTime() > Date.now()) begin.setTime(Date.now())
    applyDateRange(toISODate(begin), toISODate(new Date()), id)
    return
  }
  applyDateRange(preset.start, preset.end, id)
}

// URL sync: range is bookmarked as ?start=YYYY-MM-DD&end=YYYY-MM-DD.
function syncRangeUrl() {
  if (!history.replaceState) return
  const url = new URL(window.location.href)
  if (state.rangeStart && state.rangeEnd) {
    url.searchParams.set('start', state.rangeStart)
    url.searchParams.set('end', state.rangeEnd)
  } else {
    url.searchParams.delete('start')
    url.searchParams.delete('end')
  }
  window.history.replaceState({}, '', url.toString())
}

export function applyRangeFromUrl() {
  const url = new URL(window.location.href)
  const start = url.searchParams.get('start')
  const end = url.searchParams.get('end')
  applyDateRange(start, end, null)
}

let observationsFieldId = null
let observationsRangeKey = ''
let observationsReq = 0
// The observations strip is a whole-collection browse over a field + range; the
// server caches per scene, but a reload should not even pay the ee-data
// round-trip. Two hours matches the tile cache's closed-month window.
const OBS_CACHE_TTL_MS = 2 * 60 * 60 * 1000
// Dedup keys for the heavy all-fields batch queries. refreshAllFieldStatuses
// only depends on index+fields (not range); refreshAllFieldTrends only depends
// on the active month window + fields. Storing the last-run signature lets us
// skip an expensive Earth Engine batch that would return identical data.
let allStatusSig = null
let allTrendsSig = null

export function fetchObservations() {
  const field = state.fields.find((f) => f.id === state.currentFieldId)
  if (!field) {
    state.observations = []
    observationsFieldId = null
    return
  }
  if (!state.eeReady) return
  const rangeKey = (state.rangeStart || '') + '|' + (state.rangeEnd || '')
  if (observationsFieldId === field.id && observationsRangeKey === rangeKey && state.observations.length) {
    return // already fetched for this field + range — no need to re-run the batch
  }
  const geom = field.geojson && (field.geojson.geometry || field.geojson)
  if (!geom || !geom.coordinates) {
    state.observations = []
    observationsFieldId = field.id
    observationsRangeKey = rangeKey
    return
  }
  const geometry = polygonGeometry(geom.coordinates)
  const cacheKey = 'obs|' + field.id + '|' + rangeKey + '|' + geometryHash(geometry)
  const req = ++observationsReq
  state.observationsLoading = true
  const apply = (rows, fromCache) => {
    if (req !== observationsReq) return
    state.observationsLoading = false
    state.observations = rows
    observationsFieldId = field.id
    observationsRangeKey = rangeKey
    // Do not persist an empty result — the ee-data wrapper returns [] on a
    // transient error, and caching that would hide data for the full TTL.
    if (!fromCache && rows.length) putApiCache(cacheKey, rows, OBS_CACHE_TTL_MS)
  }
  getApiCache(cacheKey).then((persisted) => {
    if (req !== observationsReq) return
    if (persisted) { apply(persisted, true); return }
    ee.getObservations(field.id, geometry, state.rangeStart, state.rangeEnd, (rows) => apply(rows, false))
  })
}

export function pickLowestCloud(rows) {
  if (!rows || !rows.length) return null
  return rows.reduce((best, r) => {
    if (r.value == null) return best
    if (best == null) return r
    const bestCloud = best.cloudPct == null ? Infinity : best.cloudPct
    const rCloud = r.cloudPct == null ? Infinity : r.cloudPct
    if (rCloud < bestCloud) return r
    if (rCloud === bestCloud && r.date >= best.date) return r
    return best
  }, null)
}

export function resolveActiveObservation(chartData, monthIdx, selectedObservationDate) {
  if (!Array.isArray(chartData) || !chartData.length) return null
  const m = MONTHS[monthIdx]
  if (!m) return null
  const start = Date.UTC(m.year, m.month - 1, 1)
  const end = Date.UTC(m.year, m.month, 1)
  const within = chartData.filter((d) => {
    const ts = new Date(d.date).getTime()
    return ts >= start && ts < end
  })
  if (!within.length) return null
  if (selectedObservationDate) {
    const s = within.find((x) => x.date === selectedObservationDate)
    if (s && s.value != null) return { value: s.value, date: s.date, isFallback: false }
  }
  const lowest = pickLowestCloud(within)
  if (!lowest) return null
  return {
    value: lowest.value,
    date: lowest.date,
    isFallback: !!selectedObservationDate && lowest.date !== selectedObservationDate,
  }
}

export function resetObservations() {
  observationsFieldId = null
  observationsRangeKey = ''
  observationsReq++ // cancel any in-flight fetch so it can't repopulate after a reset
  state.observations = []
  state.observationsLoading = false
}

// Clicking an observation row loads that date via the SAME path the time slider
// uses — resolve the observation's month to a MONTHS index, set state.mainMonth,
// and call loadIndexForMonth(). No parallel change-detection code path.
export function jumpToObservationDate(dateStr) {
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return
  // Resolve the scene to a MONTHS index by its calendar year/month — the same
  // clock the strip's rowActive highlight and the slider use. This avoids the
  // old local-vs-UTC month-boundary arithmetic that could silently fail to
  // match a scene (leaving the card frozen on the previous month).
  const target = MONTHS.findIndex((m) => m.year === d.getFullYear() && m.month === d.getMonth() + 1)
  if (target < 0) return
  state.mainMonth = target
  // Pin the card to the exact clicked scene (within its month) so the reading
  // and Day count follow the scene the user picked, not the month's lowest-cloud
  // one. True Color additionally uses it as the exact scene to render.
  state.selectedObservationDate = dateStr
  if (state.currentIndex === 'truecolor') state.trueColorDate = dateStr
  // Ask the server to grade THIS EXACT date (optical / radar / no_data) so the
  // sidebar stops silently re-anchoring a cloud-blocked scene to another date.
  fetchSelectedSceneStatus(dateStr)
  // Mirror the time slider: render over the selected field, not the AOI rect.
  loadIndexForMonth(target, currentGeometry.value)
}

// Scene-anchored sidebar status for the exact clicked observation date (sidebar
// fix-fallback). Dispatches only when a field is selected AND we have its
// geometry (jumpToObservationDate also fires for AOI-point probes, which have
// no planting date / hero card — skipping avoids a wasted request). A numeric
// guard drops stale responses: only the latest request may write state, so a
// fast earlier reply can't clobber a slower-but-newer one.
let selectedSceneStatusReq = 0
// A pinned date's grade (optical / radar / no_data) is stable for hours; keep
// it so re-clicking the same observation row does not hit ee-data again.
const SCENE_STATUS_CACHE_TTL_MS = 2 * 60 * 60 * 1000
export function fetchSelectedSceneStatus(dateStr) {
  const sceneDate = dateStr || state.selectedObservationDate
  // True Color renders the exact capture; scene-status grade (optical/radar/
  // no_data) doesn't apply to its RGBCI-style preview, so clear and stop.
  if (!sceneDate || !state.eeReady || state.currentIndex === 'truecolor') {
    state.selectedSceneStatus = null
    return
  }
  state.selectedSceneStatus = null
  const field = state.fields.find((f) => f.id === state.currentFieldId) || null
  if (!field) { state.selectedSceneStatus = null; return }
  const geom = field.geojson && (field.geojson.geometry || field.geojson)
  if (!geom || !geom.coordinates) { state.selectedSceneStatus = null; return }
  const geometry = polygonGeometry(geom.coordinates)
  const req = ++selectedSceneStatusReq
// On the RVI tab radar is the explicit ask, not a fallback — the server must
  // grade the exact date by Sentinel-1 RVI even when a clean optical scene
  // exists that day.
  const forceRadar = state.currentIndex === 'rvi'
  const cacheKey = [
    'scene', geometryHash(geometry), sceneDate, state.currentIndex,
    field.plantingDate || '', forceRadar ? 'radar' : 'optical',
  ].join('|')
  getApiCache(cacheKey).then((persisted) => {
    if (req !== selectedSceneStatusReq) return
    if (persisted) { state.selectedSceneStatus = persisted; return }
    ee.getFieldStatus(geometry, field.plantingDate || null, sceneDate, (snap) => {
      if (req !== selectedSceneStatusReq) return
      state.selectedSceneStatus = snap
      // Cache only a resolved answer (null means the request errored).
      if (snap) putApiCache(cacheKey, snap, SCENE_STATUS_CACHE_TTL_MS)
    }, forceRadar, state.currentIndex)
  })
}

// ---------------------------------------------------------------------------
// Dry-month markers
// ---------------------------------------------------------------------------
export function fetchDryMonths() {
  if (!state.eeReady) return
  const geom = getGeometry()
  const key = JSON.stringify(geom)
  if (dryMonthsFetchedKey === key) return
  dryMonthsFetchedKey = key
  ee.getDryMonths(MONTHS, geom, (drySet) => {
    state.dryMonthSet = drySet
  })
}

// ---------------------------------------------------------------------------
// Health Zone Breakdown — bucket the current month's NDVI/RVI into 10 areas.
// Follows whatever the main map is showing: radar fallback (RVI) view uses RVI
// buckets; NDVI uses NDVI buckets; other indices have no breakdown. Deduped by
// a month|index|geometry key so scrubbing the slider doesn't re-fire the batch
// query for the same data.
// ---------------------------------------------------------------------------
export function fetchHealthZone(force) {
  if (!state.eeReady) return
  const geom = getGeometry()
  if (!geom) return
  const m = MONTHS[state.mainMonth]
  if (!m) return
  // Direct RVI band selection is a radar view too (server buckets RVI);
  // radar_fallback only fires the auto case when optical is cloud-blocked.
  const view = state.currentIndex === 'rvi' || state.radarFallback.main ? 'rvi' : state.currentIndex === 'ndvi' ? 'ndvi' : 'other'
  const key = state.mainMonth + '|' + view + '|' + (state.currentFieldId || 'aoi')
  if (!force && state.healthZone.monthKey === key) return
  if (view === 'other') {
    state.healthZone.view = 'other'
    state.healthZone.buckets = null
    state.healthZone.totalAreaSqm = 0
    state.healthZone.err = null
    state.healthZone.loading = false
    state.healthZone.monthKey = key
    return
  }
  state.healthZone.view = view
  state.healthZone.loading = true
  state.healthZone.err = null
  ee.getZoneBreakdown(geom, m, view, (res) => {
    state.healthZone.loading = false
    if (!res) {
      state.healthZone.buckets = null
      state.healthZone.totalAreaSqm = 0
      state.healthZone.err = 'nodata'
      state.healthZone.monthKey = key
      return
    }
    state.healthZone.buckets = res.buckets
    state.healthZone.totalAreaSqm = res.totalAreaSqm
    state.healthZone.monthKey = key
  })
}

// ---------------------------------------------------------------------------
// Trend chart data
// ---------------------------------------------------------------------------
function chartCacheKey(subjectKey, index, rangeKey) {
  return subjectKey + '|' + index + '|' + rangeKey
}

function activeRangeKey() {
  return (state.rangeStart || '') + '|' + (state.rangeEnd || '')
}

// What the count in the chart subtitle actually counts. NDVI/NDWI/LSWI all
// share ONE cloud-filtered, deduped Sentinel-2 series; RVI is an every-orbit
// (ascending + descending) Sentinel-1 series. Labeling them differently is
// honest — the two numbers are not the same kind of count.
function trendSource(index) {
  return index === 'rvi' ? 'Sentinel-1 passes' : 'Sentinel-2 scenes'
}

export function loadChartForPoint(lat, lng, index, onEmpty) {
  const cfg = INDICES[index] || TRUE_COLOR
  const key = chartCacheKey('point:' + lat.toFixed(4) + ',' + lng.toFixed(4), index, activeRangeKey())
  const cached = USE_CHART_CACHE ? chartCache.get(key) : null
  if (cached && Date.now() - cached.fetchedAt < CHART_CACHE_TTL_MS) {
    state.chartData = cached.data
    state.chartIndex = index
    state.chartSubtitle = lat.toFixed(4) + ', ' + lng.toFixed(4) + ' \u00b7 ' + observationCount(state.preferredLanguage, cached.data.length, trendSource(index))
    // Anchor the band-independent date source (growth-stage day count) on the
    // optical series only — the RVI fetch path never touches it.
    if (index !== 'rvi') state.ndviChartData = cached.data
    checkStress(cached.data, lat, lng, index)
    setStatus('ready', cfg.name + ' trend loaded \u2014 ' + cached.data.length + ' observations')
    return
  }
  setStatus('computing', 'Fetching ' + cfg.name + ' trend...')
  const onPointTrend = (data) => {
    if (data.length === 0) {
      setStatus('error', 'No ' + cfg.name + ' data for this point')
      if (onEmpty) onEmpty()
      return
    }
    state.chartData = data
    state.chartIndex = index
    state.chartSubtitle = lat.toFixed(4) + ', ' + lng.toFixed(4) + ' \u00b7 ' + observationCount(state.preferredLanguage, data.length, trendSource(index))
    if (index !== 'rvi') state.ndviChartData = data
    if (USE_CHART_CACHE) chartCache.set(key, { data, subtitle: state.chartSubtitle, fetchedAt: Date.now() })
    checkStress(data, lat, lng, index)
    setStatus('ready', cfg.name + ' trend loaded \u2014 ' + data.length + ' observations')
  }
  // RVI is radar (Sentinel-1), not optical: it has no cloud dedupe and keeps
  // both same-day passes (ascending + descending) so the orbit shape shows.
  if (index === 'rvi') ee.getRviTimeSeries(lat, lng, activeMonths(), onPointTrend)
  else ee.getIndexTimeSeries(lat, lng, index, activeMonths(), onPointTrend)
}

export function loadChartForGeometry(geometry, index, label) {
  const cfg = INDICES[index] || TRUE_COLOR
  // Every caller of this function has a field loaded (setIndex /
  // reloadChartForActiveRange / loadField all gate on currentFieldId), so the
  // field id is the stable subject key; label alone could drift on rename.
  const subjectKey = state.currentFieldId ? 'field:' + state.currentFieldId : 'geom:' + label
  const key = chartCacheKey(subjectKey, index, activeRangeKey())
  const cached = USE_CHART_CACHE ? chartCache.get(key) : null
  if (cached && Date.now() - cached.fetchedAt < CHART_CACHE_TTL_MS) {
    state.chartData = cached.data
    state.chartIndex = index
    state.chartSubtitle = label + ' \u00b7 ' + observationCount(state.preferredLanguage, cached.data.length, trendSource(index))
    if (index !== 'rvi') state.ndviChartData = cached.data
    checkStress(cached.data, null, null, index)
    setStatus('ready', cfg.name + ' trend loaded \u2014 ' + cached.data.length + ' observations')
    return
  }
  setStatus('computing', 'Fetching ' + cfg.name + ' trend...')
  const onGeomTrend = (data) => {
    if (!data || data.length === 0) {
      setStatus('error', 'No ' + cfg.name + ' data for this area')
      return
    }
    state.chartData = data
    state.chartIndex = index
    state.chartSubtitle = label + ' \u00b7 ' + observationCount(state.preferredLanguage, data.length, trendSource(index))
    if (index !== 'rvi') state.ndviChartData = data
    if (USE_CHART_CACHE) chartCache.set(key, { data, subtitle: state.chartSubtitle, fetchedAt: Date.now() })
    checkStress(data, null, null, index)
    setStatus('ready', cfg.name + ' trend loaded \u2014 ' + data.length + ' observations')
  }
  if (index === 'rvi') ee.getRviTimeSeriesForGeometry(geometry, activeMonths(), onGeomTrend)
  else ee.getIndexTimeSeriesForGeometry(geometry, index, activeMonths(), onGeomTrend)
}

export function setIndex(index) {
  const wasRvi = state.currentIndex === 'rvi'
  state.currentIndex = index
  loadIndexForMonth(state.mainMonth, currentGeometry.value)
  if (state.compareMode) loadIndexForMonthRight(state.rightMonth)
  // Switching tabs with an observation date already pinned re-runs the
  // scene-anchored grade (e.g. NDVI→RVI should now force a radar reading for
  // that exact date instead of reusing the optical one). No-op/clears on
  // truecolor.
  if (state.selectedObservationDate) fetchSelectedSceneStatus()
  if (index === 'truecolor') return // photo mode — no index trend/status to refresh
  // RVI: radar can't score growth stages, and its absolute scale isn't
  // comparable to the NDVI-based area benchmark (y-axis 0..1) — hide both.
  if (index === 'rvi') {
    state.benchmarkValue = null
  } else {
    refreshAllFieldStatuses()
    if (wasRvi && state.benchmarkValue === null && currentGeometry.value) loadBenchmark(currentGeometry.value)
  }
  if (state.currentFieldId && currentGeometry.value) {
    loadChartForGeometry(currentGeometry.value, index, state.currentFieldName)
  } else {
    reloadChartForIndex()
  }
}

// "Latest Satellite View" — a standalone shortcut that renders the most recent
// Sentinel-2 pass over the current AOI as an un-masked True Color photo. It
// deliberately does NOT move the time slider: state.mainMonth, the per-scene
// picker (trueColorScenes/data dates) and the sidebar's slider-driven analysis
// all stay untouched. Only the map's overlay band and its True Color layer are
// switched, plus the status label naming the actual scene date + cloud%.
export function showLatestView() {
  if (!state.eeReady) {
    setStatus('error', 'Sign in to view the latest satellite pass')
    return
  }
  if (!currentGeometry.value && !state.aoiCoords) {
    setStatus('error', 'No field selected — pick a field to view its latest satellite image')
    return
  }
  state.currentIndex = 'truecolor'
  state.latestViewLoading = true
  beginLoading()
  ee.loadLatestTrueColor(getGeometry(), (res) => {
    state.latestViewLoading = false
    endLoading()
    if (!res || res.mode !== 'photo' || !res.url) {
      state.latestView = { noData: true, date: null, cloudPct: null }
      if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }
      setStatus('error', 'No recent satellite pass available for this area — try again in a few days')
      return
    }
    state.latestView = { noData: false, date: res.date, cloudPct: res.cloudPct }
    mapReg.ndviLayer = applyTrueColorLayer(mapReg.map, mapReg.ndviLayer, res.url)
    const pct = res.cloudPct == null ? '—' : Math.round(res.cloudPct) + '%'
    setStatus('ready', 'Latest available: ' + (res.date || '?') + ' · ' + pct + ' cloud')
  })
}

// Pick a specific capture date for the True Color photo (per-scene precision).
// `side` is 'main' or 'right' to mirror the compare-mode split.
export function setTrueColorDate(date, side = 'main') {
  if (state.currentIndex !== 'truecolor') return
  if (side === 'right') {
    state.trueColorDateRight = date
    loadIndexForMonthRight(state.rightMonth)
  } else {
    state.trueColorDate = date
    loadIndexForMonth(state.mainMonth, currentGeometry.value)
  }
}

export function onMapClick(lat, lng) {
  // Drawing a field polygon (or an AOI) captures map taps — they must not
  // deselect the current field nor pop the detail drawer open mid-draw.
  if (state.aoiEditMode || state.isDrawing) return
  state.currentFieldName = null
  state.currentFieldId = null
  state.ndviChartData = null // new subject (point) — drop the previous anchor
  state.lastClickPoint = { lat, lng }
  state.chartSubtitle = lat.toFixed(4) + ', ' + lng.toFixed(4)
  state.infoPanelVisible = true
  if (isMobileViewport()) state.observationsVisible = false
  if (!state.eeReady) {
    setStatus('error', 'Sign in to load ' + INDICES[state.currentIndex].name + ' trends')
    return
  }
  loadRainfall(pointGeometry(lng, lat))
  loadBenchmark()
  loadChartForPoint(lat, lng, state.currentIndex)
}

export function reloadChartForIndex() {
  if (!state.lastClickPoint || !state.infoPanelVisible) return
  const p = state.lastClickPoint
  loadChartForPoint(p.lat, p.lng, state.currentIndex)
}

export function checkStress(data, lat, lng, index) {
  index = index || 'ndvi'
  if (index !== 'ndvi') { state.stressAlert = null; return }
  if (data.length < 2) { state.stressAlert = null; return }
  const sorted = data.slice().sort((a, b) => a.date.localeCompare(b.date))
  const recent = sorted[sorted.length - 1]
  if (!recent || recent.value === null) { state.stressAlert = null; return }
  let earlier = null
  for (let i = sorted.length - 2; i >= 0; i--) {
    const d = sorted[i]
    if (d.value !== null) {
      const daysDiff = (new Date(recent.date) - new Date(d.date)) / 86400000
      if (daysDiff >= 14) { earlier = d; break }
    }
  }
  if (!earlier || !earlier.value) { state.stressAlert = null; return }
  const drop = ((earlier.value - recent.value) / earlier.value) * 100
  if (drop > 15) {
    const baseMsg = '\u26a0 Possible stress detected \u2014 NDVI dropped ' + drop.toFixed(0) + '% (' + earlier.date + ' \u2192 ' + recent.date + ')'
    state.stressAlert = baseMsg
    if (lat != null && lng != null) {
      const point = pointGeometry(lng, lat)
      ee.getRainfallMm(point, 21, (mm) => {
        if (mm == null) return
        const rainNote = mm < 10
          ? ' \u2014 only ' + mm.toFixed(0) + 'mm rain in that period, drought stress is plausible'
          : ' \u2014 ' + mm.toFixed(0) + 'mm rain in that period, so low rainfall likely isn\'t the cause'
        state.stressAlert = baseMsg + rainNote
      })
    }
  } else {
    state.stressAlert = null
  }
}

export function getStageAtDate(date) {
  if (!state.currentFieldId || state.currentIndex !== 'ndvi') return null
  const field = state.fields.find((f) => f.id === state.currentFieldId)
  if (!field || !field.plantingDate) return null
  const days = Math.floor((new Date(date) - new Date(field.plantingDate)) / 86400000)
  if (days < 0) return null
  const stage = getGrowthStage(days)
  return stage.stage + ' (Day ' + days + ')'
}

// ---------------------------------------------------------------------------
// Auth (Supabase Google OAuth only)
// ---------------------------------------------------------------------------
// Earth Engine no longer has its own login: all satellite computation runs
// server-side in the `ee-data` Edge Function with a service account, so
// `state.eeReady` now simply means "signed in to Supabase" — the single gate
// that unlocks NDVI/map loads.
export function beginSessionWork() {
  state.eeReady = true
  state.authOverlayVisible = false
  if (mapReg.map) {
    mapReg.map.invalidateSize()
    mapReg.map.setView([(state.aoiCoords[1] + state.aoiCoords[3]) / 2, (state.aoiCoords[0] + state.aoiCoords[2]) / 2], MAP_ZOOM)
    updateDrawEditVisibility()
    // User-visible map load first — the thing everyone is waiting on.
    setStatus('computing', 'Computing NDVI...')
    loadIndexForMonth(state.mainMonth, null)
    // Defer the secondary background work (dry-month markers) so it doesn't
    // compete with the map load. Field statuses/trends run their own deferred
    // batch once the fields arrive (loadFieldsFromSupabase). Runs after the
    // current work at idle time.
    deferAfterMainTile(() => {
      fetchDryMonths()
    })
  } else if (state.eeReady) {
    // Map not mounted yet (e.g. user signed in from landing page before
    // router navigated to /map). Retry once the map component creates it.
    let tries = 0
    const wait = () => {
      if (mapReg.map || ++tries > 50) {
        if (mapReg.map) beginSessionWork()
        return
      }
      setTimeout(wait, 200)
    }
    wait()
  }
}

export function endSessionWork() {
  state.eeReady = false
}

export function showAuthOverlay() {
  state.authOverlayVisible = true
}

export function hideAuthOverlay() {
  state.authOverlayVisible = false
}

export function dismissLanding() {
  state.landingVisible = false
  try { localStorage.setItem('ndvi_landing_done', '1') } catch {}
}

// Google OAuth sign-in is disabled until configured (see services/supabase.js
// signInWithGoogle). Re-enable by uncommenting both this function and its
// service layer, then restoring the button in AuthOverlay.vue.
// export async function signInWithSupabaseGoogle() {
//   return supabase.signInWithGoogle()
// }

// Email/password auth (Phase: add-email-password-auth). Both wrap the same
// supabase-js calls used by Google auth — the existing `onAuthStateChange`
// listener picks up the resulting session (SIGNED_IN) and loads fields/AOIs.
// Returns { error } on failure so the auth overlay can render it inline.
export async function signInWithEmailPassword(email, password) {
  try {
    const { error } = await supabase.signInWithEmailPassword(email, password)
    if (error) return { error }
    return {}
  } catch (err) {
    return { error: err }
  }
}

export async function signUpWithEmail(email, password) {
  try {
    const { error } = await supabase.signUpWithEmail(email, password)
    if (error) return { error }
    return {}
  } catch (err) {
    return { error: err }
  }
}

export async function signOut() {
  await supabase.signOut()
  state.landingVisible = true
  try { localStorage.removeItem('ndvi_landing_done') } catch {}
  getRouter().then((r) => {
    if (r.currentRoute.value.path !== '/') r.push('/')
  })
}

// Last user id whose fields/AOIs were loaded from Supabase. Guards against
// re-loading on `SIGNED_IN` events fired by supabase-js when it recovers an
// already-known session on every tab focus (visibilitychange), which would
// otherwise re-run `loadAoisFromSupabase()` -> `applyAoiBounds()` and re-compute
// the NDVI map ("Reloading NDVI for ...") each time the user returns to the tab.
let lastLoadedUserId = null

sb.auth.onAuthStateChange((event, session) => {
  const user = session ? session.user : null
  state.supabaseUser = user
  if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') {
    if (user && user.id !== lastLoadedUserId) {
      lastLoadedUserId = user.id
      state.authOverlayVisible = false
      state.landingVisible = false
      getRouter().then((r) => {
        if (r.currentRoute.value.path !== '/map') r.push('/map')
      })
      beginSessionWork()
      loadFieldsFromSupabase()
      loadAoisFromSupabase()
      loadTelegramChatId()
      loadSubscription()
      if (localStorage.getItem('ndvi_fields') && !localStorage.getItem('ndvi_import_skipped')) {
        importLocalFieldsIfAny()
      }
    }
  } else if (event === 'TOKEN_REFRESHED') {
    // JWT refreshed (supabase-js does this periodically and after any auth
    // state change). The session is still the SAME user — nothing was cleared
    // — but if tier/plan were embedded in token claims and a plan switch
    // triggered a refresh, re-read the plan-sensitive state here. We DO NOT
    // re-fetch fields/AOIs on every token refresh (that would re-run the NDVI
    // map computation on every ~hourly refresh); the authoritative field/AOI
    // reload happens right after a plan switch completes (see
    // CheckoutModal.watchPayment -> approved path).
    if (user) loadSubscription()
  } else if (event === 'SIGNED_OUT') {
    lastLoadedUserId = null
    endSessionWork()
    state.fields = []
    state.aois = []
    state.selectedAoiId = null
    state.aoiCoords = DEFAULT_AOI.slice()
    state.telegramChatId = null
    state.telegramLinking = false
    Object.assign(state.subscription, FREE_DEFAULTS)
    state.role = 'farmer'
    state.roleLoaded = false
    state.settingsVisible = false
    state.checkoutTier = null
    state.paywall.visible = false
    stopTelegramPolling()
    if (mapReg.aoiRectangle) {
      if (mapReg.map) mapReg.map.removeLayer(mapReg.aoiRectangle)
      mapReg.aoiRectangle = null
    }
    state.authOverlayVisible = false
    state.landingVisible = true
    getRouter().then((r) => {
      if (r.currentRoute.value.path !== '/') r.push('/')
    })
  }
})

// When the user returns to the tab, a payment may have completed on the server
// (ABA webhook / simulate-payment / support grant) while the app was in the
// background — no supabase auth event fires, so without this the new plan only
// shows after a manual refresh. Lightweight: first re-read only the plan, and
// only re-fetch fields/AOIs (which re-runs the NDVI computation) if the plan
// actually changed.
let lastFocalTier = null
if (typeof document !== 'undefined') {
  const syncPlanOnFocus = async () => {
    if (document.hidden) return
    if (!state.supabaseUser) return
    const prev = lastFocalTier
    await loadSubscription()
    const cur = state.subscription.tier
    if (prev !== null && prev !== cur) {
      // Tier flipped while away — pull fields/AOIs so the new limits line up.
      if (state.supabaseUser) {
        await Promise.all([loadFieldsFromSupabase(), loadAoisFromSupabase()])
      }
    }
    lastFocalTier = cur
  }
  document.addEventListener('visibilitychange', syncPlanOnFocus)
  document.addEventListener('focus', syncPlanOnFocus)
}

// ---------------------------------------------------------------------------
// Fields (Supabase-backed)
// ---------------------------------------------------------------------------
export function getSavedFields() { return state.fields }

export async function loadFieldsFromSupabase() {
  if (!state.supabaseUser) { state.fields = []; return }
  try {
    state.fields = await supabase.loadFields()
    // A fresh field pull is an explicit refresh — always re-run the all-fields
    // batches even if the same set of fields/window was already fetched this
    // session (geometry may have changed). Reset the dedup keys they guard on.
    allStatusSig = null
    allTrendsSig = null
    deferAfterMainTile(() => {
      refreshAllFieldStatuses()
      refreshAllFieldTrends()
    })
  } catch (err) {
    showToast('Failed to load fields: ' + err.message)
  }
}

export async function importLocalFieldsIfAny() {
  if (!state.supabaseUser) return
  const legacy = localStorage.getItem('ndvi_fields')
  if (!legacy) return
  let legacyFields
  try { legacyFields = JSON.parse(legacy) } catch (e) { return }
  if (!legacyFields || legacyFields.length === 0) return
  const confirmed = await askConfirm({
    title: 'Import saved fields',
    message: legacyFields.length + ' field(s) are still saved in this browser. Upload them to your account?',
    confirmText: 'Upload',
    cancelText: 'Not now',
    danger: false,
  })
  if (!confirmed) { localStorage.setItem('ndvi_import_skipped', '1'); return }
  localStorage.removeItem('ndvi_import_skipped')
  for (let i = 0; i < legacyFields.length; i++) {
    const f = legacyFields[i]
    try {
      await supabase.insertField({
        name: f.name,
        geojson: f.geojson,
        area_ha: f.areaHectares != null ? f.areaHectares : getFieldAreaHectares(f.geojson),
        planting_date: f.plantingDate || null,
      })
    } catch (err) {
      if (handleAuthError(err)) return
      showToast('Import failed for "' + f.name + '": ' + err.message)
      return
    }
  }
  localStorage.removeItem('ndvi_fields')
  showToast('Imported ' + legacyFields.length + ' field(s) to your account')
  loadFieldsFromSupabase()
}

function normalizeFieldLocation(location) {
  const commune = location?.commune_code || null
  return {
    province_code: location?.province_code || null,
    district_code: location?.district_code || null,
    commune_code: commune,
    village_code: location?.village_code || null,
    // Consent only exists at commune level. Clearing the commune clears it.
    share_with_authorities: !!(commune && location?.share_with_authorities),
  }
}

export async function saveField(name, geojson, plantingDate, cropRaw, location) {
  if (!state.supabaseUser) { showToast('Sign in to save fields'); return null }
  const area = getFieldAreaHectares(geojson)
  // UI-only hectare cap (TODO(backend): enforce server-side too — see
  // migrations/012_subscription_tiers.sql "NOT covered"). Blocks right after the field is
  // drawn, but is NOT a real server-side limit yet.
  if (getTotalFieldHectares() + area > state.subscription.maxHectares) {
    showPaywall('hectare')
    return null
  }
  let planting_date = plantingDate || null
  let planting_date_source = 'manual'
  // Feature 3 — if the farmer didn't enter a planting date, try to estimate one
  // from the LSWI transplant spike. Never overwrites a manual entry.
  if (!planting_date && state.eeReady) {
    const geom = geojson && (geojson.geometry || geojson)
    if (geom && geom.coordinates) {
      const geometry = polygonGeometry(geom.coordinates)
      const detected = await new Promise((resolve) => ee.detectPlantingDate(geometry, resolve))
      if (detected && detected.estimatedDate) {
        planting_date = detected.estimatedDate
        planting_date_source = 'estimated'
      }
    }
  }
  const crop = normalizeCrop(cropRaw)
  try {
    const field = await supabase.insertField({
      name,
      geojson,
      area_ha: area,
      planting_date,
      planting_date_source,
      crop_name: crop.typed || null,
      crop_english: crop.english || null,
      ...normalizeFieldLocation(location),
    })
    state.fields.push(field)
    if (planting_date_source === 'estimated' && planting_date) {
      showToast('Estimated planting date from satellite data \u2014 tap to adjust', 4000)
    }
    loadFieldTrend(field)
    return field
  } catch (err) {
    if (handleAuthError(err)) return null
    showToast('Failed to save field: ' + err.message)
    return null
  }
}

// Resolve a field's dynamic location ("Battambang, Cambodia") from its stored
// geojson polygon — centroided and reverse-geocoded on demand, never persisted,
// so the coordinates stay the single source of truth. Best-effort: returns
// null on a failed lookup or timeout (the AI then just says "Cambodia").
export async function fieldLocationName(field) {
  if (!field || !field.geojson) return null
  const { centroid_lat, centroid_lng } = supabase.fieldCentroid(field.geojson)
  if (centroid_lat == null || centroid_lng == null) return null
  return reverseGeocode(centroid_lat, centroid_lng)
}

export async function updateField(id, patch) {
  if (!state.supabaseUser) { showToast('Sign in to update fields'); return }
  try {
    await supabase.updateField(id, patch)
    const idx = state.fields.findIndex((f) => f.id === id)
    if (idx >= 0) {
      if ('geojson' in patch) state.fields[idx].geojson = patch.geojson
      if ('area_ha' in patch) state.fields[idx].areaHectares = patch.area_ha
      if ('planting_date' in patch) state.fields[idx].plantingDate = patch.planting_date
      if ('planting_date_source' in patch) state.fields[idx].plantingDateSource = patch.planting_date_source
      if ('name' in patch) state.fields[idx].name = patch.name
      if ('crop_name' in patch) state.fields[idx].cropName = patch.crop_name
      if ('crop_english' in patch) state.fields[idx].cropEnglish = patch.crop_english
      if ('province_code' in patch) state.fields[idx].provinceCode = patch.province_code
      if ('district_code' in patch) state.fields[idx].districtCode = patch.district_code
      if ('commune_code' in patch) state.fields[idx].communeCode = patch.commune_code
      if ('village_code' in patch) state.fields[idx].villageCode = patch.village_code
      if ('share_with_authorities' in patch) state.fields[idx].shareWithAuthorities = patch.share_with_authorities
    }
  } catch (err) {
    showToast('Failed to update field: ' + err.message)
  }
}

export async function updateFieldLocation(id, location) {
  if (!state.supabaseUser) { showToast('Sign in to update field location'); return false }
  const patch = normalizeFieldLocation(location)
  try {
    await supabase.updateField(id, patch)
    const idx = state.fields.findIndex((f) => f.id === id)
    if (idx >= 0) {
      state.fields[idx].provinceCode = patch.province_code
      state.fields[idx].districtCode = patch.district_code
      state.fields[idx].communeCode = patch.commune_code
      state.fields[idx].villageCode = patch.village_code
      state.fields[idx].shareWithAuthorities = patch.share_with_authorities
    }
    return true
  } catch (err) {
    if (handleAuthError(err)) return false
    showToast('Failed to update location: ' + err.message)
    return false
  }
}

export async function deleteField(id) {
  if (!state.supabaseUser) { showToast('Sign in to manage fields'); return }
  try {
    await supabase.deleteField(id)
    state.fields = state.fields.filter((f) => f.id !== id)
    if (id === state.currentFieldId) clearFieldSelection()
  } catch (err) {
    showToast('Failed to delete field: ' + err.message)
  }
}

// Shared by loadField's bundled callback — applies a getIndexTile-shaped
// result to the MAIN map layer + related state. Mirrors the mode-branching
// in loadIndexForMonth's ee.loadIndexTile callback (which keeps its own copy
// for the toast-on-first-cloud-block behavior; loadIndexForMonthRight keeps
// its own duplicate for the right/compare panel).
function applyTileResult(res, m) {
  // If the user has since pinned a specific observation date, don't let the
  // bundled field-load tile overwrite the per-scene render from
  // loadIndexForMonth (which fires after loadField and passes sceneDate).
  if (state.selectedObservationDate && res.mode !== 'error') return
  state.sceneCount.main = res.count
  if (res.mode === 'error') {
    if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }
    showToast('Satellite request failed \u2014 ' + (res.err || 'please try again'))
    setStatus('error', 'Satellite request failed for ' + m.label)
    return
  }
  if (res.mode === 'radar_fallback') {
    if (res.url) mapReg.ndviLayer = applyTileLayer(mapReg.map, mapReg.ndviLayer, res.url, 1)
    else if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }
    state.radarFallback.main = { month: m.label, indexUsed: res.indexUsed || 'RVI' }
    setStatus('ready', 'Radar view (RVI) for ' + m.label + ' \u2014 clouds blocked optical view')
    return
  }
  if (res.mode === 'radar_index') {
    if (res.url) mapReg.ndviLayer = applyTileLayer(mapReg.map, mapReg.ndviLayer, res.url, 1)
    else if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }
    setStatus('ready', (INDICES[state.currentIndex]?.name || 'RVI') + ' radar layer loaded \u2014 ' + m.label)
    return
  }
  // Per-scene radar fallback: the clicked date had no clean optical scene, so
  // the backend rendered Sentinel-1 RVI centered on THAT exact date (not the
  // month). Distinct from 'radar_fallback' (month-level auto fallback).
  if (res.mode === 'radar_scene_fallback') {
    if (res.url) mapReg.ndviLayer = applyTileLayer(mapReg.map, mapReg.ndviLayer, res.url, 1)
    else if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }
    state.radarFallback.main = { month: m.label, indexUsed: res.indexUsed || 'RVI', sceneDate: res.sceneDate, cloudPct: res.cloudPct }
    const sceneLabel = res.sceneDate
      ? new Date(res.sceneDate + 'T00:00:00').toLocaleDateString(state.preferredLanguage === 'km' ? 'km-KH' : 'en', { month: 'short', day: 'numeric', year: 'numeric' })
      : m.label
    const pctText = res.cloudPct != null ? Math.round(res.cloudPct) + '% cloud' : 'cloud-covered'
    setStatus('ready', sceneLabel + ' \u2014 ' + pctText + ', showing Sentinel-1 radar (RVI)')
    return
  }
  // The clicked date has neither a clean optical scene nor any Sentinel-1 pass
  // nearby — be honest instead of silently showing a different date.
  if (res.mode === 'no_data_for_scene') {
    state.radarFallback.main = null
    if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }
    const sceneLabel = res.sceneDate
      ? new Date(res.sceneDate + 'T00:00:00').toLocaleDateString(state.preferredLanguage === 'km' ? 'km-KH' : 'en', { month: 'short', day: 'numeric', year: 'numeric' })
      : m.label
    const idxName = INDICES[state.currentIndex]?.name || 'Index'
    const pctText = res.cloudPct != null ? Math.round(res.cloudPct) + '% cloud' : 'cloud-covered'
    const substNote = state.currentIndex === 'ndvi'
      ? 'no radar pass nearby either.'
      : 'radar substitution is NDVI-only \u2014 nothing to show for ' + idxName + '.'
    setStatus('error', 'No ' + idxName + ' data for ' + sceneLabel + ' \u2014 ' + pctText)
    showToast('\u26a0\uFE0F No ' + idxName + ' data for ' + sceneLabel + ' (' + pctText + ') \u2014 ' + substNote, 4500)
    return
  }
  if (res.mode === 'cloud_blocked') {
    if (res.url) mapReg.ndviLayer = applyTileLayer(mapReg.map, mapReg.ndviLayer, res.url, 1)
    else if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }
    const sameMonth = res.lastValidDate ? isSameMonth(res.lastValidDate, m) : true
    state.cloudBlock.main = { month: m.label, cloudPct: res.cloudPct, lastValidDate: res.lastValidDate, sameMonth }
    setStatus('ready', sameMonth ? 'Cloud-blocked ' + m.label + ' \u2014 true-color shown' : 'No capture yet for ' + m.label + ' \u2014 showing ' + res.lastValidDate)
    return
  }
  if (res.mode === 'no_data' || !res.url) {
    if (mapReg.ndviLayer) { mapReg.map.removeLayer(mapReg.ndviLayer); mapReg.ndviLayer = null }
    setStatus('error', 'No cloud-free imagery yet for ' + m.label + ' \u2014 check back later in the month')
    return
  }
  mapReg.ndviLayer = applyTileLayer(mapReg.map, mapReg.ndviLayer, res.url)
  setStatus('ready', (INDICES[state.currentIndex]?.name || 'Index') + ' layer loaded \u2014 ' + m.label)
}

// Field-open bundle cache. getFieldBundle already folds tile + NDVI trend +
// current-band trend + rainfall + benchmark into one request, but that request
// still re-runs Earth Engine every time a field is reopened or the page
// reloads. Persisting the resolved response in IndexedDB lets a reopen repaint
// immediately and skip the EE compute; the TTL matches the signed tile URL's
// safe window (ee-data / tileCache: 2h closed month, 20min open month).
let fieldLoadSeq = 0

function isClosedCalendarMonth(year, month) {
  // Date.UTC is 0-indexed, so `month` (1-12) is already the next real month.
  return Date.UTC(year, month, 1) <= Date.now()
}

function fieldBundleTtlMs(year, month) {
  return isClosedCalendarMonth(year, month)
    ? 2 * 60 * 60 * 1000
    : 20 * 60 * 1000
}

function fieldBundleCacheKey(field, m) {
  const monthsKey = activeMonths().map((x) => x.year + '-' + x.month).join(',')
  const geom = currentGeometry.value || (field.geojson && (field.geojson.geometry || field.geojson))
  return ['bundle', field.id, geometryHash(geom), m.year, m.month, state.currentIndex, monthsKey].join('|')
}

// Applies a getFieldBundle-shaped result (live or cached) to the map/panel.
function applyFieldBundle(field, m, res) {
  // 1. Map tile — same handling as loadIndexForMonth's ee.loadIndexTile callback.
  applyTileResult(res.tile, m)
  // 2. Dashboard sparkline trend (always NDVI).
  fieldTrends[field.id] = res.ndviTrend
  // 3. Current-tab trend chart.
  const cfg = INDICES[state.currentIndex] || TRUE_COLOR
  state.chartData = res.chartTrend
  state.chartIndex = state.currentIndex
  state.chartSubtitle = field.name + ' \u00b7 ' + observationCount(state.preferredLanguage, res.chartTrend.length, trendSource(state.currentIndex))
  if (state.currentIndex !== 'rvi') state.ndviChartData = res.chartTrend
  checkStress(res.chartTrend, null, null, state.currentIndex)
  // 4. Rainfall + benchmark. A numeric 0 is a real reading, not "missing".
  state.rainfallMm = res.rainfall
  state.rainfallStatus = res.rainfall == null ? 'unavailable' : 'ready'
  state.benchmarkValue = res.benchmark
  setStatus('ready', cfg.name + ' field data loaded')
}

export function loadField(field) {
  state.currentFieldName = field.name
  state.currentFieldId = field.id
  state.selectedObservationDate = null
  state.displayedObservationDate = null
  state.ndviChartData = null // new subject — the old field's anchor no longer applies
  state.selectedSceneStatus = null // stale per-scene answer for the old field
  // If Leaflet is still loading, remember the selection and let the map-ready
  // path reload it instead of crashing on a null drawnItems group.
  if (!mapReg.map || !mapReg.drawnItems) return
  mapReg.drawnItems.clearLayers()
  const geo = window.L.geoJSON(field.geojson)
  geo.eachLayer((l) => {
    l.on('click', () => {
      if (state.currentFieldId !== field.id) loadField(field)
      else state.infoPanelVisible = true
    })
    mapReg.drawnItems.addLayer(l)
  })
  applyFieldStyle()
  updateDrawEditVisibility()
  mapReg.map.fitBounds(geo.getBounds(), { maxZoom: 18, padding: [40, 40] })

  const geom = field.geojson && (field.geojson.geometry || field.geojson)
  if (!geom || !geom.coordinates) {
    setStatus('error', 'Field has invalid geometry')
    return
  }
  currentGeometry.value = polygonGeometry(geom.coordinates)
  hideAoiRectangle()
  state.infoPanelVisible = true
  // Surface the observations day-strip automatically: selecting a field is
  // what makes the slider's blue observation bands appear, and this strip is
  // what explains them. Deselecting does NOT force it closed — the user's
  // last manual toggle wins there. On phones the detail drawer already covers
  // the map, so keep the sheet closed and let the user open it from its tab.
  state.observationsVisible = !isMobileViewport()
  state.chartSubtitle = field.name

  // Compare mode's right-panel tile still needs its own request (different
  // month) — that one stays as-is, it wasn't part of the burst.
  if (state.compareMode) loadIndexForMonthRight(state.rightMonth)

  if (!state.eeReady) return
  const m = MONTHS[state.mainMonth]
  if (!m) return

  // Mirror the state resets loadIndexForMonth used to do up front — the
  // bundle path no longer goes through it, but the badges must not carry
  // stale month signals from a previous load.
  state.latestView = null
  state.latestViewLoading = false
  state.sceneCount.main = 0
  state.cloudBlock.main = null
  state.radarFallback.main = null
  // The bundle returns rainfall with the tile/trend; mark it as loading now so
  // the panel can say "loading" rather than "unavailable".
  state.rainfallMm = null
  state.rainfallStatus = 'loading'

  const seq = ++fieldLoadSeq
  const bundleKey = fieldBundleCacheKey(field, m)
  beginLoading()
  setStatus('computing', 'Loading field data...')

  const finish = (res) => {
    endLoading()
    if (seq !== fieldLoadSeq) return // a newer field load already took over
    if (!res) {
      state.rainfallStatus = 'unavailable'
      setStatus('error', 'Failed to load field data')
      return
    }
    applyFieldBundle(field, m, res)
  }

  ;(async () => {
    const cached = await getApiCache(bundleKey)
    if (seq !== fieldLoadSeq) {
      endLoading()
      return
    }
    if (cached) {
      finish(cached)
      return
    }
    ee.getFieldBundle(
      currentGeometry.value,
      m.year, m.month,
      activeMonths(),
      state.currentIndex,
      (res) => {
        if (res) putApiCache(bundleKey, res, fieldBundleTtlMs(m.year, m.month))
        finish(res)
      },
    )
  })()
}

export function loadFieldById(id) {
  const field = state.fields.find((f) => f.id === id)
  if (field) loadField(field)
}

// Edit a field's drawn boundary. Ensures the field is drawn on the map, then
// enables leaflet-draw's edit mode on the field polygon. The detail panel is
// hidden so the map toolbar is unobstructed while the user drags points.
export function startFieldEdit(field) {
  if (!mapReg.map || !mapReg.drawControl) { showToast('Map not ready'); return }
  if (!state.supabaseUser) { state.authOverlayVisible = true; showToast('Sign in to edit fields'); return }
  if (!field) return
  const needsLoad = state.currentFieldId !== field.id
  if (needsLoad) loadField(field)
  state.infoPanelVisible = false
  nativeActionsHidden = false
  state.editingFieldId = field.id
  const enableEdit = () => {
    try {
      // leaflet-draw 1.0.4 stores the edit toolbar as `_toolbars.edit`
      // (keyed by L.EditToolbar.TYPE), with the handler in `_modes.edit`.
      const tm = mapReg.drawControl._toolbars
      const editTb = tm && tm.edit
      const mode = editTb && editTb._modes && editTb._modes.edit
      if (mode && mode.handler && typeof mode.handler.enable === 'function') {
        mode.handler.enable()
        setTimeout(hideNativeEditActions, 0)
        return
      }
    } catch (e) {}
    const btn = document.querySelector('.leaflet-draw-edit-edit')
    if (btn) btn.click()
    setTimeout(hideNativeEditActions, 0)
  }
  if (needsLoad) requestAnimationFrame(enableEdit)
  else enableEdit()
}

// Resolves the leaflet-draw edit handler currently driving vertex dragging.
function editHandler() {
  try {
    const tm = mapReg.drawControl._toolbars
    const editTb = tm && tm.edit
    const mode = editTb && editTb._modes && editTb._modes.edit
    if (mode && mode.handler && typeof mode.handler.enable === 'function') return mode.handler
  } catch (e) {}
  return null
}

// Persists the reshaped boundary using the same leaflet-draw save path the
// native ribbon uses (fires `draw:edited` -> `onFieldEdited`), then exits
// editing. Called by the header "Save" button so the drawer never blocks it.
export function endFieldEdit() {
  const handler = editHandler()
  if (handler && typeof handler.save === 'function') {
    handler.save()
    if (typeof handler.disable === 'function') {
      try { handler.disable() } catch (e) {}
    }
    return
  }
  // Fallback: no active edit handler — just persist whatever is drawn now.
  onFieldEdited()
}

// Discards any vertex drags and leaves edit mode. The native leaflet-draw
// cancel path does exactly this — this is the header's twin of it.
export function cancelFieldEdit() {
  const handler = editHandler()
  if (handler && typeof handler.revertLayers === 'function') {
    try { handler.revertLayers() } catch (e) {}
  }
  if (handler && typeof handler.disable === 'function') {
    try { handler.disable() } catch (e) {}
  } else {
    try {
      const btn = document.querySelector('.leaflet-draw-edit-edit')
      if (btn) btn.click()
    } catch (e) {}
  }
  finishFieldEdit()
}

let nativeActionsHidden = false
function hideNativeEditActions() {
  if (nativeActionsHidden) return
  nativeActionsHidden = true
  document.querySelectorAll('.leaflet-draw-actions').forEach((ul) => {
    Array.from(ul.querySelectorAll('a')).forEach((a) => {
      if (a.title === 'Save changes' || a.title === 'Cancel editing, discards all changes') {
        a.style.display = 'none'
      }
    })
  })
}

// Shared cleanup after editing ends (save, cancel, or the native toolbar):
// stop advertising the header Save/Cancel and bring the detail panel back.
function finishFieldEdit() {
  state.editingFieldId = null
  updateDrawEditVisibility()
  if (state.currentFieldId) state.infoPanelVisible = true
}

export function clearFieldSelection() {
  detachFieldSelection()
  loadIndexForMonth(state.mainMonth, null)
  if (state.compareMode) loadIndexForMonthRight(state.rightMonth)
  setStatus('ready', 'Field deselected \u2014 showing full AOI')
}

export function loadFieldTrend(field) {
  if (!state.eeReady || !field) return
  if (fieldTrends[field.id]) return
  const geom = field.geojson && (field.geojson.geometry || field.geojson)
  if (!geom || !geom.coordinates) return
  const geometry = polygonGeometry(geom.coordinates)
  ee.getIndexTimeSeriesForGeometry(geometry, 'ndvi', MONTHS, (data) => {
    fieldTrends[field.id] = data
  })
}

export function loadRainfall(geometry) {
  if (!state.eeReady || !geometry) {
    state.rainfallMm = null
    state.rainfallStatus = 'idle'
    return
  }
  state.rainfallStatus = 'loading'
  ee.getRainfallMm(geometry, 21, (mm) => {
    state.rainfallMm = mm
    state.rainfallStatus = mm == null ? 'unavailable' : 'ready'
  })
}

// Set or clear a field's harvest date. Updates the local reactive field so the
// panel/triage/exports react immediately; the DB is the source of truth.
export async function setFieldHarvestDate(fieldId, harvestDate) {
  const field = state.fields.find((f) => f.id === fieldId)
  if (!field) throw new Error('field not found')
  const value = harvestDate ? String(harvestDate).slice(0, 10) : null
  await supabase.updateField(fieldId, { harvest_date: value })
  field.harvestDate = value
}

export function loadBenchmark(geometry) {
  if (!state.eeReady) { state.benchmarkValue = null; return }
  const geom = geometry || getGeometry()
  ee.getRecentIndexValue(geom, 'ndvi', ({ count, value }) => {
    state.benchmarkValue = value
  })
}

export function startDraw() {
  if (!mapReg.map || !window.L.Draw) { showToast('Map not ready'); return }
  if (mapReg.activeDraw) {
    cancelDraw()
    return
  }
  if (!state.supabaseUser) {
    state.authOverlayVisible = true
    showToast('Sign in to draw and save a field')
    return
  }
  try {
    const draw = new window.L.Draw.Polygon(mapReg.map, {
      shapeOptions: { color: '#22c98e', weight: 2 },
      showArea: true,
      metric: ['ha'],
    })
    mapReg.activeDraw = draw
    state.isDrawing = true
    draw.enable()
    showToast('Click to place points, then tap the first point to finish \u2014 Esc to cancel')
  } catch (e) {
    showToast('Drawing unavailable')
  }
}

export function cancelDraw() {
  if (mapReg.activeDraw) {
    try { mapReg.activeDraw.disable() } catch (e) {}
    mapReg.activeDraw = null
  }
  state.isDrawing = false
}



export function promptSaveField(geojson) {
  pendingFieldFormGeojson = geojson
  fieldModal.currentName = null
  fieldModal.currentDate = null
  fieldModal.currentCrop = null
  fieldModal.visible = true
}

export function submitFieldForm(name, plantingDate, cropRaw, location) {
  fieldModal.visible = false
  const geojson = pendingFieldFormGeojson
  pendingFieldFormGeojson = null
  if (!geojson) return
  saveField(name, geojson, plantingDate || null, cropRaw || null, location).then((saved) => {
    if (saved) loadField(saved)
  })
}

export function cancelFieldForm() {
  fieldModal.visible = false
  const geojson = pendingFieldFormGeojson
  pendingFieldFormGeojson = null
  if (geojson) {
    // Removing the just-drawn shape mirrors the old window.prompt cancel
    // behavior (name blanked = discard the new boundary).
    const layers = mapReg.drawnItems.getLayers()
    if (layers.length) {
      mapReg.drawnItems.removeLayer(layers[layers.length - 1])
      updateDrawEditVisibility()
    }
  }
}

export function promptDate(currentDate, onResult) {
  pendingDateCallback = onResult
  datePicker.visible = true
  datePicker.currentDate = currentDate || ''
}

export function submitDate(value) {
  datePicker.visible = false
  const cb = pendingDateCallback
  pendingDateCallback = null
  if (cb) cb(value || null)
}

export function cancelDate() {
  datePicker.visible = false
  const cb = pendingDateCallback
  pendingDateCallback = null
  if (cb) cb(undefined)
}

export function promptCrop(currentValue, onResult) {
  pendingCropCallback = onResult
  cropPicker.visible = true
  cropPicker.currentValue = currentValue || ''
}

export function submitCrop(value) {
  cropPicker.visible = false
  const cb = pendingCropCallback
  pendingCropCallback = null
  if (cb) cb(value)
}

export function cancelCrop() {
  cropPicker.visible = false
  const cb = pendingCropCallback
  pendingCropCallback = null
  if (cb) cb(undefined)
}

// ---------------------------------------------------------------------------
// Field status / dashboard
// ---------------------------------------------------------------------------
export function buildStatusObject(field, value, index, asOfDate) {
  const lang = state.preferredLanguage
  index = index || 'ndvi'
  if (index !== 'ndvi') {
    if (index === 'ndwi') {
      const cls = value > 0.3 ? 'water' : value > 0 ? 'moist' : 'dry'
      const lbl = value > 0.3 ? 'Water' : value > 0 ? 'Moist' : 'Dry'
      return { badgeClass: cls, badgeText: statusLabel(lang, lbl), stageLabel: 'NDWI ' + value.toFixed(2) }
    }
    if (index === 'lswi') {
      return { badgeClass: 'lswi', badgeText: 'LSWI', stageLabel: 'LSWI ' + value.toFixed(2) }
    }
    return { badgeClass: '', badgeText: '', stageLabel: '' }
  }
  if (!field.plantingDate) {
    let cls2, lbl2
    if (value > 0.6) { cls2 = 'healthy'; lbl2 = 'Healthy' }
    else if (value > 0.3) { cls2 = 'moderate'; lbl2 = 'Moderate' }
    else { cls2 = 'stressed'; lbl2 = 'Stressed' }
    return { badgeClass: cls2, badgeText: statusLabel(lang, lbl2), stageLabel: 'NDVI ' + value.toFixed(2) }
  }
  const asOf = asOfDate ? new Date(asOfDate).getTime() : Date.now()
  const daysSincePlanting = Math.floor((asOf - new Date(field.plantingDate).getTime()) / 86400000)
  if (daysSincePlanting < 0) {
    return { badgeClass: 'moderate', badgeText: statusLabel(lang, 'Check date'), stageLabel: futurePlantingText(lang) }
  }
  const stage = getGrowthStage(daysSincePlanting, field)
  let cls3, lbl3
  if (value >= stage.min && value <= stage.max) {
    cls3 = 'healthy'; lbl3 = 'Healthy'
  } else if (value < stage.min) {
    const deficit = stage.min - value
    if (deficit > 0.15) { cls3 = 'stressed'; lbl3 = 'Stressed' }
    else { cls3 = 'moderate'; lbl3 = 'Below expected' }
  } else {
    cls3 = 'healthy'; lbl3 = 'Healthy'
  }
  return {
    badgeClass: cls3,
    badgeText: statusLabel(lang, lbl3),
    stageLabel: stageName(lang, stage.stage) + ' \u00b7 ' + daySinceLabel(lang, daysSincePlanting) + ' \u00b7 NDVI ' + value.toFixed(2),
  }
}

// ---------------------------------------------------------------------------
// Confidence tiers (Part B — Data Trust Layer)
// ---------------------------------------------------------------------------
export const CONFIDENCE_STALE_DAYS = 21

export function getConfidenceTier(signals) {
  const lang = state.preferredLanguage
  const cloudBlocked = !!signals.cloudBlocked
  const sceneCount = signals.sceneCount
  const plantingDateSource = signals.plantingDateSource
  const lastValidDate = signals.lastValidDate

  if (cloudBlocked) {
    return { tier: 'low', reason: confReason(lang, 'cloudBlocked') }
  }
  if (sceneCount === 0) {
    return { tier: 'low', reason: confReason(lang, 'noData') }
  }
  if (lastValidDate) {
    const ageDays = Math.floor((Date.now() - new Date(lastValidDate).getTime()) / 86400000)
    if (ageDays > CONFIDENCE_STALE_DAYS) {
      return { tier: 'low', reason: confReason(lang, 'stale', { days: ageDays }) }
    }
  }
  if (sceneCount != null && sceneCount > 0 && sceneCount <= 2) {
    return { tier: 'medium', reason: confReason(lang, 'fewScenes', { count: sceneCount, s: sceneCount === 1 ? '' : 's' }) }
  }
  if (plantingDateSource === 'estimated') {
    return { tier: 'medium', reason: confReason(lang, 'estimatedDate') }
  }
  return { tier: 'high', reason: '' }
}

export function fieldConfidence(field) {
  const s = fieldStatus[field.id]
  if (!s) return null
  return getConfidenceTier({
    cloudBlocked: s.cloudBlocked,
    sceneCount: s.count,
    plantingDateSource: field.plantingDateSource || 'manual',
    lastValidDate: s.date,
  })
}

export function viewConfidence(side) {
  const lang = state.preferredLanguage
  // When a field is active on the main map, the view IS the field — use the
  // same signals as the dashboard/detail panel so the badge never disagrees.
  if (side === 'main' && state.currentFieldId) {
    const field = state.fields.find((f) => f.id === state.currentFieldId)
    if (field) {
      // An observation-level fallback on the main map forces low confidence.
      if (
        state.selectedObservationDate &&
        state.displayedObservationDate &&
        state.selectedObservationDate !== state.displayedObservationDate
      ) {
        const d1 = new Date(state.selectedObservationDate)
        const d2 = new Date(state.displayedObservationDate)
        const sameMonth = d1.getFullYear() === d2.getFullYear() && d1.getMonth() === d2.getMonth()
        return sameMonth
          ? { tier: 'low', reason: confReason(lang, 'cloudBlocked') }
          : { tier: 'low', reason: confReason(lang, 'noRecentCapture') }
      }
      // A radar-fallback or cloud-blocked current view always dominates the
      // field's own signals.
      if (state.radarFallback.main) {
        return { tier: 'medium', reason: confReason(lang, 'radarBlocked') }
      }
      if (state.cloudBlock.main) {
        return state.cloudBlock.main.sameMonth
          ? { tier: 'low', reason: confReason(lang, 'cloudBlocked') }
          : { tier: 'low', reason: confReason(lang, 'noRecentCapture') }
      }
      return fieldConfidence(field)
    }
  }
  if (state.radarFallback[side]) {
    return { tier: 'medium', reason: confReason(lang, 'radarReal') }
  }
  const block = state.cloudBlock[side]
  return getConfidenceTier({
    cloudBlocked: !!block,
    sceneCount: state.sceneCount[side],
    plantingDateSource: 'manual',
    lastValidDate: block ? block.lastValidDate : null,
  })
}

const STATUS_COLORS = {
  healthy: '#22c98e',
  moderate: '#f5a623',
  stressed: '#ef5b5b',
  water: '#4fa8ff',
  moist: '#f5a623',
  dry: '#9aa4b1',
  lswi: '#4fa8ff',
}

function applyFieldStyle() {
  if (!mapReg.drawnItems) return
  const s = fieldStatus[state.currentFieldId]
  const color = s ? (STATUS_COLORS[s.badgeClass] || '#22c98e') : '#22c98e'
  mapReg.drawnItems.eachLayer((l) => {
    l.setStyle({ color, weight: 2, fillColor: color, fillOpacity: 0.25 })
  })
}

export function updateFieldStatus(field) {
  if (!state.eeReady) return
  const geom = field.geojson && (field.geojson.geometry || field.geojson)
  if (!geom || !geom.coordinates) return
  const geometry = polygonGeometry(geom.coordinates)
  ee.getRecentIndexValue(geometry, state.currentIndex, ({ count, value, date, cloudBlocked }) => {
    if (count === 0 || value == null) {
      fieldStatus[field.id] = {
        badgeText: '\u2014', badgeClass: '', stageLabel: noReadingText(state.preferredLanguage),
        value: null, count: 0, date: date || null, cloudBlocked: !!cloudBlocked,
      }
      if (field.id === state.currentFieldId) applyFieldStyle()
      return
    }
    fieldStatus[field.id] = {
      ...buildStatusObject(field, value, state.currentIndex, date),
      value, count, date: date || null, cloudBlocked: !!cloudBlocked,
    }
    if (field.id === state.currentFieldId) applyFieldStyle()
  })
}

// Batched login-path refresh: ONE ee-data request covers every field instead
// of one per field (Earth Engine queues/throttles concurrent interactive
// calls, so the per-field fan-out got slower as fields accumulated). Fields
// with invalid geometry are dropped client-side so one bad entry can't fail
// the whole batch server-side. The single-field updateFieldStatus(field)
// stays for the save/edit-one-field paths.
function validGeometryFields() {
  if (!state.fields.length) return []
  return state.fields.map((f) => {
    const geom = f.geojson && (f.geojson.geometry || f.geojson)
    return geom && geom.coordinates ? { id: f.id, geometry: geom } : null
  }).filter(Boolean)
}

export function refreshAllFieldStatuses() {
  if (!state.eeReady) return
  const payload = validGeometryFields()
  if (!payload.length) return
  // Field statuses depend ONLY on the current index + current month — NOT on
  // the date range. Re-running this on every range change (see applyDateRange/
  // clearDateRange) fires a heavy all-fields Earth Engine query for data that
  // didn't move. Skip unless the index changed or new fields arrived.
  const sig = state.currentIndex + '|' + payload.map((f) => f.id).join(',')
  if (allStatusSig !== null && allStatusSig === sig) return
  allStatusSig = sig
  ee.getAllFieldStatuses(payload, state.currentIndex, (statuses) => {
    statuses.forEach(({ id, value, count, date, cloudBlocked }) => {
      const field = state.fields.find((f) => f.id === id)
      if (!field) return
      if (count === 0 || value == null) {
        fieldStatus[id] = {
          badgeText: '\u2014', badgeClass: '', stageLabel: noReadingText(state.preferredLanguage),
          value: null, count: 0, date: date || null, cloudBlocked: !!cloudBlocked,
        }
      } else {
        fieldStatus[id] = {
          ...buildStatusObject(field, value, state.currentIndex, date),
          value, count, date: date || null, cloudBlocked: !!cloudBlocked,
        }
      }
      if (id === state.currentFieldId) applyFieldStyle()
    })
  })
}

export function refreshAllFieldTrends() {
  if (!state.eeReady) return
  const payload = validGeometryFields()
  if (!payload.length) return
  // Scope the batch to the active month window (the range subset when one is
  // set) instead of the full 14-months, and skip when neither the window nor
  // the field set changed — re-applying the same range otherwise fires a heavy
  // all-fields × months Earth Engine batch for identical data.
  const months = activeMonths()
  const winKey = months.map((m) => m.year + '/' + m.month).join(',')
  const sig = winKey + '|' + payload.map((f) => f.id).join(',')
  if (allTrendsSig !== null && allTrendsSig === sig) return
  allTrendsSig = sig
  ee.getAllFieldTrends(payload, 'ndvi', months, (trends) => {
    trends.forEach(({ id, points }) => {
      if (!state.fields.some((f) => f.id === id)) return
      fieldTrends[id] = points
    })
  })
}

// ---------------------------------------------------------------------------
// Draw visibility + events
// ---------------------------------------------------------------------------
export function updateDrawEditVisibility() {
  const visible = mapReg.drawnItems && mapReg.drawnItems.getLayers().length > 0
  document.querySelectorAll('.leaflet-draw-section').forEach((s) => {
    if (s.querySelector('.leaflet-draw-edit-edit, .leaflet-draw-edit-remove')) {
      s.style.display = visible ? '' : 'none'
    }
  })
}

export function onFieldCreated(layer) {
  state.isDrawing = false
  mapReg.activeDraw = null
  mapReg.drawnItems.addLayer(layer)
  updateDrawEditVisibility()
  promptSaveField(layer.toGeoJSON())
}

export function onFieldEdited() {
  const layers = []
  mapReg.drawnItems.eachLayer((l) => layers.push(l.toGeoJSON()))
  if (layers.length > 0 && state.currentFieldId) {
    const field = state.fields.find((f) => f.id === state.currentFieldId)
    if (field) {
      invalidateChartCacheForField(field.id)
      updateField(field.id, {
        geojson: layers[0],
        area_ha: getFieldAreaHectares(layers[0]),
        ...supabase.fieldCentroid(layers[0]),
      })
    }
  }
  finishFieldEdit()
}

// ---------------------------------------------------------------------------
// Locate / Search
// ---------------------------------------------------------------------------
export function locate() {
  if (!mapReg.map) { showToast('Map not ready'); return }
  if (!('geolocation' in navigator)) { showToast('Location not supported'); return }
  setStatus('computing', 'Finding your location...')
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const lat = pos.coords.latitude
      const lng = pos.coords.longitude
      mapReg.map.setView([lat, lng], 16)
      setStatus('ready', 'Flew to your location')
    },
    () => showToast('Could not get your location \u2014 please allow access')
  )
}

export function searchPlace(query) {
  if (!query || !query.trim()) return
  const q = encodeURIComponent(query.trim())
  fetch('https://nominatim.openstreetmap.org/search?format=json&q=' + q)
    .then((r) => r.json())
    .then((data) => {
      if (!data || data.length === 0) { showToast('Location not found'); return }
      const loc = data[0]
      mapReg.map.setView([parseFloat(loc.lat), parseFloat(loc.lon)], 16)
      setStatus('ready', 'Flew to ' + loc.display_name.split(',')[0])
    })
    .catch(() => showToast('Search failed \u2014 check your connection'))
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------
function exportIndex() {
  if (state.chartIndex && INDICES[state.chartIndex]) return state.chartIndex
  if (state.currentIndex && INDICES[state.currentIndex]) return state.currentIndex
  return 'ndvi'
}

function exportField() {
  return state.fields.find((f) => f.id === state.currentFieldId) || null
}

function exportFileSlug(name) {
  return (
    String(name || 'field')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'field'
  )
}

// Prefer the enlarged chart when the modal is open; otherwise the panel chart.
// Both can be hidden/zero-sized, so validate before exporting.
function chartSourceCanvas() {
  const ids = state.chartModalVisible
    ? ['trend-chart-large', 'trend-chart']
    : ['trend-chart', 'trend-chart-large']
  for (const id of ids) {
    const c = document.getElementById(id)
    if (c && c.width > 0 && c.height > 0) return c
  }
  return null
}

// Composite the chart onto a white page with a title/subtitle so a standalone
// PNG is readable (the on-screen chart has a transparent background and dark
// text, which washes out in image viewers).
function framedChartPng(src, title, subtitle, footer) {
  const dpr = Math.max(
    1,
    Math.min(3, Math.round(src.width / Math.max(1, src.clientWidth || src.width)) || window.devicePixelRatio || 1),
  )
  const pad = Math.round(24 * dpr)
  const headerH = Math.round(62 * dpr)
  const footerH = Math.round(26 * dpr)
  const out = document.createElement('canvas')
  out.width = src.width + pad * 2
  out.height = src.height + pad * 2 + headerH + footerH
  const ctx = out.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.textBaseline = 'top'

  ctx.fillStyle = '#0f172a'
  ctx.font = `700 ${Math.round(17 * dpr)}px -apple-system, "Segoe UI", Roboto, sans-serif`
  ctx.fillText(title, pad, pad)
  ctx.fillStyle = '#64748b'
  ctx.font = `${Math.round(11 * dpr)}px -apple-system, "Segoe UI", Roboto, sans-serif`
  ctx.fillText(subtitle, pad, pad + Math.round(26 * dpr))

  ctx.drawImage(src, pad, pad + headerH, src.width, src.height)

  ctx.fillStyle = '#94a3b8'
  ctx.font = `${Math.round(10 * dpr)}px -apple-system, "Segoe UI", Roboto, sans-serif`
  ctx.fillText(footer, pad, pad + headerH + src.height + Math.round(8 * dpr))
  return out
}

export function exportChart() {
  const src = chartSourceCanvas()
  const data = Array.isArray(state.chartData) ? state.chartData : []
  if (!src || !data.length) {
    showToast('Open a field and load its chart first')
    return
  }
  const index = exportIndex()
  const cfg = INDICES[index] || INDICES.ndvi
  const field = exportField()
  const date = new Date().toISOString().slice(0, 10)
  const title = `${field ? field.name : 'Field trend'} \u2014 ${cfg.name}`
  const subtitle = `${cfg.full || cfg.name} \u00b7 Ceres \u00b7 ${date}`
  const footer = 'Data: Sentinel-2 (ESA) via Google Earth Engine'
  const out = framedChartPng(src, title, subtitle, footer)
  const link = document.createElement('a')
  link.download = `${exportFileSlug(field ? field.name : 'field')}_${String(cfg.name).toLowerCase()}_${date}.png`
  link.href = out.toDataURL('image/png')
  link.click()
}

export async function exportPdf() {
  const src = chartSourceCanvas()
  const data = Array.isArray(state.chartData) ? state.chartData : []
  if (!src || !data.length) {
    showToast('Open a field and load its chart first')
    return
  }
  const { jsPDF } = await import('jspdf')
  const doc = new jsPDF('p', 'mm', 'a4')
  const pw = doc.internal.pageSize.getWidth()
  const ph = doc.internal.pageSize.getHeight()
  const margin = 14
  const contentW = pw - margin * 2
  const index = exportIndex()
  const cfg = INDICES[index] || INDICES.ndvi
  const field = exportField()
  const date = new Date().toISOString().slice(0, 10)
  let y = margin

  const ensureSpace = (needed) => {
    if (y + needed <= ph - 16) return
    doc.addPage()
    y = margin
  }
  const addWrapped = (text, { size = 10, color = [60, 60, 60], lineH = 4.8, gap = 2 } = {}) => {
    doc.setFontSize(size)
    doc.setTextColor(color[0], color[1], color[2])
    const lines = doc.splitTextToSize(String(text || ''), contentW)
    for (const line of lines) {
      ensureSpace(lineH)
      doc.text(line, margin, y)
      y += lineH
    }
    y += gap
  }
  const addKeyValue = (label, value) => {
    if (value === null || value === undefined || value === '') return
    ensureSpace(6)
    doc.setFontSize(9.5)
    doc.setTextColor(120, 128, 140)
    doc.text(String(label), margin, y)
    doc.setTextColor(30, 36, 48)
    doc.text(doc.splitTextToSize(String(value), contentW - 42)[0] || '', margin + 40, y)
    y += 5.6
  }

  // Header
  doc.setFontSize(17)
  doc.setTextColor(15, 23, 42)
  doc.text(field ? field.name : 'Field report', margin, y)
  y += 7
  doc.setFontSize(10)
  doc.setTextColor(100, 116, 139)
  doc.text(`${cfg.name} trend report \u00b7 generated ${date}`, margin, y)
  y += 3
  doc.setDrawColor(226, 232, 240)
  doc.line(margin, y, pw - margin, y)
  y += 7

  // Field details
  const area = field ? getOrComputeArea(field) : null
  const centroid =
    field && field.centroidLat != null && field.centroidLng != null
      ? `${field.centroidLat.toFixed(5)}, ${field.centroidLng.toFixed(5)}`
      : state.chartSubtitle || null
  addKeyValue('Field', field ? field.name : '\u2014')
  addKeyValue('Crop', field ? field.cropName || field.cropEnglish || '\u2014' : '\u2014')
  addKeyValue('Area', area != null ? `${area.toFixed(1)} ha` : null)
  addKeyValue('Planting date', field && field.plantingDate ? field.plantingDate : null)
  addKeyValue('Location', centroid)
  if (field && (field.provinceCode || field.communeCode)) {
    addKeyValue(
      'Admin codes',
      [field.provinceCode, field.districtCode, field.communeCode, field.villageCode]
        .filter(Boolean)
        .join(' / '),
    )
  }

  // Latest reading + status
  const latest = data[data.length - 1]
  if (latest && latest.value != null) {
    addKeyValue('Latest ' + cfg.name, `${Number(latest.value).toFixed(3)} (${String(latest.date).slice(0, 10)})`)
    const st = field ? fieldStatus[field.id] : null
    if (index === 'ndvi' && st) {
      const label =
        st.badgeClass === 'stressed'
          ? 'Stressed'
          : st.badgeClass === 'moderate'
            ? 'Below expected'
            : st.badgeClass === 'healthy'
              ? 'Healthy'
              : '\u2014'
      addKeyValue('Crop status', label)
      if (st.stageLabel) addKeyValue('Growth stage', st.stageLabel)
    }
    const conf = field ? fieldConfidence(field) : null
    if (conf && conf.tier) addKeyValue('Confidence', conf.tier)
  }
  if (state.rainfallMm != null) addKeyValue('Rainfall (21d)', `${state.rainfallMm.toFixed(0)} mm`)

  // Chart image
  const chartImage = src.toDataURL('image/png')
  let imgH = (src.height / src.width) * contentW
  imgH = Math.min(imgH, 90)
  ensureSpace(imgH + 10)
  doc.addImage(chartImage, 'PNG', margin, y, contentW, imgH)
  y += imgH + 6

  // What the index means
  addWrapped(`${cfg.name} (${cfg.full}) \u2014 what the values mean:`, { size: 9.5, color: [30, 36, 48], gap: 1 })
  addWrapped(cfg.explain, { size: 9, color: [80, 90, 105], lineH: 4.4, gap: 3 })

  // Footer
  ensureSpace(8)
  doc.setDrawColor(226, 232, 240)
  doc.line(margin, y, pw - margin, y)
  y += 5
  doc.setFontSize(8)
  doc.setTextColor(140, 148, 160)
  doc.text('Data: Sentinel-2 (ESA) via Google Earth Engine \u00b7 Ceres', margin, y)

  doc.save(`${exportFileSlug(field ? field.name : 'field')}_report_${date}.pdf`)
}

// ---------------------------------------------------------------------------
// Event / scene helpers (for slider panel rendering)
// ---------------------------------------------------------------------------
export function eventForMonth(idx) {
  const m = MONTHS[idx]
  return m && EVENTS.find((e) => e.year === m.year && e.month === m.month)
}

export { EVENTS, EVENT_COLORS, MONTHS, INDICES, MAP_CENTER, MAP_ZOOM }
