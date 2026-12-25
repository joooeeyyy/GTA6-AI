// Featured Twitch channels, in the side rail.
//
// Fills a slot the GTstar design already had and this app never used: the
// livestreams rail renders nothing, because clips are uploads so `isLive` is
// always false (see data/clipsAdapter.js). A board of static clips has no
// motion; this gives the page something live-feeling and a reason to return.
//
// Two deliberate constraints:
//
//  1. These are NOT presented as GTstar creators, and they are never put in
//     the leaderboard. The board ranks by upvotes people actually earned, so
//     dropping well-known streamers into it would be dishonest to everyone
//     competing. This is a "worth watching" rail that links out to Twitch,
//     which is ordinary curation.
//
//  2. No Twitch API. Live status, viewer counts and game titles all need
//     Helix credentials. Without them the honest thing is to make no live
//     claim at all — so there is no "LIVE" badge here, only a thumbnail and
//     a link. Twitch's preview URL is public and needs no auth: it returns a
//     real frame when the channel is streaming and a placeholder when it is
//     not, which is exactly as much as we can truthfully show.
import { useState } from 'react'
import { SiTwitch } from 'react-icons/si'
import { track } from '../../firebase.js'
import { OFFLINE_MODE } from '../../config/offline.js'

/** Channel logins, in rail order. Edit here to change the lineup. */
export const FEATURED_CHANNELS = [
  'marksmangamingchannel',
  'leahpanthera',
  'flight23white',
  'mrsavage',
  'jactha__',
  'sembouwmeister',
  'sypherpk',
  'ladysteph_',
  'pieface23',
]

/**
 * Still credentials-free, but no longer pointed straight at Twitch.
 *
 * This used to use Twitch's preview endpoint directly, which is right for a
 * channel that is streaming and wrong for one that is not: offline, Twitch
 * serves one dark grey tile with a camera glyph, the same image for every
 * channel. Eight of these nine are offline at any given moment, so the row
 * read as a wall of broken thumbnails.
 *
 * api/channel-thumb.js picks the live frame when there is one and the
 * channel's avatar when there is not, and caches the answer at the edge — so
 * this is also fewer requests to Twitch than the cache-buster was making.
 */
function previewUrl(login) {
  return `/api/channel-thumb?login=${encodeURIComponent(login)}`
}

/** `flight23white` -> `Flight23white`. Twitch logins are lower-cased. */
function displayName(login) {
  return login.charAt(0).toUpperCase() + login.slice(1)
}

function ChannelCard({ login }) {
  // Offline there is no thumbnail service, so go straight to the glyph.
  const [failed, setFailed] = useState(OFFLINE_MODE)
  const url = `https://www.twitch.tv/${login}`
  return (
    <a
      className="gts-channel"
      href={url}
      target="_blank"
      rel="noreferrer"
      onClick={() => track('gtstar_featured_channel_click', { channel: login })}
    >
      <span className="gts-channel-thumb">
        {failed ? (
          <SiTwitch aria-hidden="true" />
        ) : (
          <img src={previewUrl(login)} alt="" loading="lazy" onError={() => setFailed(true)} />
        )}
      </span>
      <span className="gts-channel-meta">
        <strong>{displayName(login)}</strong>
        <small>
          <SiTwitch aria-hidden="true" /> twitch.tv/{login}
        </small>
      </span>
      <span className="gts-channel-watch">Watch</span>
    </a>
  )
}

// Offline there are no live Twitch channels to feature: render nothing.
export default function FeaturedChannels(props) {
  return OFFLINE_MODE ? null : <FeaturedChannelsOnline {...props} />
}

function FeaturedChannelsOnline({ limit = 6 }) {
  return (
    <aside className="side-list gts-channels" aria-label="Featured Twitch channels">
      <div className="side-list-heading">
        <h3>Featured channels</h3>
        <a href="https://www.twitch.tv/directory/category/grand-theft-auto-v" target="_blank" rel="noreferrer">
          More on Twitch →
        </a>
      </div>
      {FEATURED_CHANNELS.slice(0, limit).map((login) => (
        <ChannelCard key={login} login={login} />
      ))}
      {/* Says plainly what this rail is, so nobody reads it as the board. */}
      <p className="gts-channels-note">Creators we watch. Not ranked — post a clip to join the board.</p>
    </aside>
  )
}
