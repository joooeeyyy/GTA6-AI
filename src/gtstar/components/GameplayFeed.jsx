// GTstar's feed, ported from outlaunch/web/app/components/gameplay-feed.tsx.
//
// The layout, chips, ranking markers, infinite scroll and card design are the
// original's. What changed is everything that touched GTstar's backend:
//
//  - Upvotes call this app's like/unlike clip endpoints. GTstar had a
//    per-user upvote record and a server-timed three-second watch gate before
//    a vote counted; the clips API has neither, so "have I upvoted this" is
//    read from the same localStorage key the map's clips rail uses
//    (gta6clips.liked.v1) and the two stay in sync.
//  - Per-card counts come from the gameplay itself. GTstar re-fetched
//    /counts per card on mount; clips already carry views, likes and comment
//    counts in the list payload, so that request would be pure overhead.
//  - The "Latest activity" panel only renders when there is activity to show.
//    This app has no activity feed, so it stays hidden rather than rendering
//    an empty titled box.
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, CalendarDays, Gamepad2, MessageCircle, Play, Search, Sparkles, Triangle, Trophy } from 'lucide-react'
import SelectDropdown from './SelectDropdown.jsx'
import { GameplayService, GameplayApiService } from '../services/gameplayApi.js'
import { gameCategories, gameplayCategories, categoryLabel } from '../domain/gameplay.js'
import { formatCompactNumber, formatNumber, relativeTime } from '../utils/format.js'
import { track } from '../../firebase.js'
import { SPONSOR_NOTE } from '../config.js'
import { useUpvote } from '../hooks/useUpvote.js'
import { thumbnailFor } from '../data/clipsAdapter.js'
import { OFFLINE_MODE } from '../../config/offline.js'
import ShareButton from './ShareButton.jsx'

// Positions that earn a "TOP n" divider in the list. From the original.
const rankingMilestones = new Set([10, 20, 50, 100])

function Card({ gameplay, position, onOpen, onComments, side }) {
  // Same hook the clip page uses, so a vote behaves identically on both.
  const { upvoted, count: upvoteCount, animating: upvoteAnimation, toggle: upvote } =
    useUpvote(gameplay.id, gameplay.upvoteCount)
  const [thumbnailFailed, setThumbnailFailed] = useState(false)
  // Three tiers, because no single one covers the board.
  //
  // thumbnailFor handles what a URL can tell us on its own: a stored poster
  // (our uploads carry one) or YouTube's predictable still path. It returns
  // null for TikTok and for Twitch VODs, whose stills sit behind signed CDN
  // URLs or only on their own watch page — and those cards were rendering as
  // a black tile, which is what this fixes.
  //
  // api/clip-thumb.js finishes the job server-side, where an oEmbed call and
  // a page read are possible. It 404s when there is genuinely nothing, which
  // fires onError and leaves the play badge on its tile: the designed empty
  // state rather than an accident.
  const still =
    thumbnailFor(gameplay) ||
    (OFFLINE_MODE ? null : `/api/clip-thumb?id=${encodeURIComponent(gameplay.id)}`)
  // Latest comment, surfaced on the card itself. A count tells you a thread
  // exists; the actual line is what makes someone open it.
  const [latest, setLatest] = useState(null)
  const [bubbleOn, setBubbleOn] = useState(false)

  useEffect(() => {
    if (side || !gameplay.commentsCount) return undefined
    let active = true
    GameplayApiService.fetchComments(gameplay.id)
      .then((result) => {
        const all = result ?? []
        if (!active || !all.length) return
        // Newest last from the API, so take the tail.
        const newest = [...all].sort((a, b) => Number(a.createdAt) - Number(b.createdAt)).at(-1)
        setLatest(newest)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [gameplay.id, gameplay.commentsCount, side])

  // In, hold, out, pause, repeat. Staggered off the id so a column of cards
  // does not pulse in unison, which would read as a glitch rather than life.
  useEffect(() => {
    if (!latest) return undefined
    const stagger = (gameplay.id.charCodeAt(0) % 5) * 700
    let cancelled = false
    const timers = []
    const loop = () => {
      if (cancelled) return
      setBubbleOn(true)
      timers.push(window.setTimeout(() => setBubbleOn(false), 4200))
      timers.push(window.setTimeout(loop, 7600))
    }
    timers.push(window.setTimeout(loop, 900 + stagger))
    return () => {
      cancelled = true
      timers.forEach(window.clearTimeout)
    }
  }, [latest, gameplay.id])

  const openGameplay = () => {
    track('gtstar_gameplay_opened', { id: gameplay.id })
    onOpen?.(gameplay)
  }

  const featured = !side && position !== undefined && position <= 3

  return (
    <article
      className={`gameplay-card ${featured ? `featured-gameplay featured-${position}` : ''}`}
      role={onOpen ? 'button' : undefined}
      tabIndex={onOpen ? 0 : undefined}
      onClick={openGameplay}
      onKeyDown={(event) => {
        if (onOpen && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          openGameplay()
        }
      }}
    >
      {!side && (
        <div className={`gameplay-position ${featured ? `gameplay-position-${position}` : ''}`}>
          {position ? `#${position}` : ''}
        </div>
      )}

      <Link
        className={`gameplay-thumb ${gameplay.platform === 'tiktok' ? 'gameplay-thumb-portrait' : 'gameplay-thumb-landscape'}`}
        to={`/play/${encodeURIComponent(gameplay.id)}`}
        onClick={(event) => event.stopPropagation()}
        aria-label={`Play ${gameplay.title}`}
      >
        {still && !thumbnailFailed && (
          <img src={still} alt="" loading="lazy" onError={() => setThumbnailFailed(true)} />
        )}
        {/* Over the still, not instead of it. A frame on its own reads as a
            picture; the badge is what says there is something to watch. It
            also stays put when the derived still 404s, which is the one case
            the old fallback covered and the only affordance left. */}
        <span className="gts-thumb-play" aria-hidden="true">
          <Play />
        </span>
      </Link>

      {latest && (
        <span
          className={`gts-card-bubble ${bubbleOn ? 'is-on' : ''}`}
          aria-hidden="true"
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            onComments?.(gameplay)
          }}
        >
          <i>{latest.username || 'anonymous'}</i>
          {latest.text}
        </span>
      )}

      <div className="gameplay-copy">
        <div className="gameplay-card-title">
          <strong>{gameplay.title}</strong>
        </div>
        <p>
          {gameplay.description ||
            `${categoryLabel(gameplay.gameCategory)} · ${categoryLabel(gameplay.contentCategory)}`}
        </p>
        {side === 'recent' ? (
          <small className="side-card-meta">
            <span>{formatNumber(gameplay.views)} views</span>
            <i>·</i>
            <span>{relativeTime(gameplay.createdAt)}</span>
          </small>
        ) : side === 'live' ? (
          <small className="side-card-meta">
            <span>{relativeTime(gameplay.createdAt)}</span>
          </small>
        ) : (
          <small className="gameplay-card-meta">
            <Gamepad2 aria-hidden="true" />
            <span>{gameplay.creator.displayName}</span>
            <i>·</i>
            <span>{relativeTime(gameplay.postedAt)}</span>
            <i>·</i>
            <span>{formatNumber(gameplay.views)} views</span>
          </small>
        )}
      </div>

      <div className="gameplay-stats">
        {side ? (
          <button
            className={`side-action button-3d button-3d-small ${side === 'live' ? 'side-action-live' : ''}`}
            type="button"
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              onOpen?.(gameplay)
            }}
          >
            {side === 'live' ? 'Watch' : 'View'}
          </button>
        ) : (
          <div className="gameplay-card-actions">
            <button
              className="upvote-button comment-count-button"
              type="button"
              aria-label={`${formatCompactNumber(gameplay.commentsCount)} comments`}
              title="View comments"
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
                onComments?.(gameplay)
              }}
            >
              <MessageCircle aria-hidden="true" />
              <span>{formatCompactNumber(gameplay.commentsCount)}</span>
            </button>
            <button
              className={`upvote-button ${upvoted ? 'upvoted' : ''} ${upvoteAnimation ? 'upvote-animated' : ''}`}
              type="button"
              aria-label={`${formatCompactNumber(upvoteCount)} upvotes`}
              aria-pressed={upvoted}
              title={upvoted ? 'Remove upvote' : 'Upvote gameplay'}
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
                void upvote()
              }}
            >
              <Triangle aria-hidden="true" fill={upvoted ? 'currentColor' : 'none'} />
              <span>{formatCompactNumber(upvoteCount)}</span>
            </button>
            <ShareButton gameplay={gameplay} variant="card" />
          </div>
        )}
      </div>
    </article>
  )
}

export function GameplayFeed({
  initial,
  nextCursor: initialCursor = null,
  sort = 'all-time',
  gameCategory: initialGameCategory = '',
  contentCategory: initialContentCategory = '',
  latestActivity = [],
  onFiltersChange,
  onOpen,
  onComments,
  mobileLive,
  // Where "View full board" goes. Null hides it — on the board page itself
  // the button would point at the page you are already reading.
  fullBoardPath = null,
}) {
  const [gameCategory, setGameCategory] = useState(initialGameCategory)
  const [contentCategory, setContentCategory] = useState(initialContentCategory)
  const [search, setSearch] = useState('')
  const [items, setItems] = useState(initial)
  const [nextCursor, setNextCursor] = useState(initialCursor)
  const [loadingMore, setLoadingMore] = useState(false)
  const loadingMoreRef = useRef(false)
  const [loadMoreError, setLoadMoreError] = useState('')
  const paginationSentinel = useRef(null)

  useEffect(() => {
    setGameCategory(initialGameCategory)
    setContentCategory(initialContentCategory)
  }, [initialGameCategory, initialContentCategory])

  useEffect(() => {
    setItems(initial)
    setNextCursor(initialCursor)
    setLoadMoreError('')
  }, [initial, initialCursor])

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMoreRef.current) return
    loadingMoreRef.current = true
    setLoadingMore(true)
    setLoadMoreError('')
    try {
      const page = await GameplayService.fetchPage(
        sort,
        nextCursor,
        20,
        gameCategory || undefined,
        contentCategory || undefined,
      )
      setItems((current) => [
        ...current,
        ...page.gameplays.map((gameplay, index) => ({ ...gameplay, position: current.length + index + 1 })),
      ])
      setNextCursor(page.nextCursor)
    } catch {
      setLoadMoreError('Could not load more gameplays. Try again.')
    } finally {
      loadingMoreRef.current = false
      setLoadingMore(false)
    }
  }, [nextCursor, sort, gameCategory, contentCategory])

  // Load the next page well before the reader reaches the end, so scrolling
  // never visibly stalls. 700px of lead time, as in the original.
  useEffect(() => {
    const sentinel = paginationSentinel.current
    if (!sentinel || !nextCursor || loadMoreError) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore()
      },
      { rootMargin: '700px 0px' },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [nextCursor, loadingMore, loadMoreError, loadMore])

  const normalizedSearch = search.trim().toLowerCase()
  const visibleItems = normalizedSearch
    ? items.filter((gameplay) =>
        `${gameplay.title} ${gameplay.creator.displayName} ${gameplay.creator.username}`
          .toLowerCase()
          .includes(normalizedSearch),
      )
    : items

  const updateGameCategory = (value) => {
    setGameCategory(value)
    onFiltersChange?.(value, contentCategory)
  }
  const updateContentCategory = (value) => {
    setContentCategory(value)
    onFiltersChange?.(gameCategory, value)
  }

  return (
    <section className="gameplay-feed">
      <div className="feed-filters">
        <label className="search-field">
          <Search aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search gameplays or creators"
          />
        </label>
        <SelectDropdown
          value={gameCategory}
          onChange={updateGameCategory}
          aria-label="Filter by game"
          options={[
            { value: '', label: 'All games' },
            ...gameCategories.map((value) => ({ value, label: categoryLabel(value) })),
          ]}
        />
      </div>

      <div className="content-chips-wrap">
        <div className="content-chips" aria-label="Gameplay types">
          <button
            className={`button-3d button-3d-small ${!contentCategory ? 'active' : ''}`}
            type="button"
            aria-pressed={!contentCategory}
            onClick={() => updateContentCategory('')}
          >
            All types
          </button>
          {gameplayCategories.map((value) => (
            <button
              className={`button-3d button-3d-small ${contentCategory === value ? 'active' : ''}`}
              type="button"
              aria-pressed={contentCategory === value}
              key={value}
              onClick={() => updateContentCategory(value)}
            >
              {categoryLabel(value)}
            </button>
          ))}
        </div>
      </div>

      <div className="gts-ranks gts-board-panel">
        <header className="gts-ranks-head">
          <h2>
            {sort === 'this-week' ? <CalendarDays aria-hidden="true" /> : <Trophy aria-hidden="true" />}
            {sort === 'this-week' ? 'This week' : 'All time'} · ranked by upvotes
          </h2>
          <span className="gts-board-meta">
            {visibleItems.length > 0 && (
              <span className="gts-board-count">
                {visibleItems.length} clip{visibleItems.length === 1 ? '' : 's'}
              </span>
            )}
            {fullBoardPath && (
              <Link
                className="gts-board-full"
                to={fullBoardPath}
                onClick={() => track('gtstar_full_board_click', { sort })}
              >
                View full board
                <ArrowRight aria-hidden="true" />
              </Link>
            )}
          </span>
        </header>

        <p className="gts-ranks-note">
          <Sparkles aria-hidden="true" />
          {SPONSOR_NOTE}
        </p>

        <div className="gameplay-list">
        {visibleItems.map((gameplay, index) => {
          const rank = gameplay.position ?? index + 1
          // The original drops the live rail and activity panel in after the
          // third card, or at the end when the feed is shorter than that.
          const afterTopThree = index === 2
          const shortFeedTail = visibleItems.length < 3 && index === visibleItems.length - 1
          return (
            <Fragment key={gameplay.id}>
              <Card gameplay={gameplay} position={gameplay.position} onOpen={onOpen} onComments={onComments} />
              {rankingMilestones.has(rank) && (
                <div className="ranking-threshold-marker" aria-label={`Top ${rank}`}>
                  <span>TOP {rank}</span>
                </div>
              )}
              {(afterTopThree || shortFeedTail) && (
                <>
                  {latestActivity.length > 0 && (
                    <div className="latest-activity-panel">
                      <h3>
                        <span />
                        Latest activity
                      </h3>
                      <div className="activity-items">
                        {latestActivity.map((activity) => (
                          <div className="activity-item" key={activity.id}>
                            <div>
                              <strong>{activity.actorName}</strong>
                              <small>{activity.summary}</small>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {afterTopThree && mobileLive && <div className="mobile-live-streams">{mobileLive}</div>}
                </>
              )}
            </Fragment>
          )
        })}
          {visibleItems.length === 0 && <p className="empty-state">No matching gameplays yet.</p>}
        </div>
      </div>

      {nextCursor && (
        <div className="feed-pagination-sentinel" ref={paginationSentinel} aria-live="polite">
          {loadingMore && <span>Loading gameplays…</span>}
          {loadMoreError && (
            <div role="alert">
              <span>{loadMoreError} </span>
              <button type="button" onClick={() => setLoadMoreError('')}>
                Retry
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

export function SideList({ title, items, sort, onOpen }) {
  const query = new URLSearchParams()
  if (items[0]?.creator.username) query.set('creator', items[0].creator.username)
  if (sort === 'live') query.set('live', 'true')
  if (!items.length) return null
  return (
    <aside className={`side-list side-list-${sort}`}>
      <div className="side-list-heading">
        <h3>{title}</h3>
        <Link to={`/?${query.toString()}`}>See more →</Link>
      </div>
      {items.slice(0, 5).map((gameplay) => (
        <Card key={gameplay.id} gameplay={gameplay} onOpen={onOpen} side={sort} />
      ))}
    </aside>
  )
}
