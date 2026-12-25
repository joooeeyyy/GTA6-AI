import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../contexts/AuthContext.jsx'
import { isAdmin } from '../config/admin.js'
import { DISCORD_INVITE } from '../config/community.js'
import DiscordIcon from './DiscordIcon.jsx'
import { track } from '../firebase.js'
import { OFFLINE_MODE } from '../config/offline.js'
import { getAdminToken, setAdminToken } from '../lib/adminToken.js'
import { recordVisit } from '../api/visits.js'
import {
  fetchClips,
  shareClip,
  uploadAndShareClip,
  deleteClip,
  likeClip,
  unlikeClip,
  viewClip,
  fetchComments,
  addComment,
  MAX_CLIP_BYTES,
} from '../api/clips.js'

const PAGE_SIZE = 12
// The rail beside the map is a taster, not the feed: it shows this many clips and
// sends the reader to the grid for the rest.
const RAIL_PREVIEW = 4
// Remember which clips this device has liked so the heart stays filled and we
// don't double-count. Likes are anonymous on the backend, so this is best-effort.
const LIKED_KEY = 'gta6clips.liked.v1'

function loadLiked() {
  try {
    return new Set(JSON.parse(localStorage.getItem(LIKED_KEY)) || [])
  } catch {
    return new Set()
  }
}

function timeAgo(ms) {
  if (!ms) return ''
  const s = Math.max(1, Math.floor((Date.now() - ms) / 1000))
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d}d ago`
  return new Date(ms).toLocaleDateString()
}

// Twitch refuses to render an embed unless the embedding page's hostname is
// declared in `parent`. Reading it from the live location means every alias
// (gta6map-hack, gta6-map-theta, the project URLs) and localhost all work with no
// hardcoded list to keep in sync — get this wrong and the player shows a blank
// "content unavailable" frame rather than an error.
const embedParent = () => (typeof window === 'undefined' ? '' : window.location.hostname)

/**
 * Work out how to present a shared link.
 *
 * @returns {{ kind: 'youtube'|'twitch'|'streamable'|'file'|'link',
 *             embedSrc?: string, channelUrl?: string, live?: boolean }}
 *   `embedSrc` is an iframe source; absent means fall back to a link or <video>.
 *   `channelUrl` is the streamer's Twitch page, for the "Watch on Twitch" button.
 */
function resolveMedia(url) {
  if (!url) return { kind: 'link' }
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^www\./, '')
    const parts = u.pathname.split('/').filter(Boolean)

    if (host === 'youtu.be') {
      const id = parts[0]
      if (id) return { kind: 'youtube', embedSrc: `https://www.youtube.com/embed/${id}` }
    }
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (u.pathname === '/watch') {
        const id = u.searchParams.get('v')
        if (id) return { kind: 'youtube', embedSrc: `https://www.youtube.com/embed/${id}` }
      }
      if (parts[0] === 'shorts' && parts[1]) {
        return { kind: 'youtube', embedSrc: `https://www.youtube.com/embed/${parts[1]}` }
      }
      if (parts[0] === 'embed') return { kind: 'youtube', embedSrc: url }
    }
    if (host === 'streamable.com') {
      const id = parts[0]
      if (id) return { kind: 'streamable', embedSrc: `https://streamable.com/e/${id}` }
    }

    // --- Twitch ---------------------------------------------------------------
    // Three shapes, three different players: a live channel, a saved VOD, and a
    // clip (which lives on its own embed host).
    const parent = embedParent()
    if (host === 'clips.twitch.tv' && parts[0]) {
      return {
        kind: 'twitch',
        embedSrc: `https://clips.twitch.tv/embed?clip=${encodeURIComponent(parts[0])}&parent=${parent}&autoplay=false`,
        channelUrl: url,
      }
    }
    if (host === 'twitch.tv' || host === 'm.twitch.tv') {
      // /<login>/clip/<slug>
      if (parts[1] === 'clip' && parts[2]) {
        return {
          kind: 'twitch',
          embedSrc: `https://clips.twitch.tv/embed?clip=${encodeURIComponent(parts[2])}&parent=${parent}&autoplay=false`,
          channelUrl: `https://www.twitch.tv/${parts[0]}`,
        }
      }
      // /videos/<id>
      if (parts[0] === 'videos' && /^\d+$/.test(parts[1] || '')) {
        return {
          kind: 'twitch',
          embedSrc: `https://player.twitch.tv/?video=${parts[1]}&parent=${parent}&autoplay=false`,
          channelUrl: url,
        }
      }
      // /<login> — a live channel. Muted, because an unmuted stream starting on
      // its own in a scrolling feed is hostile.
      if (parts.length === 1) {
        return {
          kind: 'twitch',
          live: true,
          embedSrc: `https://player.twitch.tv/?channel=${encodeURIComponent(parts[0])}&parent=${parent}&autoplay=false&muted=true`,
          channelUrl: `https://www.twitch.tv/${parts[0]}`,
        }
      }
    }
    if (host === 'player.twitch.tv') {
      // Already a player URL; make sure it names *our* host as the parent.
      u.searchParams.set('parent', parent)
      return { kind: 'twitch', embedSrc: u.toString(), channelUrl: url }
    }
  } catch {
    /* not a URL we recognise */
  }

  // blob: URLs are clips uploaded to this device (src/offline/storage.js).
  if (/^blob:/i.test(url) || /\.(mp4|webm|ogg|mov)(\?.*)?$/i.test(url)) return { kind: 'file' }
  return { kind: 'link' }
}

/**
 * Three presentations of the same feed:
 *   default — full-bleed single column (the narrow layout's Clips tab)
 *   inline  — the web layout's clips rail beside the map
 *   grid    — an overlay showing every clip in a `columns`-wide grid
 *
 * The grid takes its column count as a prop rather than using responsive class
 * prefixes: on a rotated phone the layout box is the 1024px stage but media
 * queries still see the 390px device viewport, so `sm:`/`lg:` would collapse the
 * grid to a single column there. See lib/stage.js.
 *
 * `onShowAll` opens the all-clips grid, which is where the rail's "View more"
 * button at the end of its preview leads.
 *
 * `shareNonce` lets an ancestor pop the share-a-clip form open — App raises it
 * when the landing popup's "start earning" button is pressed. It's a counter
 * rather than a boolean so a second press re-opens the form after the reader
 * closed it, and so it works whether this feed was already mounted (the rail)
 * or is mounting in response (the narrow layout's Clips tab).
 */
export default function ClipsFeed({
  inline = false,
  grid = false,
  columns = 1,
  shareNonce = 0,
  onShowAll,
  onClose,
}) {
  const { userId, user } = useAuth()
  const profileUrl = user?.photoURL || ''
  const admin = isAdmin(user)

  const [clips, setClips] = useState([])
  const [loading, setLoading] = useState(true)
  const [lastVideoId, setLastVideoId] = useState(null)
  const [hasMore, setHasMore] = useState(false)
  const [showShare, setShowShare] = useState(shareNonce > 0)
  const [liked, setLiked] = useState(loadLiked)
  const [adminError, setAdminError] = useState('')
  // The rail shows a fixed-size preview and links to the grid for the rest, so it
  // fetches only what it displays.
  const preview = inline && !!onShowAll
  const pageSize = preview ? RAIL_PREVIEW : PAGE_SIZE
  const scrollerRef = useRef(null)
  // Marks the very end of the rail's tail spacer. Scrolling it into view is the
  // gesture that opens the grid.
  const tailRef = useRef(null)
  // False from opening the grid until the tail leaves the panel again, so closing
  // the grid — which leaves the rail parked at its end — can't reopen it.
  const armedRef = useRef(true)
  // The grid may only open off a deliberate scroll, never off the initial layout.
  const scrolledRef = useRef(false)

  const persistLiked = useCallback((set) => {
    setLiked(set)
    try {
      localStorage.setItem(LIKED_KEY, JSON.stringify([...set]))
    } catch {
      /* ignore */
    }
  }, [])

  const load = useCallback(async (reset = false) => {
    setLoading(true)
    const cursor = reset ? undefined : lastVideoId
    const { videos, lastVideoId: next } = await fetchClips({ limit: pageSize, lastVideoId: cursor })
    setClips((prev) => (reset ? videos : [...prev, ...videos]))
    setLastVideoId(next || null)
    setHasMore(videos.length === pageSize && !!next)
    setLoading(false)
  }, [lastVideoId, pageSize])

  useEffect(() => {
    load(true)
    // The clips feed isn't its own route (sidebar on desktop, tab on mobile), so
    // main.jsx can't report it — count it when it actually gets mounted.
    recordVisit('clips')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Ancestor asked for the share form (see the prop docs above). The initial
  // state already covers a feed that mounts with a raised nonce; this covers one
  // that was already on screen when it was raised.
  useEffect(() => {
    if (shareNonce > 0) setShowShare(true)
  }, [shareNonce])

  // Scrolling past the end of the rail opens the grid, alongside the "View more"
  // button. It watches a marker at the bottom of a spacer that sits *below* the
  // button rather than the end of the list itself: that way arriving at the last
  // clip shows the button and leaves it tappable, and only carrying on scrolling
  // past it counts as asking for the grid.
  //
  // Observing scroll position rather than wheel and touch deltas also keeps this
  // working on a rotated phone, where the browser projects scrolling into the
  // stage's own axes but raw finger deltas would be a quarter turn out. See
  // lib/stage.js.
  useEffect(() => {
    if (!preview) return
    const scroller = scrollerRef.current
    const tail = tailRef.current
    if (!scroller || !tail || typeof IntersectionObserver === 'undefined') return

    const noteScroll = () => {
      scrolledRef.current = true
    }
    scroller.addEventListener('scroll', noteScroll, { passive: true })

    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) {
          armedRef.current = true
          return
        }
        if (!scrolledRef.current || !armedRef.current) return
        armedRef.current = false
        onShowAll()
      },
      { root: scroller },
    )
    io.observe(tail)
    return () => {
      io.disconnect()
      scroller.removeEventListener('scroll', noteScroll)
    }
  }, [preview, onShowAll, clips.length])

  const onShared = (clip) => {
    setClips((prev) => [clip, ...prev])
    setShowShare(false)
    track('gta6_clip_shared', { videoId: clip.videoId })
  }

  // Admin moderation: pull a clip out of the feed. Optimistic, because a delete
  // that appears to hang reads as broken — but we put the card back at its old
  // position if the backend refuses.
  const removeClip = async (clip) => {
    const id = clip.videoId
    const index = clips.findIndex((c) => c.videoId === id)
    setAdminError('')
    setClips((prev) => prev.filter((c) => c.videoId !== id))

    let result = await deleteClip(id, getAdminToken())

    // A blank GTA6_ADMIN_TOKEN on the backend leaves deletes open, so the first
    // attempt often succeeds with no token at all. Only prompt once it's refused.
    if (result.unauthorized) {
      const entered = window.prompt(
        'This backend requires an admin token to delete clips.\nPaste GTA6_ADMIN_TOKEN:',
      )
      if (entered && entered.trim()) {
        setAdminToken(entered)
        result = await deleteClip(id, entered.trim())
      }
    }

    // Already gone counts as success — the feed and the UI now agree.
    if (result.ok || result.notFound) {
      track('gta6_clip_deleted', { videoId: id })
      return
    }

    setClips((prev) => {
      const next = [...prev]
      next.splice(index < 0 ? 0 : index, 0, clip)
      return next
    })
    setAdminError(
      result.unauthorized
        ? 'Admin token rejected — the clip was not deleted.'
        : result.error || 'Could not delete that clip.',
    )
  }

  const toggleLike = async (clip) => {
    const id = clip.videoId
    const already = liked.has(id)
    // Optimistic update.
    setClips((prev) =>
      prev.map((c) =>
        c.videoId === id ? { ...c, likes: Math.max(0, (c.likes || 0) + (already ? -1 : 1)) } : c,
      ),
    )
    const next = new Set(liked)
    if (already) next.delete(id)
    else {
      next.add(id)
      track('gta6_clip_liked', { videoId: id })
    }
    persistLiked(next)
    const ok = already ? await unlikeClip(id) : await likeClip(id)
    if (!ok) {
      // Roll back on failure.
      setClips((prev) =>
        prev.map((c) =>
          c.videoId === id ? { ...c, likes: Math.max(0, (c.likes || 0) + (already ? 1 : -1)) } : c,
        ),
      )
      const rb = new Set(liked)
      persistLiked(rb)
    }
  }

  // In the grid, the messages and the load-more button are grid children too, so
  // they have to be told to take the whole row.
  const rowSpan = grid ? 'col-span-full' : ''

  // End-of-list action, so the bottom of a list is never a dead end:
  //   rail — always "View more", since it only ever shows RAIL_PREVIEW clips
  //   grid — a plain pager; it is already showing everything there is
  //   feed — page while there are pages, then hand off to the grid
  const [moreLabel, moreAction] = preview
    ? ['View more clips', onShowAll]
    : hasMore
      ? [grid ? 'Load more' : 'Show more', () => load(false)]
      : [grid ? '' : 'Show more — all clips', grid ? null : onShowAll]
  const showMoreVisible = !loading && !!moreAction

  return (
    <div
      ref={scrollerRef}
      className={`${
        grid
          ? 'fixed inset-0 z-[1150]'
          : inline
            ? 'relative h-full z-[1050]'
            : 'absolute inset-0 z-[1050]'
      } overflow-y-auto bg-slate-950 text-slate-100`}
    >
      <div
        className={`mx-auto ${
          grid
            ? 'max-w-7xl px-6 pb-24 pt-6'
            : inline
              ? 'max-w-none px-4 pb-24 pt-6'
              : 'max-w-2xl px-4 pb-24 pt-20'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          {/* min-w-0 lets the title give way in the narrow rail; without it the
              share button gets pushed past the rail's right edge. */}
          <div className="min-w-0">
            <h1 className={`font-black leading-tight ${inline ? 'text-xl' : 'text-2xl'}`}>
              {grid ? 'All GTA 6 Clips' : 'GTA 6 Clips'}
              <span className="ml-1 align-top text-[10px] font-semibold uppercase tracking-widest text-fuchsia-400">
                community
              </span>
            </h1>
            <p className="mt-0.5 text-xs text-slate-400">
              {grid
                ? 'Every clip the community has shared. Tap one to play it.'
                : 'Share your best GTA 6 moments and talk clips with other players.'}
            </p>
          </div>
          {/* shrink-0: the buttons inside don't shrink, so without it this wrapper
              collapses and they spill past the rail's edge. */}
          <div className="flex shrink-0 items-center gap-2">
            {onClose && (
              <button
                onClick={onClose}
                className={`bg-white/10 text-xs font-bold text-slate-200 hover:bg-white/15 ${
                  grid ? 'whitespace-nowrap rounded-lg px-3 py-2' : 'rounded-full px-3 py-2'
                }`}
                aria-label={grid ? 'Back to the map' : 'Close clips feed'}
              >
                {grid ? '← Back to map' : '✕'}
              </button>
            )}
            <button
              onClick={() => setShowShare(true)}
              className="shrink-0 rounded-lg bg-gradient-to-r from-cyan-500 to-fuchsia-500 px-3 py-2 text-sm font-bold text-white shadow hover:opacity-90"
            >
              + Share clip
            </button>
          </div>
        </div>

        {adminError && (
          <p className="mt-3 rounded-lg bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-300 ring-1 ring-rose-500/30">
            {adminError}
          </p>
        )}

        {/* Feed: one column, or a grid in the all-clips view. items-start keeps
            each card at its natural height rather than stretching it to match
            the tallest one in its row. */}
        <div
          className={`mt-5 ${grid ? 'grid items-start gap-5' : 'space-y-5'}`}
          style={
            grid
              ? { gridTemplateColumns: `repeat(${Math.max(1, columns)}, minmax(0, 1fr))` }
              : undefined
          }
        >
          {clips.map((clip) => (
            <ClipCard
              key={clip.videoId}
              clip={clip}
              liked={liked.has(clip.videoId)}
              onToggleLike={() => toggleLike(clip)}
              userId={userId}
              profileUrl={profileUrl}
              admin={admin}
              onDelete={() => removeClip(clip)}
            />
          ))}

          {!loading && clips.length === 0 && (
            <div className={`rounded-2xl border border-dashed border-slate-700 p-10 text-center ${rowSpan}`}>
              <p className="text-3xl">🎮</p>
              <p className="mt-2 font-bold">No clips yet</p>
              <p className="mt-1 text-sm text-slate-400">Be the first to share a GTA 6 moment.</p>
            </div>
          )}

          {loading && (
            <p className={`py-6 text-center text-sm text-slate-500 ${rowSpan}`}>Loading clips…</p>
          )}

          {showMoreVisible && (
            <button
              onClick={moreAction}
              className={`w-full rounded-lg border px-3 py-2.5 text-sm font-bold ${
                preview
                  ? 'border-fuchsia-500/40 bg-fuchsia-500/10 text-fuchsia-200 hover:bg-fuchsia-500/20 hover:text-white'
                  : 'border-slate-700 bg-slate-900/60 text-slate-200 hover:bg-slate-800'
              } ${rowSpan}`}
            >
              {moreLabel}
            </button>
          )}
        </div>

        {/* Tail below the button: scrolling to the marker at its end is the other
            way into the grid. Only worth showing once there are clips to scroll
            past. */}
        {preview && clips.length > 0 && (
          <div className="pt-4">
            <p className="text-center text-[11px] text-slate-500">Keep scrolling for all clips ↓</p>
            <div ref={tailRef} className="mt-24 h-px" />
          </div>
        )}
      </div>

      {showShare && (
        <ShareModal
          userId={userId}
          profileUrl={profileUrl}
          onClose={() => setShowShare(false)}
          onShared={onShared}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// A single clip card: player + meta + like + comments.
// ---------------------------------------------------------------------------
function ClipCard({ clip, liked, onToggleLike, userId, profileUrl, admin, onDelete }) {
  const [showComments, setShowComments] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const viewedRef = useRef(false)

  const media = resolveMedia(clip.videoUrl)
  // Offline: third-party players are not loaded; the link card below stands in.
  const embed = OFFLINE_MODE ? null : media.embedSrc
  const direct = media.kind === 'file'
  // A clip can point at Twitch two ways: the shared link itself is a Twitch URL,
  // or the poster gave their channel alongside an uploaded file. Either way the
  // viewer gets a route to the streamer's page. The backend only ever stores a
  // twitch.tv URL here, so this can't become a branded link to somewhere else.
  const twitchUrl = clip.twitchUrl || media.channelUrl
  const twitchHandle = twitchUrl?.replace(/^https?:\/\/(www\.)?twitch\.tv\//i, '').split('/')[0]

  const countView = () => {
    if (viewedRef.current) return
    viewedRef.current = true
    viewClip(clip.videoId)
  }

  return (
    <article className="overflow-hidden rounded-2xl bg-slate-900 shadow-xl ring-1 ring-white/10">
      {/* Author */}
      <div className="flex items-center gap-2.5 px-4 pt-3.5">
        <Avatar name={clip.username || clip.userId} url={clip.userProfileImageUrl} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold">{clip.username || clip.userId || 'anonymous'}</p>
          <p className="text-[11px] text-slate-500">{timeAgo(clip.createdAt)}</p>
        </div>
      </div>

      {clip.title && <h2 className="px-4 pt-2 text-base font-bold leading-snug">{clip.title}</h2>}

      {/* Player */}
      <div className="mt-2.5 aspect-video w-full bg-black" onClick={countView}>
        {embed ? (
          <iframe
            src={embed}
            title={clip.title || 'GTA 6 clip'}
            className="h-full w-full"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            onLoad={countView}
          />
        ) : direct ? (
          <video src={clip.videoUrl} controls playsInline className="h-full w-full" onPlay={countView} />
        ) : (
          <a
            href={clip.videoUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={countView}
            className="flex h-full w-full flex-col items-center justify-center gap-2 text-center"
          >
            <span className="text-3xl">▶️</span>
            <span className="px-4 text-sm font-semibold text-cyan-300 underline">Open clip</span>
          </a>
        )}
      </div>

      {/* Outbound CTAs, each in its platform's own brand colour so it reads as
          "this leaves the site" rather than an in-app action. Twitch points at the
          streamer and only appears when there's a channel to point at; Discord is
          our community server and is the same on every card. */}
      {(twitchUrl || DISCORD_INVITE) && (
        <div className="mx-4 mt-3 space-y-1.5">
          {twitchUrl && (
            <a
              href={twitchUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={countView}
              className="flex items-center justify-center gap-2 rounded-lg bg-[#772ce8] px-3 py-2 text-sm font-bold text-white transition hover:bg-[#9147ff]"
            >
              <span aria-hidden="true">📺</span>
              <span>
                {media.live ? 'Watch live on Twitch' : 'Watch on Twitch'}
                {twitchHandle && media.kind !== 'twitch' ? ` — ${twitchHandle}` : ''}
              </span>
            </a>
          )}
          {DISCORD_INVITE && (
            <a
              href={DISCORD_INVITE}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => track('gta6_discord_click', { videoId: clip.videoId })}
              className="flex items-center justify-center gap-2 rounded-lg bg-[#5865F2] px-3 py-2 text-sm font-bold text-white transition hover:bg-[#4752C4]"
            >
              <DiscordIcon className="h-4 w-4" />
              <span>Join Discord</span>
            </a>
          )}
        </div>
      )}

      {clip.caption && <p className="px-4 pt-3 text-sm text-slate-300">{clip.caption}</p>}

      {/* Actions */}
      <div className="flex items-center gap-4 px-4 py-3 text-sm">
        <button
          onClick={onToggleLike}
          className={`flex items-center gap-1.5 font-bold transition ${
            liked ? 'text-fuchsia-400' : 'text-slate-300 hover:text-fuchsia-300'
          }`}
        >
          <span>{liked ? '❤️' : '🤍'}</span>
          <span>{clip.likes || 0}</span>
        </button>
        <button
          onClick={() => setShowComments((s) => !s)}
          className="flex items-center gap-1.5 font-bold text-slate-300 hover:text-cyan-300"
        >
          <span>💬</span>
          <span>{clip.commentsCount || 0}</span>
        </button>
        <span className="ml-auto text-[11px] text-slate-500">{clip.views || 0} views</span>

        {admin && (
          confirmDelete ? (
            <span className="flex items-center gap-1.5">
              <button
                onClick={() => {
                  setDeleting(true)
                  onDelete()
                }}
                disabled={deleting}
                className="rounded-full bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
              <button
                onClick={() => setConfirmDelete(false)}
                disabled={deleting}
                className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-bold text-slate-300 hover:bg-white/15 disabled:opacity-50"
              >
                Cancel
              </button>
            </span>
          ) : (
            <button
              onClick={() => setConfirmDelete(true)}
              title="Delete this clip (admin)"
              aria-label="Delete this clip"
              className="text-slate-500 transition hover:text-rose-400"
            >
              🗑
            </button>
          )
        )}
      </div>

      {showComments && (
        <Comments videoId={clip.videoId} userId={userId} profileUrl={profileUrl} />
      )}
    </article>
  )
}

// ---------------------------------------------------------------------------
// Lazy-loaded comments thread for one clip.
// ---------------------------------------------------------------------------
function Comments({ videoId, userId, profileUrl }) {
  const [comments, setComments] = useState(null) // null = not loaded yet
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetchComments(videoId).then((list) => {
      if (!cancelled) setComments(list)
    })
    return () => {
      cancelled = true
    }
  }, [videoId])

  const submit = async (e) => {
    e.preventDefault()
    const body = text.trim()
    if (!body || busy) return
    if (!userId) return
    setBusy(true)
    const created = await addComment(videoId, {
      text: body,
      userId,
      username: userId,
      userProfileImageUrl: profileUrl,
    })
    setBusy(false)
    if (created) {
      setComments((prev) => [created, ...(prev || [])])
      setText('')
      track('gta6_clip_comment', { videoId })
    }
  }

  return (
    <div className="border-t border-white/10 bg-slate-900/60 px-4 py-3">
      {userId ? (
        <form onSubmit={submit} className="flex items-center gap-2">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Add a comment…"
            maxLength={500}
            className="flex-1 rounded-full border border-slate-700 bg-slate-800 px-3.5 py-2 text-sm placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !text.trim()}
            className="rounded-full bg-cyan-500 px-4 py-2 text-sm font-bold text-white hover:bg-cyan-400 disabled:opacity-40"
          >
            Post
          </button>
        </form>
      ) : (
        <p className="text-xs text-slate-500">Sign in (in the Map tab) to join the conversation.</p>
      )}

      <div className="mt-3 space-y-3">
        {comments === null && <p className="text-xs text-slate-500">Loading comments…</p>}
        {comments?.length === 0 && (
          <p className="text-xs text-slate-500">No comments yet — say something!</p>
        )}
        {comments?.map((c) => (
          <div key={c.commentId} className="flex gap-2.5">
            <Avatar name={c.username || c.userId} url={c.userProfileImageUrl} size={28} />
            <div className="min-w-0 flex-1">
              <p className="text-xs">
                <span className="font-bold text-slate-200">{c.username || c.userId || 'anonymous'}</span>
                <span className="ml-2 text-slate-500">{timeAgo(c.createdAt)}</span>
              </p>
              <p className="mt-0.5 break-words text-sm text-slate-300">{c.text}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Share-a-clip modal.
// ---------------------------------------------------------------------------
function ShareModal({ userId, profileUrl, onClose, onShared }) {
  const [videoUrl, setVideoUrl] = useState('')
  const [file, setFile] = useState(null)
  const [title, setTitle] = useState('')
  const [caption, setCaption] = useState('')
  const [twitch, setTwitch] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [uploadProgress, setUploadProgress] = useState(0)

  const pickFile = (chosen) => {
    if (chosen && chosen.size > MAX_CLIP_BYTES) {
      setFile(null)
      setError(`That clip is over ${MAX_CLIP_BYTES / 1024 / 1024}MB. Trim it and try again.`)
      return
    }
    setError('')
    setFile(chosen)
  }

  const submit = async (e) => {
    e.preventDefault()
    if (busy) return

    const url = videoUrl.trim()
    if (!url && !file) {
      setError('Please provide a video link or upload a file.')
      return
    }

    setError('')
    setBusy(true)

    try {
      // A picked file goes to the backend, which stores it and publishes the feed
      // entry in one request. A pasted link only needs the metadata endpoint.
      const clip = file
        ? await uploadAndShareClip({
            file,
            title: title.trim(),
            caption: caption.trim(),
            twitchUrl: twitch.trim(),
            userId: userId || 'anonymous',
            username: userId || 'anonymous',
            userProfileImageUrl: profileUrl,
            onProgress: setUploadProgress,
          })
        : await shareClip({
            videoUrl: url,
            title: title.trim(),
            caption: caption.trim(),
            twitchUrl: twitch.trim(),
            userId: userId || 'anonymous',
            username: userId || 'anonymous',
            userProfileImageUrl: profileUrl,
          })

      if (clip) {
        onShared(clip)
      } else {
        setError('Could not share your clip. Please try again.')
      }
    } catch (err) {
      console.error('[gta6] upload/share failed:', err)
      setError(err.message || 'Failed to share your clip. Please try again.')
    } finally {
      setBusy(false)
      setUploadProgress(0)
    }
  }

  return (
    <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-slate-900 p-5 text-slate-100 shadow-2xl ring-1 ring-white/10"
      >
        <h2 className="text-lg font-black">Share a GTA 6 clip</h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Upload a file or paste a YouTube/Streamable link.
        </p>

        <div className="mt-4 space-y-3">
          {!file && (
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">Video Link</label>
              <input
                value={videoUrl}
                onChange={(e) => setVideoUrl(e.target.value)}
                placeholder="https://youtu.be/…"
                disabled={busy}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
              />
            </div>
          )}

          {!videoUrl && !file && (
            <div className="flex items-center gap-3">
              <div className="h-px flex-1 bg-slate-800" />
              <span className="text-[10px] font-bold text-slate-600">OR</span>
              <div className="h-px flex-1 bg-slate-800" />
            </div>
          )}

          {!videoUrl && (
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">Upload Video</label>
              <input
                type="file"
                accept="video/mp4,video/quicktime,video/webm,video/*"
                onChange={(e) => pickFile(e.target.files?.[0] || null)}
                disabled={busy}
                className="mt-1 w-full text-xs text-slate-400 file:mr-3 file:rounded-md file:border-0 file:bg-slate-800 file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-slate-300 hover:file:bg-slate-700 cursor-pointer disabled:opacity-50"
              />
              {file && (
                <p className="mt-1 truncate text-[10px] font-medium text-cyan-400">
                  Selected: {file.name} ({(file.size / 1024 / 1024).toFixed(1)}MB)
                </p>
              )}
            </div>
          )}
        </div>

        <label className="mt-4 block text-xs font-bold text-slate-300">Title</label>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Insane heist getaway"
          maxLength={120}
          disabled={busy}
          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
        />

        <label className="mt-3 block text-xs font-bold text-slate-300">
          Your Twitch <span className="font-normal text-slate-500">(optional)</span>
        </label>
        <input
          value={twitch}
          onChange={(e) => setTwitch(e.target.value)}
          placeholder="your_handle or twitch.tv/your_handle"
          maxLength={200}
          disabled={busy}
          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm placeholder:text-slate-500 focus:border-[#9147ff] focus:outline-none disabled:opacity-50"
        />
        <p className="mt-1 text-[10px] text-slate-500">
          Adds a “Watch on Twitch” button to your clip so viewers can find your channel.
        </p>

        <label className="mt-3 block text-xs font-bold text-slate-300">Caption</label>
        <textarea
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          placeholder="What happens in this clip?"
          rows={3}
          maxLength={500}
          disabled={busy}
          className="mt-1 w-full resize-none rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
        />

        {!userId && (
          <p className="mt-2 text-[11px] text-amber-400">
            You're not signed in — this clip will be posted as “anonymous”.
          </p>
        )}
        
        {error && <p className="mt-2 text-xs font-semibold text-rose-400">{error}</p>}

        {busy && uploadProgress > 0 && (
          <div className="mt-3">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-gradient-to-r from-cyan-500 to-fuchsia-500 transition-all duration-300"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
            <p className="mt-1 text-center text-[10px] font-bold text-cyan-400">
              {uploadProgress >= 100
                ? 'Processing your clip…'
                : `Uploading… ${Math.round(uploadProgress)}%`}
            </p>
          </div>
        )}

        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="flex-1 rounded-lg border border-slate-700 px-3 py-2 text-sm font-bold text-slate-300 hover:bg-slate-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="flex-1 rounded-lg bg-gradient-to-r from-cyan-500 to-fuchsia-500 px-3 py-2 text-sm font-bold text-white shadow hover:opacity-90 disabled:opacity-50"
          >
            {busy ? (uploadProgress > 0 ? 'Uploading…' : 'Sharing…') : 'Share clip'}
          </button>
        </div>
      </form>
    </div>
  )
}

// Small circular avatar — profile image if present, otherwise an initial.
function Avatar({ name, url, size = 36 }) {
  const initial = (name || '?').trim().charAt(0).toUpperCase()
  const dim = { width: size, height: size }
  if (url) {
    return (
      <img
        src={url}
        alt={name || ''}
        style={dim}
        className="shrink-0 rounded-full object-cover ring-1 ring-white/10"
      />
    )
  }
  return (
    <div
      style={dim}
      className="flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-cyan-500 to-fuchsia-500 text-sm font-black text-white"
    >
      {initial}
    </div>
  )
}