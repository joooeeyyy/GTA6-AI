// The data layer GTstar's ported components call, backed by this app's clips
// API instead of GTstar's undeployed `/v1/gameplays`.
//
// GTstar's own service did one HTTP call per sort because its backend ranked
// server-side. Clips only ever come back newest-first, so ranking happens here
// instead: fetch a generous window once, then sort and filter in memory. That
// is fine at the current feed size and keeps the components unchanged — they
// still just await a page and render it.
import { fetchClips, likeClip, unlikeClip, viewClip, fetchComments, addComment } from '../../api/clips.js'
import { clipToGameplay } from '../data/clipsAdapter.js'

// One window covers every sort. Large enough that "all time" is meaningfully
// ranked, small enough to stay a single request.
const WINDOW = 60
const WEEK_MS = 7 * 24 * 60 * 60 * 1000

let cache = null
let cachedAt = 0
const CACHE_MS = 30_000

async function allGameplays({ force = false } = {}) {
  const fresh = cache && Date.now() - cachedAt < CACHE_MS
  if (fresh && !force) return cache
  const { videos } = await fetchClips({ limit: WINDOW })
  cache = videos.map(clipToGameplay)
  cachedAt = Date.now()
  return cache
}

/** Invalidate after a write, so a new clip shows up without a reload. */
export function invalidateGameplays() {
  cache = null
}

function sortGameplays(gameplays, sort) {
  if (sort === 'live') return gameplays.filter((g) => g.isLive)
  if (sort === 'recent') return [...gameplays].sort((a, b) => b.postedAt - a.postedAt)
  const pool =
    sort === 'this-week'
      ? gameplays.filter((g) => g.postedAt >= Date.now() - WEEK_MS)
      : gameplays
  // Upvotes rank the board; recency breaks ties so a fresh clip is not buried
  // behind an equally-unvoted older one.
  return [...pool].sort((a, b) => b.upvoteCount - a.upvoteCount || b.postedAt - a.postedAt)
}

export const GameplayService = {
  /** A ranked, filtered, cursor-paginated slice — the shape GameplayFeed expects. */
  async fetchPage(sort = 'all-time', after, limit = 20, gameCategory, contentCategory) {
    let list = sortGameplays(await allGameplays(), sort)
    if (gameCategory) list = list.filter((g) => g.gameCategory === gameCategory)
    if (contentCategory) list = list.filter((g) => g.contentCategory === contentCategory)

    const start = after ? list.findIndex((g) => g.id === after) + 1 : 0
    const slice = list.slice(start, start + limit)
    const hasMore = start + limit < list.length
    const last = slice[slice.length - 1]
    return { gameplays: slice, nextCursor: hasMore && last ? last.id : null }
  },

  /** A whole ranked list with positions applied — used by the side rails. */
  async fetch(sort = 'all-time', gameCategory, contentCategory) {
    const page = await this.fetchPage(sort, undefined, WINDOW, gameCategory, contentCategory)
    return page.gameplays.map((gameplay, index) => ({ ...gameplay, position: index + 1 }))
  },

  async fetchOne(id) {
    return (await allGameplays()).find((g) => g.id === id) ?? null
  },

  /** Rank of one gameplay in each board, or null when it is not on that board. */
  async fetchRanks(id) {
    const all = await allGameplays()
    const allTime = sortGameplays(all, 'all-time').findIndex((g) => g.id === id)
    const thisWeek = sortGameplays(all, 'this-week').findIndex((g) => g.id === id)
    return { allTime: allTime < 0 ? null : allTime + 1, thisWeek: thisWeek < 0 ? null : thisWeek + 1 }
  },
}

// GTstar gates upvotes behind a server-timed three-second watch. This app's
// clips API has no such endpoint and no per-user vote record, so the ported
// upvote maps straight onto like/unlike and the watch gate resolves locally.
// Flagged rather than hidden: it is a real behavioural difference from GTstar.
export const GameplayApiService = {
  upvote: (id) => likeClip(id),
  removeUpvote: (id) => unlikeClip(id),
  trackView: (id) => viewClip(id),
  // clips.js fetchComments resolves to a plain array, not { comments }.
  // Normalised here so a caller cannot get it wrong — reading .comments off
  // an array yields undefined, which silently rendered every thread as empty.
  fetchComments: async (id) => {
    const result = await fetchComments(id)
    if (Array.isArray(result)) return result
    return Array.isArray(result?.comments) ? result.comments : []
  },
  createComment: (id, payload) => addComment(id, payload),
}
