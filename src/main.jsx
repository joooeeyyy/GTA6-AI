import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import AdminDashboard from './pages/AdminDashboard.jsx'
import { AuthProvider } from './contexts/AuthContext.jsx'
import { recordVisit } from './api/visits.js'
import { installViewportMode } from './lib/viewportMeta.js'
import './index.css'

// Set the viewport before the first paint so a phone already in landscape renders
// the desktop layout straight away instead of flashing the mobile one.
installViewportMode()

// Lightweight routing without a router dependency: /admin → dashboard, else the
// map-only screen (just the full-viewport map, nothing else).
const isAdminRoute = window.location.pathname.replace(/\/+$/, '') === '/admin'
const Root = isAdminRoute ? AdminDashboard : App

// Report the landing view for the admin traffic panel. Module scope, so it fires
// once per page load rather than on every StrictMode double-render.
recordVisit(isAdminRoute ? 'admin' : 'home')

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AuthProvider>
      <Root />
    </AuthProvider>
  </React.StrictMode>,
)
