// Single-gameplay viewer, ported from
// outlaunch/web/app/routes/play.$slug.tsx + components/gameplay-viewer.tsx.
//
// The original's swipe-between-gameplays deck and creator-subscribe controls
// are not ported: both lean on GTstar's creator model, which this app does
// not have. What is here is the part that matters — the player, the meta, the
// rank on both boards, and the comment thread — wired to this app's clips
// endpoints.
import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Gamepad2, MessageCircle, Triangle } from 'lucide-react'
import GameplayVideo from '../components/GameplayVideo.jsx'
import { GameplayService, GameplayApiService } from '../services/gameplayApi.js'
import { formatCompactNumber, formatNumber, relativeTime } from '../utils/format.js'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { track } from '../../firebase.js'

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
      .then((result) => active && setComments(result?.comments ?? []))
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [slug])

  // Deep link from the feed's comment button.
  useEffect(() => {
    if (searchParams.get('comments') !== '1') return
    document.getElementById('gameplay-comments')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [searchParams, comments.length])

  async function submitComment(event) {
    event.preventDefault()
    const text = commentText.trim()
    if (!text) return
    setPosting(true)
    try {
      await GameplayApiService.createComment(slug, {
        text,
        userId: userId || 'anonymous',
        username: userId || 'anonymous',
        userProfileImageUrl: '',
      })
      setCommentText('')
      const refreshed = await GameplayApiService.fetchComments(slug)
      setComments(refreshed?.comments ?? [])
      track('gtstar_comment_created', { id: slug })
    } catch {
      /* Leave the text in the box so the reader can retry. */
    } finally {
      setPosting(false)
    }
  }

  if (notFound) {
    return (
      <main className="page-width">
        <p className="empty-state">That gameplay could not be found.</p>
        <button className="button-3d" type="button" onClick={() => navigate('/')}>
          <ArrowLeft aria-hidden="true" /> Back to the board
        </button>
      </main>
    )
  }

  if (!gameplay) {
    return (
      <main className="page-width">
        <p className="empty-state">Loading gameplay…</p>
      </main>
    )
  }

  return (
    <main className="page-width gameplay-viewer">
      <button className="gameplay-viewer-close button-3d button-3d-small" type="button" onClick={() => navigate('/')}>
        <ArrowLeft aria-hidden="true" /> Back
      </button>

      <GameplayVideo gameplay={gameplay} />

      <header className="gameplay-viewer-header">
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

      <section id="gameplay-comments" className="gameplay-comments">
        <h2>
          <MessageCircle aria-hidden="true" /> {comments.length} {comments.length === 1 ? 'comment' : 'comments'}
        </h2>
        <form className="video-step-form" onSubmit={submitComment}>
          <input
            type="text"
            value={commentText}
            onChange={(event) => setCommentText(event.target.value)}
            placeholder={user ? 'Add a comment' : 'Add a comment as anonymous'}
            maxLength={500}
          />
          <button className="button-3d" type="submit" disabled={posting || !commentText.trim()}>
            {posting ? 'Posting…' : 'Comment'}
          </button>
        </form>
        {comments.map((comment) => (
          <article className="activity-item" key={comment.id ?? `${comment.username}-${comment.createdAt}`}>
            <div>
              <strong>{comment.username || 'anonymous'}</strong>
              <small>
                {comment.text} · {relativeTime(Number(comment.createdAt) || Date.now())}
              </small>
            </div>
          </article>
        ))}
        {comments.length === 0 && <p className="empty-state">No comments yet.</p>}
      </section>

      <p className="gameplay-viewer-upvotes">
        <Triangle aria-hidden="true" /> {formatCompactNumber(gameplay.upvoteCount)} upvotes
      </p>
    </main>
  )
}
