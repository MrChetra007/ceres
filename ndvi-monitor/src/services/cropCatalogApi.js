// Loads the crop calendar catalogue from the managed `crops` table.
//
// The bundled dataset stays as the synchronous fallback until this resolves
// (and if the table/query is unavailable). Callers should treat errors as
// non-fatal and keep the fallback catalogue.

import { sb } from './supabase'
import { cropRowToEntry, replaceCropCatalog } from './cropCalendar.js'

let loaded = false
let failed = false
let inflight = null

export function loadCropCatalogFromDb({ force = false } = {}) {
  if (!force && (loaded || failed)) return Promise.resolve(null)
  if (inflight && !force) return inflight
  if (force) failed = false

  inflight = (async () => {
    try {
      const { data, error } = await sb
        .from('crops')
        .select('*')
        .eq('active', true)
      if (error) throw error
      const entries = (data || []).map(cropRowToEntry).filter(Boolean)
      // Keep the bundled fallback if the table exists but is empty (e.g. the
      // seed has not run yet); a populated table becomes the live catalogue.
      if (entries.length) {
        replaceCropCatalog(entries)
        loaded = true
      }
      return entries
    } catch (e) {
      failed = true
      throw e
    }
  })().finally(() => {
    inflight = null
  })

  return inflight
}

// Used by tests/dev if the catalogue needs to be re-read after a reset.
export function resetCropCatalogLoad() {
  loaded = false
  failed = false
  inflight = null
}
