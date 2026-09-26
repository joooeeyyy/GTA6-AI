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
export async function shareClip({
  videoUrl,
  title,
  caption,
  twitchUrl,
  thumbnailUrl,
  userId,
  username,
  userProfileImageUrl,
}) {
  try {
    const res = await fetch(API.gta6.videos, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        videoUrl,
        title,
        caption,
        twitchUrl,
        thumbnailUrl,
        userId,
        username,
        userProfileImageUrl,
      }),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json()
  } catch (err) {
    console.warn('[gta6] clip share failed:', err.message)
    return null
  }
}

/** Biggest clip the backend will take (mirrors MAX_CLIP_BYTES in GTA6VideoController). */
export const MAX_CLIP_BYTES = 200 * 1024 * 1024

/**
 * Upload a clip file and publish it to the feed in one request. The backend puts
 * the file in Cloudflare R2 / Cloudinary and returns the created clip, so we never
 * hand a storage provider's SDK to the browser.
 *
 * @param {object} opts
 * @param {File} opts.file the video file to upload
 * @param {(percent: number) => void} [opts.onProgress] 0–100 upload progress
 * @returns {Promise<object>} the created clip
 * @throws {Error} with a human-readable message when the upload is rejected
 */
export function uploadAndShareClip({
  file,
  title,
  caption,
  twitchUrl,
  thumbnailUrl,
  userId,
  username,
  userProfileImageUrl,
  onProgress,
}) {
  if (!file) return Promise.reject(new Error('Please choose a video file.'))
  if (file.size > MAX_CLIP_BYTES) {
    return Promise.reject(new Error(`That clip is over ${MAX_CLIP_BYTES / 1024 / 1024}MB. Trim it and try again.`))
  }

  const form = new FormData()
  form.append('file', file)
  // Only send fields that have a value — the backend treats missing and blank alike,
  // but this keeps the request tidy.
  for (const [key, value] of Object.entries({
    title,
    caption,
    twitchUrl,
    thumbnailUrl,
    userId,
    username,
    userProfileImageUrl,
  })) {
    if (value) form.append(key, value)
  }

  // XMLHttpRequest rather than fetch: it's the only way to get upload progress,
  // and a clip can take a while on a home connection.
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', API.gta6.videoUploadAndShare)
    xhr.responseType = 'json'

    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress((e.loaded / e.total) * 100)
      }
    }

    xhr.onload = () => {
      const body = parseBody(xhr)
      if (xhr.status >= 200 && xhr.status < 300 && body?.videoId) {
        resolve(body)
      } else {
        reject(new Error(body?.error || `Upload failed (HTTP ${xhr.status}).`))
      }
    }
    xhr.onerror = () => reject(new Error('Network error while uploading. Check your connection.'))
    xhr.onabort = () => reject(new Error('Upload cancelled.'))
    xhr.ontimeout = () => reject(new Error('Upload timed out.'))

    xhr.send(form)
  })
}

/**
 * Upload a clip file without publishing it, for callers that want the URL first.
 * @returns {Promise<{ videoUrl: string, publicId: string, provider: string }>}
 */
export async function uploadClipFile(file) {
  const form = new FormData()
  form.append('file', file)
  const res = await fetch(API.gta6.videoUpload, { method: 'POST', body: form })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data?.videoUrl) {
    throw new Error(data?.error || `Upload failed (HTTP ${res.status}).`)
  }
  return data
}

// `responseType = 'json'` gives us a parsed object on success, but error bodies from
// a proxy hop can still arrive as text — fall back to parsing by hand.
function parseBody(xhr) {
  if (xhr.response && typeof xhr.response === 'object') return xhr.response
  try {
    return JSON.parse(xhr.responseText)
  } catch {
    return null
  }
}

/**
 * Delete a clip (admin only). Removes the Firestore doc and its comments, taking
 * the clip out of the feed. The uploaded file itself stays in R2 — this unlists,
 * it doesn't scrub storage.
 *
 * Returns a tagged result rather than a bare boolean so the caller can react to
 * *why* it failed — a rejected token needs a re-prompt, a 404 does not.
 *
 * @param {string} videoId
 * @param {string} [token] admin token for the X-Gta6-Admin-Token header
 * @returns {Promise<{ ok: boolean, unauthorized?: boolean, notFound?: boolean, error?: string }>}
 */
export async function deleteClip(videoId, token) {
  try {
    const res = await fetch(API.gta6.video(videoId), {
      method: 'DELETE',
      headers: token ? { 'X-Gta6-Admin-Token': token } : undefined,
    })
    if (res.ok) return { ok: true }
    if (res.status === 401 || res.status === 403) return { ok: false, unauthorized: true }
    if (res.status === 404) return { ok: false, notFound: true }
    const data = await res.json().catch(() => null)
    return { ok: false, error: data?.error || `Delete failed (HTTP ${res.status}).` }
  } catch (err) {
    console.warn('[gta6] clip delete failed:', err.message)
    return { ok: false, error: 'Network error while deleting. Check your connection.' }
  }
}

/** Like / unlike / count-a-view on a clip. Fire-and-forget; resolves to bool. */
/** Upvote. Requires a signed-in account; throws sign_in_required otherwise. */
export async function likeClip(id) {
  return bump(API.gta6.videoLike(id), { authenticated: true })
}
/** Withdraw an upvote. Same account that cast it, so also authenticated. */
export async function unlikeClip(id) {
  return bump(API.gta6.videoUnlike(id), { authenticated: true })
}
export async function viewClip(id) {
  return bump(API.gta6.videoView(id))
}

async function bump(url, { authenticated = false } = {}) {
  try {
    const headers = {}
    if (authenticated) {
      // Imported lazily so the clips API still works where Firebase is absent.
      const { auth } = await import('../firebase.js')
      const current = auth?.currentUser
      if (!current) {
        const error = new Error('Sign in to upvote.')
        error.code = 'sign_in_required'
        throw error
      }
      headers.Authorization = `Bearer ${await current.getIdToken()}`
    }
    const res = await fetch(url, { method: 'POST', headers })
    if (res.status === 401) {
      const error = new Error('Sign in to upvote.')
      error.code = 'sign_in_required'
      throw error
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return true
  } catch (err) {
    if (err?.code === 'sign_in_required') throw err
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
/**
 * Post a comment.
 *
 * The backend now takes the author from a verified Firebase ID token rather than from the body
 * (see Gta6Identity on the server), so a signed-in reader must send one or their comment is
 * recorded as anonymous. userId/username in the body are ignored by the server and kept here
 * only so older callers do not break.
 *
 * Signing in is not required: an unauthenticated comment is accepted and attributed to
 * "anonymous". What is no longer possible is claiming a name you have not proved.
 */
export async function addComment(id, { text, userId, username, userProfileImageUrl }) {
  try {
    const headers = { 'Content-Type': 'application/json' }
    try {
      // Imported lazily so the clips API keeps working in contexts with no Firebase app.
      const { auth } = await import('../firebase.js')
      const current = auth?.currentUser
      if (current) headers.Authorization = `Bearer ${await current.getIdToken()}`
    } catch {
      /* No session, or Firebase unavailable — post anonymously. */
    }

    const res = await fetch(API.gta6.videoComments(id), {
      method: 'POST',
      headers,
      body: JSON.stringify({ text, userId, username, userProfileImageUrl }),
    })
    if (!res.ok) {
      // Throw with the backend's own reason attached, rather than swallowing
      // it. This used to return null on every failure, which meant a refused
      // comment was indistinguishable from a network problem — and because
      // nothing threw, the caller carried on as though it had posted. A
      // comment rejected by the Discord gate looked like a comment accepted.
      const body = await res.json().catch(() => null)
      const error = new Error(body?.error || `HTTP ${res.status}`)
      error.code = body?.code || (res.status === 401 ? 'sign_in_required' : 'comment_failed')
      error.status = res.status
      // The backend hands back where to send someone to prove membership.
      error.verifyPath = body?.verifyPath
      throw error
    }
    return await res.json()
  } catch (err) {
    console.warn('[gta6] add comment failed:', err.message)
    throw err
  }
}

/**
 * Put a poster frame in storage and return a URL a crawler can fetch.
 *
 * The backend's upload endpoint will not take this: it rejects anything whose
 * content type is not video/*, and stores what it accepts under a .mp4 key
 * with a video/mp4 content type — a JPEG served as video/mp4 is no use as an
 * og:image. So the poster goes straight to Firebase Storage, the same bucket
 * the clips themselves live in, exactly as the admin map editor already
 * uploads marker images.
 *
 * getDownloadURL hands back a tokenised URL that is readable without
 * credentials, which is the requirement here: Facebook's crawler is
 * unauthenticated.
 *
 * Returns null rather than throwing on any failure — storage rules may refuse
 * an unauthenticated writer, and a missing poster must not stop a clip from
 * being posted.
 *
 * @param {Blob} blob a JPEG from extractPosterFrame
 * @returns {Promise<string | null>}
 */
export async function uploadPosterFrame(blob) {
  if (!blob) return null
  try {
    const [{ storage }, { ref, uploadBytes, getDownloadURL }] = await Promise.all([
      import('../firebase.js'),
      import('firebase/storage'),
    ])
    const name = `gta6/clip-posters/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.jpg`
    const target = ref(storage, name)
    // contentType explicitly: without it the SDK guesses from the (absent)
    // filename on a Blob and Facebook then refuses the image.
    await uploadBytes(target, blob, { contentType: 'image/jpeg' })
    return await getDownloadURL(target)
  } catch (err) {
    console.warn('[gta6] poster upload failed:', err?.message)
    return null
  }
}

/**
 * Generate (or set) the poster frame for one clip that has none.
 *
 * With no `file`, the backend takes a frame from the clip's own video using
 * ffmpeg — the only way to fix clips already in the feed, since our storage
 * serves them without CORS headers and a canvas drawn from one is tainted.
 * Pass a `file` to set an image by hand instead.
 *
 * Admin-only, and the backend refuses when no token is configured rather than
 * falling open, so a 401 here means "wrong token" and a 503 means "the server
 * has no GTA6_ADMIN_TOKEN set".
 *
 * @returns {Promise<{ ok: boolean, thumbnailUrl?: string, unauthorized?: boolean, error?: string }>}
 */
export async function generateClipThumbnail(videoId, token, { file, force } = {}) {
  try {
    const url = new URL(API.gta6.videoThumbnail(videoId), window.location.origin)
    if (force) url.searchParams.set('force', 'true')

    let body
    if (file) {
      body = new FormData()
      body.append('file', file)
    }

    const res = await fetch(url.pathname + url.search, {
      method: 'POST',
      headers: token ? { 'X-Gta6-Admin-Token': token } : undefined,
      body,
    })
    const data = await res.json().catch(() => null)
    if (res.status === 401) return { ok: false, unauthorized: true }
    if (!res.ok) return { ok: false, error: data?.error || `HTTP ${res.status}` }
    return { ok: true, thumbnailUrl: data?.thumbnailUrl, skipped: data?.skipped }
  } catch (err) {
    return { ok: false, error: err?.message || 'Network error.' }
  }
}

/**
 * Fill in every missing poster frame across the newest clips, in one call.
 *
 * Each miss is an ffmpeg subprocess and a ranged read over the network, so
 * this can take a while on a large backlog — the backend bounds it, and
 * reports per-clip outcomes so a partial run is legible.
 *
 * @returns {Promise<{ ok: boolean, filled?: number, skipped?: number, failed?: number, results?: object[], unauthorized?: boolean, error?: string }>}
 */
export async function backfillClipThumbnails(token, { limit } = {}) {
  try {
    const query = limit ? `?limit=${encodeURIComponent(limit)}` : ''
    const res = await fetch(`${API.gta6.videoThumbnailBackfill}${query}`, {
      method: 'POST',
      headers: token ? { 'X-Gta6-Admin-Token': token } : undefined,
    })
    const data = await res.json().catch(() => null)
    if (res.status === 401) return { ok: false, unauthorized: true }
    if (!res.ok) return { ok: false, error: data?.error || `HTTP ${res.status}` }
    return {
      ok: true,
      scanned: data?.scanned ?? 0,
      filled: data?.filled ?? 0,
      skipped: data?.skipped ?? 0,
      failed: data?.failed ?? 0,
      results: data?.results || [],
    }
  } catch (err) {
    return { ok: false, error: err?.message || 'Network error.' }
  }
}
