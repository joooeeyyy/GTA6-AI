// The prompt shown to someone who opened a shared clip link.
//
// A visitor arriving from Discord or a DM has no idea what this site is or
// why their tap matters. They came to watch one clip for a friend. This tells
// them, once, what an upvote actually does — and gives them the button
// without making them find it.
//
// Shown only on a share arrival, never to someone browsing the board. Two
// signals, because either alone misses cases:
//
//   1. The share URL carries ?s=1 (ShareButton adds it), which is definitive
//      when the link was used as given.
//   2. Otherwise: a cold page load with no same-origin referrer. That catches
//      someone who copied the URL out of the address bar and pasted it, where
//      the marker is absent but the arrival is still external.
//
// Suppressed per clip per tab afterwards, so returning to a clip does not
// nag. An advert that reappears on every visit stops being an advert.
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, TrendingUp, Triangle, X } from 'lucide-react'
import { formatCompactNumber } from '../utils/format.js'
import { track } from '../../firebase.js'

const SEEN_PREFIX = 'gtstar.sharePrompt.'

/** Did this visitor arrive here from outside the site? */
export function isShareArrival(searchParams) {
  if (typeof window === 'undefined') return false
  if (searchParams?.get('s') === '1') return true
  try {
    const referrer = document.referrer
    // No referrer at all is the common case for a link opened from a chat app.
    if (!referrer) return true
    return new URL(referrer).origin !== window.location.origin
  } catch {
    return true
  }
}

function alreadySeen(clipId) {
  try {
    return sessionStorage.getItem(SEEN_PREFIX + clipId) === '1'
  } catch {
    return false
  }
}

function markSeen(clipId) {
  try {
    sessionStorage.setItem(SEEN_PREFIX + clipId, '1')
  } catch {
    /* Private mode — it may show again. Not worth handling. */
  }
}

/**
 * @param {object} props
 * @param {object} props.gameplay
 * @param {boolean} props.upvoted   current state, owned by the page
 * @param {number}  props.count
 * @param {() => Promise<void>} props.onUpvote
 */
export default function ShareArrivalPrompt({ gameplay, upvoted, count, onUpvote }) {
  const [open, setOpen] = useState(false)
  const [voted, setVoted] = useState(false)

  useEffect(() => {
    if (!gameplay?.id || alreadySeen(gameplay.id)) return undefined
    // Let the clip paint first: a dialog over a blank player reads as an
    // interstitial, which is what people close on reflex.
    const timer = window.setTimeout(() => {
      setOpen(true)
      markSeen(gameplay.id)
      track('gtstar_share_prompt_shown', { id: gameplay.id })
    }, 1100)
    return () => window.clearTimeout(timer)
  }, [gameplay?.id])

  if (!open || !gameplay) return null

  const creator = gameplay.creator?.displayName || 'this creator'

  const upvote = async () => {
    track('gtstar_share_prompt_upvote', { id: gameplay.id })
    await onUpvote()
    setVoted(true)
    // Leave the confirmation up briefly rather than snapping shut, so the
    // action visibly registered.
    window.setTimeout(() => setOpen(false), 1600)
  }

  const close = (how) => {
    track('gtstar_share_prompt_dismissed', { id: gameplay.id, how })
    setOpen(false)
  }

  return createPortal(
    <div
      className="modal-backdrop gts-arrival-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && close('backdrop')}
    >
      <div
        className="submission-sheet gts-arrival"
        role="dialog"
        aria-modal="true"
        aria-labelledby="arrival-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <button className="close-button" type="button" aria-label="Close" onClick={() => close('close')}>
          <X aria-hidden="true" />
        </button>

        <span className="gts-arrival-badge">
          <TrendingUp aria-hidden="true" />
          This week&apos;s board
        </span>

        {voted || upvoted ? (
          <>
            <h2 id="arrival-title">
              <Check aria-hidden="true" /> Counted
            </h2>
            {/* Truthful about what just happened: the vote moves the clip on
                the weekly board. No promise about where it ends up. */}
            <p className="sheet-copy">
              {creator}&apos;s clip just moved up this week&apos;s ranking. Higher-ranked clips get
              shown to more of the GTstar audience.
            </p>
          </>
        ) : (
          <>
            <h2 id="arrival-title">
              Give {creator} an <em>upvote</em>
            </h2>
            <p className="sheet-copy">
              Upvotes are what move a clip up the weekly ranking — and clips near the top get put
              in front of the whole GTstar audience on the board and the feed. One tap is the
              difference.
            </p>

            <button className="sheet-submit-button button-3d gts-arrival-cta" type="button" onClick={() => void upvote()}>
              <Triangle aria-hidden="true" fill="currentColor" />
              Upvote · {formatCompactNumber(count)}
            </button>

            <button className="skip-post-button" type="button" onClick={() => close('later')}>
              Just watching
            </button>
          </>
        )}

        <p className="gts-arrival-note">
          Got a clip of your own? Post it free — no account needed — and it goes on the same board.
        </p>
      </div>
    </div>,
    document.body,
  )
}
