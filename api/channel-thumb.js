// A picture for a featured Twitch channel.
//
// The Featured channels row pointed straight at Twitch's public preview
// endpoint, which is the right thing for a channel that is streaming and the
// wrong thing for one that is not: offline, it serves a single dark grey tile
// with a camera glyph, identical for every channel. Eight of the nine featured
// channels are offline at any given moment, so the row read as a wall of
// broken images.
//
// Twitch says which case it is, cleanly, without credentials:
//
//   live    -> 200, and the body is the current frame
//   offline -> 302 to ttv-static/404_preview-440x248.jpg
//
// So: a live channel gets its real frame, and an offline one gets the
// channel's avatar, read from the og:image on its own page. An avatar is a
// real, recognisable picture of whose channel it is, which is the job the
// thumbnail was doing in that row anyway.
//
// No API credentials are used anywhere here, per the constraint on this
// feature. Both requests are to public URLs any browser could fetch.

import { twitchPreviewIsLive } from './_stills.js'

/** Twitch logins: letters, digits and underscore. Nothing else is fetched. */
const LOGIN = /^[a-zA-Z0-9_]{3,25}$/

const PREVIEW = (login) =>
  `https://static-cdn.jtvnw.net/previews-ttv/live_user_${login}-440x248.jpg`

/**
 * A live frame goes stale in seconds, so it is barely cached. An avatar is
 * effectively permanent, so it is cached hard — that is the common case, and
 * it keeps the row down to one lookup per channel per six hours.
 */
const LIVE_CACHE = 'public, max-age=0, s-maxage=60, stale-while-revalidate=300'
const AVATAR_CACHE = 'public, max-age=0, s-maxage=21600, stale-while-revalidate=86400'

export default async function handler(req, res) {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'www.mygtastar.com'
  const url = new URL(req.url, `https://${host}`)
  const login = (url.searchParams.get('login') || '').toLowerCase()

  // The login is interpolated into a URL, so it is validated rather than
  // trusted. Only twitch.tv and Twitch's CDN are ever contacted.
  if (!LOGIN.test(login)) return res.status(400).send('Bad login.')

  const live = await twitchPreviewIsLive(PREVIEW(login))
  if (live) {
    res.setHeader('Cache-Control', LIVE_CACHE)
    res.setHeader('Location', PREVIEW(login))
    return res.status(302).end()
  }

  const avatar = await channelAvatar(login)
  if (avatar) {
    res.setHeader('Cache-Control', AVATAR_CACHE)
    res.setHeader('Location', avatar)
    return res.status(302).end()
  }

  // Nothing to show. 404 lets the row fall back to its own initial-and-name
  // tile, which is better than Twitch's grey camera.
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300')
  return res.status(404).send('No preview.')
}

/**
 * The channel's avatar, from the og:image on its own page.
 *
 * Twitch rate-limits, and a throttled reply is a page with no tags rather than
 * an error - about one miss in three when asked repeatedly. One retry, because
 * a miss is a visibly broken tile and the answer is then cached for hours.
 */
async function channelAvatar(login) {
  return (await avatarOnce(login)) || (await avatarOnce(login))
}

async function avatarOnce(login) {
  try {
    const response = await fetch(`https://www.twitch.tv/${login}`, {
      // Twitch serves the tag-bearing version of the page to crawlers; a plain
      // fetch gets an app shell with nothing in the head.
      headers: {
        'user-agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
        accept: 'text/html',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok || !response.body) return null

    const decoder = new TextDecoder()
    let head = ''
    for await (const chunk of response.body) {
      head += decoder.decode(chunk, { stream: true })
      if (head.length > 128 * 1024 || head.includes('</head>')) break
    }

    const match = head.match(
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
    )
    const found = match?.[1]
    // Only Twitch's own CDN, so a compromised or redirected page cannot make
    // us point the row at somebody else's image.
    return found && /^https:\/\/static-cdn\.jtvnw\.net\//.test(found) ? found : null
  } catch {
    return null
  }
}
