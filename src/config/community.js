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
const CONFIGURED_INVITE =
  import.meta.env?.VITE_DISCORD_INVITE || 'https://discord.gg/aurrjp6Du'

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

/** The community Discord invite, or '' when none is configured/valid. */
export const DISCORD_INVITE = isDiscordInvite(CONFIGURED_INVITE) ? CONFIGURED_INVITE : ''

if (CONFIGURED_INVITE && !DISCORD_INVITE) {
  console.warn(
    `[gta6] Ignoring VITE_DISCORD_INVITE — "${CONFIGURED_INVITE}" is not a discord.gg or ` +
      'discord.com/invite link, so the Join Discord button is hidden.',
  )
}
