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
import { thumbnailFor, clipToGameplay } from '../src/gtstar/data/clipsAdapter.js'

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
    // summary_large_image is what gets a full-width thumbnail rather than a
    // postage stamp beside the text.
    `<meta name="twitter:card" content="${meta.image ? 'summary_large_image' : 'summary'}" />`,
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
  }

  try {
    const response = await fetch(`${BACKEND}/api/v1/gta6/videos/${encodeURIComponent(id)}`)
    if (response.ok) {
      const clip = await response.json()
      // Reuse the same mapping and thumbnail derivation the client uses, so a
      // preview can never disagree with the page it links to.
      const gameplay = clipToGameplay(clip.video ?? clip)
      const creator = gameplay.creator?.displayName || 'a creator'
      meta = {
        title: `${gameplay.title} — ${SITE}`,
        description:
          gameplay.description ||
          `${gameplay.views.toLocaleString('en-US')} views · ${gameplay.upvoteCount.toLocaleString('en-US')} upvotes · posted by ${creator}. Upvote it on ${SITE}.`,
        url: `${origin}/play/${encodeURIComponent(gameplay.id)}`,
        image: absolute(thumbnailFor(gameplay) || FALLBACK_IMAGE, origin),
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
