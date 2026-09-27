// The post-intro call to action.
//
// Shows once the two-second opener clears. Its only job is to get someone to
// the paste field, so "Upload" does not merely close the dialog — it scrolls
// the hero into view and focuses the clip input, with the file picker as a
// second, explicit option. A CTA that dismisses itself and leaves the reader
// to find the form is how these get ignored.
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Upload, X } from 'lucide-react'
import { COMMUNITY_SIZE_LABEL } from '../config.js'
import { track } from '../../firebase.js'

/** How long it sits there before retiring itself. */
const AUTO_DISMISS_MS = 5000

export default function GoViralDialog({ open, onClose }) {
  const cardRef = useRef(null)
  const timer = useRef(null)

  // onClose is an inline arrow at the call site, so its identity changes on
  // every parent render. Held in a ref and kept out of the effect's deps:
  // otherwise any re-render during those five seconds would tear the timer
  // down and start it again, and a dialog that never quite times out is worse
  // than one with no timer at all.
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    if (!open) return undefined
    track('gtstar_goviral_shown')
    cardRef.current?.focus()
    const onKey = (event) => event.key === 'Escape' && close.current('escape')
    window.addEventListener('keydown', onKey)

    // Closes itself after five seconds, so the board is never more than a
    // moment away for someone who did not come here to read a dialog.
    timer.current = window.setTimeout(() => {
      timer.current = null
      track('gtstar_goviral_auto_dismissed')
      close.current('timeout')
    }, AUTO_DISMISS_MS)

    return () => {
      window.removeEventListener('keydown', onKey)
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [open])

  /**
   * Stop the clock once someone engages with the dialog.
   *
   * Without this, the five-second timer can close the card while a cursor is
   * travelling towards Upload — the target disappears mid-click and the click
   * lands on the page behind it. Anyone who has moved onto the card or tabbed
   * into it has shown they are reading, so the countdown is cancelled outright
   * rather than paused: if they are interested, the dialog should wait for
   * them, not resume its exit the moment they pause.
   */
  const cancelAutoDismiss = () => {
    if (!timer.current) return
    window.clearTimeout(timer.current)
    timer.current = null
    track('gtstar_goviral_auto_dismiss_cancelled')
  }

  if (!open) return null

  /** Close, then put the cursor where the action is. */
  const goToUpload = (pickFile) => {
    track('gtstar_goviral_cta', { pickFile })
    onClose('cta')
    window.setTimeout(() => {
      document.getElementById('submit')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      if (pickFile) {
        document.getElementById('gts-clip-file')?.click()
      } else {
        const input = document.getElementById('gts-clip-url')
        input?.focus({ preventScroll: true })
      }
    }, 180)
  }

  return createPortal(
    <div
      className="modal-backdrop gts-viral-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose('backdrop')}
    >
      <div
        ref={cardRef}
        tabIndex={-1}
        className="submission-sheet gts-viral"
        role="dialog"
        aria-modal="true"
        aria-labelledby="goviral-title"
        onMouseDown={(event) => event.stopPropagation()}
        // Engaging with the card stops it closing under the reader. Pointer
        // and focus are both covered so this works for a mouse, a tap and a
        // keyboard alike.
        onPointerEnter={cancelAutoDismiss}
        onPointerDown={cancelAutoDismiss}
        onFocus={cancelAutoDismiss}
      >
        <button className="close-button" type="button" aria-label="Close" onClick={() => onClose('close')}>
          <X aria-hidden="true" />
        </button>

        <span className="gts-viral-badge">
          <span className="gts-live-dot" aria-hidden="true" />
          Trending now
        </span>

        {/* One figure, from config.js, so this cannot drift away from the
            hero badge the way a hardcoded "1,000+" did. */}
        <h2 id="goviral-title">
          Post your gaming clip to <em>{COMMUNITY_SIZE_LABEL} viewers</em>
        </h2>
        <p className="sheet-copy">We help you go viral.</p>

        <button className="sheet-submit-button button-3d gts-viral-cta" type="button" onClick={() => goToUpload(false)}>
          <Upload aria-hidden="true" /> Upload
        </button>

        <button className="skip-post-button" type="button" onClick={() => goToUpload(true)}>
          Choose a video file instead
        </button>

        {/* Says the quiet part: nothing is gated. */}
        <p className="gts-viral-note">No account needed — paste a link and you are on the board.</p>
      </div>
    </div>,
    document.body,
  )
}
