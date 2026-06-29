import React from 'react'
import ReactDOM from 'react-dom/client'
import Shell from './components/Shell.jsx'
import AdminDashboard from './pages/AdminDashboard.jsx'
import { AuthProvider } from './contexts/AuthContext.jsx'
import './index.css'

// Lightweight routing without a router dependency: /admin → dashboard, else the
// tabbed app shell (Map + Clips).
const isAdminRoute = window.location.pathname.replace(/\/+$/, '') === '/admin'
const Root = isAdminRoute ? AdminDashboard : Shell

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AuthProvider>
      <Root />
    </AuthProvider>
  </React.StrictMode>,
)
