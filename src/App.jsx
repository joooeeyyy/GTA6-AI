import { useEffect, useRef, useState } from 'react'
import { TransformWrapper, TransformComponent } from 'react-zoom-pan-pinch'
import { loadMapData } from './api/gta6.js'
import AssistantChat from './components/AssistantChat.jsx'
import AuthBar from './components/AuthBar.jsx'

const FALLBACK_MAP = '/gtav-map.svg'

// Map screen powered by react-zoom-pan-pinch: smooth pinch/scroll/double-tap
// zoom + drag pan, kept inside the viewport (limitToBounds) so it can never
// leave the screen, and centered on load. The map image is the vector SVG, so
// it stays crisp at any zoom.
export default function App() {
  const [mapImage, setMapImage] = useState(FALLBACK_MAP)
  const [panelOpen, setPanelOpen] = useState(false)
  // True visible height (mobile-safe) so the map fills the screen exactly.
  const [vpH, setVpH] = useState(() => (typeof window !== 'undefined' ? window.innerHeight : 0))
  const apiRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    loadMapData().then((data) => {
      if (!cancelled && data?.mapImage) setMapImage(data.mapImage)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const onResize = () => setVpH(window.innerHeight)
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
    }
  }, [])

  return (
    <div className="app-root bg-slate-950" style={vpH ? { height: `${vpH}px` } : undefined}>
      <TransformWrapper
        ref={apiRef}
        minScale={1}
        maxScale={30}
        initialScale={1}
        centerOnInit
        limitToBounds
        centerZoomedOut
        wheel={{ step: 0.15 }}
        doubleClick={{ mode: 'zoomIn', step: 0.7 }}
        pinch={{ step: 5 }}
        panning={{ velocityDisabled: false }}
      >
        {({ zoomIn, zoomOut, resetTransform }) => (
          <>
            <TransformComponent
              wrapperStyle={{ width: '100%', height: '100%' }}
              contentStyle={{ width: '100%', height: '100%' }}
            >
              <img
                src={mapImage}
                alt="GTA map"
                draggable={false}
                style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
              />
            </TransformComponent>

            {/* Toolbar */}
            <header className="absolute inset-x-0 top-0 z-[1000] flex items-center gap-2 bg-slate-900/85 px-3 py-2 ring-1 ring-white/10 backdrop-blur">
              <button
                onClick={() => setPanelOpen((o) => !o)}
                aria-label="Open menu"
                className="rounded-lg bg-slate-800/80 px-3 py-1.5 text-base font-bold text-cyan-300 hover:bg-slate-700"
              >
                ☰
              </button>
              <div className="text-sm font-black leading-none text-slate-100">
                GTA 6 Map
                <span className="ml-1 text-[9px] font-semibold uppercase tracking-widest text-cyan-400">
                  unofficial
                </span>
              </div>
            </header>

            {/* Zoom controls */}
            <div className="absolute bottom-4 left-3 z-[1000] flex flex-col overflow-hidden rounded-xl shadow-lg ring-1 ring-white/15">
              <button
                onClick={() => zoomIn()}
                aria-label="Zoom in"
                className="h-11 w-11 bg-slate-900/90 text-2xl font-bold text-cyan-300 backdrop-blur hover:bg-slate-800"
              >
                +
              </button>
              <button
                onClick={() => zoomOut()}
                aria-label="Zoom out"
                className="h-11 w-11 border-t border-white/10 bg-slate-900/90 text-2xl font-bold text-cyan-300 backdrop-blur hover:bg-slate-800"
              >
                −
              </button>
              <button
                onClick={() => resetTransform()}
                aria-label="Reset view"
                className="h-11 w-11 border-t border-white/10 bg-slate-900/90 text-base font-bold text-cyan-300 backdrop-blur hover:bg-slate-800"
              >
                ⤢
              </button>
            </div>

            {/* Drawer */}
            {panelOpen && (
              <div onClick={() => setPanelOpen(false)} className="fixed inset-0 z-[1000] bg-black/50" />
            )}
            <aside
              className={`fixed left-0 top-0 z-[1001] flex h-full w-[300px] max-w-[85vw] transform flex-col overflow-y-auto bg-slate-900/95 p-4 text-slate-100 shadow-2xl ring-1 ring-white/10 backdrop-blur transition-transform duration-200 ${
                panelOpen ? 'translate-x-0' : '-translate-x-full'
              }`}
            >
              <div className="mb-2 flex items-center justify-between">
                <h1 className="text-base font-black leading-tight">
                  GTA 6 Interactive Map
                  <span className="ml-1 align-top text-[9px] font-semibold uppercase tracking-widest text-cyan-400">
                    unofficial
                  </span>
                </h1>
                <button
                  onClick={() => setPanelOpen(false)}
                  aria-label="Close menu"
                  className="rounded-md px-2 py-1 text-slate-400 hover:bg-white/10 hover:text-white"
                >
                  ✕
                </button>
              </div>
              <p className="mb-3 text-xs text-slate-400">
                Pinch, scroll, or use the + / − buttons to zoom. Drag to pan. The map stays inside
                the screen.
              </p>
              <AuthBar />
            </aside>
          </>
        )}
      </TransformWrapper>

      {/* AI map guide */}
      <AssistantChat currentLocation={null} onDirective={() => {}} onRequestSetLocation={() => {}} />
    </div>
  )
}
