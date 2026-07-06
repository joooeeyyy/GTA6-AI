import { useEffect, useMemo, useRef, useState } from 'react'
import { TransformWrapper, TransformComponent } from 'react-zoom-pan-pinch'
import { loadMapData } from './api/gta6.js'
import AssistantChat from './components/AssistantChat.jsx'
import AuthBar from './components/AuthBar.jsx'

const FALLBACK_MAP = '/gtav-map.svg'

// Map screen powered by react-zoom-pan-pinch: smooth pinch/scroll/double-tap
// zoom + drag pan, kept inside the viewport (limitToBounds) so it can never
// leave the screen, and centered on load. The map image is the vector SVG, so
// it stays crisp at any zoom.
//
// Markers (collectibles, missions, etc.) live INSIDE the TransformComponent so
// they pan/zoom with the map. Each item carries map-space x/y coordinates; we
// position it as a percentage of the map's native width/height. We render the
// map into a box sized to the map's real aspect ratio (contain-fit inside the
// viewport), so those percentage coordinates line up exactly with the image.
export default function App() {
  const [mapImage, setMapImage] = useState(FALLBACK_MAP)
  // Defaults match the bundled fallback SVG (/gtav-map.svg) so it renders at the
  // right aspect ratio before the Firestore map data loads.
  const [mapSize, setMapSize] = useState({ width: 8837, height: 12432 })
  const [layers, setLayers] = useState([])
  const [selected, setSelected] = useState(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const [scale, setScale] = useState(1)
  // Visible viewport size (mobile-safe) so the map fills the screen exactly.
  const [vp, setVp] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 0,
    h: typeof window !== 'undefined' ? window.innerHeight : 0,
  }))
  const apiRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    loadMapData().then((data) => {
      if (cancelled || !data) return
      if (data.mapImage) setMapImage(data.mapImage)
      if (Number.isFinite(data.mapWidth) && Number.isFinite(data.mapHeight)) {
        setMapSize({ width: data.mapWidth, height: data.mapHeight })
      }
      if (Array.isArray(data.layers)) setLayers(data.layers)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
    }
  }, [])

  // Displayed map box: the map's real aspect ratio, scaled to fit ("contain")
  // inside the viewport. Marker percentage coordinates map onto this box, so
  // they align with the rendered image regardless of the map's shape.
  const disp = useMemo(() => {
    if (!vp.w || !vp.h) return { w: 0, h: 0 }
    const mapAr = mapSize.width / mapSize.height
    const vpAr = vp.w / vp.h
    return vpAr > mapAr
      ? { w: vp.h * mapAr, h: vp.h } // viewport wider → fit to height
      : { w: vp.w, h: vp.w / mapAr } // viewport taller → fit to width
  }, [vp, mapSize])

  return (
    <div className="app-root bg-slate-950" style={vp.h ? { height: `${vp.h}px` } : undefined}>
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
        onTransformed={(ref) => setScale(ref.state.scale)}
      >
        {({ zoomIn, zoomOut, resetTransform }) => (
          <>
            <TransformComponent
              wrapperStyle={{ width: '100%', height: '100%' }}
              contentStyle={{
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {/* Map + marker canvas, sized to the map's real aspect ratio.
                  Percentage coordinates inside this box map directly onto the
                  native map pixel space. */}
              <div
                style={{
                  position: 'relative',
                  width: disp.w ? `${disp.w}px` : '100%',
                  height: disp.h ? `${disp.h}px` : '100%',
                }}
              >
                <img
                  src={mapImage}
                  alt="GTA map"
                  draggable={false}
                  style={{ width: '100%', height: '100%', display: 'block' }}
                />

                {layers.map((layer) =>
                  (layer.items || []).map((item) => {
                    const left = (item.x / mapSize.width) * 100
                    const top = (item.y / mapSize.height) * 100
                    const isSelected = selected && selected.item.id === item.id
                    return (
                      <button
                        key={item.id}
                        onClick={(e) => {
                          e.stopPropagation()
                          setSelected({ item, layer })
                        }}
                        title={item.name}
                        aria-label={item.name}
                        style={{
                          position: 'absolute',
                          left: `${left}%`,
                          top: `${top}%`,
                          // Counter-scale so pins stay a constant on-screen size.
                          transform: `translate(-50%, -50%) scale(${1 / scale})`,
                          transformOrigin: 'center',
                          zIndex: isSelected ? 900 : 800,
                          cursor: 'pointer',
                          background: 'transparent',
                          border: 'none',
                          padding: 0,
                          lineHeight: 0,
                        }}
                      >
                        <span
                          style={{
                            display: 'block',
                            width: 18,
                            height: 18,
                            borderRadius: '50%',
                            background: layer.color || '#22d3ee',
                            border: '2px solid rgba(255,255,255,0.9)',
                            boxShadow: isSelected
                              ? `0 0 0 4px ${layer.color || '#22d3ee'}66`
                              : '0 1px 4px rgba(0,0,0,0.6)',
                          }}
                        />
                      </button>
                    )
                  })
                )}
              </div>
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

            {/* Selected marker info card */}
            {selected && (
              <div className="absolute bottom-4 right-3 z-[1000] w-64 max-w-[80vw] rounded-xl bg-slate-900/95 p-3 text-slate-100 shadow-2xl ring-1 ring-white/10 backdrop-blur">
                <div className="mb-1 flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="inline-block h-3 w-3 rounded-full"
                      style={{ background: selected.layer.color || '#22d3ee' }}
                    />
                    <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                      {selected.layer.label}
                    </span>
                  </div>
                  <button
                    onClick={() => setSelected(null)}
                    aria-label="Close"
                    className="rounded px-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                  >
                    ✕
                  </button>
                </div>
                <div className="text-sm font-bold">{selected.item.name}</div>
                {selected.item.note && (
                  <p className="mt-1 text-xs text-slate-400">{selected.item.note}</p>
                )}
              </div>
            )}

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
                Pinch, scroll, or use the + / − buttons to zoom. Drag to pan. Tap a marker for
                details.
              </p>

              {/* Layer legend */}
              {layers.length > 0 && (
                <div className="mb-3">
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
                    Layers
                  </div>
                  <ul className="space-y-1">
                    {layers.map((layer) => (
                      <li key={layer.id} className="flex items-center gap-2 text-xs">
                        <span
                          className="inline-block h-3 w-3 rounded-full"
                          style={{ background: layer.color || '#22d3ee' }}
                        />
                        <span className="text-slate-200">{layer.label}</span>
                        <span className="ml-auto text-slate-500">
                          {(layer.items || []).length}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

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