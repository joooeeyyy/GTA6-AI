// Browser-local persistence for the offline backend.
//
// Small JSON documents (map, progress, clips, comments, chat, visits) go in
// localStorage under a single prefix. Uploaded files are Blobs, which are too
// big for localStorage, so they go in IndexedDB and are handed to the UI as
// object URLs created on demand (`local-blob:<id>` is the stored reference).

const PREFIX = 'gta6.local.'

export function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    return raw == null ? fallback : JSON.parse(raw)
  } catch {
    // Corrupt or unreadable entry: fall back rather than break the page.
    return fallback
  }
}

export function writeJson(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value))
    return true
  } catch (err) {
    console.warn('[offline] could not persist', key, err?.message)
    return false
  }
}

export function newId(prefix) {
  const rand = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    : Math.random().toString(36).slice(2, 18)
  return `${prefix}-${Date.now().toString(36)}-${rand}`
}

// ---------------------------------------------------------------------------
// Blob store (IndexedDB)
// ---------------------------------------------------------------------------

const DB_NAME = 'gta6-local'
const STORE = 'blobs'
export const BLOB_SCHEME = 'local-blob:'

let dbPromise = null
function openDb() {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB is unavailable in this browser.'))
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbPromise
}

function tx(mode, fn) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode)
    const req = fn(t.objectStore(STORE))
    t.oncomplete = () => resolve(req?.result)
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error || new Error('IndexedDB transaction aborted'))
  }))
}

/** Store a Blob and return its `local-blob:` reference. */
export async function putBlob(blob) {
  const id = newId('blob')
  await tx('readwrite', (s) => s.put(blob, id))
  return BLOB_SCHEME + id
}

export async function deleteBlob(ref) {
  if (typeof ref !== 'string' || !ref.startsWith(BLOB_SCHEME)) return
  urlCache.delete(ref)
  await tx('readwrite', (s) => s.delete(ref.slice(BLOB_SCHEME.length))).catch(() => {})
}

const urlCache = new Map()

/** Resolve a stored reference to something an <img>/<video> can load. */
export async function resolveBlobUrl(ref) {
  if (typeof ref !== 'string' || !ref.startsWith(BLOB_SCHEME)) return ref
  if (urlCache.has(ref)) return urlCache.get(ref)
  try {
    const blob = await tx('readonly', (s) => s.get(ref.slice(BLOB_SCHEME.length)))
    if (!blob) return null
    const url = URL.createObjectURL(blob)
    urlCache.set(ref, url)
    return url
  } catch {
    return null
  }
}
