// Client for the gta6 data. The shared map (image + marker layers) lives in the
// Firestore `gta6/map` node (see GTA6_NODE) and is read/written through the
// MatrendBackEnd REST API, which serves that exact node. There is NO bundled
// JSON fallback — Firestore is the single source of truth.
import { API } from '../config/api'
import bundledMissions from '../data/missions.json'
import { getAdminToken } from '../lib/adminToken.js'

// Admin writes (map + missions) are guarded by the same GTA6_ADMIN_TOKEN as clip
// deletion. While that env var is unset on the backend the header is ignored, so
// sending it costs nothing — but once it *is* set, these saves keep working instead
// of silently 401-ing.
function adminHeaders() {
  const token = getAdminToken()
  return {
    'Content-Type': 'application/json',
    ...(token ? { 'X-Gta6-Admin-Token': token } : {}),
  }
}

// ---------------------------------------------------------------------------
// Shared map data — GET/PUT /api/v1/gta6/map (backed by Firestore gta6/map)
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

/**
 * Load the shared gta6 map data from the Firebase-backed API. Returns null
 * (never a bundled fallback) if unreachable — callers keep what they have.
 */
export async function loadMapData() {
  if (mapCache) return mapCache
  if (mapInflight) return mapInflight

  mapInflight = (async () => {
    const res = await fetch(API.gta6.map)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    if (!isValidMap(data)) throw new Error('Malformed gta6/map response')
    mapCache = data
    return mapCache
  })()

  try {
    return await mapInflight
  } catch (err) {
    console.warn('[gta6] could not load map from the gta6 node:', err.message)
    return null
  } finally {
    mapInflight = null
  }
}

/**
 * Replace the shared gta6 map data (admin only). Returns true on success and
 * updates the in-memory cache so the editor reflects the save.
 */
export async function saveMapData(config) {
  try {
    const res = await fetch(API.gta6.map, {
      method: 'PUT',
      headers: adminHeaders(),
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
      headers: adminHeaders(),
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
