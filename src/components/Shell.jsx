import { useState } from 'react'
import App from '../App.jsx'
import ClipsFeed from './ClipsFeed.jsx'
import { track } from '../firebase.js'

// Top-level tabbed shell. The Leaflet map (App) stays mounted at all times so it
// never has to re-initialise; the Clips feed renders as an opaque overlay on top
// of it when its tab is active. A floating segmented control switches between them.
export default function Shell() {
  const [tab, setTab] = useState('map') // 'map' | 'clips'

  const select = (next) => {
    if (next === tab) return
    setTab(next)
    track('gta6_tab_select', { tab: next })
  }

  return (
    <div className="relative h-full w-full">
      {/* Map is always mounted (z-0). */}
      <App />

      {/* Clips feed overlays the map when active. */}
      {tab === 'clips' && <ClipsFeed />}

      {/* Floating tab switcher. */}
      <nav className="fixed left-1/2 top-3 z-[1100] -translate-x-1/2">
        <div className="flex items-center gap-1 rounded-full bg-slate-900/90 p-1 shadow-lg ring-1 ring-white/10 backdrop-blur">
          <TabButton active={tab === 'map'} onClick={() => select('map')}>
            🗺️ Map
          </TabButton>
          <TabButton active={tab === 'clips'} onClick={() => select('clips')}>
            🎬 Clips
          </TabButton>
        </div>
      </nav>
    </div>
  )
}

function TabButton({ active, onClick, children }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-full px-4 py-1.5 text-sm font-bold transition ${
        active
          ? 'bg-gradient-to-r from-cyan-500 to-fuchsia-500 text-white shadow'
          : 'text-slate-300 hover:text-white'
      }`}
    >
      {children}
    </button>
  )
}