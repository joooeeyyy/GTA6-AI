// Working out a real still for a clip, whatever platform it came from.
//
// This lives on its own because three callers need the identical answer and
// must never disagree:
//
//   - api/play-meta.js, for the og:image on a shared link
//   - api/clip-thumb.js, for the board cards, which were showing a black box
//     for every clip whose still cannot be derived from the URL alone
//   - anything added later that needs a picture for a clip
//
// It is deliberately server-side. TikTok needs an oEmbed call and a Twitch VOD
// needs its watch page read, and neither can happen in the browser: there is
// no CORS on either, and one request per card would be a poor trade anyway.
// Inline playback hinges on one question: can the crawler fetch and play the
// file itself? Facebook will play a media file it can download; it will not
// embed an iframe player from an unwhitelisted domain, which is why a YouTube
// or Twitch clip cannot be made to play in-feed from here however the tags
// are written. Those keep the large-image card, which works reliably.
// inlineVideoType() in clipsAdapter.js is the single answer, shared with the
// player so the two can never disagree about what is playable.


/**
 * A TikTok clip's still, via TikTok's oEmbed endpoint.
 *
 * TikTok is the one supported platform whose thumbnail cannot be worked out
 * from the URL — see the note in clipsAdapter's thumbnailFor. oEmbed needs no
 * key, and it resolves the vm./vt./t short links too, which carry no video id
 * at all, so a link straight from the phone's share sheet still gets a card.
 *
 * Timed out hard and swallowed on failure: a crawler is waiting on this
 * response, and a slow third party must cost the card its picture, never the
 * page. The result rides the same five-minute s-maxage as everything else
 * here, so this is not one request per scrape.
 *
 * The URL it returns is signed and will eventually expire. That is fine for a
 * card scraped now; it is the reason not to treat it as a durable thumbnail.
 */
async function tiktokStill(url) {
  try {
    const response = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`, {
      headers: { 'user-agent': 'gtstar-meta' },
      signal: AbortSignal.timeout(2500),
    })
    if (!response.ok) return null
    const data = await response.json()
    return typeof data?.thumbnail_url === 'string' ? data.thumbnail_url : null
  } catch {
    /* Offline, rate-limited, slow, or a private clip. Fall back to the poster. */
    return null
  }
}

/**
 * Upgrade a derived YouTube still from hqdefault to maxresdefault.
 *
 * hqdefault is 480x360. Facebook wants at least 1200x630 for a full-width
 * card and gives anything smaller a thumbnail-beside-the-text treatment,
 * which is a materially worse click target — the whole reason for wanting a
 * good preview. maxresdefault is 1280x720 but only exists for videos
 * uploaded at that resolution, so it has to be probed rather than assumed.
 *
 * YouTube answers a missing size with a 404 on this host, but has also been
 * known to return a tiny grey placeholder with a 200; the length check
 * rejects that. HEAD, so nothing is downloaded.
 */
async function upgradeYoutubeStill(still) {
  if (!/^https:\/\/img\.youtube\.com\/vi\//.test(still || '')) return null
  const maxres = still.replace(/\/[a-z]+default\.jpg$/, '/maxresdefault.jpg')
  if (maxres === still) return null
  try {
    const response = await fetch(maxres, { method: 'HEAD', signal: AbortSignal.timeout(1500) })
    const bytes = Number(response.headers.get('content-length') || 0)
    return response.ok && bytes > 2048 ? maxres : null
  } catch {
    return null
  }
}

/**
 * Hosts we are willing to fetch a watch page from.
 *
 * This matters more than it looks. The URL comes from whoever posted the
 * clip, and this function runs on our server — fetching it unrestricted is a
 * server-side request forgery hole, letting a poster point us at a cloud
 * metadata endpoint or something on a private network and read the result.
 * An allowlist of the five platforms we support closes that: a URL we will
 * not embed is also a URL we will not fetch.
 */
const SCRAPEABLE = new Set([
  'youtube.com',
  'youtu.be',
  'twitch.tv',
  'tiktok.com',
  'kick.com',
  'facebook.com',
  'fb.watch',
])

function scrapeAllowed(url) {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return false
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase()
    return [...SCRAPEABLE].some((domain) => host === domain || host.endsWith('.' + domain))
  } catch {
    return false
  }
}

/**
 * The still a platform puts on its own watch page.
 *
 * This is how every other link preview on the internet gets a picture, and it
 * needs no API key: fetch the page, read its og:image. It is the only keyless
 * route to a Twitch VOD or clip still — those live behind the Helix API
 * otherwise, and the URL-derived guess was producing Twitch's grey offline
 * placeholder for every one of them.
 *
 * Reads at most 256KB and stops at </head>, because a watch page is large and
 * the tags we want are near the top. Timed out and swallowed on failure: a
 * crawler is waiting, so a slow platform costs the card its picture, never
 * the page.
 */
async function sourcePageStill(url) {
  if (!scrapeAllowed(url)) return null
  // Twitch rate-limits, and a throttled response is a page with no tags in it
  // rather than an error — measured at roughly one miss in three when asked
  // repeatedly. A miss here is a visibly broken tile on the board, so it is
  // worth one more go before giving up.
  return (await scrapeStillOnce(url)) || (await scrapeStillOnce(url))
}

async function scrapeStillOnce(url) {
  try {
    const response = await fetch(url, {
      // Platforms serve the metadata-rich version of a page to crawlers, and
      // a plain fetch often gets an app-shell with no tags at all.
      headers: {
        'user-agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
        accept: 'text/html',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(3000),
    })
    if (!response.ok || !response.body) return null

    const decoder = new TextDecoder()
    let head = ''
    for await (const chunk of response.body) {
      head += decoder.decode(chunk, { stream: true })
      if (head.length > 256 * 1024 || head.includes('</head>')) break
    }

    const match =
      head.match(/<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["']/i) ||
      head.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) ||
      head.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i)
    const found = match?.[1]
    // A relative or data: og:image is no use to a crawler on another domain.
    return found && /^https:\/\//i.test(found) ? found : null
  } catch {
    /* Slow, blocked, geo-gated, or private. The caller falls back. */
    return null
  }
}

/**
 * The best still we can find for a clip, or null.
 *
 * Ordered cheapest-first, so the common cases cost nothing:
 *
 *   1. A stored thumbnail — uploads carry one now, and the backend can
 *      generate one for older clips (POST /videos/{id}/thumbnail).
 *   2. YouTube's predictable path, upgraded to maxresdefault when it exists,
 *      because Facebook only gives a full-width card to a large image.
 *   3. TikTok oEmbed, which also resolves its short share links.
 *   4. The watch page's own og:image — the only keyless route to a Twitch VOD
 *      or clip still, and it covers Kick and Facebook too.
 *
 * @param {{ thumbnailUrl?: string, sourceUrl?: string, platform?: string }} gameplay
 * @param {(g: object) => string | null} derive thumbnailFor from clipsAdapter
 */
export async function resolveStill(gameplay, derive) {
  let derived = derive(gameplay)

  // A derived Twitch channel preview is only worth anything while that
  // channel is streaming; offline it is the same grey tile for everyone, so
  // drop it and let the page scrape supply the channel's avatar instead.
  if (derived && !(await twitchPreviewIsLive(derived))) derived = null

  return (
    (derived && (await upgradeYoutubeStill(derived))) ||
    derived ||
    (gameplay.platform === 'tiktok' ? await tiktokStill(gameplay.sourceUrl) : null) ||
    (await sourcePageStill(gameplay.sourceUrl)) ||
    null
  )
}

export { tiktokStill, upgradeYoutubeStill, sourcePageStill, scrapeAllowed }

/**
 * Is a Twitch live-preview URL actually showing a stream?
 *
 * Twitch answers the preview endpoint with the current frame when a channel is
 * streaming, and with a redirect to one shared placeholder — a dark grey tile
 * with a camera glyph — when it is not. The status code alone distinguishes
 * them, provided the redirect is not followed.
 *
 * This is why a derived channel preview cannot simply be trusted: most
 * channels are offline most of the time, so trusting it puts the same grey
 * tile on every Twitch card.
 */
export async function twitchPreviewIsLive(previewUrl) {
  if (!/^https:\/\/static-cdn\.jtvnw\.net\/previews-ttv\//.test(previewUrl || '')) return true
  try {
    const response = await fetch(previewUrl, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(4000),
    })
    if (response.status !== 200) return false
    return !String(response.url || '').includes('404_preview')
  } catch {
    // Unreachable: keep the derived URL rather than dropping to a slower path.
    return true
  }
}
