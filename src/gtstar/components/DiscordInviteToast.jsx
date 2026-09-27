// The recurring Discord nudge.
//
// Takes the same slot as the notification alert, in the same blurple as the
// rest of the Discord surfaces, and comes back at intervals rather than
// appearing once and being missed. Its only job is to say that the people
// behind the clips are reachable, and that it happens in Discord.
//
// Three things keep a repeating toast from becoming an irritation, and they
// are the whole design:
//
//   - It waits for the notification alert to leave before taking the slot,
//     which it learns from an event rather than by copying that component's
//     timings. Those differ between a first visit and a repeat, so a
//     duplicated number would drift the moment either changed.
//   - It stops for good once the person is a verified member. Continuing to
//     ask someone who has already joined is the fastest way to make every
//     other notification on the site look ignorable.
//   - It stops when tapped. Somebody who acted on it does not need reminding,
//     and the tap has already opened Discord.
//
// The gap is much longer than the time on screen, so the page is quiet far
// more of the time than it is asking for something.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FaDiscord } from 'react-icons/fa6'
import { ArrowRight, X } from 'lucide-react'
import { fetchDiscordStatus, recordDiscordClick } from '../../api/discord.js'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { DISCORD_INVITE } from '../../config/community.js'
import { track } from '../../firebase.js'

/** On screen long enough to read a short line, and no longer. */
const VISIBLE_MS = 5000

/** Quiet time between appearances. */
const INTERVAL_MS = 30000

/**
 * Fallback delay, if the notification alert never reports in.
 *
 * It can legitimately never appear — a browser with localStorage blocked, or
 * the component removed later — and this should still run rather than wait
 * forever on an event that is not coming.
 */
const FALLBACK_DELAY_MS = 14000

export default function DiscordInviteToast() {
  const { userId } = useAuth()
  const [visible, setVisible] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [joined, setJoined] = useState(false)
  // Set once the cycle should never run again, so a timer already in flight
  // can check it rather than having to be hunted down and cleared.
  const stopped = useRef(false)
  const timers = useRef([])

  useEffect(() => {
    if (!userId) return undefined
    let active = true
    fetchDiscordStatus(userId).then((status) => {
      if (active && status?.joined) {
        setJoined(true)
        stopped.current = true
      }
    })
    return () => {
      active = false
    }
  }, [userId])

  useEffect(() => {
    if (!DISCORD_INVITE) return undefined

    const later = (fn, ms) => {
      const id = window.setTimeout(fn, ms)
      timers.current.push(id)
      return id
    }

    const hide = () => {
      setLeaving(true)
      later(() => {
        setVisible(false)
        setLeaving(false)
        // Queue the next appearance from the moment this one finished
        // leaving, so the gap is a gap rather than overlapping the exit.
        if (!stopped.current) later(show, INTERVAL_MS)
      }, 280)
    }

    const show = () => {
      if (stopped.current) return
      setVisible(true)
      track('gtstar_discord_nudge_shown')
      later(hide, VISIBLE_MS)
    }

    // The alert's slot, once the alert has vacated it.
    const onAlertDone = () => {
      window.removeEventListener('gtstar:notif-alert-done', onAlertDone)
      later(show, 700)
    }
    window.addEventListener('gtstar:notif-alert-done', onAlertDone)
    const fallback = later(() => {
      window.removeEventListener('gtstar:notif-alert-done', onAlertDone)
      show()
    }, FALLBACK_DELAY_MS)

    return () => {
      window.removeEventListener('gtstar:notif-alert-done', onAlertDone)
      window.clearTimeout(fallback)
      timers.current.forEach((id) => window.clearTimeout(id))
      timers.current = []
    }
  }, [])

  if (!visible || joined || !DISCORD_INVITE) return null

  const stopCycle = () => {
    stopped.current = true
    timers.current.forEach((id) => window.clearTimeout(id))
    timers.current = []
  }

  const openDiscord = () => {
    track('gtstar_discord_click', { placement: 'nudge' })
    void recordDiscordClick(userId, 'nudge')
    stopCycle()
    setVisible(false)
    window.open(DISCORD_INVITE, '_blank', 'noopener,noreferrer')
  }

  return createPortal(
    <div className={`gts-alert gts-nudge ${leaving ? 'is-leaving' : ''}`} role="status">
      <button type="button" className="gts-alert-main" onClick={openDiscord}>
        <span className="gts-nudge-mark">
          <FaDiscord aria-hidden="true" />
        </span>
        <span className="gts-alert-copy">
          <strong>Interact with streamers</strong>
          <small>In the GTstar Discord channel</small>
        </span>
        <ArrowRight className="gts-nudge-go" aria-hidden="true" />
      </button>
      <button
        type="button"
        className="gts-alert-close"
        aria-label="Dismiss"
        onClick={(event) => {
          event.stopPropagation()
          // An explicit dismissal ends the cycle. Bringing it back after
          // somebody closed it is the behaviour people install blockers for.
          track('gtstar_discord_nudge_dismissed')
          stopCycle()
          setVisible(false)
        }}
      >
        <X aria-hidden="true" />
      </button>
    </div>,
    document.body,
  )
}
