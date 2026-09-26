// GTstar's site header, ported from the GTstar repo
// (outlaunch/web/app/components/site-header.tsx).
//
// Two deliberate changes from the original:
//
//  1. A "GTA maps" link sits beside Join Discord, pointing at /map — the map
//     app that used to be this site's landing page. That is the only way back
//     to it now that GTstar owns "/", so it is a nav item rather than a
//     decoration.
//  2. The Discord href comes from config/community.js instead of GTstar's
//     hardcoded https://discord.com, so both the map and the landing use the
//     one invite, and the button hides itself when none is configured — the
//     existing behaviour of that module.
//
// The creator profile sheet from the original is not ported: it reads
// /v1/creators/me/stats, which needs GTstar's creator auth. See PORTING.md.
import { CalendarDays, Map as MapIcon, Trophy } from 'lucide-react'
import { FaDiscord } from 'react-icons/fa6'
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { DISCORD_INVITE } from '../../config/community.js'
import { track } from '../../firebase.js'
import NotificationsTray from './NotificationsTray.jsx'
import AccountControl from './AccountControl.jsx'

/**
 * The board "/" opens on.
 *
 * GTstar's original rule was "all-time on Sundays, weekly otherwise", which
 * suits a site with enough traffic that a seven-day window is always full.
 * Here it meant the landing showed two clips out of six, because anything
 * older than a week drops out — so the default is the complete board and
 * This week is an explicit choice.
 */
export function defaultSort() {
  return 'all-time'
}

/** Which board the current URL is showing. */
export function sortFromPath(pathname) {
  if (pathname.endsWith('/this-week')) return 'this-week'
  if (pathname.endsWith('/all-time')) return 'all-time'
  return defaultSort()
}

export default function SiteHeader() {
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const sort = sortFromPath(location.pathname)

  // Sort lives in the path, filters live in the query, so switching boards has
  // to carry the query across or the reader loses their filters. Straight from
  // the original.
  const pathFor = (nextSort) => {
    const params = new URLSearchParams()
    const category = searchParams.get('category')
    const type = searchParams.get('type')
    if (category) params.set('category', category)
    if (type) params.set('type', type)
    const query = params.toString()
    const nextPath = nextSort === defaultSort() ? '/' : `/${nextSort}`
    return `${nextPath}${query ? `?${query}` : ''}`
  }

  return (
    <header className="site-header page-width">
      <div className="header-left">
        <Link className="brand" to="/" aria-label="GTstar home">
          <img className="brand-mark" src="/gtstar-logo.svg" alt="" />
          <span>GTstar</span>
        </Link>

        <div className="feed-tabs header-feed-tabs" aria-label="Ranking period">
          <button
            type="button"
            className={`button-3d button-3d-small ${sort === 'this-week' ? 'active' : ''}`}
            onClick={() => navigate(pathFor('this-week'))}
          >
            <CalendarDays aria-hidden="true" />
            This week
          </button>
          <button
            type="button"
            className={`button-3d button-3d-small ${sort === 'all-time' ? 'active' : ''}`}
            onClick={() => navigate(pathFor('all-time'))}
          >
            <Trophy aria-hidden="true" />
            All time
          </button>
        </div>
      </div>

      <nav className="header-nav" aria-label="Main navigation">
        {/* Renders nothing until this user has a notification. */}
        <NotificationsTray />
        <NavLink to="/">Ranking</NavLink>
        <NavLink to="/how-it-works">How it works</NavLink>

        {/* The map app, reachable from every landing page. A plain Link rather
            than an <a>: /map is this same SPA, so a full page load would throw
            away the bundle and re-fetch it. */}
        <Link
          className="header-cta button-3d button-3d-outline"
          to="/map"
          onClick={() => track('gtstar_gta_maps_click')}
        >
          <MapIcon aria-hidden="true" />
          GTA maps
        </Link>

        {/* Sign up / account. Until this existed there was no way to make
            an account from the landing page at all. */}
        <AccountControl />

        {DISCORD_INVITE && (
          <a
            className="header-cta community-button button-3d button-3d-outline"
            href={DISCORD_INVITE}
            target="_blank"
            rel="noreferrer"
            onClick={() => track('gtstar_discord_click')}
          >
            <FaDiscord aria-hidden="true" />
            Join Discord
          </a>
        )}
      </nav>
    </header>
  )
}
