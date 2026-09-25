// Sample comments for previewing the comment UI with content in it.
//
// Active in two cases:
//
//   1. `npm run dev`
//   2. Any page opened with `?samples=1` — including on production.
//      The flag sticks to the tab (sessionStorage) so it survives clicking
//      through to a clip, and clears with `?samples=0` or a new tab.
//
// The second case is how you look at a populated thread on the live site,
// on your phone, on the real domain, without a local dev server. It is
// per-viewer: it lives in your tab, so an ordinary visitor on the same page
// at the same moment sees the real thread, which today is empty.
//
// That scoping is the point. A comment sits on a real person's clip and
// tells them a stranger reacted to their work. Shown to everyone, invented
// ones are fabricated engagement on a site whose popup tells creators that
// engagement converts to payouts and whose board ranks by it. Shown to the
// person who asked for a preview, they are a preview. Either way the thread
// carries a chip saying the comments are samples.

const FLAG_KEY = 'gtstar.sampleComments.v1'

/** Reads `?samples=1|0` and remembers it for the tab. */
function previewFlag() {
  if (typeof window === 'undefined') return false
  try {
    const param = new URLSearchParams(window.location.search).get('samples')
    if (param === '1') {
      sessionStorage.setItem(FLAG_KEY, '1')
      return true
    }
    if (param === '0') {
      sessionStorage.removeItem(FLAG_KEY)
      return false
    }
    return sessionStorage.getItem(FLAG_KEY) === '1'
  } catch {
    // Private mode: honour the parameter for this page at least.
    try {
      return new URLSearchParams(window.location.search).get('samples') === '1'
    } catch {
      return false
    }
  }
}

const enabled = () => Boolean(import.meta.env.DEV) || previewFlag()

/**
 * Sample thread for a clip, or [] when not previewing.
 *
 * Seeded off the clip id so a given clip always shows the same thread —
 * otherwise the list reshuffles on every render and is useless for judging
 * a layout.
 *
 * @param {string} gameplayId
 * @param {number} count how many to return
 */
export function sampleComments(gameplayId = '', count = 5) {
  if (!enabled()) return []

  const lines = [
    { username: 'kaz_rides', text: 'the way you clipped that corner, no notes', minutesAgo: 4 },
    { username: 'm1lo', text: 'ok but how many attempts did this take', minutesAgo: 19 },
    { username: 'sn3akyy', text: 'GG. that last 10 seconds is unreal', minutesAgo: 47 },
    { username: 'ravenbuilds', text: 'saving this one, need to try the same line', minutesAgo: 96 },
    { username: 'pip', text: 'W clip', minutesAgo: 140 },
    { username: 'dara_', text: 'chat said it was luck. it was not.', minutesAgo: 320 },
  ]

  let hash = 0
  for (const character of String(gameplayId)) hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  const offset = hash % lines.length
  const now = Date.now()

  return Array.from({ length: Math.min(count, lines.length) }, (_, i) => {
    const line = lines[(offset + i) % lines.length]
    return {
      id: `sample-${gameplayId}-${i}`,
      username: line.username,
      text: line.text,
      createdAt: now - line.minutesAgo * 60_000,
      // Read by the UI to badge the thread. Never written to the backend.
      isSample: true,
    }
  })
}

/** True when this viewer is in preview mode, for UI that needs to say so. */
export const sampleCommentsEnabled = enabled
