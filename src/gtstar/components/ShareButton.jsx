// Share a clip, so its creator can go and collect upvotes.
//
// The whole point of the feature is traffic that arrives ready to vote, so
// the link goes to /play/{id} — the clip's own page, which now carries a real
// upvote button — rather than to the board, where a visitor would have to
// hunt for the clip first.
//
// Behaviour by device:
//
//   - Phones and tablets get the native share sheet (navigator.share), which
//     is the only way to reach WhatsApp, Instagram DMs and the like.
//   - Desktop copies to the clipboard and says so, because a share sheet
//     mostly does not exist there.
//   - Anything older falls back to a hidden input and execCommand, since
//     navigator.clipboard is unavailable outside a secure context.
//
// A share is only worth anything if the sharer knows it worked, hence the
// explicit confirmation rather than a silent success.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Share2 } from 'lucide-react'
import { track } from '../../firebase.js'

/** Absolute URL for a clip, safe to paste anywhere. */
export function shareUrlFor(gameplayId) {
  const origin =
    typeof window === 'undefined' ? 'https://www.mygtastar.com' : window.location.origin
  // ?s=1 marks the arrival as coming from a share, so the clip page can show
  // the upvote prompt to a newcomer without showing it to someone who just
  // clicked through from the board. See utils/shareArrival.js.
  return `${origin}/play/${encodeURIComponent(gameplayId)}?s=1`
}

/** Last-resort copy for browsers without the async clipboard API. */
function legacyCopy(text) {
  try {
    const field = document.createElement('textarea')
    field.value = text
    field.setAttribute('readonly', '')
    field.style.position = 'fixed'
    field.style.opacity = '0'
    document.body.appendChild(field)
    field.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(field)
    return ok
  } catch {
    return false
  }
}

export default function ShareButton({ gameplay, variant = 'card' }) {
  const [state, setState] = useState('idle')
  const timer = useRef(null)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const flash = useCallback((next) => {
    setState(next)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setState('idle'), 2200)
  }, [])

  const share = useCallback(
    async (event) => {
      // On a card the whole article is clickable, so this must not also open the clip.
      event.preventDefault()
      event.stopPropagation()

      const url = shareUrlFor(gameplay.id)
      const title = gameplay.title || 'Gameplay on GTstar'

      if (typeof navigator !== 'undefined' && navigator.share) {
        try {
          await navigator.share({ title, text: `${title} — upvote it on GTstar`, url })
          track('gtstar_clip_shared', { id: gameplay.id, method: 'native' })
          return
        } catch (error) {
          // AbortError means they closed the sheet — not a failure, so say nothing.
          if (error?.name === 'AbortError') return
          // Anything else: fall through to copying.
        }
      }

      let copied = false
      try {
        if (navigator?.clipboard?.writeText) {
          await navigator.clipboard.writeText(url)
          copied = true
        }
      } catch {
        copied = false
      }
      if (!copied) copied = legacyCopy(url)

      flash(copied ? 'copied' : 'failed')
      track('gtstar_clip_shared', { id: gameplay.id, method: copied ? 'clipboard' : 'failed' })
    },
    [gameplay.id, gameplay.title, flash],
  )

  const label =
    state === 'copied' ? 'Link copied' : state === 'failed' ? 'Copy failed' : 'Share for upvotes'

  return (
    <button
      type="button"
      className={`gts-share gts-share-${variant} ${state === 'copied' ? 'is-copied' : ''}`}
      onClick={share}
      aria-label={label}
      title={label}
    >
      {state === 'copied' ? <Check aria-hidden="true" /> : <Share2 aria-hidden="true" />}
      {variant === 'page' && <span>{state === 'idle' ? 'Share for upvotes' : label}</span>}
      {variant === 'card' && state === 'copied' && <span>Copied</span>}
    </button>
  )
}
