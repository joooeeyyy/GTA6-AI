import React from 'react'
import ReactDOM from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import App from './App.jsx'
import AdminDashboard from './pages/AdminDashboard.jsx'
import GtstarLayout from './gtstar/GtstarLayout.jsx'
import GtstarHome from './gtstar/routes/Home.jsx'
import GtstarHowItWorks from './gtstar/routes/HowItWorks.jsx'
import GtstarPlay from './gtstar/routes/Play.jsx'
import { AuthProvider } from './contexts/AuthContext.jsx'
import { recordVisit } from './api/visits.js'
import { installViewportMode } from './lib/viewportMeta.js'
import './index.css'

// Set the viewport before the first paint so a phone already in landscape renders
// the desktop layout straight away instead of flashing the mobile one.
installViewportMode()

// Routing used to be a single pathname check here, because there were only two
// screens. The GTstar landing brought real routes — sort in the path, filters
// in the query, a page per gameplay — so this is a router now.
//
// The map, which used to own "/", lives at /map and is reached from the
// "GTA maps" item in the GTstar header. Vercel already rewrites every
// non-/api path to index.html (see vercel.json), so deep links work in
// production without further config.
const router = createBrowserRouter([
  {
    element: <GtstarLayout />,
    children: [
      { path: '/', element: <GtstarHome /> },
      // Same page, different board. GTstar keeps the sort in the path so a
      // ranking is linkable; both render Home, which reads it back off the URL.
      { path: '/this-week', element: <GtstarHome /> },
      { path: '/all-time', element: <GtstarHome /> },
      { path: '/play/:slug', element: <GtstarPlay /> },
      { path: '/how-it-works', element: <GtstarHowItWorks /> },
    ],
  },
  // Outside the GTstar layout: these render full-viewport and supply their own
  // chrome, so wrapping them in the landing's header and footer would be wrong.
  { path: '/map', element: <App /> },
  { path: '/admin', element: <AdminDashboard /> },
  // Anything else falls back to the landing rather than a blank screen.
  { path: '*', element: <GtstarHome /> },
])

// Report the landing view for the admin traffic panel. Module scope, so it fires
// once per page load rather than on every StrictMode double-render.
const path = window.location.pathname.replace(/\/+$/, '')
recordVisit(path === '/admin' ? 'admin' : path === '/map' ? 'map' : 'home')

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  </React.StrictMode>,
)
