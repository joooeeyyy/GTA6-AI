// Social proof for the hero: who is here, what they have posted, and where
// they can post from.
//
// Not part of the GTstar port — an addition, which is why its styles live in
// gtstar-enhancements.css rather than gtstar.css (kept a faithful copy of
// upstream).
//
// Split into two exports because the two halves sit on opposite sides of the
// submission form: the pill goes above the headline, where it answers "is
// anyone actually here?" before the pitch, and the rest goes below the form,
// where it backs the pitch up. A single component could not straddle that.
//
// Why each block earns its place:
//
//  - The live pill and community figure answer the first question a creator
//    asks before posting anywhere: is this place alive?
//  - The gameplay and view totals are computed from the real feed, not typed
//    in, so they stay honest as the site grows.
//  - The platform strip answers "can I use the site I already stream on?" —
//    the most common reason someone abandons a submission form, removed
//    before they start filling it in.
import { useEffect, useState } from 'react'
import { SiFacebook, SiKick, SiTiktok, SiTwitch, SiYoutube } from 'react-icons/si'
import { GameplayService } from '../services/gameplayApi.js'
import { formatCompactNumber } from '../utils/format.js'
import { COMMUNITY_SIZE_LABEL } from '../config.js'

const PLATFORMS = [
  { name: 'YouTube', Icon: SiYoutube },
  { name: 'Twitch', Icon: SiTwitch },
  { name: 'TikTok', Icon: SiTiktok },
  { name: 'Kick', Icon: SiKick },
  { name: 'Facebook', Icon: SiFacebook },
]

/** Deterministic colour per name, so the avatar stack is stable across renders. */
function avatarColor(value) {
  let hash = 0
  for (const character of String(value)) hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  return `hsl(${hash % 360} 70% 52%)`
}

/** Above the headline. Static copy, so it renders immediately with no fetch. */
export function HeroPill() {
  return (
    <div className="gts-live-pill">
      <span className="gts-live-dot" aria-hidden="true" />
      {COMMUNITY_SIZE_LABEL} gamers on GTstar
    </div>
  )
}

/** Below the submission form: faces, counts and supported platforms. */
export function HeroProofBody() {
  const [stats, setStats] = useState(null)

  useEffect(() => {
    let active = true
    // Reads the same 30s-cached feed window the board below uses, so this
    // costs no extra request.
    GameplayService.fetch('all-time')
      .then((gameplays) => {
        if (!active) return
        setStats({
          clips: gameplays.length,
          views: gameplays.reduce((total, gameplay) => total + (gameplay.views || 0), 0),
          // Distinct posters for the avatar stack, in board order.
          faces: [...new Map(gameplays.map((g) => [g.creator.username, g.creator])).values()].slice(0, 5),
        })
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  return (
    <>
      {stats?.faces?.length ? (
        <div className="gts-proof">
          <div className="gts-avatars" aria-hidden="true">
            {stats.faces.map((creator) => (
              <span
                key={creator.username}
                className="gts-avatar"
                style={{ background: avatarColor(creator.username) }}
              >
                {creator.avatarUrl ? (
                  <img src={creator.avatarUrl} alt="" />
                ) : (
                  creator.displayName.charAt(0).toUpperCase()
                )}
              </span>
            ))}
            <span className="gts-avatar gts-avatar-more">+</span>
          </div>
          <p className="gts-proof-copy">
            Join <strong>{COMMUNITY_SIZE_LABEL}</strong> gamers getting their plays watched.
          </p>
        </div>
      ) : null}

      <div className="gts-stats" aria-label="Community stats">
        <div className="gts-stat">
          <strong>{COMMUNITY_SIZE_LABEL}</strong>
          <span>Gamers</span>
        </div>
        <div className="gts-stat">
          <strong>{stats ? formatCompactNumber(stats.clips) : '—'}</strong>
          <span>Gameplays</span>
        </div>
        <div className="gts-stat">
          <strong>{stats ? formatCompactNumber(stats.views) : '—'}</strong>
          <span>Views</span>
        </div>
      </div>

      <div className="gts-platforms">
        <span className="gts-platforms-label">Post from</span>
        {PLATFORMS.map(({ name, Icon }) => (
          <span className="gts-platform" key={name} title={name}>
            <Icon aria-hidden="true" />
            <span>{name}</span>
          </span>
        ))}
      </div>
    </>
  )
}
