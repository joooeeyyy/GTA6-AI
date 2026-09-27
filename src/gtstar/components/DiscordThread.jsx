// A channel's messages, read-only, on the site.
//
// The point is not to replace Discord — it is to show that there are real
// people in there before asking anyone to join. A row of channel names says a
// server exists; the actual conversation says it is alive.
//
// Read-only is a deliberate ceiling, not a missing feature. There is no
// posting endpoint behind this at all: a reply would have to be attributed to
// our bot rather than to the person typing, which would put words in the
// server under someone else's name. So the composer is a prompt to open
// Discord, and it says why.
//
// What is shown is narrow on purpose. The backend already strips ids, roles
// and flags, and drops bot and system messages; this renders a name, a
// picture, what was said, and when.
import { useEffect, useState } from 'react'
import { FaDiscord } from 'react-icons/fa6'
import { ArrowLeft, ExternalLink, Loader2, Lock } from 'lucide-react'
import { fetchDiscordMessages, recordDiscordClick } from '../../api/discord.js'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { DISCORD_INVITE } from '../../config/community.js'
import { track } from '../../firebase.js'

/** Stable colour per author, for the fallback avatar. */
function avatarColor(value) {
  let hash = 0
  for (const character of String(value)) hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  return `hsl(${hash % 360} 62% 52%)`
}

/** "3m", "4h", "2d" — a thread needs the gap, not the date. */
function shortAgo(timestamp) {
  const ms = Date.parse(timestamp)
  if (!Number.isFinite(ms)) return ''
  const seconds = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (seconds < 60) return 'now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

export default function DiscordThread({ channel, guildId, joined, onBack }) {
  const { userId } = useAuth()
  const [state, setState] = useState({ loading: true, messages: [] })

  useEffect(() => {
    let active = true
    setState({ loading: true, messages: [] })
    fetchDiscordMessages(channel.id).then((data) => {
      if (active) setState({ loading: false, ...data })
    })
    return () => {
      active = false
    }
  }, [channel.id])

  // A member gets the channel itself; everyone else gets the invite, since a
  // channel link shown to a non-member only reaches a permission error.
  const openHref =
    joined && guildId ? `https://discord.com/channels/${guildId}/${channel.id}` : DISCORD_INVITE

  const { loading, messages, error } = state

  return (
    <div className="gts-thread">
      <header className="gts-thread-head">
        {/* Only when there is somewhere to go back to. The panel keeps a
            thread open permanently, so it passes no onBack and the arrow would
            be a control that does nothing. */}
        {onBack ? (
          <button type="button" className="gts-thread-back" onClick={onBack} aria-label="Back to channels">
            <ArrowLeft aria-hidden="true" />
          </button>
        ) : (
          <span className="gts-thread-live" aria-hidden="true" />
        )}
        <strong># {channel.name}</strong>
        <a
          className="gts-thread-open"
          href={openHref}
          target="_blank"
          rel="noreferrer"
          onClick={() => {
            track('gtstar_discord_thread_open', { channel: channel.name, member: joined })
            if (!joined) void recordDiscordClick(userId, 'thread-open')
          }}
        >
          {joined ? 'Open in Discord' : 'Join to reply'}
          <ExternalLink aria-hidden="true" />
        </a>
      </header>

      <div className="gts-thread-scroll">
        {loading && (
          <p className="gts-thread-state">
            <Loader2 className="gts-spin" aria-hidden="true" /> Loading the conversation…
          </p>
        )}

        {!loading && error && <p className="gts-thread-state">{error}</p>}

        {!loading && !error && messages.length === 0 && (
          <p className="gts-thread-state">Nothing here yet. Be the first to say something.</p>
        )}

        {messages.map((message) => (
          <article className="gts-thread-msg" key={message.id}>
            {message.avatar ? (
              <img className="gts-thread-avatar" src={message.avatar} alt="" loading="lazy" />
            ) : (
              <span className="gts-thread-avatar" style={{ background: avatarColor(message.author) }}>
                {String(message.author).charAt(0).toUpperCase()}
              </span>
            )}
            <div className="gts-thread-body">
              <span className="gts-thread-meta">
                <strong>{message.author}</strong>
                <time>{shortAgo(message.timestamp)}</time>
              </span>
              {message.content && <p>{message.content}</p>}
              {/* Attachments are counted, not shown. Rendering somebody's
                  uploaded image on a public page is a bigger step than
                  quoting their text, and it is not needed to prove the
                  channel is active. */}
              {message.attachmentCount > 0 && (
                <span className="gts-thread-attach">
                  {message.attachmentCount} attachment{message.attachmentCount === 1 ? '' : 's'} — view in
                  Discord
                </span>
              )}
            </div>
          </article>
        ))}
      </div>

      {/* Where a composer would be. It is a locked prompt rather than a
          disabled text field: a field you cannot type in invites people to
          try, then tells them no. */}
      <a
        className="gts-thread-compose"
        href={openHref}
        target="_blank"
        rel="noreferrer"
        onClick={() => {
          track('gtstar_discord_compose_click', { channel: channel.name, member: joined })
          if (!joined) void recordDiscordClick(userId, 'thread-compose')
        }}
      >
        <Lock aria-hidden="true" />
        <span>
          {joined
            ? 'Replies happen in Discord — open the app to join in'
            : 'Join the Discord to talk to streamers and reply here'}
        </span>
        <FaDiscord aria-hidden="true" />
      </a>
    </div>
  )
}
