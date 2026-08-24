import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../contexts/AuthContext.jsx'
import { isAdmin } from '../config/admin.js'
import { getAdminToken, setAdminToken } from '../lib/adminToken.js'
import { deleteMessage, fetchMessages, sendMessage, MAX_MESSAGE_LENGTH } from '../api/chat.js'
import { DISCORD_INVITE } from '../config/community.js'
import DiscordIcon from './DiscordIcon.jsx'

/** How often an open room asks for anything it hasn't seen. */
const POLL_MS = 5000

function timeOf(ms) {
  if (!ms) return ''
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

/**
 * The map's chat room: one shared room, hanging from the chat icon in the map's
 * top-right corner.
 *
 * Kept deliberately separate from AssistantChat — that one is the AI guide and
 * talks to /api/chat; this is players talking to each other.
 *
 * New messages arrive by polling with the newest timestamp we hold, so the app
 * doesn't need a socket layer for a side feature. Polling only runs while the room
 * is open, and stops while the tab is hidden.
 */
export default function ChatRoom({ top = 12, onClose }) {
  const { user, userId } = useAuth()
  const admin = isAdmin(user)
  const profileUrl = user?.photoURL || ''

  const [messages, setMessages] = useState([])
  const [loading, setLoading] = useState(true)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const endRef = useRef(null)
  const inputRef = useRef(null)
  // Newest timestamp held, so a poll only asks for what came after it.
  const sinceRef = useRef(0)

  const merge = useCallback((incoming) => {
    if (!incoming.length) return
    setMessages((prev) => {
      const seen = new Set(prev.map((m) => m.messageId))
      const fresh = incoming.filter((m) => !seen.has(m.messageId))
      if (!fresh.length) return prev
      return [...prev, ...fresh]
    })
    const newest = Math.max(...incoming.map((m) => m.createdAt || 0))
    if (newest > sinceRef.current) sinceRef.current = newest
  }, [])

  // First load.
  useEffect(() => {
    let cancelled = false
    fetchMessages().then((initial) => {
      if (cancelled) return
      setMessages(initial)
      sinceRef.current = initial.reduce((max, m) => Math.max(max, m.createdAt || 0), 0)
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Poll for anything newer. Skipped while the tab is hidden — nobody is reading,
  // and browsers throttle background timers anyway.
  useEffect(() => {
    const tick = async () => {
      if (document.hidden) return
      merge(await fetchMessages({ after: sinceRef.current || undefined }))
    }
    const id = setInterval(tick, POLL_MS)
    return () => clearInterval(id)
  }, [merge])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const submit = async (e) => {
    e.preventDefault()
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    setError('')
    try {
      const created = await sendMessage({
        text: body,
        userId,
        username: userId,
        userProfileImageUrl: profileUrl,
      })
      merge([created])
      setText('')
    } catch (err) {
      setError(err.message)
    } finally {
      setSending(false)
    }
  }

  const remove = async (message) => {
    const index = messages.findIndex((m) => m.messageId === message.messageId)
    setError('')
    setMessages((prev) => prev.filter((m) => m.messageId !== message.messageId))

    let result = await deleteMessage(message.messageId, getAdminToken())
    if (result.unauthorized) {
      const entered = window.prompt(
        'This backend requires an admin token to delete.\nPaste GTA6_ADMIN_TOKEN:',
      )
      if (entered && entered.trim()) {
        setAdminToken(entered)
        result = await deleteMessage(message.messageId, entered.trim())
      }
    }
    if (result.ok || result.notFound) return

    setMessages((prev) => {
      const next = [...prev]
      next.splice(index < 0 ? 0 : index, 0, message)
      return next
    })
    setError(
      result.unauthorized ? 'Admin token rejected — nothing was deleted.' : result.error || 'Could not delete.',
    )
  }

  return (
    <div
      style={{ top: top + 52 }}
      className="absolute right-3 z-[1100] flex h-[28rem] max-h-[calc(100%-8rem)] w-[22rem] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-2xl bg-slate-900/95 text-slate-100 shadow-2xl ring-1 ring-white/10 backdrop-blur"
    >
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <div className="text-sm font-black">
          Map Chat
          <span className="ml-1 text-[10px] font-semibold uppercase tracking-widest text-fuchsia-400">
            room
          </span>
        </div>
        {/* Room toolbar. The Discord link sits here rather than only in the page
            header so the invite is reachable from inside the conversation — this
            room is the async version of the same community. Hidden when no valid
            invite is configured, same rule as everywhere else. */}
        <div className="flex items-center gap-1">
          {DISCORD_INVITE && (
            <a
              href={DISCORD_INVITE}
              target="_blank"
              rel="noopener noreferrer"
              title="Join the community Discord"
              className="flex items-center gap-1.5 rounded-md bg-[#5865F2] px-2 py-1 text-[11px] font-bold text-white hover:bg-[#4752C4]"
            >
              <DiscordIcon className="h-3.5 w-3.5" />
              <span>Discord</span>
            </a>
          )}
          <button
            onClick={onClose}
            aria-label="Close chat room"
            className="rounded-md px-2 py-1 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            ✕
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto px-4 py-3 text-sm">
        {loading ? (
          <p className="py-6 text-center text-xs text-slate-500">Loading the room…</p>
        ) : messages.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-2xl">👋</p>
            <p className="mt-2 text-xs font-bold text-slate-300">Nobody's said anything yet</p>
            <p className="mt-1 text-[11px] text-slate-500">Start the conversation.</p>
          </div>
        ) : (
          messages.map((m) => {
            const mine = userId && m.userId === userId
            return (
              <div key={m.messageId} className={mine ? 'flex justify-end' : 'flex justify-start'}>
                <div className="max-w-[85%]">
                  <div
                    className={
                      mine
                        ? 'rounded-2xl rounded-br-sm bg-cyan-600 px-3 py-2 text-white'
                        : 'rounded-2xl rounded-bl-sm bg-slate-800 px-3 py-2 text-slate-100'
                    }
                  >
                    {!mine && (
                      <p className="mb-0.5 text-[10px] font-black uppercase tracking-wider text-fuchsia-300">
                        {m.username || m.userId || 'anonymous'}
                      </p>
                    )}
                    <p className="whitespace-pre-wrap break-words">{m.text}</p>
                  </div>
                  <div className={`mt-0.5 flex items-center gap-2 text-[10px] text-slate-500 ${mine ? 'justify-end' : ''}`}>
                    <span>{timeOf(m.createdAt)}</span>
                    {admin && (
                      <button
                        onClick={() => remove(m)}
                        className="font-bold text-rose-400 hover:text-rose-300"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )
          })
        )}
        <div ref={endRef} />
      </div>

      {error && <p className="px-4 pb-1 text-[11px] font-semibold text-rose-400">{error}</p>}

      <form onSubmit={submit} className="flex items-center gap-2 border-t border-white/10 p-2.5">
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MAX_MESSAGE_LENGTH}
          placeholder={userId ? 'Message the room…' : 'Message as anonymous…'}
          className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-800 px-3 py-2 text-sm placeholder:text-slate-500 focus:border-fuchsia-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={sending || !text.trim()}
          className="shrink-0 rounded-lg bg-fuchsia-600 px-3 py-2 text-sm font-bold text-white hover:bg-fuchsia-500 disabled:opacity-40"
        >
          Send
        </button>
      </form>
    </div>
  )
}
