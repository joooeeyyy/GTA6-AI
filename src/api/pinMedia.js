// Client for photos and videos attached to a map pin — "what this location
// actually looks like", each with a comment. Backed by GTA6PinMediaController on
// the MatrendBackEnd (Firestore: gta6/pins/markers/{markerId}/media), and stored
// in the same R2 / Cloudinary bucket as the community clips.
import { API } from '../config/api'

/** Caps mirrored from GTA6PinMediaController, so we can reject before uploading. */
export const MAX_PIN_IMAGE_BYTES = 15 * 1024 * 1024
export const MAX_PIN_VIDEO_BYTES = 200 * 1024 * 1024

/** Whether a picked file is a picture, a clip, or something we won't accept. */
export function mediaKindOf(file) {
  const type = (file?.type || '').toLowerCase()
  if (type.startsWith('image/')) return 'image'
  if (type.startsWith('video/')) return 'video'
  const ext = (file?.name || '').split('.').pop()?.toLowerCase()
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'bmp'].includes(ext)) return 'image'
  if (['mp4', 'mov', 'webm', 'm4v', 'avi', 'mkv'].includes(ext)) return 'video'
  return 'unknown'
}

/**
 * Everything attached to one pin, newest first.
 * @returns {Promise<object[]>} empty when the pin has nothing or the call fails —
 *   a pin that can't load its gallery should still open.
 */
export async function fetchPinMedia(markerId, { limit } = {}) {
  if (!markerId) return []
  try {
    const qs = limit ? `?limit=${encodeURIComponent(limit)}` : ''
    const res = await fetch(`${API.gta6.pinMedia(markerId)}${qs}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    return Array.isArray(data?.media) ? data.media : []
  } catch (err) {
    console.warn('[gta6] pin media fetch failed:', err.message)
    return []
  }
}

/**
 * How many items each pin has, for badging the map.
 * @returns {Promise<Record<string, number>>} pins with nothing attached are absent.
 */
export async function fetchPinMediaCounts() {
  try {
    const res = await fetch(API.gta6.pinMediaCounts)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    return data?.counts && typeof data.counts === 'object' ? data.counts : {}
  } catch (err) {
    console.warn('[gta6] pin media counts failed:', err.message)
    return {}
  }
}

/**
 * Attach a photo or video to a pin. The backend stores the file and returns the
 * created item, so the browser never talks to a storage provider.
 *
 * @param {object} opts
 * @param {string} opts.markerId the pin to attach to
 * @param {File} opts.file picture or clip
 * @param {string} [opts.comment] what the uploader wants to say about it
 * @param {(percent: number) => void} [opts.onProgress] 0–100 upload progress
 * @returns {Promise<object>} the created media item
 * @throws {Error} with a human-readable message when the upload is rejected
 */
export function attachPinMedia({
  markerId,
  file,
  comment,
  userId,
  username,
  userProfileImageUrl,
  onProgress,
}) {
  if (!markerId) return Promise.reject(new Error('No pin selected.'))
  if (!file) return Promise.reject(new Error('Pick a photo or video first.'))

  const kind = mediaKindOf(file)
  if (kind === 'unknown') {
    return Promise.reject(new Error('That file type is not supported. Use a photo or a video.'))
  }
  const limit = kind === 'image' ? MAX_PIN_IMAGE_BYTES : MAX_PIN_VIDEO_BYTES
  if (file.size > limit) {
    return Promise.reject(
      new Error(`That ${kind} is over ${limit / 1024 / 1024}MB. Try a smaller one.`),
    )
  }

  const form = new FormData()
  form.append('file', file)
  for (const [key, value] of Object.entries({ comment, userId, username, userProfileImageUrl })) {
    if (value) form.append(key, value)
  }

  // XMLHttpRequest rather than fetch, for the same reason as clip uploads: it is
  // the only way to report progress, and a phone video takes a while.
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', API.gta6.pinMediaUpload(markerId))
    xhr.responseType = 'json'

    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress((e.loaded / e.total) * 100)
      }
    }

    xhr.onload = () => {
      const body = xhr.response && typeof xhr.response === 'object' ? xhr.response : null
      if (xhr.status >= 200 && xhr.status < 300 && body?.mediaId) resolve(body)
      else reject(new Error(body?.error || `Upload failed (HTTP ${xhr.status}).`))
    }
    xhr.onerror = () => reject(new Error('Network error while uploading. Check your connection.'))
    xhr.onabort = () => reject(new Error('Upload cancelled.'))
    xhr.ontimeout = () => reject(new Error('Upload timed out.'))

    xhr.send(form)
  })
}

/**
 * Remove an attachment (admin). Mirrors deleteClip's result shape so callers can
 * tell an auth failure from a missing item.
 * @returns {Promise<{ ok: boolean, unauthorized?: boolean, notFound?: boolean, error?: string }>}
 */
export async function deletePinMedia(markerId, mediaId, token) {
  try {
    const res = await fetch(API.gta6.pinMediaItem(markerId, mediaId), {
      method: 'DELETE',
      headers: token ? { 'X-Gta6-Admin-Token': token } : undefined,
    })
    if (res.ok) return { ok: true }
    if (res.status === 401 || res.status === 403) return { ok: false, unauthorized: true }
    if (res.status === 404) return { ok: false, notFound: true }
    const data = await res.json().catch(() => null)
    return { ok: false, error: data?.error || `HTTP ${res.status}` }
  } catch (err) {
    return { ok: false, error: err.message }
  }
}
