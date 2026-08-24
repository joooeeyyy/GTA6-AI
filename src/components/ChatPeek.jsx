import { useEffect, useState } from 'react'
import { fetchMessages } from '../api/chat.js'

/**
 * How long the preview stays up before it gets out of the way. Long enough to
 * read a line of chat, short enough that it isn't sitting on the map when
 * someone is trying to use it.
 */
const DISMISS_MS = 12000

/** Keeps a long message from stretching the bubble across the map. */
const MAX_CHARS = 140

/**
 * The newest room message, shown beside the map's chat icon on arrival so the
 * room reads as alive without the panel being open.
 *
 * Deliberately a one-shot on mount rather than a second poller: ChatRoom already
 * polls while it's open, and a closed room doesn't need to keep asking. Nothing
 * re-fetches after the preview clears, so it shows at most once per page load.
 *
 * @param {boolean} [suppressed] True while the room is open — retires the
 *   preview, since the message is already in the list behind it.
 */
export default function ChatPeek({ onOpen, suppressed = false }) {
  const [message, setMessage] = useState(null)

  useEffect(() => {
    let cancelled = false
    fetchMessages({ limit: 1 }).then((list) => {
      // fetchMessages returns oldest-first, so the newest is the tail.
      const newest = list[list.length - 1]
      if (!cancelled && newest?.text) setMessage(newest)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!message) return
    const id = setTimeout(() => setMessage(null), DISMISS_MS)
    return () => clearTimeout(id)
  }, [message])

  useEffect(() => {
    if (suppressed) setMessage(null)
  }, [suppressed])

  if (suppressed || !message) return null

  const body =
    message.text.length > MAX_CHARS ? `${message.text.slice(0, MAX_CHARS).trimEnd()}…` : message.text

  return (
    <div
      role="status"
      className="animate-peek-in flex max-w-[min(15rem,calc(100vw-7rem))] items-start gap-1 rounded-2xl rounded-tr-sm bg-slate-900/95 py-2 pl-3 pr-1.5 shadow-2xl ring-1 ring-white/10 backdrop-blur"
    >
      <button
        onClick={() => {
          setMessage(null)
          onOpen?.()
        }}
        className="min-w-0 flex-1 text-left"
      >
        <p className="truncate text-[10px] font-black uppercase tracking-wider text-fuchsia-300">
          {message.username || message.userId || 'anonymous'}
        </p>
        <p className="line-clamp-2 break-words text-xs text-slate-200">{body}</p>
      </button>
      <button
        onClick={() => setMessage(null)}
        aria-label="Dismiss latest message"
        className="shrink-0 rounded px-1 text-[10px] leading-none text-slate-500 hover:text-white"
      >
        ✕
      </button>
    </div>
  )
}
