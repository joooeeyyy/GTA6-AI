// Per-clip link previews for /play/:id.
//
// The problem: this is a client-rendered SPA, so index.html ships one set of
// static OG tags for every route. Crawlers do not run the bundle, so a clip
// link pasted into Discord, X or WhatsApp showed the generic site card — no
// title, no thumbnail. A bare URL gets opened far less than one with a
// picture on it, which undercuts the whole point of a share button.
//
// The fix: /play/:id is rewritten here (see vercel.json), and this returns
// the real index.html with the clip's own title, description and thumbnail
// swapped into the head.
//
// Deliberately NOT user-agent sniffing for bots. Serving crawlers different
// HTML from people is fragile — the bot list is never complete, and it is
// indistinguishable from cloaking. Everyone gets the same document; real
// visitors simply never look at the head, because the bundle takes over.
import { thumbnailFor, clipToGameplay, inlineVideoType } from '../src/gtstar/data/clipsAdapter.js'

const BACKEND =
  process.env.GTA6_BACKEND_URL || 'https://backendmatrend-production.up.railway.app'

const SITE = 'GTstar'
const FALLBACK_IMAGE = '/mygtastar-ad-poster.jpg'

/** Anything interpolated into the head has to be inert. */
function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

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
/** Absolute, because crawlers will not resolve a relative og:image. */
function absolute(url, origin) {
  if (!url) return null
  return url.startsWith('http') ? url : `${origin}${url.startsWith('/') ? '' : '/'}${url}`
}

/**
 * Replace the head's title and OG tags with this clip's.
 *
 * Works on whatever index.html the current build produced, so the hashed
 * script and style tags are preserved untouched — hardcoding a shell here
 * would break on every deploy.
 */
function injectMeta(html, meta) {
  const tags = [
    `<title>${escapeHtml(meta.title)}</title>`,
    `<meta name="description" content="${escapeHtml(meta.description)}" />`,
    `<meta property="og:site_name" content="${SITE}" />`,
    `<meta property="og:type" content="video.other" />`,
    `<meta property="og:title" content="${escapeHtml(meta.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(meta.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(meta.url)}" />`,
    meta.image ? `<meta property="og:image" content="${escapeHtml(meta.image)}" />` : '',
    // Inline playback, for clips we host ourselves. secure_url is the one
    // Facebook actually reads; plain og:video is kept for older scrapers.
    meta.video ? `<meta property="og:video" content="${escapeHtml(meta.video)}" />` : '',
    meta.video ? `<meta property="og:video:secure_url" content="${escapeHtml(meta.video)}" />` : '',
    meta.video ? `<meta property="og:video:type" content="${escapeHtml(meta.videoType)}" />` : '',
    meta.video ? `<meta property="og:video:width" content="1280" />` : '',
    meta.video ? `<meta property="og:video:height" content="720" />` : '',
    // A player card asks the platform to play the file rather than show a
    // still; summary_large_image is what gets a full-width thumbnail rather
    // than a postage stamp beside the text. Without a video it has to stay an
    // image card, or the card renders empty.
    `<meta name="twitter:card" content="${
      meta.video ? 'player' : meta.image ? 'summary_large_image' : 'summary'
    }" />`,
    meta.video ? `<meta name="twitter:player:stream" content="${escapeHtml(meta.video)}" />` : '',
    meta.video ? `<meta name="twitter:player:stream:content_type" content="${escapeHtml(meta.videoType)}" />` : '',
    meta.video ? `<meta name="twitter:player:width" content="1280" />` : '',
    meta.video ? `<meta name="twitter:player:height" content="720" />` : '',
    `<meta name="twitter:title" content="${escapeHtml(meta.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(meta.description)}" />`,
    meta.image ? `<meta name="twitter:image" content="${escapeHtml(meta.image)}" />` : '',
  ]
    .filter(Boolean)
    .join('\n    ')

  return html
    // Drop the static ones so a crawler does not see two of each and pick the
    // site-wide value.
    .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
    .replace(/<meta\s+name="description"[\s\S]*?\/>\s*/i, '')
    .replace(/<meta\s+property="og:[^"]*"[\s\S]*?\/>\s*/gi, '')
    .replace('</head>', `  ${tags}\n  </head>`)
}

export default async function handler(req, res) {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'www.mygtastar.com'
  const origin = `https://${host}`

  // The rewrite passes ?id=, but fall back to parsing the path so the
  // function still works if called directly.
  const url = new URL(req.url, origin)
  const id = url.searchParams.get('id') || url.pathname.split('/').filter(Boolean).pop()

  // Always serve the app, whatever happens below. A metadata failure must
  // never turn a clip link into an error page.
  let html
  try {
    const shell = await fetch(`${origin}/index.html`, {
      headers: { 'user-agent': 'gtstar-meta' },
    })
    html = await shell.text()
  } catch {
    res.setHeader('Location', `/?clip=${encodeURIComponent(id || '')}`)
    return res.status(302).end()
  }

  let meta = {
    title: `Gameplay on ${SITE}`,
    description: 'Post your gaming clip, get upvoted, climb the board.',
    url: `${origin}/play/${encodeURIComponent(id || '')}`,
    image: absolute(FALLBACK_IMAGE, origin),
    video: null,
    videoType: null,
  }

  try {
    const response = await fetch(`${BACKEND}/api/v1/gta6/videos/${encodeURIComponent(id)}`)
    if (response.ok) {
      const clip = await response.json()
      // Reuse the same mapping and thumbnail derivation the client uses, so a
      // preview can never disagree with the page it links to.
      const gameplay = clipToGameplay(clip.video ?? clip)
      const creator = gameplay.creator?.displayName || 'a creator'
      // Null for anything we do not host, which is most of the board.
      const videoType = inlineVideoType(gameplay.sourceUrl)
      // Cheapest trustworthy source first, network last.
      //
      //  1. A stored thumbnail. Uploads now extract a frame in the browser
      //     and send one, so our own clips have a real still rather than the
      //     site poster. thumbnailFor returns it untouched when present.
      //  2. YouTube's predictable still path — free, instant, no request.
      //     Upgraded to maxresdefault where that exists, because Facebook
      //     only gives a full-width card to roughly 1200x630 or larger.
      //  3. TikTok oEmbed, which also resolves its short links.
      //  4. The watch page's own og:image. Covers Twitch VODs and clips,
      //     Kick and Facebook, none of which can be derived from the URL.
      const derived = thumbnailFor(gameplay)
      const still =
        (derived && (await upgradeYoutubeStill(derived))) ||
        derived ||
        (gameplay.platform === 'tiktok' ? await tiktokStill(gameplay.sourceUrl) : null) ||
        (await sourcePageStill(gameplay.sourceUrl))
      meta = {
        title: `${gameplay.title} — ${SITE}`,
        description:
          gameplay.description ||
          `${gameplay.views.toLocaleString('en-US')} views · ${gameplay.upvoteCount.toLocaleString('en-US')} upvotes · posted by ${creator}. Upvote it on ${SITE}.`,
        url: `${origin}/play/${encodeURIComponent(gameplay.id)}`,
        image: absolute(still || FALLBACK_IMAGE, origin),
        // Only our own uploads. A third-party watch page is not a media file,
        // so advertising it as og:video would produce a broken card rather
        // than a playing one.
        video: videoType ? gameplay.sourceUrl : null,
        videoType,
      }
    }
  } catch {
    /* Keep the generic card rather than failing the page. */
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  // Short shared cache so a crawler re-fetch is cheap, but an edited clip
  // title is not pinned for hours.
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=600')
  return res.status(200).send(injectMeta(html, meta))
}
