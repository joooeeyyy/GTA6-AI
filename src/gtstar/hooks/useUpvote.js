// Upvoting, shared by the feed card and the clip page.
//
// Extracted because sharing a clip for upvotes only works if the page the
// link lands on can actually take one. The clip page previously rendered the
// count as plain text, so a visitor arriving from a shared link had nothing
// to press — the share button would have driven traffic to a dead end.
//
// The liked set lives in the same localStorage key the map's clips rail uses
// (gta6clips.liked.v1), so a clip upvoted anywhere reads as upvoted
// everywhere. That is a local record, not an authority: the clips API has no
// per-user vote, so clearing storage lets someone vote again. Noted rather
// than hidden — it is the same limitation the rail has always had.
import { useCallback, useState } from 'react'
import { GameplayApiService } from '../services/gameplayApi.js'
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
  const [upvoted, setUpvoted] = useState(() => loadLiked().has(gameplayId))
  const [count, setCount] = useState(initialCount)
  const [animating, setAnimating] = useState(false)

  const toggle = useCallback(async () => {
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
    } catch {
      // Put it back: a vote that silently failed is worse than one that
      // visibly bounced.
      const reverted = loadLiked()
      if (already) reverted.add(gameplayId)
      else reverted.delete(gameplayId)
      persistLiked(reverted)
      setUpvoted(already)
      setCount((value) => Math.max(0, value + (already ? 1 : -1)))
    }
  }, [gameplayId])

  return { upvoted, count, animating, toggle }
}
