// Generic best-effort IndexedDB TTL cache for API responses.
//
// Used to persist things that are expensive to recompute but cheap to store:
// the AIM health score (Earth Engine), the per-field bundle (tile + trends +
// rainfall + benchmark), and the Open-Meteo forecast. Every operation degrades
// silently to a cache miss when IndexedDB is unavailable (private mode, quota,
// disabled storage) or the row has expired.
//
// This is the same persistence model as services/tileCache.js, but keyed
// generically so several callers can share one store instead of each opening
// their own database.

const DB_NAME = 'ceres-api-cache'
const STORE = 'entries'
const DB_VERSION = 1
const MAX_ENTRIES = 300

let dbPromise = null

function openDb() {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null)
      return
    }
    let req
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION)
    } catch (e) {
      resolve(null)
      return
    }
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'key' })
        store.createIndex('at', 'at')
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => {
      dbPromise = null
      resolve(null)
    }
    req.onblocked = () => resolve(null)
  })
  return dbPromise
}

// Returns the stored value, or null when missing/expired/unavailable.
export async function getCached(key) {
  if (!key) return null
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).get(key)
      req.onsuccess = () => {
        const row = req.result
        if (!row) {
          resolve(null)
          return
        }
        if (row.ttl && Date.now() - row.at > row.ttl) {
          deleteCached(key)
          resolve(null)
          return
        }
        resolve(row.value == null ? null : row.value)
      }
      req.onerror = () => resolve(null)
    } catch (e) {
      resolve(null)
    }
  })
}

export async function putCached(key, value, ttlMs) {
  if (!key || value == null) return
  const db = await openDb()
  if (!db) return
  try {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put({ key, value, at: Date.now(), ttl: ttlMs || 0 })
    tx.oncomplete = () => prune(db)
  } catch (e) {
    // Cache writes are best-effort.
  }
}

export function deleteCached(key) {
  if (!key) return
  openDb().then((db) => {
    if (!db) return
    try {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).delete(key)
    } catch (e) {
      // ignore
    }
  })
}

function prune(db) {
  try {
    const tx = db.transaction(STORE, 'readwrite')
    const store = tx.objectStore(STORE)
    const countReq = store.count()
    countReq.onsuccess = () => {
      let excess = countReq.result - MAX_ENTRIES
      if (excess <= 0) return
      const cursorReq = store.index('at').openCursor()
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result
        if (!cursor || excess <= 0) return
        cursor.delete()
        excess--
        cursor.continue()
      }
    }
  } catch (e) {
    // ignore
  }
}
