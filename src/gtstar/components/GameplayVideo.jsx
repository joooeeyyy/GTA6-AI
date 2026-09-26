// Platform-aware player, ported from
// outlaunch/web/app/components/gameplay-video.tsx.
//
// One addition: clips on this site can be direct uploads served from our own
// storage, which GTstar never had. Those have no third-party player, so they
// get a real <video> element instead of falling through to the "open in a new
// tab" link the original used as its last resort.
import { isDirectVideo, thumbnailFor } from '../data/clipsAdapter.js'

/** Extracts the embeddable id from a watch URL, or null if there isn't one. */
function videoId(url, platform) {
  try {
    const parsed = new URL(url)
    if (platform === 'youtube') {
      return parsed.hostname === 'youtu.be' ? parsed.pathname.slice(1) : parsed.searchParams.get('v')
    }
    if (platform === 'tiktok') return parsed.pathname.match(/\/video\/(\d+)/)?.[1] ?? null
  } catch {
    return null
  }
  return null
}

export default function GameplayVideo({ gameplay }) {
  const id = videoId(gameplay.sourceUrl, gameplay.platform)

  if (gameplay.isLive) {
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

  if (gameplay.platform === 'youtube' && id) {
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

  if (gameplay.platform === 'tiktok' && id) {
    return (
      <iframe
        className="gameplay-viewer-video"
        src={`https://www.tiktok.com/player/v1/${encodeURIComponent(id)}?autoplay=0&muted=0`}
        title={gameplay.title}
        allow="fullscreen; autoplay; encrypted-media; picture-in-picture"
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
        poster={thumbnailFor(gameplay) || undefined}
        controls
        playsInline
        preload="metadata"
      />
    )
  }

  // Derived, not stored: the clips API returns thumbnailUrl: null for
  // everything, so without this a YouTube link is a blank box with a glyph.
  const still = thumbnailFor(gameplay)

  return (
    <a
      className="gameplay-viewer-video gameplay-viewer-fallback"
      href={gameplay.sourceUrl}
      target="_blank"
      rel="noreferrer"
    >
      {still ? <img src={still} alt="" /> : <span>&#9654;</span>}
      <span className="gameplay-viewer-play">▶</span>
    </a>
  )
}
