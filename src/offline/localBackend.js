// In-browser replacement for the former MatrendBackEnd (Railway) and Vercel
// serverless routes. installLocalBackend() wraps window.fetch so that every
// same-origin request to /api/... is answered here from browser storage, and
// nothing under /api ever reaches the network. Other requests (the map SVG,
// roads.json, bundled assets) pass through to the normal fetch.
//
// The response shapes mirror the old REST API (see src/config/api.js), so the
// client modules in src/api/ are unchanged apart from upload helpers that
// used XMLHttpRequest.
//
// This is single-device storage: there is no shared feed, chat or traffic
// across users. Admin routes accept any caller, because the only person who
// can reach this "server" is whoever is using the browser.

import { readJson, writeJson, newId, putBlob, deleteBlob, resolveBlobUrl, BLOB_SCHEME } from './storage.js'
import { askAssistant } from './assistant.js'
import { currentMap, currentMissions } from './seed.js'

const MAX_TEXT = 500
const MAX_UPLOAD_BYTES = 200 * 1024 * 1024

// ---------------------------------------------------------------------------
// Response helpers
// ---------------------------------------------------------------------------

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
const ok = (extra = {}) => json({ ok: true, ...extra })
const notFound = (what = 'Not found') => json({ error: what }, 404)
const badRequest = (msg) => json({ error: msg }, 400)
const unavailable = (msg) => json({ error: msg, offline: true }, 503)

async function readBody(request) {
  const type = request.headers.get('Content-Type') || ''
  if (type.includes('multipart/form-data')) return request.formData()
  const text = await request.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

function field(body, key) {
  if (body instanceof FormData) {
    const v = body.get(key)
    return typeof v === 'string' ? v : v ?? undefined
  }
  return body?.[key]
}

// The local auth hands out `local:<email>` bearer tokens; read them back to
// attribute likes and comments the way the server used the Firebase token.
function callerOf(request) {
  const header = request.headers.get('Authorization') || ''
  const m = header.match(/^Bearer local:(.+)$/)
  if (!m) return null
  const email = m[1]
  return { userId: email.split('@')[0], username: email.split('@')[0] }
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

// Store an uploaded File and return the reference to save on the record.
async function storeFile(file) {
  if (!(file instanceof Blob)) throw new Error('No file in the upload.')
  if (file.size > MAX_UPLOAD_BYTES) throw new Error(`Files over ${MAX_UPLOAD_BYTES / 1024 / 1024}MB are not accepted.`)
  return putBlob(file)
}

// Swap `local-blob:` references for object URLs on the way out.
async function withUrls(record, keys) {
  const out = { ...record }
  for (const k of keys) {
    if (typeof out[k] === 'string' && out[k].startsWith(BLOB_SCHEME)) out[k] = await resolveBlobUrl(out[k])
  }
  return out
}

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

const load = {
  map: currentMap,
  missions: currentMissions,
  progress: () => readJson('progress.v1', {}),
  videos: () => readJson('videos.v1', []),
  comments: () => readJson('comments.v1', {}),
  likes: () => readJson('likes.v1', {}),
  pinMedia: () => readJson('pinMedia.v1', {}),
  chat: () => readJson('chat.v1', []),
  visits: () => readJson('visits.v1', {}),
}
const save = {
  map: (v) => writeJson('map.v1', v),
  missions: (v) => writeJson('missions.v1', v),
  progress: (v) => writeJson('progress.v1', v),
  videos: (v) => writeJson('videos.v1', v),
  comments: (v) => writeJson('comments.v1', v),
  likes: (v) => writeJson('likes.v1', v),
  pinMedia: (v) => writeJson('pinMedia.v1', v),
  chat: (v) => writeJson('chat.v1', v),
  visits: (v) => writeJson('visits.v1', v),
}

function createVideo(fields) {
  const videos = load.videos()
  const video = {
    videoId: newId('clip'),
    videoUrl: fields.videoUrl,
    title: cleanText(fields.title),
    caption: cleanText(fields.caption),
    twitchUrl: cleanText(fields.twitchUrl) || null,
    thumbnailUrl: fields.thumbnailUrl || null,
    userId: fields.userId || 'anonymous',
    username: fields.username || fields.userId || 'anonymous',
    userProfileImageUrl: fields.userProfileImageUrl || '',
    likes: 0,
    views: 0,
    commentsCount: 0,
    createdAt: Date.now(),
  }
  videos.unshift(video)
  save.videos(videos)
  return video
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

const routes = []
function route(method, pattern, handler) {
  const keys = []
  const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)' })}$`)
  routes.push({ method, re, keys, handler })
}

const V1 = '/api/v1/gta6'

// --- map & missions --------------------------------------------------------
route('GET', `${V1}/map`, () => json(load.map()))
route('PUT', `${V1}/map`, async ({ request }) => {
  const doc = await readBody(request)
  if (!doc || !Array.isArray(doc.layers)) return badRequest('Map document must include layers.')
  save.map(doc)
  return ok()
})
route('GET', `${V1}/missions`, () => json(load.missions()))
route('PUT', `${V1}/missions`, async ({ request }) => {
  const doc = await readBody(request)
  if (!doc || !Array.isArray(doc.missions)) return badRequest('Missions document must include missions.')
  save.missions(doc)
  return ok()
})

// --- progress --------------------------------------------------------------
route('GET', `${V1}/progress/:userId`, ({ params }) => {
  const entry = load.progress()[params.userId]
  return entry ? json(entry) : notFound()
})
route('PUT', `${V1}/progress/:userId`, async ({ params, request }) => {
  const body = await readBody(request)
  const all = load.progress()
  all[params.userId] = { found: body.found && typeof body.found === 'object' ? body.found : {}, updatedAt: Date.now() }
  save.progress(all)
  return ok()
})

// --- clips -----------------------------------------------------------------
route('GET', `${V1}/videos`, async ({ url }) => {
  const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit')) || 20))
  const after = url.searchParams.get('lastVideoId')
  const all = load.videos()
  const start = after ? all.findIndex((v) => v.videoId === after) + 1 : 0
  const page = await Promise.all(all.slice(start, start + limit).map((v) => withUrls(v, ['videoUrl', 'thumbnailUrl'])))
  return json({ videos: page, count: page.length, lastVideoId: page.at(-1)?.videoId })
})
route('POST', `${V1}/videos`, async ({ request }) => {
  const body = await readBody(request)
  if (!cleanText(body.videoUrl)) return badRequest('A video URL is required.')
  return json(createVideo(body), 201)
})
route('POST', `${V1}/videos/upload`, async ({ request }) => {
  const form = await readBody(request)
  try {
    const ref = await storeFile(form.get?.('file'))
    return json({ ok: true, publicId: ref, videoUrl: await resolveBlobUrl(ref), storedAs: ref, provider: 'local' })
  } catch (err) {
    return badRequest(err.message)
  }
})
route('POST', `${V1}/videos/upload-and-share`, async ({ request }) => {
  const form = await readBody(request)
  let ref
  try {
    ref = await storeFile(form.get?.('file'))
  } catch (err) {
    return badRequest(err.message)
  }
  const fields = {}
  for (const k of ['title', 'caption', 'twitchUrl', 'thumbnailUrl', 'userId', 'username', 'userProfileImageUrl']) fields[k] = field(form, k)
  const video = createVideo({ ...fields, videoUrl: ref })
  return json(await withUrls(video, ['videoUrl', 'thumbnailUrl']), 201)
})
route('POST', `${V1}/videos/thumbnails/backfill`, () => json({ scanned: 0, filled: 0, skipped: 0, failed: 0, results: [] }))
route('GET', `${V1}/videos/:id`, async ({ params }) => {
  const v = load.videos().find((x) => x.videoId === params.id)
  return v ? json(await withUrls(v, ['videoUrl', 'thumbnailUrl'])) : notFound('Clip not found.')
})
route('DELETE', `${V1}/videos/:id`, async ({ params }) => {
  const videos = load.videos()
  const i = videos.findIndex((x) => x.videoId === params.id)
  if (i < 0) return notFound('Clip not found.')
  const [gone] = videos.splice(i, 1)
  save.videos(videos)
  const comments = load.comments()
  delete comments[params.id]
  save.comments(comments)
  await deleteBlob(gone.videoUrl)
  await deleteBlob(gone.thumbnailUrl)
  return ok()
})
route('POST', `${V1}/videos/:id/thumbnail`, async ({ params, request }) => {
  const videos = load.videos()
  const v = videos.find((x) => x.videoId === params.id)
  if (!v) return notFound('Clip not found.')
  const body = await readBody(request)
  const file = body instanceof FormData ? body.get('file') : null
  if (!file) return unavailable('Automatic poster frames need the server-side ffmpeg, which is not available offline. Pick an image instead.')
  await deleteBlob(v.thumbnailUrl)
  v.thumbnailUrl = await storeFile(file)
  save.videos(videos)
  return json({ thumbnailUrl: await resolveBlobUrl(v.thumbnailUrl) })
})
for (const action of ['like', 'unlike', 'view']) {
  route('POST', `${V1}/videos/:id/${action}`, ({ params, request }) => {
    const videos = load.videos()
    const v = videos.find((x) => x.videoId === params.id)
    if (!v) return notFound('Clip not found.')
    if (action === 'view') {
      v.views = (v.views || 0) + 1
    } else {
      const who = callerOf(request)
      if (!who) return json({ error: 'Sign in to upvote.', code: 'sign_in_required' }, 401)
      const likes = load.likes()
      const voters = new Set(likes[v.videoId] || [])
      if (action === 'like') voters.add(who.userId)
      else voters.delete(who.userId)
      likes[v.videoId] = [...voters]
      save.likes(likes)
      v.likes = voters.size
    }
    save.videos(videos)
    return ok()
  })
}
route('GET', `${V1}/videos/:id/comments`, ({ params, url }) => {
  const limit = Number(url.searchParams.get('limit')) || 50
  const list = (load.comments()[params.id] || []).slice(0, limit)
  return json({ comments: list, count: list.length })
})
route('POST', `${V1}/videos/:id/comments`, async ({ params, request }) => {
  const body = await readBody(request)
  const text = cleanText(body.text)
  if (!text) return badRequest('Comment text is required.')
  if (text.length > MAX_TEXT) return badRequest(`Comments are limited to ${MAX_TEXT} characters.`)
  const videos = load.videos()
  const v = videos.find((x) => x.videoId === params.id)
  if (!v) return notFound('Clip not found.')
  const who = callerOf(request) || { userId: 'anonymous', username: 'anonymous' }
  const id = newId('cmt')
  const comment = { id, commentId: id, videoId: v.videoId, text, ...who, userProfileImageUrl: '', createdAt: Date.now() }
  const all = load.comments()
  all[v.videoId] = [comment, ...(all[v.videoId] || [])]
  save.comments(all)
  v.commentsCount = all[v.videoId].length
  save.videos(videos)
  return json(comment, 201)
})

// --- pin media -------------------------------------------------------------
route('GET', `${V1}/pins/media-counts`, () => {
  const counts = {}
  for (const [markerId, list] of Object.entries(load.pinMedia())) if (list.length) counts[markerId] = list.length
  return json({ counts, count: Object.keys(counts).length })
})
route('GET', `${V1}/pins/:markerId/media`, async ({ params }) => {
  const list = await Promise.all((load.pinMedia()[params.markerId] || []).map((m) => withUrls(m, ['url'])))
  return json({ media: list, count: list.length })
})
route('POST', `${V1}/pins/:markerId/media`, async ({ params, request }) => {
  const form = await readBody(request)
  const file = form.get?.('file')
  let ref
  try {
    ref = await storeFile(file)
  } catch (err) {
    return badRequest(err.message)
  }
  const item = {
    mediaId: newId('media'),
    markerId: params.markerId,
    kind: (file.type || '').startsWith('video/') ? 'video' : 'image',
    url: ref,
    comment: cleanText(field(form, 'comment')),
    userId: field(form, 'userId') || 'anonymous',
    username: field(form, 'username') || field(form, 'userId') || 'anonymous',
    createdAt: Date.now(),
  }
  const all = load.pinMedia()
  all[params.markerId] = [item, ...(all[params.markerId] || [])]
  save.pinMedia(all)
  return json(await withUrls(item, ['url']), 201)
})
route('DELETE', `${V1}/pins/:markerId/media/:mediaId`, async ({ params }) => {
  const all = load.pinMedia()
  const list = all[params.markerId] || []
  const i = list.findIndex((m) => m.mediaId === params.mediaId)
  if (i < 0) return notFound()
  const [gone] = list.splice(i, 1)
  save.pinMedia(all)
  await deleteBlob(gone.url)
  return ok()
})

// --- chat room -------------------------------------------------------------
route('GET', `${V1}/chat/messages`, ({ url }) => {
  const after = Number(url.searchParams.get('after')) || 0
  const limit = Number(url.searchParams.get('limit')) || 100
  const list = load.chat().filter((m) => m.createdAt > after).slice(-limit)
  return json({ messages: list, count: list.length })
})
route('POST', `${V1}/chat/messages`, async ({ request }) => {
  const body = await readBody(request)
  const text = cleanText(body.text)
  if (!text) return badRequest('Message text is required.')
  if (text.length > MAX_TEXT) return badRequest(`Messages are limited to ${MAX_TEXT} characters.`)
  const msg = {
    messageId: newId('msg'),
    text,
    userId: body.userId || 'anonymous',
    username: body.username || body.userId || 'anonymous',
    userProfileImageUrl: body.userProfileImageUrl || '',
    createdAt: Date.now(),
  }
  const list = load.chat()
  list.push(msg)
  save.chat(list.slice(-500))
  return json(msg, 201)
})
route('DELETE', `${V1}/chat/messages/:id`, ({ params }) => {
  const list = load.chat()
  const next = list.filter((m) => m.messageId !== params.id)
  if (next.length === list.length) return notFound()
  save.chat(next)
  return ok()
})

// --- visits ----------------------------------------------------------------
const today = () => new Date().toISOString().slice(0, 10)
route('POST', `${V1}/visits`, async ({ request }) => {
  const { page = 'unknown' } = await readBody(request)
  const all = load.visits()
  const day = (all[today()] ||= { pageviews: 0, pages: {} })
  day.pageviews++
  day.pages[page] = (day.pages[page] || 0) + 1
  save.visits(all)
  return new Response(null, { status: 204 })
})
route('GET', `${V1}/visits/daily`, ({ url }) => {
  const days = Math.max(1, Math.min(365, Number(url.searchParams.get('days')) || 30))
  const all = load.visits()
  const rows = []
  const pageTotals = {}
  let totalPageviews = 0
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10)
    const day = all[date]
    const pageviews = day?.pageviews || 0
    totalPageviews += pageviews
    for (const [p, n] of Object.entries(day?.pages || {})) pageTotals[p] = (pageTotals[p] || 0) + n
    // One device, so every active day has exactly one unique visitor.
    rows.push({ date, pageviews, uniques: pageviews ? 1 : 0 })
  }
  return json({ totalPageviews, totalUniques: rows.some((r) => r.uniques) ? 1 : 0, pageTotals, rows })
})

// --- Discord (external platform: disabled offline) --------------------------
const DISCORD_OFF = { guild: {}, channels: [], channelsAvailable: false, countsAvailable: false, inviteValid: false, offline: true }
route('GET', `${V1}/discord/channels`, () => json({ data: DISCORD_OFF }))
route('GET', `${V1}/discord/status/:userId`, () => json({ data: { joined: false, clicked: false, offline: true } }))
route('POST', `${V1}/discord/click`, () => ok())
route('GET', `${V1}/discord/messages`, () => json({ data: { messages: [], offline: true } }))

// --- formerly Vercel serverless functions ----------------------------------
route('POST', '/api/chat', async ({ request }) => {
  const body = await readBody(request)
  const last = [...(body.messages || [])].reverse().find((m) => m.role === 'user')
  const result = await askAssistant(last?.content || '', { currentLocation: body.currentLocation, history: body.messages })
  return json({ answer: result.reply, map: result.map })
})
route('POST', '/api/generate-locations', () =>
  unavailable('AI location generation used a remote language model and is not available offline. Add locations by hand in the editor.'))

// ---------------------------------------------------------------------------
// Dispatch & installation
// ---------------------------------------------------------------------------

export async function handleLocalRequest(request) {
  const url = new URL(request.url)
  for (const r of routes) {
    if (r.method !== request.method) continue
    const m = url.pathname.match(r.re)
    if (!m) continue
    const params = {}
    r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]) })
    try {
      return await r.handler({ request, url, params })
    } catch (err) {
      console.warn('[offline] handler failed:', url.pathname, err)
      return json({ error: err?.message || 'Local backend error' }, 500)
    }
  }
  return json({ error: `No offline handler for ${request.method} ${url.pathname}` }, 404)
}

let installed = false

/** Route same-origin /api/* fetches to the local backend. Idempotent. */
export function installLocalBackend() {
  if (installed || typeof window === 'undefined') return
  installed = true
  const nativeFetch = window.fetch.bind(window)
  window.fetch = (input, init) => {
    let request
    try {
      request = new Request(input, init)
    } catch {
      return nativeFetch(input, init)
    }
    const url = new URL(request.url)
    if (url.origin === window.location.origin && url.pathname.startsWith('/api/')) return handleLocalRequest(request)
    return nativeFetch(input, init)
  }
}
