// Per-user notifications, stored on this device. Replaces the Firestore
// `notifications` collection the tray used to subscribe to. Nothing writes
// notifications offline yet (they came from server-side events), so the tray
// normally shows only the bundled announcements — but the store and its
// read-state work, and other local features can post into it.

import { readJson, writeJson, newId } from './storage.js'

const KEY = 'notifications.v1'
const EVENT = 'gta6:local-notifications'

/** Subscribe to one user's notifications. Calls back now and on every change. */
export function subscribeNotifications(recipientId, onChange) {
  const emit = () => {
    const rows = readJson(KEY, []).filter((n) => n.recipientId === recipientId)
    rows.sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0))
    onChange(rows)
  }
  emit()
  window.addEventListener(EVENT, emit)
  return () => window.removeEventListener(EVENT, emit)
}

export function markNotificationRead(id) {
  const all = readJson(KEY, [])
  const n = all.find((x) => x.id === id)
  if (!n) return
  n.isRead = true
  writeJson(KEY, all)
  window.dispatchEvent(new Event(EVENT))
}

export function addNotification(fields) {
  const all = readJson(KEY, [])
  all.push({ id: newId('ntf'), isRead: false, timestamp: String(Date.now()), ...fields })
  writeJson(KEY, all.slice(-200))
  window.dispatchEvent(new Event(EVENT))
}
