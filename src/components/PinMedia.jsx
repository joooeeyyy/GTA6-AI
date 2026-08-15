import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../contexts/AuthContext.jsx'
import { isAdmin } from '../config/admin.js'
import { track } from '../firebase.js'
import { getAdminToken, setAdminToken } from '../lib/adminToken.js'
import {
  attachPinMedia,
  deletePinMedia,
  fetchPinMedia,
  mediaKindOf,
  MAX_PIN_IMAGE_BYTES,
  MAX_PIN_VIDEO_BYTES,
} from '../api/pinMedia.js'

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

/**
 * What players have posted from one spot on the map: photos and clips with a
 * comment on each, plus the form for adding your own.
 *
 * An overlay rather than part of the marker card, because the card is a 288px
 * box in the corner of the map and this is a gallery. Inside the rotated phone
 * stage `fixed` resolves to the stage, so this covers the app either way (see
 * lib/stage.js).
 */
export default function PinMedia({
  marker,
  columns = 2,
  initialFilter = 'all',
  onClose,
  onCountChange,
}) {
  const { user, userId } = useAuth()
  const admin = isAdmin(user)
  const profileUrl = user?.photoURL || ''

  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  // 'all' | 'video' | 'image'. Opening from the pin's "view videos" bubble lands
  // here already narrowed to what was asked for.
  const [filter, setFilter] = useState(initialFilter)
  const [file, setFile] = useState(null)
  const [comment, setComment] = useState('')
  const [progress, setProgress] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef(null)

  const markerId = marker?.id

  const reload = useCallback(async () => {
    setLoading(true)
    const media = await fetchPinMedia(markerId)
    setItems(media)
    setLoading(false)
    return media
  }, [markerId])

  useEffect(() => {
    reload()
  }, [reload])

  const pick = (e) => {
    const picked = e.target.files?.[0] || null
    setError('')
    if (picked && mediaKindOf(picked) === 'unknown') {
      setFile(null)
      setError('That file type is not supported. Pick a photo or a video.')
      return
    }
    setFile(picked)
  }

  const submit = async (e) => {
    e.preventDefault()
    if (busy || !file) return
    setBusy(true)
    setError('')
    setProgress(0)
    try {
      const created = await attachPinMedia({
        markerId,
        file,
        comment: comment.trim(),
        userId,
        username: userId,
        userProfileImageUrl: profileUrl,
        onProgress: setProgress,
      })
      setItems((prev) => [created, ...prev])
      onCountChange?.(markerId, 1)
      setFile(null)
      setComment('')
      if (fileRef.current) fileRef.current.value = ''
      track('gta6_pin_media_added', { markerId, kind: created.kind })
    } catch (err) {
      setError(err.message || 'Could not attach that. Try again.')
    } finally {
      setBusy(false)
      setProgress(0)
    }
  }

  // Admin moderation, mirroring the clips feed: optimistic, and put back if the
  // backend refuses.
  const remove = async (item) => {
    const index = items.findIndex((i) => i.mediaId === item.mediaId)
    setError('')
    setItems((prev) => prev.filter((i) => i.mediaId !== item.mediaId))

    let result = await deletePinMedia(markerId, item.mediaId, getAdminToken())
    if (result.unauthorized) {
      const entered = window.prompt(
        'This backend requires an admin token to delete.\nPaste GTA6_ADMIN_TOKEN:',
      )
      if (entered && entered.trim()) {
        setAdminToken(entered)
        result = await deletePinMedia(markerId, item.mediaId, entered.trim())
      }
    }
    if (result.ok || result.notFound) {
      onCountChange?.(markerId, -1)
      return
    }
    setItems((prev) => {
      const next = [...prev]
      next.splice(index < 0 ? 0 : index, 0, item)
      return next
    })
    setError(
      result.unauthorized
        ? 'Admin token rejected — nothing was deleted.'
        : result.error || 'Could not delete that.',
    )
  }

  const kind = file ? mediaKindOf(file) : null
  const limitMb = (kind === 'video' ? MAX_PIN_VIDEO_BYTES : MAX_PIN_IMAGE_BYTES) / 1024 / 1024

  const videoCount = items.filter((i) => i.kind === 'video').length
  const imageCount = items.length - videoCount
  const shown = filter === 'all' ? items : items.filter((i) => i.kind === filter)
  const tabs = [
    { id: 'all', label: 'All', count: items.length },
    { id: 'video', label: 'Videos', count: videoCount },
    { id: 'image', label: 'Photos', count: imageCount },
  ]

  return (
    <div className="fixed inset-0 z-[1250] flex items-center justify-center bg-black/70 p-4">
      <div
        className="flex max-h-full w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-slate-900 text-slate-100 shadow-2xl ring-1 ring-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-widest text-cyan-400">
              Photos &amp; videos here
            </p>
            <h2 className="truncate text-lg font-black">{marker?.name || 'This location'}</h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 rounded-full bg-white/10 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-white/15"
          >
            ✕
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {/* Add form */}
          <form onSubmit={submit} className="mb-5 rounded-xl border border-white/10 bg-slate-800/60 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/*,video/*"
                onChange={pick}
                className="min-w-0 flex-1 text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-700 file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-slate-100 hover:file:bg-slate-600"
              />
              <button
                type="submit"
                disabled={busy || !file}
                className="shrink-0 rounded-lg bg-gradient-to-r from-cyan-500 to-fuchsia-500 px-4 py-2 text-xs font-bold text-white shadow hover:opacity-90 disabled:opacity-40"
              >
                {busy ? `Uploading ${Math.round(progress)}%` : 'Attach here'}
              </button>
            </div>

            <input
              type="text"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Say something about this spot (optional)"
              maxLength={280}
              className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
            />

            <p className="mt-2 text-[11px] text-slate-500">
              {file
                ? `${file.name} — ${(file.size / 1024 / 1024).toFixed(1)}MB of ${limitMb}MB`
                : `Photos up to ${MAX_PIN_IMAGE_BYTES / 1024 / 1024}MB, videos up to ${MAX_PIN_VIDEO_BYTES / 1024 / 1024}MB.`}
            </p>

            {busy && (
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-slate-700">
                <div
                  className="h-full bg-gradient-to-r from-cyan-400 to-fuchsia-500 transition-all"
                  style={{ width: `${progress}%` }}
                />
              </div>
            )}

            {error && <p className="mt-2 text-xs font-semibold text-rose-400">{error}</p>}
          </form>

          {/* Videos / photos filter, offered once there is a mix to sort through. */}
          {!loading && videoCount > 0 && imageCount > 0 && (
            <div className="mb-4 flex gap-1 rounded-xl bg-slate-800/60 p-1">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setFilter(tab.id)}
                  className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    filter === tab.id
                      ? 'bg-slate-100 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {tab.label} ({tab.count})
                </button>
              ))}
            </div>
          )}

          {/* Gallery */}
          {loading ? (
            <p className="py-8 text-center text-sm text-slate-500">Loading…</p>
          ) : shown.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-700 p-8 text-center">
              <p className="text-3xl">{filter === 'video' ? '🎬' : '📷'}</p>
              <p className="mt-2 font-bold">
                {items.length === 0
                  ? 'Nothing here yet'
                  : `No ${filter === 'video' ? 'videos' : 'photos'} here yet`}
              </p>
              <p className="mt-1 text-sm text-slate-400">
                Be the first to show what this spot looks like.
              </p>
            </div>
          ) : (
            /* Column count as a prop, not a `sm:` prefix: in the rotated phone
               stage the layout is 1024px wide but media queries still see the
               390px device viewport. See lib/stage.js. */
            <div
              className="grid items-start gap-4"
              style={{ gridTemplateColumns: `repeat(${Math.max(1, columns)}, minmax(0, 1fr))` }}
            >
              {shown.map((item) => (
                <figure
                  key={item.mediaId}
                  className="overflow-hidden rounded-xl bg-slate-800/60 ring-1 ring-white/10"
                >
                  {item.kind === 'video' ? (
                    <video
                      src={item.url}
                      controls
                      preload="metadata"
                      className="aspect-video w-full bg-black"
                    />
                  ) : (
                    <a href={item.url} target="_blank" rel="noopener noreferrer">
                      <img
                        src={item.url}
                        alt={item.comment || `Photo at ${marker?.name || 'this location'}`}
                        loading="lazy"
                        className="aspect-video w-full bg-black object-cover"
                      />
                    </a>
                  )}
                  <figcaption className="px-3 py-2.5">
                    {item.comment && (
                      <p className="text-sm leading-snug text-slate-100">{item.comment}</p>
                    )}
                    <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500">
                      <span className="truncate font-semibold text-slate-400">
                        {item.username || item.userId || 'anonymous'}
                      </span>
                      <span>·</span>
                      <span>{timeAgo(item.createdAt)}</span>
                      {admin && (
                        <button
                          onClick={() => remove(item)}
                          className="ml-auto shrink-0 rounded px-1.5 py-0.5 font-bold text-rose-400 hover:bg-rose-500/10"
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
