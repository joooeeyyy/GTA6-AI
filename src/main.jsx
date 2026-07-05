import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import AdminDashboard from './pages/AdminDashboard.jsx'
import { AuthProvider } from './contexts/AuthContext.jsx'
import './index.css'

// Lightweight routing without a router dependency: /admin → dashboard, else the
// map-only screen (just the full-viewport map, nothing else).
const isAdminRoute = window.location.pathname.replace(/\/+$/, '') === '/admin'
const Root = isAdminRoute ? AdminDashboard : App

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AuthProvider>
      <Root />
    </AuthProvider>
  </React.StrictMode>,
)
