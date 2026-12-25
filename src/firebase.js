// Local stand-in for the former Firebase module. The app used to share a
// Firebase project for auth, Firestore, Storage and GA4 analytics; all of that
// now runs in the browser (see src/offline/), so nothing here touches the
// network. The export names are unchanged so existing imports keep working.

import { auth } from './offline/localAuth.js'
import { readJson, writeJson } from './offline/storage.js'

export { auth }

// Firestore and Storage are no longer used; kept as explicit nulls so any
// forgotten caller fails loudly instead of reaching for a cloud SDK.
export const db = null
export const storage = null

// Name of the former Firestore node. The local backend uses it as a namespace.
export const GTA6_NODE = 'gta6'

export function isAnalyticsExcluded() {
  return false
}

export function whenAuthReady() {
  return Promise.resolve()
}

// Usage counters kept on this device only — the replacement for GA4 events.
// The admin dashboard's traffic panel reads visits, not these; they exist so
// call sites can stay put and the counts are inspectable in devtools.
const EVENTS_KEY = 'analytics.v1'
const MAX_EVENT_NAMES = 200

export function track(eventName, _params) {
  if (!eventName) return
  try {
    const counts = readJson(EVENTS_KEY, {})
    if (!(eventName in counts) && Object.keys(counts).length >= MAX_EVENT_NAMES) return
    counts[eventName] = (counts[eventName] || 0) + 1
    writeJson(EVENTS_KEY, counts)
  } catch {
    /* analytics must never break the page */
  }
}

/** Local event counts, for debugging / the admin dashboard. */
export function localEventCounts() {
  return readJson(EVENTS_KEY, {})
}

const app = { name: 'local', offline: true }
export default app
