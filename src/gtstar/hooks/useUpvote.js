// Upvoting, shared by the feed card and the clip page.
//
// Extracted because sharing a clip for upvotes only works if the page the
// link lands on can actually take one. The clip page previously rendered the
// count as plain text, so a visitor arriving from a shared link had nothing
// to press — the share button would have driven traffic to a dead end.
//
// Upvoting requires a signed-in account, enforced on the server, and the
// server records one vote document per account per clip — so voting twice is
// a no-op there rather than two increments.
//
// The localStorage set (gta6clips.liked.v1, shared with the map's clips rail)
// is therefore only a display cache: it keeps the button in the right state
// without a round trip, and a clip upvoted anywhere reads as upvoted
// everywhere. Clearing it no longer lets anyone vote again; the server
// already holds the vote. GET /videos/{id}/like returns the truth for a
// device that has no cache.
import { useCallback, useState } from 'react'
import { GameplayApiService } from '../services/gameplayApi.js'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { track } from '../../firebase.js'

const LIKED_KEY = 'gta6clips.liked.v1'

export function loadLiked() {
  try {
    return new Set(JSON.parse(localStorage.getItem(LIKED_KEY)) || [])
  } catch {
    return new Set()
  }
}

function persistLiked(set) {
  try {
    localStorage.setItem(LIKED_KEY, JSON.stringify([...set]))
  } catch {
    /* Private mode — the vote still lands on the server, it just won't persist. */
  }
}

/**
 * @param {string} gameplayId
 * @param {number} initialCount
 * @returns {{upvoted:boolean, count:number, animating:boolean, toggle:() => Promise<void>}}
 */
export function useUpvote(gameplayId, initialCount = 0) {
  const { user } = useAuth()
  const [upvoted, setUpvoted] = useState(() => loadLiked().has(gameplayId))
  const [count, setCount] = useState(initialCount)
  const [animating, setAnimating] = useState(false)

  const toggle = useCallback(async () => {
    // Upvoting requires an account, enforced on the server. Checking here too
    // means a signed-out reader gets the sign-up sheet instead of an
    // optimistic count that snaps back a moment later.
    if (!user) {
      track('gtstar_upvote_blocked_signed_out', { id: gameplayId })
      window.dispatchEvent(
        new CustomEvent('gtstar:open-account', { detail: { reason: 'upvote' } }),
      )
      return
    }

    const liked = loadLiked()
    const already = liked.has(gameplayId)

    // Optimistic: the button is the whole interaction, so it responds now and
    // reconciles after.
    if (already) liked.delete(gameplayId)
    else liked.add(gameplayId)
    persistLiked(liked)
    setUpvoted(!already)
    setCount((value) => Math.max(0, value + (already ? -1 : 1)))
    if (!already) {
      setAnimating(true)
      window.setTimeout(() => setAnimating(false), 700)
    }

    try {
      await (already
        ? GameplayApiService.removeUpvote(gameplayId)
        : GameplayApiService.upvote(gameplayId))
      track(already ? 'gtstar_gameplay_unupvoted' : 'gtstar_gameplay_upvoted', { id: gameplayId })
    } catch (error) {
      // An expired session mid-session: ask them to sign in again rather than
      // leaving a vote that looks cast but never landed.
      if (error?.code === 'sign_in_required') {
        window.dispatchEvent(
          new CustomEvent('gtstar:open-account', { detail: { reason: 'upvote', mode: 'login' } }),
        )
      }
      // Put it back: a vote that silently failed is worse than one that
      // visibly bounced.
      const reverted = loadLiked()
      if (already) reverted.add(gameplayId)
      else reverted.delete(gameplayId)
      persistLiked(reverted)
      setUpvoted(already)
      setCount((value) => Math.max(0, value + (already ? 1 : -1)))
    }
  }, [gameplayId, user])

  return { upvoted, count, animating, toggle }
}
