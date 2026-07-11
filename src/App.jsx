import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { TransformWrapper, TransformComponent } from 'react-zoom-pan-pinch'
import { loadMapData } from './api/gta6.js'
import AssistantChat from './components/AssistantChat.jsx'
import AuthBar from './components/AuthBar.jsx'
import { loadRoadNetwork, routeThrough, isRoadNetworkReady } from './lib/router.js'

const FALLBACK_MAP = '/gtav-map.svg'

// Real-world meters represented by one native map pixel. The map is a static
// image with no true geographic scale, so this is a calibration constant: set
// it to show the route distance in meters/km, or leave null to show map units.
const METERS_PER_PIXEL = null

// Format a pixel distance in real units when calibrated, else in map units.
function formatDistance(px) {
  if (METERS_PER_PIXEL) {
    const m = px * METERS_PER_PIXEL
    return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`
  }
  return `${Math.round(px).toLocaleString()} units`
}

// Total length of a polyline through an ordered list of {x, y} points.
function pathLength(points) {
  let px = 0
  for (let i = 1; i < points.length; i++) {
    px += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
  }
  return px
}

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
  // User's location in native map-space coords ({ x, y }), or null if unset.
  const [userLocation, setUserLocation] = useState(null)
  // Route destination: { x, y, name, custom } or null. Set by tapping a marker
  // or by dropping an arbitrary point in "set destination" mode.
  const [destination, setDestination] = useState(null)
  // Which point the next map tap sets: 'location', 'destination', or null.
  const [tapMode, setTapMode] = useState(null)
  // AI-directed navigation from the guide (/api/chat `map` directive), resolved
  // from marker ids to coordinates: an ORDERED multi-stop route plus focus /
  // highlight emphasis. Distinct from the manual single-destination flow above.
  const [aiRoute, setAiRoute] = useState([]) // [{ id, x, y, name, color }]
  const [focusId, setFocusId] = useState('')
  const [highlightIds, setHighlightIds] = useState(() => new Set())
  const routeBoundsRef = useRef(null)
  // True once the road network (public/roads.json) is loaded, so routes can
  // follow roads instead of drawing straight lines.
  const [netReady, setNetReady] = useState(isRoadNetworkReady())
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

  // Load the road network once so AI routes can follow roads.
  useEffect(() => {
    let cancelled = false
    loadRoadNetwork().then((n) => {
      if (!cancelled && n) setNetReady(true)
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

  // Manual destination path: from the user to the dropped/tapped destination,
  // following roads when the network is loaded (else a straight segment).
  const manualPath = useMemo(() => {
    if (!userLocation || !destination) return null
    const pts = [
      { x: userLocation.x, y: userLocation.y },
      { x: destination.x, y: destination.y },
    ]
    return netReady ? routeThrough(pts) : pts
  }, [userLocation, destination, netReady])

  // Distance along the manual path (road distance when it follows roads).
  const routeDistance = useMemo(
    () => (manualPath && manualPath.length >= 2 ? formatDistance(pathLength(manualPath)) : null),
    [manualPath],
  )

  // Fast id → { item, layer } lookup across all layers, for resolving the AI's
  // route/focus/highlight ids into coordinates.
  const itemsById = useMemo(() => {
    const map = new Map()
    for (const layer of layers) {
      for (const item of layer.items || []) map.set(item.id, { item, layer })
    }
    return map
  }, [layers])

  // Clear any AI-directed navigation (used when the player takes over manually).
  const clearAiNav = useCallback(() => {
    setAiRoute([])
    setFocusId('')
    setHighlightIds(new Set())
  }, [])

  // Apply a `map` directive from the guide: resolve ids to coordinates, set the
  // ordered route, focus and highlights. Ids not present in the data are
  // dropped (the AI is told never to invent ids, but we stay defensive).
  const applyDirective = useCallback(
    (directive) => {
      if (!directive) return
      const route = (directive.route || [])
        .map((id) => {
          const entry = itemsById.get(id)
          return entry
            ? { id, x: entry.item.x, y: entry.item.y, name: entry.item.name, color: entry.layer.color }
            : null
        })
        .filter(Boolean)

      const hasFocus = directive.focus && itemsById.has(directive.focus)
      const highlight = new Set((directive.highlight || []).filter((id) => itemsById.has(id)))
      if (hasFocus) highlight.add(directive.focus) // the focus target is emphasized too

      setAiRoute(route)
      setFocusId(hasFocus ? directive.focus : '')
      setHighlightIds(highlight)
      // AI navigation supersedes a manually dropped destination so the map
      // shows one coherent path at a time.
      if (route.length || hasFocus) setSelected(null)
      if (route.length || hasFocus) setDestination(null)
    },
    [itemsById],
  )

  // Points that make up the drawn AI path: from the player's location (when
  // set) through each ordered stop.
  const aiPathPoints = useMemo(
    () => (aiRoute.length && userLocation ? [userLocation, ...aiRoute] : aiRoute),
    [aiRoute, userLocation],
  )

  // The actually-drawn path: road-following when the network is loaded, else the
  // straight waypoint path. Legs that can't be routed fall back to straight.
  const drawnPath = useMemo(
    () => (netReady && aiPathPoints.length >= 2 ? routeThrough(aiPathPoints) : aiPathPoints),
    [aiPathPoints, netReady],
  )

  const aiRouteDistance = useMemo(
    () => (drawnPath.length >= 2 ? formatDistance(pathLength(drawnPath)) : null),
    [drawnPath],
  )

  // Bounding box (native map space) that frames the whole drawn path, padded a
  // little. Rendered as an invisible element the zoom lib flies to fit.
  const routeBounds = useMemo(() => {
    if (!drawnPath.length) return null
    const xs = drawnPath.map((p) => p.x)
    const ys = drawnPath.map((p) => p.y)
    const pad = Math.max(mapSize.width, mapSize.height) * 0.04
    return {
      minX: Math.max(0, Math.min(...xs) - pad),
      minY: Math.max(0, Math.min(...ys) - pad),
      maxX: Math.min(mapSize.width, Math.max(...xs) + pad),
      maxY: Math.min(mapSize.height, Math.max(...ys) + pad),
    }
  }, [drawnPath, mapSize])

  // Fly to frame the route (or a single focus marker) whenever the AI directive
  // changes, while leaving the map interactive for manual zoom/pan afterward.
  useEffect(() => {
    const api = apiRef.current
    if (!api) return
    let raf
    if (aiRoute.length && routeBoundsRef.current) {
      raf = requestAnimationFrame(() => api.zoomToElement(routeBoundsRef.current, undefined, 600))
    } else if (focusId) {
      const el = document.getElementById(`marker-${focusId}`)
      if (el) raf = requestAnimationFrame(() => api.zoomToElement(el, 6, 600))
    }
    return () => raf && cancelAnimationFrame(raf)
    // drawnPath identity changes with the route (and once roads load); keying on
    // it also reframes if the player sets their location after asking.
  }, [aiRoute, focusId, drawnPath])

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
                onClick={(e) => {
                  if (!tapMode) return
                  // Convert the tap position into native map-space coords using
                  // the rendered box (its rect already reflects the zoom scale).
                  const rect = e.currentTarget.getBoundingClientRect()
                  const fx = (e.clientX - rect.left) / rect.width
                  const fy = (e.clientY - rect.top) / rect.height
                  const point = {
                    x: Math.round(fx * mapSize.width),
                    y: Math.round(fy * mapSize.height),
                  }
                  if (tapMode === 'location') {
                    setUserLocation(point)
                  } else {
                    setDestination({ ...point, name: 'Dropped pin', custom: true })
                  }
                  setTapMode(null)
                }}
                style={{
                  position: 'relative',
                  width: disp.w ? `${disp.w}px` : '100%',
                  height: disp.h ? `${disp.h}px` : '100%',
                  cursor: tapMode ? 'crosshair' : 'default',
                }}
              >
                <img
                  src={mapImage}
                  alt="GTA map"
                  draggable={false}
                  style={{ width: '100%', height: '100%', display: 'block' }}
                />

                {/* Route line: user location → selected marker, following roads
                    when the network is loaded. Drawn in an SVG sized to the
                    native map space so endpoints line up with the pins;
                    non-scaling-stroke keeps a constant on-screen width. */}
                {manualPath && manualPath.length >= 2 && (
                  <svg
                    viewBox={`0 0 ${mapSize.width} ${mapSize.height}`}
                    preserveAspectRatio="none"
                    style={{
                      position: 'absolute',
                      inset: 0,
                      width: '100%',
                      height: '100%',
                      pointerEvents: 'none',
                      zIndex: 700,
                    }}
                  >
                    <polyline
                      points={manualPath.map((p) => `${p.x},${p.y}`).join(' ')}
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth={3}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeDasharray="10 8"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                )}

                {/* AI-directed route: a dashed road-following polyline from the
                    player's location (when set) through each ordered stop. */}
                {drawnPath.length >= 2 && (
                  <svg
                    viewBox={`0 0 ${mapSize.width} ${mapSize.height}`}
                    preserveAspectRatio="none"
                    style={{
                      position: 'absolute',
                      inset: 0,
                      width: '100%',
                      height: '100%',
                      pointerEvents: 'none',
                      zIndex: 700,
                    }}
                  >
                    <polyline
                      points={drawnPath.map((p) => `${p.x},${p.y}`).join(' ')}
                      fill="none"
                      stroke="#f472b6"
                      strokeWidth={3}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeDasharray="10 8"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                )}

                {/* Numbered waypoint badges at each AI route stop. */}
                {aiRoute.map((p, i) => (
                  <div
                    key={p.id}
                    style={{
                      position: 'absolute',
                      left: `${(p.x / mapSize.width) * 100}%`,
                      top: `${(p.y / mapSize.height) * 100}%`,
                      transform: `translate(-50%, -50%) scale(${1 / scale})`,
                      transformOrigin: 'center',
                      zIndex: 860,
                      pointerEvents: 'none',
                    }}
                  >
                    <span
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: 24,
                        height: 24,
                        borderRadius: '50%',
                        background: '#f472b6',
                        color: '#fff',
                        fontSize: 12,
                        fontWeight: 800,
                        border: '2px solid #fff',
                        boxShadow: '0 1px 6px rgba(0,0,0,0.7)',
                      }}
                    >
                      {i + 1}
                    </span>
                  </div>
                ))}

                {/* Invisible bounds box the zoom lib flies to, to frame the route. */}
                {routeBounds && (
                  <div
                    ref={routeBoundsRef}
                    style={{
                      position: 'absolute',
                      left: `${(routeBounds.minX / mapSize.width) * 100}%`,
                      top: `${(routeBounds.minY / mapSize.height) * 100}%`,
                      width: `${((routeBounds.maxX - routeBounds.minX) / mapSize.width) * 100}%`,
                      height: `${((routeBounds.maxY - routeBounds.minY) / mapSize.height) * 100}%`,
                      pointerEvents: 'none',
                    }}
                  />
                )}

                {/* Custom (dropped-pin) destination marker */}
                {destination && destination.custom && (
                  <div
                    style={{
                      position: 'absolute',
                      left: `${(destination.x / mapSize.width) * 100}%`,
                      top: `${(destination.y / mapSize.height) * 100}%`,
                      transform: `translate(-50%, -50%) scale(${1 / scale})`,
                      transformOrigin: 'center',
                      zIndex: 850,
                      pointerEvents: 'none',
                    }}
                  >
                    <span
                      style={{
                        display: 'block',
                        width: 18,
                        height: 18,
                        borderRadius: '50% 50% 50% 0',
                        transform: 'rotate(45deg)',
                        background: '#f472b6',
                        border: '2px solid #fff',
                        boxShadow: '0 1px 6px rgba(0,0,0,0.7)',
                      }}
                    />
                  </div>
                )}

                {/* User location pin */}
                {userLocation && (
                  <div
                    style={{
                      position: 'absolute',
                      left: `${(userLocation.x / mapSize.width) * 100}%`,
                      top: `${(userLocation.y / mapSize.height) * 100}%`,
                      transform: `translate(-50%, -50%) scale(${1 / scale})`,
                      transformOrigin: 'center',
                      zIndex: 850,
                      pointerEvents: 'none',
                    }}
                  >
                    <span
                      style={{
                        display: 'block',
                        width: 20,
                        height: 20,
                        borderRadius: '50%',
                        background: '#38bdf8',
                        border: '3px solid #fff',
                        boxShadow: '0 0 0 5px rgba(56,189,248,0.35), 0 1px 6px rgba(0,0,0,0.7)',
                      }}
                    />
                  </div>
                )}

                {layers.map((layer) =>
                  (layer.items || []).map((item) => {
                    const left = (item.x / mapSize.width) * 100
                    const top = (item.y / mapSize.height) * 100
                    const isSelected = selected && selected.item.id === item.id
                    const isHighlighted = highlightIds.has(item.id)
                    return (
                      <button
                        key={item.id}
                        id={`marker-${item.id}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          // Manual pick takes over: clear AI-directed navigation.
                          clearAiNav()
                          setSelected({ item, layer })
                          setDestination({ x: item.x, y: item.y, name: item.name, custom: false })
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
                          zIndex: isSelected ? 900 : isHighlighted ? 880 : 800,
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
                            width: isHighlighted ? 22 : 18,
                            height: isHighlighted ? 22 : 18,
                            borderRadius: '50%',
                            background: layer.color || '#22d3ee',
                            border: '2px solid rgba(255,255,255,0.9)',
                            boxShadow: isHighlighted
                              ? '0 0 0 4px rgba(244,114,182,0.55), 0 0 14px 3px rgba(244,114,182,0.7)'
                              : isSelected
                                ? `0 0 0 4px ${layer.color || '#22d3ee'}66`
                                : '0 1px 4px rgba(0,0,0,0.6)',
                          }}
                        />
                        {/* Name bubble shown above highlighted markers. */}
                        {isHighlighted && (
                          <span
                            style={{
                              position: 'absolute',
                              bottom: '150%',
                              left: '50%',
                              transform: 'translateX(-50%)',
                              whiteSpace: 'nowrap',
                              background: 'rgba(15,23,42,0.96)',
                              color: '#fff',
                              fontSize: 11,
                              fontWeight: 700,
                              lineHeight: 1.2,
                              padding: '3px 8px',
                              borderRadius: 9,
                              border: '1px solid rgba(244,114,182,0.8)',
                              boxShadow: '0 2px 10px rgba(0,0,0,0.7)',
                              pointerEvents: 'none',
                            }}
                          >
                            {item.name}
                          </span>
                        )}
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
              <div className="min-w-0 shrink truncate text-sm font-black leading-none text-slate-100">
                GTA 6 Map
                <span className="ml-1 text-[9px] font-semibold uppercase tracking-widest text-cyan-400">
                  unofficial
                </span>
              </div>

              {/* Put-my-location control (always visible). Starts the tap-to-place
                  flow; when set, tapping again moves it, and ✕ clears it. */}
              <button
                onClick={() => setTapMode('location')}
                className={`ml-auto shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-bold shadow ring-1 ring-white/15 ${
                  userLocation
                    ? 'bg-sky-600 text-white hover:bg-sky-500'
                    : 'bg-slate-800/80 text-sky-300 hover:bg-slate-700'
                }`}
              >
                {userLocation ? '📍 Move my location' : '📍 Put my location on map'}
              </button>
              {userLocation && (
                <button
                  onClick={() => setUserLocation(null)}
                  aria-label="Clear my location"
                  className="shrink-0 rounded-lg bg-slate-800/80 px-2 py-1.5 text-xs font-bold text-slate-300 ring-1 ring-white/15 hover:bg-slate-700 hover:text-white"
                >
                  ✕
                </button>
              )}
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

      {/* Tap-mode hint banner */}
      {tapMode && (
        <div className="pointer-events-none absolute inset-x-0 top-14 z-[1000] flex justify-center">
          <div className="pointer-events-auto flex items-center gap-3 rounded-full bg-sky-500/95 px-4 py-2 text-xs font-bold text-white shadow-lg">
            {tapMode === 'location'
              ? 'Tap the map to set your location'
              : 'Tap the map to drop a destination'}
            <button
              onClick={() => setTapMode(null)}
              className="rounded-full bg-white/20 px-2 py-0.5 hover:bg-white/30"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Route toolbar: set destination + distance readout, shown once a
          location is set. Sits above the zoom controls on the left. */}
      {userLocation && (
        <div className="absolute bottom-40 left-3 z-[1000] flex flex-col gap-1.5">
          <button
            onClick={() => setTapMode('destination')}
            className="rounded-lg bg-slate-900/90 px-3 py-1.5 text-xs font-bold text-pink-300 shadow-lg ring-1 ring-white/15 backdrop-blur hover:bg-slate-800"
          >
            📍 Drop destination
          </button>
          {routeDistance && (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-900/90 px-3 py-1.5 text-xs text-slate-100 shadow-lg ring-1 ring-white/15 backdrop-blur">
              <span>
                <span className="font-bold text-sky-300">{routeDistance}</span>
                <span className="ml-1 text-slate-400">→ {destination.name}</span>
              </span>
              <button
                onClick={() => setDestination(null)}
                aria-label="Clear route"
                className="rounded px-1 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                ✕
              </button>
            </div>
          )}
        </div>
      )}

      {/* AI-directed route banner: shows the guide's active route with stop
          count + total distance, and a control to clear it. */}
      {aiRoute.length > 0 && (
        <div className="absolute inset-x-0 top-14 z-[1000] flex justify-center px-3">
          <div className="flex items-center gap-3 rounded-full bg-fuchsia-600/95 px-4 py-2 text-xs font-bold text-white shadow-lg ring-1 ring-white/20">
            <span aria-hidden="true">🧭</span>
            <span>
              Guide route · {aiRoute.length} stop{aiRoute.length > 1 ? 's' : ''}
              {aiRouteDistance ? ` · ${aiRouteDistance}` : ''}
              {!userLocation ? ' · set your location for turn-by-turn' : ''}
            </span>
            <button
              onClick={clearAiNav}
              aria-label="Clear guide route"
              className="rounded-full bg-white/20 px-2 py-0.5 hover:bg-white/30"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* AI map guide */}
      <AssistantChat
        currentLocation={userLocation}
        onDirective={applyDirective}
        onRequestSetLocation={() => setTapMode('location')}
      />
    </div>
  )
}