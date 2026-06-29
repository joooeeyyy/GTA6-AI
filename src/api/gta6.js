// Client for the gta6 node on the MatrendBackEnd. Mirrors the MatrendAiMain
// web-app pattern: hit the backend over relative `/api` paths (proxied to
// Railway) and fall back to bundled data when the backend is unavailable, so
// the map always renders.
import { API } from '../config/api'
import bundledMap from '../data/layers.json'
import bundledMissions from '../data/missions.json'

// ---------------------------------------------------------------------------
// Shared map data — GET /api/v1/gta6/map
// ---------------------------------------------------------------------------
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

async function fetchMapFromApi() {
  const res = await fetch(API.gta6.map)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = await res.json()
  if (!isValidMap(data)) throw new Error('Malformed map response')
  return data
}

/**
 * Load the shared gta6 map data. Returns the server copy when reachable,
 * otherwise the bundled layers.json so the app still works offline / pre-backend.
 */
export async function loadMapData() {
  if (mapCache) return mapCache
  if (mapInflight) return mapInflight

  mapInflight = (async () => {
    try {
      mapCache = await fetchMapFromApi()
    } catch (err) {
      console.warn('[gta6] map API unavailable, using bundled data:', err.message)
      mapCache = bundledMap
    }
    return mapCache
  })()

  try {
    return await mapInflight
  } finally {
    mapInflight = null
  }
}

/**
 * Replace the shared gta6 map data (admin only). Returns true on success.
 * Updates the in-memory cache optimistically so the editor reflects the save.
 */
export async function saveMapData(config) {
  try {
    const res = await fetch(API.gta6.map, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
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
