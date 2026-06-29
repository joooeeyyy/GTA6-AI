import { initializeApp } from 'firebase/app'
import { getAuth, onAuthStateChanged } from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'
import { getStorage } from 'firebase/storage'
import { getAnalytics, isSupported as analyticsSupported, logEvent } from 'firebase/analytics'

// Shared Firebase project with MatrendAiMain: matrend-c45ab.
// The gta6 app reuses the same auth users, Firestore, and storage — all
// gta6-specific data lives under a single dedicated node (see GTA6_NODE).
const firebaseConfig = {
  apiKey: 'AIzaSyCzjxqO8IZSPseNk-zFuwj5zZeATxbZBhw',
  authDomain: 'matrend-c45ab.firebaseapp.com',
  projectId: 'matrend-c45ab',
  storageBucket: 'matrend-c45ab.firebasestorage.app',
  messagingSenderId: '1075030506435',
  appId: '1:1075030506435:web:7f0d37515ab7b5709c5b76',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || 'G-MQCG3JVRG3',
}

const app = initializeApp(firebaseConfig)
export const auth = getAuth(app)
export const db = getFirestore(app)
export const storage = getStorage(app)

// Top-level Firestore node that holds everything for the gta6 map: the shared
// map data and per-user progress. The MatrendBackEnd reads/writes this node
// when it serves the /api/v1/gta6/* endpoints (see src/config/api.js):
//
//   gta6 (collection)
//     ├─ map (doc) ............... shared map data { mapImage, mapWidth, mapHeight, layers }
//     └─ progress (subcollection)
//          └─ {userId} (doc) ..... { found: { [itemId]: true }, updatedAt }
//
// userId follows the MatrendAiMain convention: the part of the email before "@".
export const GTA6_NODE = 'gta6'

// ---------------------------------------------------------------------------
// Internal-traffic exclusion — don't pollute analytics with the owner's usage.
// Ported verbatim from MatrendAiMain so both apps treat the same accounts as
// internal. Matched by email or by username (email prefix).
// ---------------------------------------------------------------------------
const EXCLUDED_EMAILS = ['jetim186@gmail.com']
const EXCLUDED_USERNAMES = ['jetim186']

let analyticsExcluded = false
let authResolved = false
let resolveAuthReady
const authReady = new Promise((res) => { resolveAuthReady = res })

function computeExcluded(firebaseUser) {
  const email = (firebaseUser?.email || '').toLowerCase()
  if (!email) return false
  const username = email.split('@')[0]
  return EXCLUDED_EMAILS.includes(email) || EXCLUDED_USERNAMES.includes(username)
}

if (typeof window !== 'undefined') {
  onAuthStateChanged(auth, (firebaseUser) => {
    analyticsExcluded = computeExcluded(firebaseUser)
    if (!authResolved) {
      authResolved = true
      resolveAuthReady()
    }
  })
}

/** True once we know the current user is excluded from analytics. */
export function isAnalyticsExcluded() {
  return analyticsExcluded
}

/** Resolves after the first Firebase auth state is known (identity settled). */
export function whenAuthReady() {
  return authReady
}

let analyticsInstance = null
const pendingEvents = []

function flushPending() {
  while (pendingEvents.length) {
    const { name, params } = pendingEvents.shift()
    try { logEvent(analyticsInstance, name, params) } catch (_) { /* no-op */ }
  }
}

if (typeof window !== 'undefined') {
  analyticsSupported()
    .then((supported) => {
      if (!supported) return
      analyticsInstance = getAnalytics(app)
      flushPending()
    })
    .catch(() => {})
}

// Fire a Firebase Analytics (GA4) event. Safe to call before Analytics has
// finished initializing: events are queued and flushed once it's ready. Held
// until the user's identity is known, then dropped for excluded (internal) users.
export function track(eventName, params) {
  const payload = params || {}
  const send = () => {
    if (analyticsExcluded) return
    try {
      if (analyticsInstance) {
        logEvent(analyticsInstance, eventName, payload)
      } else if (typeof window !== 'undefined') {
        pendingEvents.push({ name: eventName, params: payload })
      }
    } catch (_) { /* no-op */ }
  }

  if (!authResolved && typeof window !== 'undefined') {
    authReady.then(send)
  } else {
    send()
  }
}

export default app
