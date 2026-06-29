// Client for the GTA 6 "Clips" community feed — players share gameplay videos
// and comment on them. Backed by the gta6 node on the MatrendBackEnd
// (GTA6VideoController, Firestore: gta6/feed/videos). All paths are relative so
// they go through the Vite dev proxy / Vercel rewrite to Railway, exactly like
// the rest of src/api/gta6.js.
import { API } from '../config/api'

/**
 * Fetch a page of shared clips, newest first.
 * @param {{ limit?: number, lastVideoId?: string }} [opts]
 * @returns {Promise<{ videos: object[], count: number, lastVideoId?: string }>}
 */
export async function fetchClips({ limit = 20, lastVideoId } = {}) {
  const params = new URLSearchParams()
  if (limit) params.set('limit', String(limit))
  if (lastVideoId) params.set('lastVideoId', lastVideoId)
  const qs = params.toString()
  try {
    const res = await fetch(`${API.gta6.videos}${qs ? `?${qs}` : ''}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    return {
      videos: Array.isArray(data?.videos) ? data.videos : [],
      count: data?.count ?? 0,
      lastVideoId: data?.lastVideoId,
    }
  } catch (err) {
    console.warn('[gta6] clips fetch failed:', err.message)
    return { videos: [], count: 0 }
  }
}

/**
 * Share a clip. `videoUrl` is required; the rest are optional.
 * @returns the created clip, or null on failure.
 */
export async function shareClip({ videoUrl, title, caption, userId, username, userProfileImageUrl }) {
  try {
    const res = await fetch(API.gta6.videos, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ videoUrl, title, caption, userId, username, userProfileImageUrl }),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json()
  } catch (err) {
    console.warn('[gta6] clip share failed:', err.message)
    return null
  }
}

/** Like / unlike / count-a-view on a clip. Fire-and-forget; resolves to bool. */
export async function likeClip(id) {
  return bump(API.gta6.videoLike(id))
}
export async function unlikeClip(id) {
  return bump(API.gta6.videoUnlike(id))
}
export async function viewClip(id) {
  return bump(API.gta6.videoView(id))
}

async function bump(url) {
  try {
    const res = await fetch(url, { method: 'POST' })
    return res.ok
  } catch (err) {
    console.warn('[gta6] clip counter bump failed:', err.message)
    return false
  }
}

/** Fetch comments for a clip, newest first. */
export async function fetchComments(id, limit = 50) {
  try {
    const res = await fetch(`${API.gta6.videoComments(id)}?limit=${limit}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    return Array.isArray(data?.comments) ? data.comments : []
  } catch (err) {
    console.warn('[gta6] comments fetch failed:', err.message)
    return []
  }
}

/** Post a comment on a clip. `text` is required. Returns the created comment or null. */
export async function addComment(id, { text, userId, username, userProfileImageUrl }) {
  try {
    const res = await fetch(API.gta6.videoComments(id), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, userId, username, userProfileImageUrl }),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json()
  } catch (err) {
    console.warn('[gta6] add comment failed:', err.message)
    return null
  }
}
