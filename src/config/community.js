// Community links shown across the app: the floating button on the map (App.jsx)
// and the CTA on each clip card (ClipsFeed.jsx). Both read from here so the invite
// exists in exactly one place — it was previously hardcoded in App.jsx, which is
// the sort of thing that quietly goes stale in one spot after a server rotates.
//
// Override per-environment with VITE_DISCORD_INVITE. This is a public invite link,
// not a secret, so inlining it in the bundle is fine (unlike the admin token,
// which deliberately never goes in a VITE_ var).
//
// Set it to '' and the buttons simply don't render. That's on purpose: a
// "Join Discord" button that 404s is worse than no button.
// The previous default (discord.gg/qBrhByfZy) had expired, which Discord only
// tells you if you ask — every Join button on the site, map and landing alike,
// had been pointing at a dead link. This one is set to never expire. If it is
// ever replaced, check the new link with:
//
//   GET https://discord.com/api/v10/invites/<code>?with_counts=true
//
// and confirm "expires_at": null, because a seven-day invite is the default
// Discord hands you and it will fail silently a week later.
import { OFFLINE_MODE } from './offline.js'
const CONFIGURED_INVITE =
  import.meta.env?.VITE_DISCORD_INVITE || 'https://discord.gg/Q4HB9TuQET'

/**
 * True for a real Discord invite. Guards against a typo'd or wrong-host link
 * going out under Discord's branding — the same reasoning as the Twitch URL
 * check on the backend, just enforced at build/render time here since this
 * value comes from us rather than from users.
 */
function isDiscordInvite(url) {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:') return false
    const host = u.hostname.replace(/^www\./, '')
    if (host === 'discord.gg') return u.pathname.length > 1
    if (host === 'discord.com' || host === 'discordapp.com') {
      return u.pathname.startsWith('/invite/') && u.pathname.length > '/invite/'.length
    }
    return false
  } catch {
    return false
  }
}

/**
 * The community Discord invite, or '' when none is configured/valid — and
 * always '' in offline mode, which hides every Discord link and button.
 */
export const DISCORD_INVITE = !OFFLINE_MODE && isDiscordInvite(CONFIGURED_INVITE) ? CONFIGURED_INVITE : ''

if (!OFFLINE_MODE && CONFIGURED_INVITE && !DISCORD_INVITE) {
  console.warn(
    `[gta6] Ignoring VITE_DISCORD_INVITE — "${CONFIGURED_INVITE}" is not a discord.gg or ` +
      'discord.com/invite link, so the Join Discord button is hidden.',
  )
}
