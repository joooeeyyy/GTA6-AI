// The Discord panel, on the landing page and on every shared clip page.
//
// The job is to make joining feel like the obvious next move rather than a
// favour to us, so the panel leads with what is actually happening in there —
// how many people, how many are online now, which channels and how busy they
// are. A row of real channel names does more work than any amount of copy
// about "our community".
//
// It degrades in a specific order, because the honest version of this panel
// depends on what is configured:
//
//   channels + counts  ->  the full table
//   channels only      ->  names without the count column, not names with 0s
//   totals only        ->  members and online, which needs no bot at all
//   nothing            ->  the invite and the reasons to take it
//
// A count of 0 is never shown. "0 messages" reads as a dead server, and
// Discord's message search is refused outright unless the Message Content
// intent is on, so an absent count is much more likely to mean "we cannot
// see" than "nothing was said".
//
// For a signed-in member who has already verified, the panel stops selling and
// becomes a link — nobody should be asked to join something twice.
import { useEffect, useState } from 'react'
import { FaDiscord } from 'react-icons/fa6'
import { ArrowRight, Check, Hash, MessageSquare, Users } from 'lucide-react'
import { fetchDiscordChannels, fetchDiscordStatus, recordDiscordClick } from '../../api/discord.js'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { DISCORD_INVITE } from '../../config/community.js'
import { track } from '../../firebase.js'

/** 1248 -> "1,248". Counts are approximate; the phrasing says so, not the number. */
function formatCount(value) {
  return Number(value || 0).toLocaleString('en-US')
}

/**
 * Below this, the member count is left out.
 *
 * Social proof cuts both ways: "2 members" is a stronger argument against
 * joining than saying nothing at all, and the panel has a better line to lead
 * with while the server is new. This withholds a true number rather than
 * inventing a flattering one — the count appears, unmodified, as soon as it
 * helps. It is never rounded up or padded.
 */
const MIN_MEMBERS_TO_SHOW = 30

/** Forum and announcement channels are not "text channels"; say what they are. */
function channelKind(type) {
  if (type === 5) return 'Announcements'
  if (type === 15) return 'Forum'
  return null
}

export default function DiscordPanel({ placement = 'landing', compact = false }) {
  const { userId } = useAuth()
  const [snapshot, setSnapshot] = useState(null)
  const [status, setStatus] = useState({ joined: false })

  useEffect(() => {
    let active = true
    fetchDiscordChannels().then((data) => {
      if (active) setSnapshot(data)
    })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!userId) {
      setStatus({ joined: false })
      return undefined
    }
    let active = true
    fetchDiscordStatus(userId).then((data) => {
      if (active) setStatus(data)
    })
    return () => {
      active = false
    }
  }, [userId])

  const guild = snapshot?.guild || {}
  const members = Number(guild.memberCount || 0)
  const online = Number(guild.onlineCount || 0)
  const channels = snapshot?.channels || []
  const showCounts = Boolean(snapshot?.countsAvailable)

  // The invite from config, not from the payload: the backend reports whether
  // it is valid, but the link the buttons use is the one the site is built
  // with, so the two can never diverge.
  const invite = DISCORD_INVITE

  const open = () => {
    track('gtstar_discord_click', { placement })
    void recordDiscordClick(userId, placement)
    if (invite) window.open(invite, '_blank', 'noopener,noreferrer')
  }

  /**
   * Where a channel row goes.
   *
   * discord.com/channels/<guild>/<channel> opens that channel in Discord's web
   * client — no app install, and it is the same URL the desktop client hands
   * you. It only works for members, so a non-member gets the invite instead
   * rather than a permission error.
   */
  const channelHref = (channel) =>
    status.joined && guild.id ? `https://discord.com/channels/${guild.id}/${channel.id}` : invite

  return (
    <section className={`gts-discord ${compact ? 'is-compact' : ''}`} aria-label="GTstar Discord">
      <header className="gts-discord-head">
        <span className="gts-discord-mark" aria-hidden="true">
          <FaDiscord />
        </span>
        <div className="gts-discord-title">
          <strong>{guild.name || 'The GTstar Discord'}</strong>
          {/* Only claimed when we actually know it. An invented number here
              would be the one thing that makes the whole panel untrustworthy. */}
          {members >= MIN_MEMBERS_TO_SHOW ? (
            <small>
              <Users aria-hidden="true" />
              {formatCount(members)} members
              {online > 0 && (
                <>
                  <i className="gts-discord-dot" aria-hidden="true" />
                  {formatCount(online)} online now
                </>
              )}
            </small>
          ) : (
            <small>Clip feedback, squads to play with, and drops first</small>
          )}
        </div>

        {status.joined ? (
          <span className="gts-discord-joined">
            <Check aria-hidden="true" /> Joined
          </span>
        ) : null}
      </header>

      {/* The real pull: what is in there. Names alone are persuasive; names
          with activity are more so. */}
      {channels.length > 0 && (
        <ul className="gts-discord-channels">
          {channels.slice(0, compact ? 4 : 8).map((channel) => {
            const kind = channelKind(channel.type)
            const count = channel.messageCount
            return (
              <li key={channel.id}>
                {/* Rows open the channel itself, in Discord's web app, for
                    anyone we know is a member. For everyone else the same
                    click has to be the invite: a channel deep link shown to a
                    non-member just lands them on "no access", which is a worse
                    outcome than the join screen they actually need. */}
                <a
                  className="gts-discord-channel"
                  href={channelHref(channel)}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => {
                    track('gtstar_discord_channel_click', {
                      placement,
                      channel: channel.name,
                      member: status.joined,
                    })
                    if (!status.joined) void recordDiscordClick(userId, `${placement}-channel`)
                  }}
                >
                  <Hash aria-hidden="true" />
                  {channel.name}
                </a>
                {showCounts && typeof count === 'number' && count > 0 ? (
                  <span className="gts-discord-count">
                    <MessageSquare aria-hidden="true" />
                    {formatCount(count)}
                  </span>
                ) : channel.countState === 'indexing' ? (
                  // Discord answered 202 while it builds its index. Saying
                  // "updating" is honest; saying 0 would not be.
                  <span className="gts-discord-count is-quiet">updating…</span>
                ) : kind ? (
                  <span className="gts-discord-count is-quiet">{kind}</span>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}

      {showCounts && channels.length > 0 && (
        <p className="gts-discord-approx">Message counts are approximate.</p>
      )}

      {/* With no bot token the full list is unavailable, but the invite itself
          names the channel it opens into — one real channel beats a panel that
          mentions none. Shown without a count, because there is no way to
          count it either. */}
      {channels.length === 0 && guild.inviteChannel?.name && (
        <ul className="gts-discord-channels">
          <li>
            <span className="gts-discord-channel">
              <Hash aria-hidden="true" />
              {guild.inviteChannel.name}
            </span>
            <span className="gts-discord-count is-quiet">you land here</span>
          </li>
        </ul>
      )}

      {/* No channels to show at all: say what joining gets you instead of
          leaving a gap where the list would be. */}
      {channels.length === 0 && (
        <ul className="gts-discord-reasons">
          <li>Get your clip watched before it hits the board</li>
          <li>Find people to play with tonight</li>
          <li>Hear about drops and sponsorships first</li>
        </ul>
      )}

      <button type="button" className="button-3d gts-discord-cta" onClick={open} disabled={!invite}>
        <FaDiscord aria-hidden="true" />
        {status.joined ? 'Open Discord' : 'Join the Discord'}
        <ArrowRight aria-hidden="true" />
      </button>

      {/* Only shown when the link genuinely cannot work, so a visitor is not
          left pressing a dead button and blaming the site. */}
      {!invite && (
        <p className="gts-discord-broken" role="alert">
          The invite link is not configured yet — check back shortly.
        </p>
      )}
      {invite && snapshot && snapshot.inviteValid === false && (
        <p className="gts-discord-broken" role="alert">
          This invite has expired. We are getting a fresh one up.
        </p>
      )}
    </section>
  )
}
