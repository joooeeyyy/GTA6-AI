// GTstar's footer, ported from outlaunch/web/app/components/site-footer.tsx.
//
// Changes from the original: the Discord href comes from config/community.js
// rather than being hardcoded, analytics go through this app's track() instead
// of GTstar's Mixpanel wrapper, and the /terms and /privacy links are dropped
// because this app has no such routes — linking to a 404 is worse than not
// linking. "GTA maps" is added so the map app is reachable from the bottom of
// the page as well as the header.
import { Map as MapIcon } from 'lucide-react'
import { FaDiscord } from 'react-icons/fa6'
import { Link } from 'react-router-dom'
import { DISCORD_INVITE } from '../../config/community.js'
import { track } from '../../firebase.js'

export default function SiteFooter() {
  return (
    <footer>
      <div className="page-width footer-inner">
        <section className="how-it-works-community footer-community-card">
          <div>
            <h2>Find your people. Make your next play the one they remember.</h2>
          </div>
          {DISCORD_INVITE && (
            <a
              className="header-cta community-button button-3d button-3d-outline how-it-works-discord"
              href={DISCORD_INVITE}
              target="_blank"
              rel="noreferrer"
              onClick={() => track('gtstar_discord_click', { placement: 'footer' })}
            >
              <FaDiscord aria-hidden="true" />
              Join our discord community
            </a>
          )}
        </section>

        <div className="footer-links">
          <Link
            to="/how-it-works"
            onClick={() => track('gtstar_nav_click', { destination: 'how_it_works', placement: 'footer' })}
          >
            How it works
          </Link>
          <span aria-hidden="true">·</span>
          <Link
            to="/map"
            onClick={() => track('gtstar_gta_maps_click', { placement: 'footer' })}
          >
            <MapIcon aria-hidden="true" size={14} /> GTA maps
          </Link>
        </div>
      </div>
    </footer>
  )
}
