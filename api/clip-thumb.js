// A real picture for a clip, for the board cards.
//
// The cards were showing a black box for any clip whose still cannot be worked
// out from its URL. That was most of the board: TikTok keeps its stills behind
// signed CDN URLs unrelated to the video id, and a Twitch VOD's still exists
// only on its watch page. Neither can be fetched from the browser — no CORS on
// either — so the card fell back to the dark tile and the play badge, which
// reads as a broken thumbnail rather than as an empty state.
//
// So the lookup happens here and the card just points an <img> at it. This
// redirects rather than proxying the bytes: the image is already on a CDN
// better at serving it than we are, and a 302 keeps this function's job down
// to "which URL", which is the only part that needs our logic.
//
// Deliberately the same resolver api/play-meta.js uses for og:image, so a
// board card and the share card it links to can never disagree.
import { thumbnailFor, clipToGameplay } from '../src/gtstar/data/clipsAdapter.js'
import { resolveStill } from './_stills.js'

const BACKEND =
  process.env.GTA6_BACKEND_URL || 'https://backendmatrend-production.up.railway.app'

/**
 * Half an hour at the edge.
 *
 * Not a day, which the stills themselves would justify: a TikTok oEmbed URL is
 * signed and expires, so a long-cached redirect would eventually point at a
 * 403. Thirty minutes is comfortably inside their lifetime while still meaning
 * the board costs one lookup per clip per half hour, not one per visitor.
 */
const CACHE = 'public, max-age=0, s-maxage=1800, stale-while-revalidate=3600'

export default async function handler(req, res) {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'www.mygtastar.com'
  const url = new URL(req.url, `https://${host}`)
  const id = url.searchParams.get('id')

  if (!id) return res.status(400).send('Missing id.')

  try {
    const response = await fetch(`${BACKEND}/api/v1/gta6/videos/${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) return notFound(res)

    const clip = await response.json()
    const still = await resolveStill(clipToGameplay(clip.video ?? clip), thumbnailFor)
    if (!still) return notFound(res)

    res.setHeader('Cache-Control', CACHE)
    res.setHeader('Location', still)
    return res.status(302).end()
  } catch {
    return notFound(res)
  }
}

/**
 * 404 rather than the site's poster.
 *
 * A 404 fires the card's onError, which falls back to the play badge on its
 * tile — the state the layout was designed for. Redirecting to the site advert
 * instead would squeeze a 1200x630 banner into a 118px thumbnail, which looks
 * worse than the empty state and tells the reader nothing about the clip.
 */
function notFound(res) {
  // Briefly, so a clip that gets a thumbnail a minute later is not stuck
  // looking broken for half an hour.
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=120')
  return res.status(404).send('No thumbnail.')
}
