// Everything the player needs that can only be worked out server-side.
//
// Right now that means one thing: TikTok share links. The link the TikTok app
// produces — tiktok.com/t/ZT..., or vm./vt. — carries an opaque slug and no
// video id, and TikTok's player takes only the numeric id. So a clip posted
// from a phone had no embeddable form, and the clip page fell back to a static
// tile with an "open in a new tab" link. That is what was rendering as a black
// box on the shared-link page.
//
// TikTok's oEmbed endpoint resolves the slug and hands back embed_product_id,
// which is exactly the id the player wants. No credentials, and it is the only
// keyless way to do it — the browser cannot, because oEmbed sends no CORS
// headers, which is why this is a function and not a fetch from the component.
import { clipToGameplay, tiktokVideoId, isTiktokShortLink } from '../src/gtstar/data/clipsAdapter.js'

const BACKEND =
  process.env.GTA6_BACKEND_URL || 'https://backendmatrend-production.up.railway.app'

/**
 * A day at the edge.
 *
 * A slug always resolves to the same video, so this answer never changes; the
 * thumbnail alongside it is signed and shorter-lived, but the caller treats
 * that as a hint and the board has its own thumbnail route anyway.
 */
const CACHE = 'public, max-age=0, s-maxage=86400, stale-while-revalidate=604800'

export default async function handler(req, res) {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'www.mygtastar.com'
  const url = new URL(req.url, `https://${host}`)
  const id = url.searchParams.get('id')

  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  if (!id) return res.status(400).send(JSON.stringify({ error: 'Missing id.' }))

  try {
    const response = await fetch(`${BACKEND}/api/v1/gta6/videos/${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) return miss(res, 'Clip not found.')

    const clip = await response.json()
    const gameplay = clipToGameplay(clip.video ?? clip)

    // Only the case the browser cannot handle itself. A full /@user/video/<id>
    // link already carries the id, and the component reads it locally rather
    // than waiting on a request.
    if (gameplay.platform !== 'tiktok' || tiktokVideoId(gameplay.sourceUrl)) {
      return miss(res, 'Nothing to resolve for this clip.')
    }
    if (!isTiktokShortLink(gameplay.sourceUrl)) {
      return miss(res, 'Not a TikTok share link.')
    }

    const resolved = await tiktokOembed(gameplay.sourceUrl)
    if (!resolved?.embedId) return miss(res, 'TikTok would not resolve that link.')

    res.setHeader('Cache-Control', CACHE)
    return res.status(200).send(
      JSON.stringify({
        platform: 'tiktok',
        embedId: resolved.embedId,
        thumbnailUrl: resolved.thumbnailUrl || null,
        author: resolved.author || null,
      }),
    )
  } catch {
    return miss(res, 'Could not resolve that clip.')
  }
}

/**
 * Resolve a share link to its numeric id.
 *
 * Retried once: TikTok throttles, and a throttled reply is a non-JSON body
 * rather than an error status. A miss here is a clip that will not play, and
 * the answer is then cached for a day, so the second attempt is cheap.
 */
async function tiktokOembed(sourceUrl) {
  return (await oembedOnce(sourceUrl)) || (await oembedOnce(sourceUrl))
}

async function oembedOnce(sourceUrl) {
  try {
    const response = await fetch(
      `https://www.tiktok.com/oembed?url=${encodeURIComponent(sourceUrl)}`,
      { headers: { 'user-agent': 'gtstar-meta' }, signal: AbortSignal.timeout(5000) },
    )
    if (!response.ok) return null
    const data = await response.json()
    // embed_product_id is the id the player takes. Checked as a digit string
    // because it goes straight into a player URL.
    const embedId = String(data?.embed_product_id || '')
    if (!/^\d{6,}$/.test(embedId)) return null
    return {
      embedId,
      thumbnailUrl: typeof data?.thumbnail_url === 'string' ? data.thumbnail_url : null,
      author: typeof data?.author_name === 'string' ? data.author_name : null,
    }
  } catch {
    return null
  }
}

/** Not an error the caller should retry — it just has nothing to embed. */
function miss(res, message) {
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300')
  return res.status(404).send(JSON.stringify({ error: message }))
}
