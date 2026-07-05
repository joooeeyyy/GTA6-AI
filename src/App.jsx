import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import { loadMapData, fetchProgress, saveProgress } from './api/gta6.js'
import { useAuth } from './contexts/AuthContext.jsx'
import { track } from './firebase.js'
import AssistantChat from './components/AssistantChat.jsx'
import AuthBar from './components/AuthBar.jsx'

const STORAGE_KEY = 'gta6map.found.v1'
const LOC_KEY = 'gta6map.loc.v1'

function loadFound() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}
  } catch {
    return {}
  }
}

function loadLoc() {
  try {
    const v = JSON.parse(localStorage.getItem(LOC_KEY))
    return v && Number.isFinite(v.x) && Number.isFinite(v.y) ? v : null
  } catch {
    return null
  }
}

function photoPinHtml(url, color, isFound) {
  return `
    <div style="position:relative;width:44px;height:44px">
      <div style="width:44px;height:44px;border-radius:9999px;border:3px solid ${color};
                  background-image:url('${url}');background-size:cover;background-position:center;
                  box-shadow:0 1px 6px rgba(0,0,0,.6);opacity:${isFound ? 1 : 0.6}"></div>
      ${
        isFound
          ? `<div style="position:absolute;right:-2px;bottom:-2px;width:18px;height:18px;border-radius:9999px;background:#22c55e;color:#fff;font:700 11px/18px system-ui;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.5)">✓</div>`
          : ''
      }
    </div>`
}

function buildItemPopup(item, layer, isFound, onToggle) {
  const el = document.createElement('div')
  el.style.minWidth = '180px'
  el.innerHTML = `
    ${
      item.imageUrl
        ? `<img src="${item.imageUrl}" alt="" style="width:100%;max-width:240px;border-radius:8px;display:block;margin-bottom:6px;object-fit:cover" />`
        : ''
    }
    <div style="font-weight:800;font-size:14px;color:#0f172a">${item.name || ''}</div>
    <div style="font-size:11px;font-weight:600;color:${layer.color};text-transform:uppercase;letter-spacing:.04em;margin-top:1px">${layer.label}</div>
    ${item.note ? `<div style="font-size:12px;color:#475569;margin-top:4px">${item.note}</div>` : ''}
    <button type="button" style="margin-top:8px;width:100%;border:none;border-radius:8px;padding:6px 10px;font-weight:700;font-size:12px;cursor:pointer;color:#fff;background:${isFound ? '#64748b' : '#0ea5e9'}">
      ${isFound ? '✓ Found — tap to undo' : 'Mark as found'}
    </button>`
  const btn = el.querySelector('button')
  if (btn) btn.addEventListener('click', onToggle)
  return el
}

export default function App() {
  const mapEl = useRef(null)
  const mapRef = useRef(null)
  const overlayRef = useRef(null)
  const markerLayerRef = useRef(null)
  const guideLayerRef = useRef(null)
  const settingLocRef = useRef(false)

  const { userId } = useAuth()

  // config starts null and is loaded ONCE — this avoids a bundled-config first
  // render that would fit the map twice and shift it. The map itself is never
  // touched by the widgets below.
  const [config, setConfig] = useState(null)
  const [found, setFound] = useState(loadFound)
  const [visible, setVisible] = useState({})
  const [query, setQuery] = useState('')
  // Drawer starts open on desktop, closed on mobile so it doesn't block the map.
  const [panelOpen, setPanelOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : false,
  )
  const [youLoc, setYouLoc] = useState(loadLoc)
  const [settingLoc, setSettingLoc] = useState(false)
  const [directive, setDirective] = useState(null)
  const [controlsShown, setControlsShown] = useState(true) // zoom controls visibility
  const [showHint, setShowHint] = useState(true) // "drag to explore" hint
  const [mag, setMag] = useState(false) // magnifier/loupe on?
  const [lens, setLens] = useState(null) // { x, y, bw, bh, px, py } lens render data
  const hideTimerRef = useRef(null)
  // Real visible viewport height (px) — the reliable mobile-safe way to size the
  // app to the screen (dvh/100vh can be wrong with the address bar).
  const [vpH, setVpH] = useState(() => (typeof window !== 'undefined' ? window.innerHeight : 0))

  useEffect(() => {
    settingLocRef.current = settingLoc
  }, [settingLoc])

  // Show controls briefly on load, then let them auto-hide; dismiss the drag
  // hint after a few seconds.
  useEffect(() => {
    hideTimerRef.current = setTimeout(() => setControlsShown(false), 4000)
    const h = setTimeout(() => setShowHint(false), 6000)
    return () => {
      clearTimeout(hideTimerRef.current)
      clearTimeout(h)
    }
  }, [])

  const resolveItem = (idOrName) => {
    if (!idOrName || !config) return null
    const key = String(idOrName).toLowerCase()
    for (const layer of config.layers) {
      for (const item of layer.items) if (item.id === idOrName) return { item, layer }
    }
    for (const layer of config.layers) {
      for (const item of layer.items) if (item.name.toLowerCase() === key) return { item, layer }
    }
    return null
  }

  // Load shared map data once.
  useEffect(() => {
    let cancelled = false
    loadMapData().then((data) => {
      if (!cancelled && data) setConfig(data)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Default any layers to visible when config arrives.
  useEffect(() => {
    if (!config) return
    setVisible((prev) => {
      const next = { ...prev }
      let changed = false
      config.layers.forEach((l) => {
        if (!(l.id in next)) {
          next[l.id] = true
          changed = true
        }
      })
      return changed ? next : prev
    })
  }, [config])

  const mergedForRef = useRef(null)
  useEffect(() => {
    if (!userId) {
      mergedForRef.current = null
      return
    }
    if (mergedForRef.current === userId) return
    mergedForRef.current = userId
    fetchProgress(userId).then((remote) => setFound((local) => ({ ...remote, ...local })))
  }, [userId])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(found))
    } catch {
      /* ignore */
    }
  }, [found])

  useEffect(() => {
    try {
      if (youLoc) localStorage.setItem(LOC_KEY, JSON.stringify(youLoc))
      else localStorage.removeItem(LOC_KEY)
    } catch {
      /* ignore */
    }
  }, [youLoc])

  useEffect(() => {
    if (!userId) return
    const t = setTimeout(() => saveProgress(userId, found), 800)
    return () => clearTimeout(t)
  }, [found, userId])

  // ---- Map init (unchanged working setup) ----
  useEffect(() => {
    if (mapRef.current || !mapEl.current) return
    const map = L.map(mapEl.current, {
      crs: L.CRS.Simple,
      zoomSnap: 1,
      attributionControl: false,
      zoomControl: false, // added below, positioned clear of the toolbar
      touchZoom: 'center', // pinch zooms toward the screen center, not the pinch point
      scrollWheelZoom: 'center',
      doubleClickZoom: 'center',
      bounceAtZoomLimits: false,
      dragging: false, // locked to center — zoom only, so it never pans off-screen
      inertia: false,
    })
    markerLayerRef.current = L.layerGroup().addTo(map)
    guideLayerRef.current = L.layerGroup().addTo(map)
    mapRef.current = map

    // Any interaction reveals the zoom controls and dismisses the drag hint;
    // controls auto-hide again after a few idle seconds.
    const reveal = () => {
      setShowHint(false)
      setControlsShown(true)
      clearTimeout(hideTimerRef.current)
      hideTimerRef.current = setTimeout(() => setControlsShown(false), 3500)
    }
    map.on('click drag zoomstart movestart', reveal)

    map.on('click', (e) => {
      if (!settingLocRef.current) return
      const h = map._gta6Height || 6000
      setYouLoc({ x: Math.round(e.latlng.lng), y: Math.round(h - e.latlng.lat) })
      setSettingLoc(false)
    })

    // Hard-lock to center: after ANY zoom or move (including at max zoom), snap
    // the view back to the map's middle so it can never drift off-screen. The
    // guard prevents the setView's own moveend from recursing.
    let recentering = false
    const recenter = () => {
      if (recentering || !map._gta6Center) return
      recentering = true
      map.setView(map._gta6Center, map.getZoom(), { animate: false })
      recentering = false
    }
    map.on('zoomend moveend', recenter)

    return () => {
      map.remove()
      mapRef.current = null
      overlayRef.current = null
    }
  }, [])

  // ---- Base image + fit (unchanged working setup; runs once when config loads) ----
  useEffect(() => {
    const map = mapRef.current
    if (!map || !config) return
    const { mapWidth: w, mapHeight: h, mapImage } = config
    map._gta6Height = h
    const bounds = L.latLngBounds([
      [0, 0],
      [h, w],
    ])
    if (overlayRef.current) {
      overlayRef.current.remove()
      overlayRef.current = null
    }
    let cancelled = false
    let maxDelta = 6 // how many zoom levels past the whole-map fit are allowed
    const pad = L.point(40, 40)
    map._gta6Center = bounds.getCenter() // map middle, used to recenter on zoom

    // Fit the WHOLE map with margin (loads zoomed out) against the CURRENT
    // container size, then allow zooming in maxDelta levels past that.
    const fit = () => {
      if (!map.getContainer()) return
      map.invalidateSize()
      map.setMinZoom(-8)
      const z = map.getBoundsZoom(bounds, false, pad)
      map.setMinZoom(z)
      map.setMaxZoom(z + maxDelta)
      map.fitBounds(bounds, { animate: false, padding: [40, 40] })
    }
    map._gta6Refit = fit
    // Fit now, next frame, and after a delay — the last catches mobile browsers
    // whose viewport height settles late (otherwise the map fits to a wrong size
    // and sits partly off-screen).
    const runFits = () => {
      fit()
      requestAnimationFrame(fit)
      setTimeout(fit, 350)
    }

    const useImage = () => {
      const ov = L.imageOverlay(mapImage, bounds).addTo(map)
      overlayRef.current = ov
      runFits()
      ov.once('load', fit)
    }

    // Desktop: inline vector (svgOverlay) for crisp, uncapped deep zoom.
    // Mobile: svgOverlay mis-sizes (tiny speck), so use the reliable
    // imageOverlay but allow deep free zoom (softens past the raster cap,
    // never restricted).
    const isMobile =
      typeof window !== 'undefined' &&
      ((window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
        window.innerWidth < 768)

    if (/\.svg(\?|$)/i.test(mapImage) && !isMobile) {
      fetch(mapImage)
        .then((r) => r.text())
        .then((txt) => {
          if (cancelled) return
          const parsed = new DOMParser().parseFromString(txt, 'image/svg+xml').documentElement
          if (!parsed || parsed.nodeName.toLowerCase() !== 'svg') return useImage()
          const el = document.importNode(parsed, true)
          el.setAttribute('width', '100%')
          el.setAttribute('height', '100%')
          maxDelta = 12
          const ov = L.svgOverlay(el, bounds, { interactive: false }).addTo(map)
          overlayRef.current = ov
          runFits()
        })
        .catch(() => {
          if (!cancelled) useImage()
        })
    } else {
      if (isMobile) maxDelta = 9 // let mobile zoom in freely
      useImage()
    }

    return () => {
      cancelled = true
    }
  }, [config?.mapImage, config?.mapWidth, config?.mapHeight])

  // Magnifier / loupe: when on, a circular lens follows the pointer/finger and
  // shows a crisp, zoomed-in slice of the map SVG at that spot.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mag || !config) return
    const container = map.getContainer()
    const R = 84 // lens radius (px)
    const FRAC = 0.06 // lens shows 6% of the map width → strong magnification
    const w = config.mapWidth
    const h = config.mapHeight
    const compute = (cx, cy) => {
      const ll = map.containerPointToLatLng([cx, cy])
      const fx = ll.lng / w
      const fy = 1 - ll.lat / h
      if (fx < 0 || fx > 1 || fy < 0 || fy > 1) return setLens(null)
      const bw = (R * 2) / FRAC
      const bh = bw * (h / w)
      setLens({ x: cx, y: cy, bw, bh, px: R - fx * bw, py: R - fy * bh })
    }
    const onMouse = (e) => compute(e.containerPoint.x, e.containerPoint.y)
    const onTouch = (e) => {
      const t = e.touches && e.touches[0]
      if (!t) return
      const rect = container.getBoundingClientRect()
      compute(t.clientX - rect.left, t.clientY - rect.top)
      e.preventDefault()
    }
    map.on('mousemove', onMouse)
    container.addEventListener('touchstart', onTouch, { passive: false })
    container.addEventListener('touchmove', onTouch, { passive: false })
    return () => {
      map.off('mousemove', onMouse)
      container.removeEventListener('touchstart', onTouch)
      container.removeEventListener('touchmove', onTouch)
      setLens(null)
    }
  }, [mag, config])

  // Keep the app sized to the true visible height and re-fit the map on any
  // viewport change (mobile rotate / address-bar show-hide). Sizing via
  // window.innerHeight avoids the map extending below the screen.
  useEffect(() => {
    const onResize = () => {
      setVpH(window.innerHeight)
      const m = mapRef.current
      if (m) {
        m.invalidateSize()
        m._gta6Refit?.()
      }
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    const t = setTimeout(onResize, 300) // catch late mobile viewport settle
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
      clearTimeout(t)
    }
  }, [])

  // ---- Markers ----
  useEffect(() => {
    const group = markerLayerRef.current
    if (!group || !config) return
    group.clearLayers()
    const h = config.mapHeight
    const q = query.trim().toLowerCase()

    const toggleFound = (item, layer) =>
      setFound((prev) => {
        const next = { ...prev }
        if (next[item.id]) delete next[item.id]
        else {
          next[item.id] = true
          track('gta6_item_found', { itemId: item.id, layer: layer.id })
        }
        return next
      })

    config.layers.forEach((layer) => {
      if (!visible[layer.id]) return
      layer.items.forEach((item) => {
        if (q && !item.name.toLowerCase().includes(q)) return
        const isFound = !!found[item.id]
        const marker = item.imageUrl
          ? L.marker([h - item.y, item.x], {
              icon: L.divIcon({
                className: '',
                html: photoPinHtml(item.imageUrl, layer.color, isFound),
                iconSize: [44, 44],
                iconAnchor: [22, 22],
                popupAnchor: [0, -24],
              }),
            })
          : L.circleMarker([h - item.y, item.x], {
              radius: 8,
              color: layer.color,
              weight: 2,
              fillColor: layer.color,
              fillOpacity: isFound ? 0.95 : 0.15,
            })
        marker.bindTooltip(
          `<strong>${item.name}</strong>${item.note ? `<br/>${item.note}` : ''}`,
          { direction: 'top', offset: [0, -6] },
        )
        marker.bindPopup(buildItemPopup(item, layer, isFound, () => toggleFound(item, layer)))
        marker.on('click', () => {
          if (settingLocRef.current) {
            marker.closePopup()
            setYouLoc({ x: item.x, y: item.y })
            setSettingLoc(false)
          }
        })
        marker.addTo(group)
      })
    })
  }, [config, visible, found, query])

  // ---- Guide overlay (you-are-here + route + highlights) ----
  useEffect(() => {
    const group = guideLayerRef.current
    if (!group || !config) return
    group.clearLayers()
    const h = config.mapHeight

    if (youLoc) {
      L.circleMarker([h - youLoc.y, youLoc.x], {
        radius: 7,
        color: '#0ea5e9',
        weight: 3,
        fillColor: '#38bdf8',
        fillOpacity: 0.9,
      })
        .bindTooltip('You are here', { direction: 'top', offset: [0, -6] })
        .addTo(group)
    }

    if (directive) {
      const stops = (directive.route || []).map(resolveItem).filter(Boolean)
      const latlngs = []
      if (youLoc) latlngs.push([h - youLoc.y, youLoc.x])
      stops.forEach(({ item }) => latlngs.push([h - item.y, item.x]))
      if (latlngs.length >= 2) {
        L.polyline(latlngs, { color: '#f0abfc', weight: 4, opacity: 0.95, dashArray: '10 8' }).addTo(group)
      }
      stops.forEach(({ item }, idx) => {
        L.marker([h - item.y, item.x], {
          interactive: false,
          icon: L.divIcon({
            className: '',
            html: `<div style="background:#f0abfc;color:#1e1b4b;font:700 12px/22px system-ui;width:22px;height:22px;border-radius:9999px;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.5)">${idx + 1}</div>`,
            iconSize: [22, 22],
            iconAnchor: [11, 11],
          }),
        }).addTo(group)
      })
      ;(directive.highlight || []).map(resolveItem).filter(Boolean).forEach(({ item }) => {
        L.circleMarker([h - item.y, item.x], { radius: 14, color: '#fbbf24', weight: 3, fill: false }).addTo(group)
      })
      const f = directive.focus ? resolveItem(directive.focus) : null
      if (f) {
        L.circleMarker([h - f.item.y, f.item.x], { radius: 14, color: '#22d3ee', weight: 3, fill: false }).addTo(group)
      }
    }
  }, [config, youLoc, directive])

  // ---- Reveal involved layers on a new directive (no view change unless routing) ----
  useEffect(() => {
    const map = mapRef.current
    if (!map || !directive || !config) return
    const h = config.mapHeight
    const ids = [...(directive.route || []), ...(directive.highlight || []), directive.focus].filter(Boolean)
    const layerIds = new Set()
    const pts = []
    if (youLoc) pts.push([h - youLoc.y, youLoc.x])
    ids.forEach((id) => {
      const r = resolveItem(id)
      if (r) {
        layerIds.add(r.layer.id)
        pts.push([h - r.item.y, r.item.x])
      }
    })
    if (layerIds.size) {
      setVisible((v) => {
        const next = { ...v }
        layerIds.forEach((id) => (next[id] = true))
        return next
      })
    }
    if (pts.length >= 2) map.flyToBounds(L.latLngBounds(pts).pad(0.35), { maxZoom: 1, duration: 0.8 })
    else if (pts.length === 1) map.flyTo(pts[0], 1, { duration: 0.8 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directive])

  const stats = useMemo(() => {
    const per = {}
    let total = 0
    let done = 0
    ;(config?.layers || []).forEach((l) => {
      const t = l.items.length
      const d = l.items.filter((i) => found[i.id]).length
      per[l.id] = { done: d, total: t }
      total += t
      done += d
    })
    return { per, total, done }
  }, [config, found])

  const resetAll = () => {
    if (confirm('Clear all tracked progress on this device?')) setFound({})
  }

  return (
    <div className="app-root" style={vpH ? { height: `${vpH}px` } : undefined}>
      {/* Map canvas — the base layer, never moved by the overlays */}
      <div ref={mapEl} className="absolute inset-0 z-0 bg-slate-950" />

      {/* Top toolbar — always visible; holds the drawer toggle + quick options.
          Slim + translucent so it barely covers the map. */}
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
        <div className="ml-auto flex items-center gap-1.5">
          <button
            onClick={() => setSettingLoc((s) => !s)}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold ${
              settingLoc ? 'bg-sky-500 text-white' : 'bg-slate-800/80 text-sky-300 hover:bg-slate-700'
            }`}
          >
            {settingLoc ? 'Click map…' : youLoc ? '📍 Move' : '📍 Locate'}
          </button>
        </div>
      </header>

      {settingLoc && (
        <div className="pointer-events-none absolute left-1/2 top-14 z-[1000] -translate-x-1/2 rounded-full bg-sky-500 px-4 py-1.5 text-xs font-bold text-white shadow-lg">
          Click the map to set where you are
        </div>
      )}

      {/* Backdrop (mobile) — tap to close the drawer */}
      {panelOpen && (
        <div
          onClick={() => setPanelOpen(false)}
          className="fixed inset-0 z-[1000] bg-black/50 md:hidden"
        />
      )}

      {/* Side drawer — slides in from the left; off-canvas when closed so the
          map is fully visible on mobile. */}
      <aside
        className={`fixed left-0 top-0 z-[1001] flex h-full w-[300px] max-w-[85vw] transform flex-col overflow-y-auto bg-slate-900/95 p-4 text-slate-100 shadow-2xl ring-1 ring-white/10 backdrop-blur transition-transform duration-200 ${
          panelOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="mb-1 flex items-center justify-between">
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
        <p className="mt-0.5 text-xs text-slate-400">
          Fan-made collectibles tracker · sign in to sync across devices
        </p>

          <div className="mt-3 rounded-lg bg-slate-800/70 p-2.5">
            <div className="flex items-center justify-between text-xs font-bold">
              <span>Overall</span>
              <span className="text-cyan-300">
                {stats.done}/{stats.total}
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-700">
              <div
                className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-fuchsia-500 transition-all"
                style={{ width: `${stats.total ? (stats.done / stats.total) * 100 : 0}%` }}
              />
            </div>
          </div>

          <div className="mt-3 rounded-lg bg-slate-800/70 p-2.5">
            <div className="flex items-center justify-between text-xs font-bold">
              <span>Directions</span>
              {youLoc && (
                <button
                  onClick={() => setYouLoc(null)}
                  className="text-[11px] font-semibold text-slate-400 hover:text-slate-200"
                >
                  Clear location
                </button>
              )}
            </div>
            <button
              onClick={() => setSettingLoc((s) => !s)}
              className={`mt-1.5 w-full rounded-lg px-3 py-2 text-xs font-bold ${
                settingLoc ? 'bg-sky-500 text-white' : 'bg-slate-700 text-sky-300 hover:bg-slate-600'
              }`}
            >
              {settingLoc ? 'Click the map…' : youLoc ? '📍 Move my location' : '📍 Set my location'}
            </button>
            {directive && (directive.route?.length || directive.focus || directive.highlight?.length) ? (
              <button
                onClick={() => setDirective(null)}
                className="mt-1.5 w-full rounded-lg border border-fuchsia-400/40 px-3 py-1.5 text-xs font-bold text-fuchsia-300 hover:bg-fuchsia-500/10"
              >
                Clear route
              </button>
            ) : null}
          </div>

          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search locations…"
            className="mt-3 w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
          />

          <div className="mt-3 space-y-2">
            {(config?.layers || []).map((layer) => {
              const s = stats.per[layer.id] || { done: 0, total: 0 }
              return (
                <div key={layer.id} className="rounded-lg bg-slate-800/60 p-2.5">
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
                    <input
                      type="checkbox"
                      checked={!!visible[layer.id]}
                      onChange={() => setVisible((v) => ({ ...v, [layer.id]: !v[layer.id] }))}
                      className="h-4 w-4 accent-cyan-400"
                    />
                    <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: layer.color }} />
                    <span className="flex-1">{layer.label}</span>
                    <span className="text-xs text-slate-400">
                      {s.done}/{s.total}
                    </span>
                  </label>
                </div>
              )
            })}
          </div>

          <AuthBar />

          <button
            onClick={resetAll}
            className="mt-3 w-full rounded-lg border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 hover:bg-slate-800"
          >
            Reset progress
          </button>
        </aside>

      <AssistantChat
        currentLocation={youLoc}
        onDirective={(map) => setDirective(map)}
        onRequestSetLocation={() => setSettingLoc(true)}
      />

      {/* Zoom controls — hidden until the user taps/interacts, then auto-hide */}
      <div
        className={`absolute bottom-4 left-3 z-[1000] flex flex-col overflow-hidden rounded-xl ring-1 ring-white/15 shadow-lg transition-opacity duration-300 ${
          controlsShown ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        <button
          onClick={() => {
            const m = mapRef.current
            if (m) m.setView(m._gta6Center, m.getZoom() + 1, { animate: true })
          }}
          aria-label="Zoom in"
          className="h-11 w-11 bg-slate-900/90 text-2xl font-bold text-cyan-300 backdrop-blur hover:bg-slate-800"
        >
          +
        </button>
        <button
          onClick={() => {
            const m = mapRef.current
            if (m) m.setView(m._gta6Center, m.getZoom() - 1, { animate: true })
          }}
          aria-label="Zoom out"
          className="h-11 w-11 border-t border-white/10 bg-slate-900/90 text-2xl font-bold text-cyan-300 backdrop-blur hover:bg-slate-800"
        >
          −
        </button>
        <button
          onClick={() => setMag((m) => !m)}
          aria-label="Magnifier"
          title="Magnifier — inspect a section up close"
          className={`h-11 w-11 border-t border-white/10 text-lg font-bold backdrop-blur ${
            mag ? 'bg-cyan-500 text-slate-950' : 'bg-slate-900/90 text-cyan-300 hover:bg-slate-800'
          }`}
        >
          🔬
        </button>
      </div>

      {/* Magnifier lens — a crisp zoomed slice of the map under the pointer */}
      {mag && lens && (
        <div
          className="pointer-events-none absolute z-[1500] rounded-full border-2 border-cyan-400 shadow-2xl"
          style={{
            left: lens.x - 84,
            top: lens.y - 84,
            width: 168,
            height: 168,
            backgroundColor: '#0b1020',
            backgroundImage: `url('${config?.mapImage}')`,
            backgroundRepeat: 'no-repeat',
            backgroundSize: `${lens.bw}px ${lens.bh}px`,
            backgroundPosition: `${lens.px}px ${lens.py}px`,
          }}
        />
      )}
      {mag && (
        <div className="pointer-events-none absolute left-1/2 top-14 z-[1000] -translate-x-1/2 rounded-full bg-slate-900/85 px-3 py-1.5 text-[11px] font-bold text-cyan-200 ring-1 ring-white/10 backdrop-blur">
          🔬 Move over the map to inspect · tap 🔬 to exit
        </div>
      )}

      {/* One-time hint: you can drag the map with your finger */}
      {showHint && (
        <div className="pointer-events-none absolute bottom-24 left-1/2 z-[1000] -translate-x-1/2">
          <div className="flex items-center gap-2 rounded-full bg-slate-900/85 px-4 py-2 text-xs font-bold text-cyan-100 shadow-lg ring-1 ring-white/10 backdrop-blur">
            <span className="animate-bounce text-base">🔍</span>
            Pinch or use +/− to zoom
          </div>
        </div>
      )}
    </div>
  )
}
