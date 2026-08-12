// Community links shown across the app (currently the Discord CTA on each clip).
//
// Set the invite here, or override per-environment with VITE_DISCORD_INVITE — this
// is a public invite link, not a secret, so shipping it in the bundle is fine
// (unlike the admin token, which deliberately never goes in a VITE_ var).
//
// Leave it empty and the button simply doesn't render. That's on purpose: a
// "Join Discord" button that 404s is worse than no button.
const CONFIGURED_INVITE = import.meta.env?.VITE_DISCORD_INVITE || ''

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
