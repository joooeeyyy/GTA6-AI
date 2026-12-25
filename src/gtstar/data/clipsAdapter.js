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

import { OFFLINE_MODE } from '../../config/offline.js'

/**
 * Does `host` sit on `domain`?
 *
 * The obvious host.endsWith('tiktok.com') is wrong: it also matches
 * notiktok.com, and the same held for every platform here. A subdomain match
 * needs the dot, or an attacker-registered lookalike gets labelled — and
 * badged — as the real thing.
 */
function onDomain(host, domain) {
  return host === domain || host.endsWith('.' + domain)
}

/** Normalised host, or null when the URL will not parse at all. */
function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase()
  } catch {
    /* Malformed or relative URL. */
    return null
  }
}

/**
 * Which player GTstar should embed. Derived from the host rather than stored,
 * since clips only ever carry a raw URL.
 * @returns {import('../domain/gameplay.js').SocialPlatform}
 */
export function platformOf(url) {
  const host = hostOf(url)
  if (host) {
    if (host === 'youtu.be' || onDomain(host, 'youtube.com')) return 'youtube'
    if (onDomain(host, 'twitch.tv')) return 'twitch'
    if (onDomain(host, 'tiktok.com')) return 'tiktok'
    if (onDomain(host, 'kick.com')) return 'kick'
    if (onDomain(host, 'facebook.com') || onDomain(host, 'fb.watch')) return 'facebook'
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
 * twitch.tv paths that are site routes, not channel names.
 *
 * Without this, thumbnailFor would read the first path segment of
 * /videos/<id> as a channel and build a preview URL for a channel called
 * "videos".
 */
const TWITCH_RESERVED_PATHS = new Set([
  'videos',
  'video',
  'clips',
  'directory',
  'settings',
  'subscriptions',
  'following',
  'downloads',
  'friends',
  'inventory',
  'wallet',
  'drops',
  'turbo',
  'prime',
  'jobs',
  'team',
  'teams',
  'products',
  'popout',
  'embed',
  'p',
  'u',
])

/**
 * A usable still for a clip.
 *
 * The clips API returns `thumbnailUrl: null` for essentially everything, so
 * relying on it leaves the UI full of placeholder squares. YouTube exposes a
 * still at a predictable path with no API key, so that one is free.
 *
 * Everything else returns null, and null here does not mean "no picture" — it
 * means "not knowable from the URL". TikTok needs an oEmbed call and Twitch
 * needs its page read or a live check, none of which can happen in a
 * synchronous function in the browser. Callers that can afford a request
 * should fall back to api/clip-thumb.js, which answers the same question with
 * the network available; the ones that cannot render a placeholder.
 */
export function thumbnailFor(gameplay) {
  if (gameplay?.thumbnailUrl) return gameplay.thumbnailUrl
  // Offline: only stills stored on this device; never a remote image CDN.
  if (OFFLINE_MODE) return null
  const url = gameplay?.sourceUrl
  if (!url) return null
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase()
    if (host === 'youtu.be') {
      const id = parsed.pathname.slice(1)
      return id ? `https://img.youtube.com/vi/${id}/hqdefault.jpg` : null
    }
    if (onDomain(host, 'youtube.com')) {
      const id = parsed.searchParams.get('v') || parsed.pathname.split('/').filter(Boolean).pop()
      return id ? `https://img.youtube.com/vi/${id}/hqdefault.jpg` : null
    }
    if (onDomain(host, 'twitch.tv')) {
      // Nothing derivable, for any Twitch URL.
      //
      // /videos/<id> was being read as a channel named "videos", producing a
      // live_user_videos URL — which resolves, to Twitch's grey offline tile,
      // the same 4KB image it serves for any unknown name.
      //
      // A bare /<channel> does have a derivable preview, but only while that
      // channel is streaming; offline it is that same grey tile, and most
      // channels are offline most of the time. Whether a channel is live can
      // only be learnt from a request, so the whole decision belongs to the
      // server: api/_stills.js checks it and falls back to the channel's
      // avatar, and api/clip-thumb.js serves the answer to the cards.
      return null
    }
    // No TikTok branch, and there cannot be one: TikTok stills live behind
    // signed tiktokcdn URLs with no derivable relationship to the video id,
    // unlike YouTube and Twitch above. The only keyless route is TikTok's
    // oEmbed endpoint, which is a network call — fine server-side, where
    // api/play-meta.js uses it for the share card, but not worth one request
    // per card in the feed. TikTok cards show the play badge on its own.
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
  // blob: URLs are clips uploaded to this device (see src/offline/storage.js).
  if (/^blob:/i.test(url || '')) return true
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

/**
 * The numeric id TikTok's embed player needs, or null.
 *
 * Four forms turn up in pasted links, and the port only handled the first:
 *
 *   /@user/video/<id>   what the TikTok website's "copy link" produces
 *   /v/<id>.html        the older mobile form, still circulating
 *   /embed/v2/<id>      an already-embeddable URL, pasted as-is
 *   /player/v1/<id>     ditto
 *
 * Photo posts (/@user/photo/<id>) are deliberately excluded: they carry a
 * TikTok id but there is no video behind them, so embedding one yields a
 * dead player.
 */
export function tiktokVideoId(url) {
  try {
    const parsed = new URL(url)
    if (!onDomain(hostOf(url) || '', 'tiktok.com')) return null
    const match = parsed.pathname.match(/\/(?:video|v|embed\/v2|player\/v1)\/(\d{6,})/)
    return match ? match[1] : null
  } catch {
    return null
  }
}

/**
 * True for TikTok's share links, which carry no id at all.
 *
 * This is the form the phone app's share sheet produces, so it is the one
 * most people actually paste — and the slug is opaque, resolvable only by
 * asking TikTok. Callers that can make a network request (api/play-meta.js)
 * resolve it through oEmbed; callers that cannot treat it as an un-embeddable
 * link rather than guessing.
 */
export function isTiktokShortLink(url) {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase()
    if (host === 'vm.tiktok.com' || host === 'vt.tiktok.com') {
      return /^\/[\w-]+\/?$/.test(parsed.pathname)
    }
    if (onDomain(host, 'tiktok.com')) return /^\/t\/[\w-]+\/?$/.test(parsed.pathname)
    return false
  } catch {
    return false
  }
}

/**
 * What Twitch can embed for a URL, or null.
 *
 * The player takes a different parameter for each kind of thing, and the URL
 * is the only way to tell them apart:
 *
 *   /videos/<id>            a VOD      -> ?video=<id>
 *   /<channel>/clip/<slug>  a clip     -> ?clip=<slug>
 *   clips.twitch.tv/<slug>  a clip     -> ?clip=<slug>
 *   /<channel>              a channel  -> ?channel=<channel>
 *
 * Without this, a shared VOD had no embeddable form at all and the clip page
 * fell back to a static tile with an "open in a new tab" link.
 */
export function twitchEmbed(url) {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase()
    if (!onDomain(host, 'twitch.tv')) return null

    const segments = parsed.pathname.split('/').filter(Boolean)
    if (host === 'clips.twitch.tv' && segments.length === 1) {
      return { kind: 'clip', id: segments[0] }
    }
    const videoIndex = segments.indexOf('videos')
    if (videoIndex >= 0 && /^\d+$/.test(segments[videoIndex + 1] || '')) {
      return { kind: 'video', id: segments[videoIndex + 1] }
    }
    const clipIndex = segments.indexOf('clip')
    if (clipIndex >= 0 && segments[clipIndex + 1]) {
      return { kind: 'clip', id: segments[clipIndex + 1] }
    }
    const channel = segments.length === 1 ? segments[0].toLowerCase() : null
    if (channel && !TWITCH_RESERVED_PATHS.has(channel)) {
      return { kind: 'channel', id: channel }
    }
    return null
  } catch {
    return null
  }
}
