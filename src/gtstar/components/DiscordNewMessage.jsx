// "Someone just said something in Discord."
//
// Fires when the newest message in the watched channel is one this device has
// not seen before, and opens that channel's thread when tapped.
//
// How "not seen before" is decided: the backend puts the newest message's id
// on the snapshot the panel already fetches, and the last id acknowledged here
// is kept in localStorage. Comparing ids rather than timestamps matters —
// clocks disagree, and a timestamp comparison shows the same message again to
// anyone whose device is running slow.
//
// Per device, not per account, because it should work for a visitor who has
// never signed in. That is the audience the notification is for.
//
// It stays quiet on a first visit. Announcing a message somebody has never had
// the chance to read is not news, it is just a popup, and the first thing a
// new visitor sees should not be an alert about a conversation they are not in
// yet.
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { FaDiscord } from 'react-icons/fa6'
import { X } from 'lucide-react'
import { fetchDiscordChannels } from '../../api/discord.js'
import { track } from '../../firebase.js'

const SEEN_KEY = 'gtstar.discord.lastSeenMessage.v1'

/** How long the toast stays before retiring itself. */
const VISIBLE_MS = 9000

/** After the opener and the notification alert have had the screen. */
const DELAY_MS = 4200

function lastSeen() {
  try {
    return localStorage.getItem(SEEN_KEY)
  } catch {
    return null
  }
}

function remember(id) {
  try {
    localStorage.setItem(SEEN_KEY, id)
  } catch {
    /* Private mode — it will announce once more next time. */
  }
}

export default function DiscordNewMessage() {
  const [message, setMessage] = useState(null)
  const [leaving, setLeaving] = useState(false)

  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      fetchDiscordChannels().then((data) => {
        if (!active) return
        const latest = data?.latestMessage
        if (!latest?.id) return

        const seen = lastSeen()
        // First visit: record where the conversation is and say nothing.
        if (!seen) {
          remember(latest.id)
          return
        }
        if (seen === latest.id) return

        setMessage(latest)
        track('gtstar_discord_new_message_shown', { channel: latest.channelName })
      })
    }, DELAY_MS)

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    if (!message) return undefined
    const timer = window.setTimeout(() => dismiss('timeout'), VISIBLE_MS)
    return () => window.clearTimeout(timer)
  }, [message])

  function dismiss(how) {
    // Acknowledged either way: a toast that was dismissed has been seen, and
    // showing the same message again on the next load would be nagging.
    if (message?.id) remember(message.id)
    setLeaving(true)
    window.setTimeout(() => setMessage(null), 260)
    track('gtstar_discord_new_message_dismissed', { how })
  }

  if (!message) return null

  const openThread = () => {
    track('gtstar_discord_new_message_click', { channel: message.channelName })
    if (message.id) remember(message.id)
    setMessage(null)
    // The panel listens for this and expands that channel's thread, so the
    // tap lands on the conversation rather than just closing a box.
    window.dispatchEvent(
      new CustomEvent('gtstar:open-discord-channel', {
        detail: { channelId: message.channelId, channelName: message.channelName },
      }),
    )
  }

  return createPortal(
    <div className={`gts-dm-toast ${leaving ? 'is-leaving' : ''}`} role="status">
      <button type="button" className="gts-dm-main" onClick={openThread}>
        <span className="gts-dm-mark" aria-hidden="true">
          <FaDiscord />
        </span>
        <span className="gts-dm-copy">
          <strong>
            New message in #{message.channelName}
          </strong>
          <small>
            {message.author}: {message.content}
          </small>
        </span>
      </button>
      <button
        type="button"
        className="gts-dm-close"
        aria-label="Dismiss"
        onClick={(event) => {
          event.stopPropagation()
          dismiss('close')
        }}
      >
        <X aria-hidden="true" />
      </button>
    </div>,
    document.body,
  )
}
