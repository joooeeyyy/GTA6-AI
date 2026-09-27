// The "you have notifications from GTstar" alert.
//
// Slides in after the opener, shakes its bell, buzzes the phone, chimes, and
// opens the tray when tapped.
//
// About the sound, because it is the part that cannot simply be built:
// browsers refuse to play audio until the visitor has interacted with the
// page. A chime fired on load is blocked silently in Chrome, Safari and
// Firefox alike — this is not a bug to work around but a deliberate rule.
// So the chime is *armed*: tried immediately, and if the browser refuses,
// queued behind the first tap, click or keypress. Most visitors therefore
// hear it a moment later than the toast appears, and some never do. The
// alert is built to work with no sound at all, because for a first-time
// visitor that is the normal case.
//
// Vibration has the same shape of limitation: navigator.vibrate is
// unsupported on iOS entirely, and gesture-gated elsewhere. Attempted,
// never relied on.
//
// Shown on every page load, but only the first one lingers.
//
// The first appearance on a device holds for nine seconds, with the chime
// and the buzz — long enough to read and act on. Every load after that is a
// two-second reminder, silent, because a full-length alert with a sound on
// every visit is the thing people install blockers for. The counter lives in
// localStorage so "first" means first on this device, not first in this tab.
//
// This fires on real page loads only. Route changes inside the app do not
// remount the layout, so clicking around the board does not re-trigger it.
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bell, X } from 'lucide-react'
import { ANNOUNCEMENTS } from '../data/announcements.js'
import { track } from '../../firebase.js'

const SHOWN_COUNT_KEY = 'gtstar.notifAlert.count.v1'

/** How many times this device has seen the alert. */
function shownCount() {
  try {
    return Number(localStorage.getItem(SHOWN_COUNT_KEY)) || 0
  } catch {
    return 0
  }
}

function recordShown(count) {
  try {
    localStorage.setItem(SHOWN_COUNT_KEY, String(count + 1))
  } catch {
    /* Private mode — every load is then treated as the first. */
  }
}

/** The long, audible introduction happens once; after that it is a flash. */
const FIRST_RUN_MS = 9000
const REPEAT_MS = 2000

/**
 * A two-note chime, synthesised rather than downloaded — an audio file for
 * half a second of sound is not worth the request or the repo weight.
 * Returns false when the browser refused to start the context.
 */
function playChime() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (!Ctx) return false
    const ctx = new Ctx()
    if (ctx.state === 'suspended') {
      // Refused for want of a gesture. Tidy up rather than leaking a context.
      void ctx.close()
      return false
    }
    const now = ctx.currentTime
    ;[
      [880, 0],
      [1320, 0.13],
    ].forEach(([freq, offset]) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      // Short attack and a quick decay: a notification, not a ringtone.
      gain.gain.setValueAtTime(0, now + offset)
      gain.gain.linearRampToValueAtTime(0.16, now + offset + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.26)
      osc.connect(gain).connect(ctx.destination)
      osc.start(now + offset)
      osc.stop(now + offset + 0.3)
    })
    window.setTimeout(() => void ctx.close(), 900)
    return true
  } catch {
    return false
  }
}

/** Speaks the message where the browser allows it. Silent where it does not. */
function speak(text) {
  try {
    const synth = window.speechSynthesis
    if (!synth) return
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.rate = 1.05
    utterance.volume = 0.9
    synth.speak(utterance)
  } catch {
    /* No speech support, or blocked. The toast still says it in text. */
  }
}

export default function NotificationAlert() {
  const [open, setOpen] = useState(false)
  const [leaving, setLeaving] = useState(false)
  // Decided once on mount: whether this is the introduction or a reminder.
  const [isFirstRun] = useState(() => shownCount() === 0)
  const armed = useRef(false)

  const reduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  const dismiss = useCallback((how) => {
    setLeaving(true)
    window.setTimeout(() => {
      setOpen(false)
      // The Discord invite toast takes this slot next, and it needs to know
      // when the slot is free rather than guessing. Announced instead of
      // duplicating the timing, which differs between a first visit and a
      // repeat and would drift the moment either number changed here.
      window.dispatchEvent(new CustomEvent('gtstar:notif-alert-done'))
    }, 260)
    track('gtstar_notif_alert_dismissed', { how })
  }, [])

  useEffect(() => {
    // After the opener has cleared, so the two do not fight for the screen.
    const timer = window.setTimeout(() => {
      const count = shownCount()
      setOpen(true)
      recordShown(count)
      track('gtstar_notif_alert_shown', { run: count + 1, firstRun: isFirstRun })

      // Sound and haptics on the introduction only. Repeating them on every
      // page load would make the site unpleasant to use.
      if (!isFirstRun) return

      // Haptics: unsupported on iOS, gesture-gated elsewhere. Try anyway.
      try {
        navigator.vibrate?.([120, 60, 120])
      } catch {
        /* Not available. */
      }

      const sounded = playChime()
      if (sounded) {
        speak('You have notifications from GTstar')
      } else if (!armed.current) {
        // Blocked for want of a gesture. Queue it behind the first one.
        armed.current = true
        const onFirstGesture = () => {
          playChime()
          speak('You have notifications from GTstar')
          window.removeEventListener('pointerdown', onFirstGesture)
          window.removeEventListener('keydown', onFirstGesture)
        }
        window.addEventListener('pointerdown', onFirstGesture, { once: true })
        window.addEventListener('keydown', onFirstGesture, { once: true })
      }
    }, 2600)

    return () => window.clearTimeout(timer)
  }, [isFirstRun])

  // Auto-retire. The introduction gets long enough to read and act on; a
  // reminder gets two seconds, which is enough to register the bell.
  useEffect(() => {
    if (!open) return undefined
    const timer = window.setTimeout(
      () => dismiss('timeout'),
      isFirstRun ? FIRST_RUN_MS : REPEAT_MS,
    )
    return () => window.clearTimeout(timer)
  }, [open, dismiss, isFirstRun])

  if (!open) return null

  const openTray = () => {
    track('gtstar_notif_alert_click')
    dismiss('opened')
    // The tray lives in the header; it listens for this.
    window.dispatchEvent(new CustomEvent('gtstar:open-notifications'))
  }

  return createPortal(
    <div
      className={`gts-alert ${leaving ? 'is-leaving' : ''} ${reduced ? 'is-still' : ''} ${
        isFirstRun ? '' : 'is-repeat'
      }`}
      role="status"
    >
      <button type="button" className="gts-alert-main" onClick={openTray}>
        <span className="gts-alert-bell">
          <Bell aria-hidden="true" />
          <span className="gts-alert-dot" aria-hidden="true" />
        </span>
        <span className="gts-alert-copy">
          <strong>You have notifications from GTstar</strong>
          {isFirstRun && (
            <small>
              {ANNOUNCEMENTS.length} update{ANNOUNCEMENTS.length === 1 ? '' : 's'} — tap to read
            </small>
          )}
        </span>
      </button>
      <button
        type="button"
        className="gts-alert-close"
        aria-label="Dismiss"
        onClick={(event) => {
          event.stopPropagation()
          dismiss('close')
        }}
      >
        <X aria-hidden="true" />
      </button>
    </div>,
    document.body,
  )
}
