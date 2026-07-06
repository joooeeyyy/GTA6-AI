// Client for the gta6 data. The shared map (image + marker layers) is the
// single source of truth in Firestore at `gta6/map` (see GTA6_NODE), read and
// written directly with the Firebase client SDK — NOT from any bundled JSON.
// Per-user progress and the mission KB still use the MatrendBackEnd REST API.
import { API } from '../config/api'
import { db, GTA6_NODE } from '../firebase.js'
import { doc, getDoc, setDoc } from 'firebase/firestore'
import bundledMissions from '../data/missions.json'

// ---------------------------------------------------------------------------
// Shared map data — Firestore doc gta6/map
// ---------------------------------------------------------------------------
const MAP_DOC = 'map'
let mapCache = null
let mapInflight = null

function isValidMap(data) {
  return (
    data &&
    typeof data.mapImage === 'string' &&
    Number.isFinite(data.mapWidth) &&
    Number.isFinite(data.mapHeight) &&
    Array.isArray(data.layers)
  )
}

/**
 * Load the shared gta6 map data straight from the Firestore `gta6/map` node.
 * Returns null (rather than any bundled fallback) if the doc is missing or
 * unreachable — callers keep whatever they already have.
 */
export async function loadMapData() {
  if (mapCache) return mapCache
  if (mapInflight) return mapInflight

  mapInflight = (async () => {
    const snap = await getDoc(doc(db, GTA6_NODE, MAP_DOC))
    if (!snap.exists()) throw new Error('gta6/map document does not exist')
    const data = snap.data()
    if (!isValidMap(data)) throw new Error('Malformed gta6/map document')
    mapCache = data
    return mapCache
  })()

  try {
    return await mapInflight
  } catch (err) {
    console.warn('[gta6] could not load map from Firestore:', err.message)
    return null
  } finally {
    mapInflight = null
  }
}

/**
 * Replace the shared gta6 map data in Firestore (admin only). Returns true on
 * success and updates the in-memory cache so the editor reflects the save.
 */
export async function saveMapData(config) {
  try {
    await setDoc(doc(db, GTA6_NODE, MAP_DOC), config)
    mapCache = config
    return true
  } catch (err) {
    console.warn('[gta6] map save failed:', err.message)
    return false
  }
}

// ---------------------------------------------------------------------------
// Mission knowledge base — GET/PUT /api/v1/gta6/missions
// Powers the AI assistant's mission advice (see AI_TRAINING.md).
// ---------------------------------------------------------------------------
let missionsCache = null

/** Load the mission knowledge base; falls back to bundled missions.json. */
export async function loadMissions() {
  if (missionsCache) return missionsCache
  try {
    const res = await fetch(API.gta6.missions)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    missionsCache = Array.isArray(data?.missions) ? data : bundledMissions
  } catch (err) {
    console.warn('[gta6] missions API unavailable, using bundled data:', err.message)
    missionsCache = bundledMissions
  }
  return missionsCache
}

/** Replace the mission knowledge base (admin only). Returns true on success. */
export async function saveMissions(missionsDoc) {
  try {
    const res = await fetch(API.gta6.missions, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(missionsDoc),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    missionsCache = missionsDoc
    return true
  } catch (err) {
    console.warn('[gta6] missions save failed:', err.message)
    return false
  }
}

// ---------------------------------------------------------------------------
// Per-user progress — GET/PUT /api/v1/gta6/progress/{userId}
// ---------------------------------------------------------------------------

/** Fetch a user's found-items map from the backend. Returns {} if none/unreachable. */
export async function fetchProgress(userId) {
  if (!userId) return {}
  try {
    const res = await fetch(API.gta6.progress(userId))
    if (res.status === 404) return {}
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    return data && typeof data.found === 'object' && data.found ? data.found : {}
  } catch (err) {
    console.warn('[gta6] progress fetch failed:', err.message)
    return {}
  }
}

/** Persist a user's found-items map to the backend. Resolves false on failure. */
export async function saveProgress(userId, found) {
  if (!userId) return false
  try {
    const res = await fetch(API.gta6.progress(userId), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ found: found || {} }),
    })
    return res.ok
  } catch (err) {
    console.warn('[gta6] progress save failed:', err.message)
    return false
  }
}
