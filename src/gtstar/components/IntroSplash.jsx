// Two-second opening: a fast montage of real gameplay stills with a
// confetti burst, then out of the way.
//
// It runs on every load, by request. Some care went into making that not
// hurt:
//
//  - It never blocks first paint. The landing renders underneath from the
//    start; this is an overlay that removes itself.
//  - The montage starts from the featured Twitch channels, which are a
//    static list needing no fetch, and swaps in real clip stills the moment
//    the (already cached) feed resolves. So there is never a frame where it
//    is waiting on the network to show something.
//  - It is skippable. Click, tap, or any key ends it immediately.
//  - prefers-reduced-motion skips it entirely rather than showing a
//    stationary version, because a flashing cut montage is exactly what that
//    setting exists to prevent.
import { useEffect, useMemo, useRef, useState } from 'react'
import { FEATURED_CHANNELS } from './FeaturedChannels.jsx'
import { GameplayService } from '../services/gameplayApi.js'
import { thumbnailFor } from '../data/clipsAdapter.js'

const DURATION_MS = 2000
// ~11 cuts across two seconds. Fast enough to read as a highlight reel,
// slow enough that each frame registers.
const CUT_MS = 180

const twitchStill = (login) =>
  `https://static-cdn.jtvnw.net/previews-ttv/live_user_${login}-440x248.jpg`

/** Confetti pieces, generated once so they do not reshuffle on re-render. */
function usePieces(count = 26) {
  return useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        id: i,
        left: Math.round((i / count) * 100 + (i % 3) * 4),
        delay: (i % 7) * 60,
        duration: 900 + (i % 5) * 220,
        hue: [0, 42, 292, 190][i % 4],
        size: 6 + (i % 3) * 3,
      })),
    [count],
  )
}

export default function IntroSplash({ onDone }) {
  const reduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  const [frames, setFrames] = useState(() => FEATURED_CHANNELS.map(twitchStill))
  const [index, setIndex] = useState(0)
  const [leaving, setLeaving] = useState(false)
  const finished = useRef(false)
  const pieces = usePieces()

  // Real clips take over from the placeholder montage as soon as they land.
  useEffect(() => {
    let active = true
    GameplayService.fetch('all-time')
      .then((gameplays) => {
        const stills = gameplays.map(thumbnailFor).filter(Boolean)
        if (active && stills.length >= 3) {
          setFrames((current) => [...stills, ...current])
        }
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (reduced) {
      onDone()
      return undefined
    }

    const cut = window.setInterval(() => setIndex((i) => i + 1), CUT_MS)
    // Fade before unmounting so it does not disappear on a hard cut.
    const fade = window.setTimeout(() => setLeaving(true), DURATION_MS - 260)
    const end = window.setTimeout(() => {
      finished.current = true
      onDone()
    }, DURATION_MS)

    const skip = () => {
      if (finished.current) return
      finished.current = true
      onDone()
    }
    window.addEventListener('keydown', skip)
    window.addEventListener('pointerdown', skip)

    return () => {
      window.clearInterval(cut)
      window.clearTimeout(fade)
      window.clearTimeout(end)
      window.removeEventListener('keydown', skip)
      window.removeEventListener('pointerdown', skip)
    }
  }, [reduced, onDone])

  if (reduced) return null

  // Three tiles cutting out of phase, so the screen is always changing
  // without every panel flipping on the same beat.
  const tiles = [0, 1, 2].map((offset) => frames[(index * 3 + offset) % frames.length])

  return (
    <div className={`gts-intro ${leaving ? 'is-leaving' : ''}`} role="presentation" aria-hidden="true">
      <div className="gts-intro-grid">
        {tiles.map((src, i) => (
          <span className="gts-intro-tile" key={i}>
            {/* keyed on src so each cut is a fresh element and re-animates */}
            <img key={src} src={src} alt="" />
          </span>
        ))}
      </div>

      <div className="gts-intro-flash" />

      <div className="gts-intro-center">
        <img className="gts-intro-logo" src="/gtstar-logo.svg" alt="" />
        <strong>GTstar</strong>
        <small>Your best play, in front of everyone</small>
      </div>

      <div className="gts-confetti">
        {pieces.map((p) => (
          <span
            key={p.id}
            style={{
              left: `${p.left}%`,
              width: p.size,
              height: p.size + 4,
              background: `hsl(${p.hue} 90% 58%)`,
              animationDelay: `${p.delay}ms`,
              animationDuration: `${p.duration}ms`,
            }}
          />
        ))}
      </div>

      <span className="gts-intro-skip">tap to skip</span>
    </div>
  )
}
