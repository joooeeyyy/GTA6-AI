// Site traffic. The pages report their own views to the backend, which rolls them
// into per-day counters (see Gta6VisitService); the admin dashboard reads that
// rollup. This is server-side counting, independent of the GA4 `track()` calls in
// firebase.js — it keeps working when an ad blocker eats the analytics script,
// which is exactly when you'd otherwise undercount.
import { API } from '../config/api'

// One view per page per tab. Without this, every remount (React strict mode in
// dev, a tab switch, a re-render) would inflate the count.
const SESSION_KEY = 'gta6.visit.reported.v1'

function alreadyReported(page) {
  try {
    const seen = JSON.parse(sessionStorage.getItem(SESSION_KEY)) || []
    if (seen.includes(page)) return true
    sessionStorage.setItem(SESSION_KEY, JSON.stringify([...seen, page]))
    return false
  } catch {
    // No sessionStorage (private mode) — report it and accept the double count.
    return false
  }
}

/**
 * Count a view of `page` ("home" | "play" | "clips" | "admin"). Fire-and-forget:
 * failures are swallowed, because analytics must never break the page it's
 * measuring.
 *
 * `key` separates what gets deduplicated from what gets reported, which matters
 * for clip pages: they all report as "play" so the rollup stays a handful of
 * buckets rather than one per clip, but each clip needs to count once. Keying
 * on the path gives both — three different clips are three views, and a
 * back-and-forth between two of them is still two.
 *
 * @param {string} page the bucket the backend rolls this into
 * @param {{ force?: boolean, key?: string }} [opts] force skips the
 *        once-per-session guard; key overrides what that guard remembers
 */
export function recordVisit(page, { force = false, key = page } = {}) {
  if (!force && alreadyReported(key)) return
  try {
    fetch(API.gta6.visits, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page }),
      // Let the request outlive the page if the visitor navigates away at once.
      keepalive: true,
    }).catch(() => {})
  } catch {
    /* ignore */
  }
}

/**
 * Daily traffic for the admin dashboard. Returns one row per day in the window,
 * oldest first, with zeroes filled in for quiet days.
 *
 * @param {{ days?: number, token?: string }} [opts]
 * @returns {Promise<{ totalPageviews: number, totalUniques: number,
 *                     pageTotals: Record<string, number>,
 *                     rows: Array<{ date: string, pageviews: number, uniques: number }> } | null>}
 *          null when unreachable or the token is refused.
 */
export async function fetchVisitStats({ days = 30, token } = {}) {
  try {
    const res = await fetch(`${API.gta6.visitsDaily}?days=${days}`, {
      headers: token ? { 'X-Gta6-Admin-Token': token } : undefined,
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    return {
      totalPageviews: data?.totalPageviews ?? 0,
      totalUniques: data?.totalUniques ?? 0,
      pageTotals: data?.pageTotals || {},
      rows: Array.isArray(data?.rows) ? data.rows : [],
    }
  } catch (err) {
    console.warn('[gta6] visit stats unavailable:', err.message)
    return null
  }
}
