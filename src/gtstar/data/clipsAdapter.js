// Bridges this app's clips feed onto the shape GTstar's components expect.
//
// GTstar was written against its own `/v1/gameplays` API, which exists only as
// source in that repo and has never been deployed. Rather than ship a landing
// page with nothing behind it, the ported components read the clips this app
// already serves from `/api/v1/gta6/videos` — real data, already populated.
//
// The two models line up closely enough that the mapping is mechanical:
//
//   videoId      → id                 likes        → upvoteCount
//   title        → title              views        → views
//   videoUrl     → sourceUrl          createdAt    → postedAt / createdAt
//   caption      → description        thumbnailUrl → thumbnailUrl
//   username / userProfileImageUrl    → creator
//
// Three fields have no clip equivalent and are derived instead: `platform`
// comes from the video host, and `gameCategory` / `contentCategory` fall back
// to sensible defaults (see below) because clips are not categorised yet.

/**
 * Which player GTstar should embed. Derived from the host rather than stored,
 * since clips only ever carry a raw URL.
 * @returns {import('../domain/gameplay.js').SocialPlatform}
 */
export function platformOf(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase()
    if (host === 'youtu.be' || host.endsWith('youtube.com')) return 'youtube'
    if (host.endsWith('twitch.tv')) return 'twitch'
    if (host.endsWith('tiktok.com')) return 'tiktok'
    if (host.endsWith('kick.com')) return 'kick'
    if (host.endsWith('facebook.com') || host.endsWith('fb.watch')) return 'facebook'
  } catch {
    /* Malformed or relative URL — fall through. */
  }
  // Uploaded clips are served from our own storage, so there is no third-party
  // player. `youtube` is wrong for those; GameplayVideo falls back to a direct
  // <video> for anything it cannot embed, which is what we want here.
  return 'other'
}

/** A stable colour per creator, so avatars do not change between renders. */
function avatarSeed(name) {
  let hash = 0
  for (const character of String(name)) hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  return hash
}

/**
 * One clip → one gameplay.
 * @param {object} clip a video from `/api/v1/gta6/videos`
 * @returns {object} the gameplay shape GTstar components consume
 */
export function clipToGameplay(clip) {
  const username = clip.username || clip.userId || 'anonymous'
  return {
    id: clip.videoId,
    creator: {
      id: clip.userId || username,
      username,
      displayName: username,
      avatarUrl: clip.userProfileImageUrl || undefined,
      // Clips have no channel model. The Twitch link a sharer optionally
      // attaches is the closest thing, so it stands in as the default channel.
      defaultChannelId: clip.userId || username,
      defaultChannelUrl: clip.twitchUrl || undefined,
      defaultChannelPlatform: clip.twitchUrl ? 'twitch' : undefined,
      avatarSeed: avatarSeed(username),
    },
    // A clip may carry only a caption, and GTstar's cards always render a
    // title, so fall back rather than showing an empty heading.
    title: clip.title || clip.caption || 'Untitled clip',
    description: clip.caption || undefined,
    thumbnailUrl: clip.thumbnailUrl || undefined,
    // Every clip on this site is GTA footage, which is the whole premise, so
    // defaulting the game is honest rather than lazy. Content type genuinely
    // is unknown — `gameplay` is the neutral bucket.
    gameCategory: 'gta',
    contentCategory: 'gameplay',
    platform: platformOf(clip.videoUrl || ''),
    sourceUrl: clip.videoUrl || '',
    views: Number(clip.views) || 0,
    upvoteCount: Number(clip.likes) || 0,
    commentsCount: Number(clip.commentsCount) || 0,
    // Clips are uploads, never livestreams. Kept so the live rail and the
    // `?live=true` filter have a field to read instead of undefined.
    isLive: false,
    postedAt: Number(clip.createdAt) || 0,
    createdAt: Number(clip.createdAt) || 0,
  }
}

/** Applies a position to each gameplay, 1-indexed, for the leaderboard rails. */
export function withPositions(gameplays) {
  return gameplays.map((gameplay, index) => ({ ...gameplay, position: index + 1 }))
}

/**
 * A usable still for a clip.
 *
 * The clips API returns `thumbnailUrl: null` for essentially everything, so
 * relying on it leaves the UI full of placeholder squares. YouTube exposes a
 * still at a predictable path with no API key, which covers most of the feed;
 * Twitch and the rest fall back to their own preview endpoints where those
 * exist, and to null where they do not so the caller can render a placeholder.
 */
export function thumbnailFor(gameplay) {
  if (gameplay?.thumbnailUrl) return gameplay.thumbnailUrl
  const url = gameplay?.sourceUrl
  if (!url) return null
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase()
    if (host === 'youtu.be') {
      const id = parsed.pathname.slice(1)
      return id ? `https://img.youtube.com/vi/${id}/hqdefault.jpg` : null
    }
    if (host.endsWith('youtube.com')) {
      const id = parsed.searchParams.get('v') || parsed.pathname.split('/').filter(Boolean).pop()
      return id ? `https://img.youtube.com/vi/${id}/hqdefault.jpg` : null
    }
    if (host.endsWith('twitch.tv')) {
      const handle = parsed.pathname.split('/').filter(Boolean)[0]
      return handle
        ? `https://static-cdn.jtvnw.net/previews-ttv/live_user_${handle.toLowerCase()}-440x248.jpg`
        : null
    }
  } catch {
    /* Malformed URL — the caller renders a placeholder. */
  }
  return null
}

/**
 * A clip we host ourselves, rather than a link to somebody's watch page.
 *
 * Lives here, beside the rest of the URL sniffing, because three places need
 * the same answer: the player picks <video> over an iframe, the card knows
 * there is no third-party still to fetch, and the link-preview function
 * decides whether a crawler can play the file (api/play-meta.js).
 */
export function isDirectVideo(url) {
  return /\.(mp4|webm|ogg|mov|m4v)(\?|$)/i.test(url || '')
}

/**
 * The MIME type to advertise for inline playback, or null when the file is
 * one social platforms will not decode in-feed.
 *
 * Deliberately narrower than isDirectVideo. A .mov or .ogg plays perfectly
 * well in our own <video> tag, but handing Facebook one produces an empty
 * player rather than a picture — worse than the thumbnail card it replaced.
 * So only the two formats that reliably play get og:video tags.
 */
export function inlineVideoType(url) {
  if (/\.mp4(\?|$)/i.test(url || '')) return 'video/mp4'
  if (/\.webm(\?|$)/i.test(url || '')) return 'video/webm'
  return null
}
