// Single-gameplay viewer, ported from
// outlaunch/web/app/routes/play.$slug.tsx + components/gameplay-viewer.tsx.
//
// The original's swipe-between-gameplays deck and creator-subscribe controls
// are not ported: both lean on GTstar's creator model, which this app does
// not have. What is here is the part that matters — the player, the meta, the
// rank on both boards, and the comment thread — wired to this app's clips
// endpoints.
//
// The comment thread uses the port's own comment styling
// (.gameplay-comment-*), which ships 21 purpose-built classes. An earlier
// version of this file rendered comments as .activity-item — the activity
// feed's style — so all of that design sat unused and the thread looked like
// a flat grey list.
import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Gamepad2, MessageCircle, Send, Triangle } from 'lucide-react'
import GameplayVideo from '../components/GameplayVideo.jsx'
import { GameplayService, GameplayApiService } from '../services/gameplayApi.js'
import { formatCompactNumber, formatNumber, relativeTime } from '../utils/format.js'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { sampleComments } from '../data/sampleComments.js'
import { useUpvote } from '../hooks/useUpvote.js'
import ShareButton from '../components/ShareButton.jsx'
import { isShareArrival } from '../utils/shareArrival.js'
import SharePromo from '../components/SharePromo.jsx'
import RankingsTable from '../components/RankingsTable.jsx'
import DiscordPanel from '../components/DiscordPanel.jsx'
import { FaDiscord } from 'react-icons/fa6'
import { discordVerifyUrl, fetchDiscordStatus, recordDiscordClick } from '../../api/discord.js'
import { DISCORD_INVITE } from '../../config/community.js'
import { track } from '../../firebase.js'

/** Stable colour per commenter, so an avatar does not change between renders. */
function avatarColor(value) {
  let hash = 0
  for (const character of String(value)) hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  return `hsl(${hash % 360} 62% 52%)`
}

export default function Play() {
  const { slug } = useParams()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { user, userId } = useAuth()
  const [gameplay, setGameplay] = useState(null)
  const [ranks, setRanks] = useState(null)
  const [comments, setComments] = useState([])
  const [commentText, setCommentText] = useState('')
  const [posting, setPosting] = useState(false)
  const [notFound, setNotFound] = useState(false)
  // Which refusal, if any, the comment box is currently explaining. Cleared
  // as soon as they edit the text, so a stale gate never sits under a fresh
  // attempt.
  const [commentBlock, setCommentBlock] = useState(null)
  // The gate state and this user's standing, so the box can say what is
  // required up front rather than refusing a comment after it is written.
  const [gate, setGate] = useState({ enabled: false, joined: false })

  // True only when the thread is sample data, so the UI can say so plainly.
  const showingSamples = comments.some((comment) => comment.isSample)

  // A shared link lands here, so this page has to be able to take the vote it
  // was shared to collect. Same hook the feed card uses.
  const { upvoted, count: upvoteCount, animating, toggle: toggleUpvote } =
    useUpvote(slug, gameplay?.upvoteCount ?? 0)

  // Decided once on mount. Re-evaluating would flip to false the moment the
  // router touches the query, hiding the prompt mid-appearance.
  const [fromShare] = useState(() => isShareArrival(searchParams))

  useEffect(() => {
    let active = true
    setNotFound(false)
    GameplayService.fetchOne(slug).then((found) => {
      if (!active) return
      if (!found) {
        setNotFound(true)
        return
      }
      setGameplay(found)
      // A view is only worth recording once the clip actually resolved.
      void GameplayApiService.trackView(found.id).catch(() => undefined)
      track('gtstar_gameplay_viewed', { id: found.id })
    })
    GameplayService.fetchRanks(slug).then((value) => active && setRanks(value))
    GameplayApiService.fetchComments(slug)
      .then((result) => {
        if (!active) return
        const real = result ?? []
        // Samples fill an empty thread so the layout can be judged with
        // content in it. They never replace real comments, and they only
        // appear in dev or for a viewer who opened ?samples=1 — see
        // data/sampleComments.js.
        setComments(real.length ? real : sampleComments(slug))
      })
      .catch(() => active && setComments(sampleComments(slug)))
    return () => {
      active = false
    }
  }, [slug])

  useEffect(() => {
    let active = true
    fetchDiscordStatus(userId || 'anonymous').then((status) => {
      if (active) setGate({ enabled: Boolean(status?.commentGateEnabled), joined: Boolean(status?.joined) })
    })
    return () => {
      active = false
    }
  }, [userId])

  // Deep link from the feed's comment button.
  useEffect(() => {
    if (searchParams.get('comments') !== '1') return
    document.getElementById('gameplay-comments')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [searchParams, comments.length])

  async function submitComment(event) {
    event.preventDefault()
    const text = commentText.trim()
    if (!text) return

    // Show it straight away. A comment box that sits still for a round trip
    // feels broken, and this is the one interaction where hesitation reads as
    // "it did not send". Samples drop out the moment a real one arrives.
    const optimistic = {
      id: `pending-${Date.now()}`,
      username: userId || 'anonymous',
      text,
      createdAt: Date.now(),
      pending: true,
    }
    setComments((current) => [...current.filter((c) => !c.isSample), optimistic])
    setCommentText('')
    setPosting(true)

    try {
      await GameplayApiService.createComment(slug, {
        text,
        userId: userId || 'anonymous',
        username: userId || 'anonymous',
        userProfileImageUrl: '',
      })
      const refreshed = await GameplayApiService.fetchComments(slug)
      setComments(refreshed?.length ? refreshed : [optimistic])
      track('gtstar_comment_created', { id: slug })
    } catch (error) {
      // Roll the optimistic row back and hand the text back to the reader.
      setComments((current) => current.filter((c) => c.id !== optimistic.id))
      setCommentText(text)

      // Two refusals are not errors, they are the next step. Saying "could
      // not post" to someone who simply has not joined yet wastes the moment
      // they were most willing to.
      if (error?.code === 'discord_membership_required') {
        setCommentBlock('discord')
        track('gtstar_comment_discord_gate', { id: slug })
      } else if (error?.code === 'sign_in_required') {
        setCommentBlock('signin')
        window.dispatchEvent(
          new CustomEvent('gtstar:open-account', { detail: { reason: 'comment' } }),
        )
      } else {
        setCommentBlock('error')
      }
    } finally {
      setPosting(false)
    }
  }

  if (notFound) {
    return (
      <main className="page-width gts-play">
        <p className="empty-state">That gameplay could not be found.</p>
        <button className="button-3d" type="button" onClick={() => navigate('/')}>
          <ArrowLeft aria-hidden="true" /> Back to the board
        </button>
      </main>
    )
  }

  if (!gameplay) {
    return (
      <main className="page-width gts-play">
        <p className="empty-state">Loading gameplay…</p>
      </main>
    )
  }

  return (
    <main className="page-width gts-play">
      <button className="gts-play-back button-3d button-3d-small" type="button" onClick={() => navigate('/')}>
        <ArrowLeft aria-hidden="true" /> Back to the board
      </button>

      <div className="gts-play-media">
        <GameplayVideo gameplay={gameplay} />
      </div>

      <header className="gts-play-header">
        <h1>{gameplay.title}</h1>
        <small className="gameplay-card-meta">
          <Gamepad2 aria-hidden="true" />
          <span>{gameplay.creator.displayName}</span>
          <i>·</i>
          <span>{relativeTime(gameplay.postedAt)}</span>
          <i>·</i>
          <span>{formatNumber(gameplay.views)} views</span>
        </small>
        {gameplay.description && <p>{gameplay.description}</p>}
      </header>

      {ranks && (ranks.allTime || ranks.thisWeek) && (
        <div className="creator-stats-card" aria-label="Board positions">
          <div className="creator-stat">
            <strong>{ranks.thisWeek ? `#${ranks.thisWeek}` : '—'}</strong>
            <span>This week</span>
          </div>
          <div className="creator-stat">
            <strong>{ranks.allTime ? `#${ranks.allTime}` : '—'}</strong>
            <span>All time</span>
          </div>
          <div className="creator-stat">
            <strong>{formatCompactNumber(gameplay.upvoteCount)}</strong>
            <span>Upvotes</span>
          </div>
        </div>
      )}

      {/* Inline, not a dialog. Emphasised for a share arrival, still present
          for a reader who clicked through — the board is useful context
          either way. */}
      <SharePromo
        gameplay={gameplay}
        upvoted={upvoted}
        count={upvoteCount}
        onUpvote={toggleUpvote}
        emphasised={fromShare}
      />

      <RankingsTable highlightId={gameplay.id} sort="this-week" limit={8} />

      {/* Directly above the thread: the comment gate lives in there, so the
          invitation belongs immediately before the thing it unlocks. */}
      <DiscordPanel placement="clip" compact />

      <section id="gameplay-comments" className="gameplay-comments">
        <div className="gameplay-comments-heading">
          <span>
            <MessageCircle aria-hidden="true" />
            {comments.length} {comments.length === 1 ? 'comment' : 'comments'}
          </span>
          {showingSamples && <span className="gts-sample-chip">Sample comments — preview</span>}
        </div>

        {/* Said before they type, not after. The gate is enforced server-side
            either way, but letting someone write a comment and then refusing
            it wastes the one moment they wanted to say something. Only shown
            when the gate is actually on and this person is not yet in, so it
            disappears the instant either changes. */}
        {gate.enabled && !gate.joined && commentBlock !== 'discord' && (
          <p className="gts-comment-gate-note">
            <FaDiscord aria-hidden="true" />
            Comments come from the community — join the Discord to post.
          </p>
        )}

        <form className="gameplay-comment-form" onSubmit={submitComment}>
          <input
            type="text"
            value={commentText}
            onChange={(event) => {
              setCommentText(event.target.value)
              if (commentBlock) setCommentBlock(null)
            }}
            placeholder={user ? 'Add a comment' : 'Add a comment as anonymous'}
            maxLength={500}
            aria-label="Add a comment"
          />
          <button type="submit" disabled={posting || !commentText.trim()}>
            <Send aria-hidden="true" />
            {posting ? 'Sending' : 'Send'}
          </button>
        </form>

        {/* The gate, shown only after someone has actually tried to comment.
            Putting it here rather than in place of the box is deliberate: the
            text they wrote is still in the field, so joining and coming back
            costs them nothing, and they have already demonstrated they want
            to say something — which is the moment the ask is easiest. */}
        {commentBlock === 'discord' && (
          <div className="gts-comment-gate" role="alert">
            <p>
              <FaDiscord aria-hidden="true" />
              <strong>Join the Discord to comment.</strong>
              <span>
                Comments come from the community, so we check you are in it. Your comment is still
                here — join, verify, and send it.
              </span>
            </p>
            <div className="gts-comment-gate-actions">
              {DISCORD_INVITE && (
                <a
                  className="button-3d gts-discord-cta"
                  href={DISCORD_INVITE}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => {
                    track('gtstar_discord_click', { placement: 'comment-gate' })
                    void recordDiscordClick(userId, 'comment-gate')
                  }}
                >
                  <FaDiscord aria-hidden="true" /> Join the Discord
                </a>
              )}
              {/* Joining and proving it are separate steps: Discord will not
                  tell us about a membership we were never authorised to see. */}
              <a
                className="button-3d button-3d-outline gts-comment-gate-verify"
                href={discordVerifyUrl(userId || 'anonymous')}
              >
                I have joined — verify me
              </a>
            </div>
          </div>
        )}

        {commentBlock === 'error' && (
          <p className="form-hint error-text" role="alert">
            That comment did not send. Try again in a moment.
          </p>
        )}

        {comments.length === 0 ? (
          // An invitation, not a dead end. The box above is the next step, so
          // the copy points at it rather than stating a fact.
          <p className="gameplay-comments-empty">Be the first to react to this clip.</p>
        ) : (
          <div className="gameplay-comment-list">
            {comments.map((comment) => {
              const name = comment.username || 'anonymous'
              return (
                <article
                  className={`gameplay-comment gts-comment ${comment.pending ? 'is-pending' : ''}`}
                  key={comment.id ?? `${name}-${comment.createdAt}`}
                >
                  <span className="gameplay-comment-avatar" style={{ background: avatarColor(name) }}>
                    {name.charAt(0).toUpperCase()}
                  </span>
                  <div className="gameplay-comment-content">
                    <strong>{name}</strong>
                    <p>{comment.text}</p>
                    <time>
                      {comment.pending ? 'Sending…' : relativeTime(Number(comment.createdAt) || Date.now())}
                    </time>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      <div className="gts-play-actions">
        <button
          type="button"
          className={`gts-play-upvote ${upvoted ? 'is-upvoted' : ''} ${animating ? 'is-popping' : ''}`}
          aria-pressed={upvoted}
          aria-label={`${formatCompactNumber(upvoteCount)} upvotes`}
          title={upvoted ? 'Remove upvote' : 'Upvote this clip'}
          onClick={() => void toggleUpvote()}
        >
          <Triangle aria-hidden="true" fill={upvoted ? 'currentColor' : 'none'} />
          <span>{formatCompactNumber(upvoteCount)}</span>
        </button>
        <ShareButton gameplay={gameplay} variant="page" />
      </div>

    </main>
  )
}
