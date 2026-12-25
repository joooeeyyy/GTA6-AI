// Discord: what the server looks like, and whether this person is in it.
//
// Two separate questions, deliberately kept separate:
//
//   - `fetchDiscordChannels` is public content for the join panels. It never
//     identifies anybody and it is safe to call on every page.
//   - `fetchDiscordStatus` is about one user, and `joined` is the only field
//     worth gating anything on. `clicked` means they pressed the button, which
//     is not the same thing and never treated as if it were.
//
// Offline, the local backend answers these with an empty, "not connected"
// snapshot (src/offline/localBackend.js), so Discord panels show only the join link.
import { API } from '../config/api'
import { OFFLINE_MODE } from '../config/offline.js'
import { DISCORD_INVITE } from '../config/community.js'

/**
 * The public snapshot: server totals, and the channel list where a bot makes
 * that possible.
 *
 * Always resolves. The backend answers 200 even when Discord is unreachable,
 * an invite has expired or no bot token is configured — those are states the
 * panel renders differently, not failures — and a network error here returns
 * the same shape so callers never branch on two kinds of nothing.
 */
export async function fetchDiscordChannels() {
  try {
    const res = await fetch(API.gta6.discordChannels)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const body = await res.json()
    return body?.data || emptySnapshot()
  } catch {
    return emptySnapshot()
  }
}

function emptySnapshot() {
  return {
    guild: {},
    channels: [],
    channelsAvailable: false,
    countsAvailable: false,
    inviteValid: false,
  }
}

/**
 * Is this user in the guild?
 *
 * Returns `joined: false` on any failure rather than throwing. That direction
 * matters: a broken status check must not accidentally let someone past a gate
 * it was meant to enforce, and it must not lock out someone who is already in.
 * The comment endpoint is the real enforcement point — this only decides what
 * the UI says.
 */
export async function fetchDiscordStatus(userId) {
  if (!userId) return { joined: false, clicked: false }
  try {
    const res = await fetch(API.gta6.discordStatus(userId))
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const body = await res.json()
    const data = body?.data || {}
    return { joined: Boolean(data.joined), clicked: Boolean(data.clicked), ...data }
  } catch {
    return { joined: false, clicked: false }
  }
}

/**
 * Send the user to Discord to prove membership.
 *
 * A full page navigation, not a fetch: the endpoint 302s to Discord's consent
 * screen, and the round trip ends back on our site with the outcome in the
 * query string. Doing this in the current tab rather than a popup is what
 * makes it work on mobile, where popups are routinely blocked.
 */
export function discordVerifyUrl(userId) {
  // Membership verification was an OAuth round trip through the backend; with
  // no backend, the button is just a link to the public invite.
  if (OFFLINE_MODE) return DISCORD_INVITE
  return API.gta6.discordConnect(userId)
}

/** Funnel tracking for the invite button. Never blocks the click. */
export async function recordDiscordClick(userId, placement) {
  try {
    await fetch(API.gta6.discordClick, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: userId || 'anonymous', placement }),
    })
  } catch {
    /* Analytics must never interfere with the thing being measured. */
  }
}

/**
 * Recent messages in one published channel.
 *
 * Read-only by design — there is no counterpart that posts. Replying happens
 * in Discord, which is the reason for showing any of this.
 *
 * The backend refuses any channel it has not published, so a caller cannot
 * read a staff channel by passing its id. Returns an empty list rather than
 * throwing, because a thread that fails to load should collapse to the join
 * prompt, not break the page around it.
 */
export async function fetchDiscordMessages(channelId, limit = 30) {
  if (!channelId) return { messages: [] }
  try {
    const res = await fetch(
      `${API.gta6.discordMessages}?channel=${encodeURIComponent(channelId)}&limit=${limit}`,
    )
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const body = await res.json()
    const data = body?.data || {}
    return { ...data, messages: Array.isArray(data.messages) ? data.messages : [] }
  } catch {
    return { messages: [], error: 'Could not load that channel.' }
  }
}
