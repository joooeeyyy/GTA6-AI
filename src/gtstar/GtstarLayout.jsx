// Shell for every GTstar page: header, routed page, footer.
//
// Stands in for GTstar's root.tsx, which did this job as a React Router
// framework root. Two things it has to do that the original did not:
//
//  1. Own the .gtstar-app class. All the ported CSS is scoped under it (see
//     styles/gtstar.css), so nothing here leaks onto the map app.
//  2. Undo index.css. That file pins html/body/#root to
//     position:fixed;overflow:hidden so the map cannot be scrolled or
//     rubber-banded — correct for a full-viewport map, fatal for a landing
//     page. The `gtstar-scroll` class on <html> releases it, and the effect
//     removes it again on the way out so returning to /map still behaves.
import { useCallback, useEffect, useState } from 'react'
import { Outlet, ScrollRestoration, useLocation, useSearchParams } from 'react-router-dom'
import SiteHeader from './components/SiteHeader.jsx'
import SiteFooter from './components/SiteFooter.jsx'
import IntroSplash from './components/IntroSplash.jsx'
import GoViralDialog from './components/GoViralDialog.jsx'
import NotificationAlert from './components/NotificationAlert.jsx'
import DiscordNewMessage from './components/DiscordNewMessage.jsx'
import DiscordInviteToast from './components/DiscordInviteToast.jsx'
import { recordVisit } from '../api/visits.js'
import { isShareArrival } from './utils/shareArrival.js'
import './styles/gtstar.css'
// After the port, so the hero overrides in here win the cascade.
import './styles/gtstar-enhancements.css'

export default function GtstarLayout() {
  // Opener on every load, then the call to action. The landing renders
  // underneath the whole time — the splash is an overlay, never a gate, so a
  // slow montage can never delay the page itself.
  const [viralOpen, setViralOpen] = useState(false)
  const [searchParams] = useSearchParams()

  // Someone who opened a shared link came to watch one specific clip. They
  // already get the upvote prompt on that page, and stacking "post your own
  // clip to 10K+ viewers" in front of it means two dialogs before they see
  // what they were sent — which is how a share turns into a closed tab.
  // Evaluated once on mount, before the router can rewrite the query.
  const [fromShare] = useState(() => isShareArrival(searchParams))

  // Starts already-done when the opener is skipped. Derived from fromShare
  // rather than defaulted to false, because the scroll lock below keys off
  // this flag and only the splash can clear it — so a skipped splash used to
  // leave the page permanently unscrollable.
  const [introDone, setIntroDone] = useState(fromShare)

  const finishIntro = useCallback(() => {
    setIntroDone(true)
    if (!fromShare) setViralOpen(true)
  }, [fromShare])

  // The splash locks scrolling for its two seconds so a stray swipe does not
  // move the page behind it.
  useEffect(() => {
    // Belt and braces: the lock is only ever wanted while the splash is
    // actually on screen, so it checks both rather than trusting one flag.
    if (introDone || fromShare) return undefined
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [introDone, fromShare])

  useEffect(() => {
    document.documentElement.classList.add('gtstar-scroll')
    return () => document.documentElement.classList.remove('gtstar-scroll')
  }, [])

  // Traffic, per navigation rather than per document load.
  //
  // This is a single-page app, so the only visit main.jsx could see was the
  // one the browser fetched. Everything after that — a clip opened from the
  // board, the comment button, a board switch — was invisible, and a shared
  // clip link arriving from Facebook was filed as a landing view because the
  // boot-time guess mapped anything unrecognised to "home". Share links were
  // therefore unmeasurable, which is a poor state for the thing the sharing
  // work was for.
  //
  // Reported coarsely on purpose: every clip is "play", not "play/<id>", so
  // the admin rollup stays a few readable buckets. The path is the dedupe key,
  // so three different clips still count as three views while a back-and-forth
  // between two of them counts each once.
  const { pathname } = useLocation()
  useEffect(() => {
    const page = pathname.startsWith('/play/')
      ? 'play'
      : pathname === '/how-it-works'
        ? 'how-it-works'
        : 'home'
    recordVisit(page, { key: pathname })
  }, [pathname])

  return (
    <div className="gtstar-app app-layout">
      <SiteHeader />
      <div className="app-content">
        <Outlet />
      </div>
      <SiteFooter />
      <ScrollRestoration />
      {/* Neither the opener nor the advert runs for a shared link: that
          visitor came to watch one specific clip, and the pitch is embedded
          on the clip page instead. */}
      {!introDone && !fromShare && <IntroSplash onDone={finishIntro} />}
      <GoViralDialog open={viralOpen} onClose={() => setViralOpen(false)} />
      <NotificationAlert />
      <DiscordNewMessage />
      <DiscordInviteToast />
    </div>
  )
}
