// Sample comments for developing the comment UI.
//
// DEVELOPMENT ONLY, and not merely by a runtime check: the guard below is
// `import.meta.env.DEV`, which Vite statically replaces with `false` in a
// production build. That makes everything after it provably dead code, so
// the bundler drops the lines entirely — they are not downloadable from
// production, not just unrendered.
//
// An earlier version also honoured a VITE_SAMPLE_COMMENTS override. That is
// gone on purpose: an env var Vite cannot resolve at build time keeps the
// branch alive, and the invented comments shipped in the bundle. Working as
// intended at runtime, but still sitting in a file anyone could read.
//
// Why gate them at all: a comment sits on a real person's clip and tells
// them a stranger reacted to their work. Inventing those in production is
// fabricated engagement, on a site whose rewards popup tells creators
// engagement converts to payouts and whose board ranks by it. In development
// they are exactly what you want — a populated thread to tune spacing,
// wrapping and overflow against, rather than designing against nothing.
//
// To see them: `npm run dev`.

/**
 * Sample thread for a clip, or [] in any production build.
 *
 * Seeded off the clip id so a given clip always shows the same thread —
 * otherwise the list reshuffles on every render and is useless for judging
 * a layout.
 *
 * @param {string} gameplayId
 * @param {number} count how many to return
 */
export function sampleComments(gameplayId = '', count = 4) {
  // Statically false in production → everything below is dropped at build.
  if (!import.meta.env.DEV) return []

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
