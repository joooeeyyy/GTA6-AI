// Client for the map's chat room — one shared room players talk in while they
// browse. Backed by GTA6ChatController (Firestore: gta6/chat/messages).
import { API } from '../config/api'

/** Mirrors MAX_TEXT_LENGTH in GTA6ChatController, so we can stop a too-long send. */
export const MAX_MESSAGE_LENGTH = 500

/**
 * Recent messages, oldest first.
 * @param {{ after?: number, limit?: number }} [opts] `after` is epoch millis —
 *   pass the newest message you already have and only newer ones come back.
 * @returns {Promise<object[]>} empty on failure; a chat that can't reach the
 *   backend should go quiet, not break the map.
 */
export async function fetchMessages({ after, limit } = {}) {
  try {
    const params = new URLSearchParams()
    if (after) params.set('after', String(after))
    if (limit) params.set('limit', String(limit))
    const qs = params.toString()
    const res = await fetch(`${API.gta6.chatMessages}${qs ? `?${qs}` : ''}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    return Array.isArray(data?.messages) ? data.messages : []
  } catch (err) {
    console.warn('[gta6] chat fetch failed:', err.message)
    return []
  }
}

/**
 * Post a message.
 * @returns {Promise<object>} the created message
 * @throws {Error} with a human-readable message when it's rejected
 */
export async function sendMessage({ text, userId, username, userProfileImageUrl }) {
  const res = await fetch(API.gta6.chatMessages, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, userId, username, userProfileImageUrl }),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data?.messageId) {
    throw new Error(data?.error || `Could not send (HTTP ${res.status}).`)
  }
  return data
}

/**
 * Remove a message (admin). Same result shape as the other admin deletes.
 * @returns {Promise<{ ok: boolean, unauthorized?: boolean, notFound?: boolean, error?: string }>}
 */
export async function deleteMessage(messageId, token) {
  try {
    const res = await fetch(API.gta6.chatMessage(messageId), {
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
