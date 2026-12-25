// "Someone just said something in Discord."
//
// Fires when the newest message in the watched channel is one this device has
// not seen before, and opens that channel's thread when tapped.
//
// Every channel, not one. The backend puts the newest message from each
// published channel on the snapshot the panel already fetches, so a busy
// #gta-clips is announced even when #general is quiet.
//
// How "not seen before" is decided: Discord ids are snowflakes, which increase
// with time, so the single highest id this device has acknowledged answers
// "what has appeared since?" for every channel at once. One number in
// localStorage, no per-channel bookkeeping, and no clock comparison — a
// timestamp check would re-announce the same message to anyone whose device
// runs slow.
//
// Compared with BigInt because snowflakes are 64-bit: Number loses precision
// above 2^53 and would eventually treat two different ids as equal.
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
import { OFFLINE_MODE } from '../../config/offline.js'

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

/** Newer than what we have acknowledged? Snowflakes, so compared as BigInt. */
function isNewer(id, seen) {
  try {
    return BigInt(id) > BigInt(seen)
  } catch {
    // Unparseable id: treat as not new rather than announcing noise.
    return false
  }
}

/** The highest of a set of snowflakes, as a string. */
function highest(ids) {
  return ids.reduce((best, id) => {
    try {
      return BigInt(id) > BigInt(best) ? id : best
    } catch {
      return best
    }
  }, ids[0])
}

// Offline there is no Discord feed to announce: render nothing.
export default function DiscordNewMessage(props) {
  return OFFLINE_MODE ? null : <DiscordNewMessageOnline {...props} />
}

function DiscordNewMessageOnline() {
  const [message, setMessage] = useState(null)
  const [alsoCount, setAlsoCount] = useState(0)
  const [leaving, setLeaving] = useState(false)

  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      fetchDiscordChannels().then((data) => {
        if (!active) return
        const all = (data?.latestMessages || []).filter((row) => row?.id)
        if (!all.length) return

        const seen = lastSeen()
        // First visit: record where every channel stands and say nothing.
        if (!seen) {
          remember(highest(all.map((row) => row.id)))
          return
        }

        // Backend sends these newest-first, so the head is the one to show and
        // the rest are the "+N more" behind it.
        const fresh = all.filter((row) => isNewer(row.id, seen))
        if (!fresh.length) return

        setMessage(fresh[0])
        setAlsoCount(fresh.length - 1)
        track('gtstar_discord_new_message_shown', {
          channel: fresh[0].channelName,
          channels: fresh.length,
        })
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
    //
    // Storing the shown id clears the "+N more" channels too, because the list
    // arrives newest-first — every other unseen message has a lower snowflake.
    // That is the intended behaviour: the toast said there was more, so
    // dismissing it acknowledges all of it rather than queueing a second toast
    // about older messages on the next page load.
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
            New in #{message.channelName}
            {/* Other channels also have unseen messages. Counted rather than
                listed: the toast is one line, and the tap goes to the newest. */}
            {alsoCount > 0 && (
              <em>
                {' '}
                +{alsoCount} more channel{alsoCount === 1 ? '' : 's'}
              </em>
            )}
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
