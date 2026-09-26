// The inline pitch on a clip page, in place of a dialog.
//
// This replaces ShareArrivalPrompt, which was a modal. A visitor who opened
// a shared link came to watch one clip; interrupting that with a dialog
// means the first thing they do is look for the X. Inline, the same message
// sits under the player where they will read it after watching — which is
// also when they are actually willing to vote.
//
// Nothing here is a claim about money. It describes the mechanism as built:
// upvotes order the weekly board, and position decides how much of the
// audience sees a clip. The rankings table beside it shows that being true.
import { Sparkles, Triangle, Upload } from 'lucide-react'
import { Link } from 'react-router-dom'
import { formatCompactNumber } from '../utils/format.js'
import { SPONSOR_NOTE } from '../config.js'

/**
 * @param {object} props
 * @param {object} props.gameplay
 * @param {boolean} props.upvoted
 * @param {number} props.count
 * @param {() => Promise<void>} props.onUpvote
 * @param {boolean} [props.emphasised]  true for a share arrival
 */
export default function SharePromo({ gameplay, upvoted, count, onUpvote, emphasised = false }) {
  const creator = gameplay.creator?.displayName || 'this creator'

  return (
    <section className={`gts-promo ${emphasised ? 'is-emphasised' : ''}`} aria-label="Support this clip">
      <div className="gts-promo-main">
        <h2>
          {upvoted ? (
            <>
              Counted — {creator} moved up <em>this week&apos;s board</em>
            </>
          ) : (
            <>
              Upvote to push {creator} up <em>this week&apos;s board</em>
            </>
          )}
        </h2>
        <p>
          The board is ranked purely by upvotes — so one tap genuinely changes where this lands.
        </p>
        <p className="gts-promo-reward">
          <Sparkles aria-hidden="true" />
          {SPONSOR_NOTE}
        </p>

        <div className="gts-promo-actions">
          <button
            type="button"
            className={`gts-promo-upvote ${upvoted ? 'is-upvoted' : ''}`}
            aria-pressed={upvoted}
            onClick={() => void onUpvote()}
          >
            <Triangle aria-hidden="true" fill={upvoted ? 'currentColor' : 'none'} />
            {upvoted ? 'Upvoted' : 'Upvote'} · {formatCompactNumber(count)}
          </button>

          {/* The secondary ask, kept secondary. */}
          <Link className="gts-promo-post" to="/#submit">
            <Upload aria-hidden="true" />
            Post your own clip — free, no account
          </Link>
        </div>
      </div>
    </section>
  )
}
