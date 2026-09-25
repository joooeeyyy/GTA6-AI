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
import { useEffect } from 'react'
import { Outlet, ScrollRestoration } from 'react-router-dom'
import SiteHeader from './components/SiteHeader.jsx'
import SiteFooter from './components/SiteFooter.jsx'
import './styles/gtstar.css'
// After the port, so the hero overrides in here win the cascade.
import './styles/gtstar-enhancements.css'

export default function GtstarLayout() {
  useEffect(() => {
    document.documentElement.classList.add('gtstar-scroll')
    return () => document.documentElement.classList.remove('gtstar-scroll')
  }, [])

  return (
    <div className="gtstar-app app-layout">
      <SiteHeader />
      <div className="app-content">
        <Outlet />
      </div>
      <SiteFooter />
      <ScrollRestoration />
    </div>
  )
}
