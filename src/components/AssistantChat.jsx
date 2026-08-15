import { useEffect, useRef, useState } from 'react'

const SUGGESTIONS = [
  'Where do I find playing cards?',
  'Where are the stunt jumps?',
  'Where can I buy a business?',
]

const GREETING = {
  role: 'assistant',
  content:
    "Hey! I'm your map guide. Ask me where to find collectibles, cars, or weapons — or the best route for a mission. I can draw the route on the map.",
}

// Anchored absolutely inside the map pane rather than fixed to the viewport, so
// the icon and its panel stay over the map instead of the clips rail beside it.
//
// `top` is the distance from the top of the map pane, so the caller can drop the
// icon below whatever else is occupying that corner.
export default function AssistantChat({
  top = 12,
  currentLocation,
  onDirective, 
  onRequestSetLocation,
  isVisible = true 
} = {}) {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState([GREETING])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const endRef = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, open, loading])

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  // If the parent tells us to hide, make sure we close the panel too.
  useEffect(() => {
    if (!isVisible) setOpen(false)
  }, [isVisible])

  const send = async (text) => {
    const q = (text ?? input).trim()
    if (!q || loading) return

    const next = [...messages, { role: 'user', content: q }]
    setMessages(next)
    setInput('')
    setLoading(true)

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: next.map(({ role, content }) => ({ role, content })),
          currentLocation: currentLocation || null,
        }),
      })
      const data = await res.json()
      // Apply any map directive (route line / focus / highlights).
      if (onDirective && data.map) {
        const hasAction =
          (data.map.route && data.map.route.length) ||
          data.map.focus ||
          (data.map.highlight && data.map.highlight.length)
        if (hasAction) onDirective(data.map)
      }
      setMessages((m) => [
        ...m,
        { role: 'assistant', content: data.answer || data.error || 'Something went wrong.' },
      ])
    } catch {
      setMessages((m) => [
        ...m,
        { role: 'assistant', content: 'Network error — please try again.' },
      ])
    } finally {
      setLoading(false)
    }
  }

  if (!isVisible) return null

  return (
    <>
      {/* Launcher: a chat icon in the map's top-right corner. `top` shifts it clear
          of the compact toolbar on narrow layouts, which occupies that strip. */}
      <button
        onClick={() => setOpen((o) => !o)}
        style={{ top }}
        className="absolute right-3 z-[1100] flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-cyan-500 to-fuchsia-600 text-lg shadow-xl ring-1 ring-white/25 transition hover:brightness-110 active:scale-95"
        aria-label={open ? 'Close the map guide chat' : 'Open the map guide chat'}
        title={open ? 'Close the guide' : 'Ask the guide'}
      >
        <span aria-hidden="true">{open ? '✕' : '💬'}</span>
      </button>

      {/* Chat panel, hanging from the icon. */}
      {open && (
        <div
          style={{ top: top + 52 }}
          className="absolute right-3 z-[1100] flex h-[28rem] max-h-[calc(100%-8rem)] w-[22rem] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-2xl bg-slate-900/95 text-slate-100 shadow-2xl ring-1 ring-white/10 backdrop-blur"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div className="text-sm font-black">
              GTA 6 Map Guide
              <span className="ml-1 text-[10px] font-semibold uppercase tracking-widest text-cyan-400">
                AI
              </span>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => onRequestSetLocation && onRequestSetLocation()}
                title={currentLocation ? 'Update your location on the map' : 'Set your location for directions'}
                className={`rounded-md px-2 py-1 text-[11px] font-bold ${
                  currentLocation
                    ? 'text-sky-300 hover:bg-white/10'
                    : 'text-slate-400 hover:bg-white/10 hover:text-white'
                }`}
              >
                {currentLocation ? '📍 Location set' : '📍 Set location'}
              </button>
              <button
                onClick={() => setOpen(false)}
                className="rounded-md px-2 py-1 text-slate-400 hover:bg-white/10 hover:text-white"
                aria-label="Close"
              >
                ✕
              </button>
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm">
            {messages.map((m, i) => (
              <div
                key={i}
                className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}
              >
                <div
                  className={
                    m.role === 'user'
                      ? 'max-w-[85%] rounded-2xl rounded-br-sm bg-cyan-600 px-3 py-2 text-white'
                      : 'max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-bl-sm bg-slate-800 px-3 py-2 text-slate-100'
                  }
                >
                  {m.content}
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex justify-start">
                <div className="rounded-2xl rounded-bl-sm bg-slate-800 px-3 py-2 text-slate-400">
                  Thinking…
                </div>
              </div>
            )}

            {/* Suggestion chips (only before the first question) */}
            {messages.length === 1 && !loading && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    onClick={() => send(s)}
                    className="rounded-full border border-white/15 bg-slate-800/70 px-2.5 py-1 text-[11px] text-slate-300 hover:border-cyan-400 hover:text-white"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}

            <div ref={endRef} />
          </div>

          {/* Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              send()
            }}
            className="flex items-center gap-2 border-t border-white/10 p-2.5"
          >
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Where do I find…?"
              className="flex-1 rounded-lg border border-white/10 bg-slate-800 px-3 py-2 text-sm placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="rounded-lg bg-cyan-500 px-3 py-2 text-sm font-bold text-white disabled:opacity-40"
            >
              Send
            </button>
          </form>
        </div>
      )}
    </>
  )
}
