// Platform-aware player, ported from
// outlaunch/web/app/components/gameplay-video.tsx.
//
// One addition: clips on this site can be direct uploads served from our own
// storage, which GTstar never had. Those have no third-party player, so they
// get a real <video> element instead of falling through to the "open in a new
// tab" link the original used as its last resort.
import { useEffect, useState } from 'react'
import {
  isDirectVideo,
  isTiktokShortLink,
  thumbnailFor,
  tiktokVideoId,
  twitchEmbed,
} from '../data/clipsAdapter.js'
import { OFFLINE_MODE } from '../../config/offline.js'

/**
 * A picture for a clip: derived if the URL allows it, otherwise resolved
 * server-side.
 *
 * thumbnailFor can only read what is in the URL, so it returns null for
 * TikTok and for Twitch VODs — and a null here is what rendered as a black
 * rectangle. api/clip-thumb.js does the part that needs a network call, and
 * 404s when there is genuinely nothing, leaving the caller's own empty state.
 */
function posterFor(gameplay) {
  return (
    thumbnailFor(gameplay) ||
    (gameplay.id && !OFFLINE_MODE ? `/api/clip-thumb?id=${encodeURIComponent(gameplay.id)}` : null)
  )
}

/** Extracts the embeddable id from a watch URL, or null if there isn't one. */
function videoId(url, platform) {
  try {
    const parsed = new URL(url)
    if (platform === 'youtube') {
      return parsed.hostname === 'youtu.be' ? parsed.pathname.slice(1) : parsed.searchParams.get('v')
    }
    if (platform === 'tiktok') return tiktokVideoId(url)
  } catch {
    return null
  }
  return null
}

export default function GameplayVideo({ gameplay }) {
  const id = videoId(gameplay.sourceUrl, gameplay.platform)
  const [resolvedId, setResolvedId] = useState(null)
  const [stillFailed, setStillFailed] = useState(false)

  // A TikTok share link has no id in it, so the only way to play it is to ask
  // TikTok what it points at. Done here rather than in the component tree
  // above because it is one request for one clip, on the page that needs it —
  // and skipped entirely when the URL already carries an id.
  const needsResolving =
    !OFFLINE_MODE &&
    gameplay.platform === 'tiktok' && !id && isTiktokShortLink(gameplay.sourceUrl)

  useEffect(() => {
    if (!needsResolving || !gameplay.id) return undefined
    let active = true
    fetch(`/api/clip-embed?id=${encodeURIComponent(gameplay.id)}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (active && data?.embedId) setResolvedId(data.embedId)
      })
      .catch(() => {
        /* Stays on the tile below, which still shows a picture. */
      })
    return () => {
      active = false
    }
  }, [needsResolving, gameplay.id])

  // Offline: no third-party players. Anything that is not a clip stored on
  // this device falls through to the link card at the bottom.
  const embedAllowed = !OFFLINE_MODE

  if (embedAllowed && gameplay.isLive) {
    try {
      const source = new URL(gameplay.sourceUrl)
      const segments = source.pathname.split('/').filter(Boolean)
      if (gameplay.platform === 'youtube') {
        const channelId = segments[segments.indexOf('channel') + 1]
        if (channelId) {
          return (
            <iframe
              className="gameplay-viewer-video"
              src={`https://www.youtube.com/embed/live_stream?channel=${encodeURIComponent(channelId)}`}
              title={gameplay.title}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
            />
          )
        }
      }
      const handle = decodeURIComponent(segments[0] ?? '').replace(/^@/, '')
      if (gameplay.platform === 'twitch' && handle) {
        const parent = typeof window === 'undefined' ? 'localhost' : window.location.hostname
        return (
          <iframe
            className="gameplay-viewer-video"
            src={`https://player.twitch.tv/?channel=${encodeURIComponent(handle)}&parent=${encodeURIComponent(parent)}&autoplay=false`}
            title={gameplay.title}
            allow="autoplay; fullscreen"
            allowFullScreen
          />
        )
      }
      if (gameplay.platform === 'kick' && handle) {
        return (
          <iframe
            className="gameplay-viewer-video"
            src={`https://player.kick.com/${encodeURIComponent(handle)}?autoplay=false`}
            title={gameplay.title}
            allow="autoplay; fullscreen"
            allowFullScreen
          />
        )
      }
    } catch {
      /* Fall back to the platform's page for malformed channel URLs. */
    }
  }

  if (embedAllowed && gameplay.platform === 'youtube' && id) {
    return (
      <iframe
        className="gameplay-viewer-video"
        src={`https://www.youtube.com/embed/${encodeURIComponent(id)}?autoplay=0&playsinline=1`}
        title={gameplay.title}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowFullScreen
      />
    )
  }

  // `id` is null for a TikTok share link, which carries no video id — so
  // resolvedId, fetched from api/clip-embed.js, is what makes those playable.
  const tiktokId = id || resolvedId
  if (embedAllowed && gameplay.platform === 'tiktok' && tiktokId) {
    return (
      <iframe
        className="gameplay-viewer-video"
        src={`https://www.tiktok.com/player/v1/${encodeURIComponent(tiktokId)}?autoplay=0&muted=0`}
        title={gameplay.title}
        allow="fullscreen; autoplay; encrypted-media; picture-in-picture"
        allowFullScreen
      />
    )
  }

  // A VOD or a clip, as opposed to a live channel (handled above). Neither had
  // an embeddable form before, so a shared Twitch VOD landed on the static
  // tile — which, with no derivable still, was the black box being reported.
  const twitch = embedAllowed && gameplay.platform === 'twitch' ? twitchEmbed(gameplay.sourceUrl) : null
  if (twitch && twitch.kind !== 'channel') {
    const parent = typeof window === 'undefined' ? 'localhost' : window.location.hostname
    const parameter = twitch.kind === 'video' ? 'video' : 'clip'
    return (
      <iframe
        className="gameplay-viewer-video"
        src={`https://player.twitch.tv/?${parameter}=${encodeURIComponent(
          twitch.id,
        )}&parent=${encodeURIComponent(parent)}&autoplay=false`}
        title={gameplay.title}
        allow="autoplay; fullscreen"
        allowFullScreen
      />
    )
  }

  // Our own uploads. Not in GTstar — see the note at the top.
  if (isDirectVideo(gameplay.sourceUrl)) {
    return (
      <video
        className="gameplay-viewer-video"
        src={gameplay.sourceUrl}
        // Without a poster the element is a black rectangle until the first
        // frame decodes. Uploads carry one now; clip-thumb covers the older
        // ones, whose posters were generated after the fact.
        poster={posterFor(gameplay) || undefined}
        controls
        playsInline
        preload="metadata"
      />
    )
  }

  // Last resort: a link with a picture on it. thumbnailFor alone left this
  // blank for anything it cannot derive from the URL, which is what made the
  // tile read as a black box; api/clip-thumb.js finishes the job server-side
  // and 404s only when there is genuinely nothing, in which case the glyph
  // below is the intended empty state rather than an accident.
  const still = posterFor(gameplay)

  return (
    <a
      className="gameplay-viewer-video gameplay-viewer-fallback"
      href={gameplay.sourceUrl}
      target="_blank"
      rel="noreferrer"
    >
      {still && !stillFailed ? (
        <img src={still} alt="" onError={() => setStillFailed(true)} />
      ) : (
        <span>&#9654;</span>
      )}
      <span className="gameplay-viewer-play">▶</span>
    </a>
  )
}
