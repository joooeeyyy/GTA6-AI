import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import { loadMapData, fetchProgress, saveProgress } from './api/gta6.js'
import { useAuth } from './contexts/AuthContext.jsx'
import { track } from './firebase.js'
import AssistantChat from './components/AssistantChat.jsx'
import AuthBar from './components/AuthBar.jsx'

const STORAGE_KEY = 'gta6map.found.v1'
const LOC_KEY = 'gta6map.loc.v1'

// High-res tile pyramid (full 8192 detail) served statically from the deploy.
const TILES = { url: '/tiles/gtav/{z}/{x}/{y}.jpg', tileSize: 256, maxNativeZoom: 5 }
const NZ = TILES.maxNativeZoom // native zoom (1 CRS unit == 1 image pixel)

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

  const [config, setConfig] = useState(null)
  const [found, setFound] = useState(loadFound)
  const [visible, setVisible] = useState({})
  const [query, setQuery] = useState('')
  const [panelOpen, setPanelOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : false,
  )
  const [youLoc, setYouLoc] = useState(loadLoc)
  const [settingLoc, setSettingLoc] = useState(false)
  const [directive, setDirective] = useState(null)

  useEffect(() => {
    settingLocRef.current = settingLoc
  }, [settingLoc])

  // Stored coords (x/y) are image pixels from the top-left; map them onto the
  // tiled CRS via unproject at the native zoom (and back with project).
  const at = (x, y) => mapRef.current.unproject([x, y], NZ)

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

  useEffect(() => {
    let cancelled = false
    loadMapData().then((data) => {
      if (!cancelled && data) setConfig(data)
    })
    return () => {
      cancelled = true
    }
  }, [])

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

  // ---- Map init + tiled base layer (smooth, crisp, continuous zoom) ----
  useEffect(() => {
    if (mapRef.current || !mapEl.current) return
    const map = L.map(mapEl.current, {
      crs: L.CRS.Simple,
      zoomSnap: 1, // settle on whole zoom levels — crisp tiles, no sub-pixel drift
      zoomDelta: 1,
      wheelPxPerZoomLevel: 80,
      attributionControl: false,
      zoomControl: false,
      touchZoom: true,
      scrollWheelZoom: true,
      doubleClickZoom: true,
    })
    L.control.zoom({ position: 'bottomleft' }).addTo(map)
    markerLayerRef.current = L.layerGroup().addTo(map)
    guideLayerRef.current = L.layerGroup().addTo(map)
    mapRef.current = map

    map.on('click', (e) => {
      if (!settingLocRef.current) return
      const p = map.project(e.latlng, NZ)
      setYouLoc({ x: Math.round(p.x), y: Math.round(p.y) })
      setSettingLoc(false)
    })

    const dim = TILES.tileSize * 2 ** NZ
    const bounds = L.latLngBounds(map.unproject([0, 0], NZ), map.unproject([dim, dim], NZ))
    const layer = L.tileLayer(TILES.url, {
      tileSize: TILES.tileSize,
      minZoom: 0,
      maxNativeZoom: NZ,
      maxZoom: NZ, // never request tiles past the levels that exist (no 404 = no blank)
      noWrap: true,
      // no `bounds` option — it can wrongly cull tiles and leave gaps
    }).addTo(map)
    overlayRef.current = layer

    const fit = () => {
      if (!map.getContainer()) return
      map.invalidateSize()
      const z = map.getBoundsZoom(bounds)
      map.setMinZoom(z)
      map.setMaxZoom(NZ)
      map.fitBounds(bounds, { animate: false })
      // no maxBounds — avoids pinning the map to a corner while zooming
    }
    fit()
    const raf = requestAnimationFrame(fit)
    layer.once('load', fit)

    return () => {
      cancelAnimationFrame(raf)
      map.remove()
      mapRef.current = null
      overlayRef.current = null
    }
  }, [])

  // ---- Markers ----
  useEffect(() => {
    const group = markerLayerRef.current
    const map = mapRef.current
    if (!group || !map || !config) return
    group.clearLayers()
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
          ? L.marker(at(item.x, item.y), {
              icon: L.divIcon({
                className: '',
                html: photoPinHtml(item.imageUrl, layer.color, isFound),
                iconSize: [44, 44],
                iconAnchor: [22, 22],
                popupAnchor: [0, -24],
              }),
            })
          : L.circleMarker(at(item.x, item.y), {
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

  // ---- Guide overlay ----
  useEffect(() => {
    const group = guideLayerRef.current
    const map = mapRef.current
    if (!group || !map || !config) return
    group.clearLayers()

    if (youLoc) {
      L.circleMarker(at(youLoc.x, youLoc.y), {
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
      if (youLoc) latlngs.push(at(youLoc.x, youLoc.y))
      stops.forEach(({ item }) => latlngs.push(at(item.x, item.y)))
      if (latlngs.length >= 2) {
        L.polyline(latlngs, { color: '#f0abfc', weight: 4, opacity: 0.95, dashArray: '10 8' }).addTo(group)
      }
      stops.forEach(({ item }, idx) => {
        L.marker(at(item.x, item.y), {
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
        L.circleMarker(at(item.x, item.y), { radius: 14, color: '#fbbf24', weight: 3, fill: false }).addTo(group)
      })
      const f = directive.focus ? resolveItem(directive.focus) : null
      if (f) {
        L.circleMarker(at(f.item.x, f.item.y), { radius: 14, color: '#22d3ee', weight: 3, fill: false }).addTo(group)
      }
    }
  }, [config, youLoc, directive])

  // ---- Reveal involved layers + fly to a new directive ----
  useEffect(() => {
    const map = mapRef.current
    if (!map || !directive || !config) return
    const ids = [...(directive.route || []), ...(directive.highlight || []), directive.focus].filter(Boolean)
    const layerIds = new Set()
    const pts = []
    if (youLoc) pts.push(at(youLoc.x, youLoc.y))
    ids.forEach((id) => {
      const r = resolveItem(id)
      if (r) {
        layerIds.add(r.layer.id)
        pts.push(at(r.item.x, r.item.y))
      }
    })
    if (layerIds.size) {
      setVisible((v) => {
        const next = { ...v }
        layerIds.forEach((id) => (next[id] = true))
        return next
      })
    }
    if (pts.length >= 2) map.flyToBounds(L.latLngBounds(pts).pad(0.35), { maxZoom: NZ, duration: 0.8 })
    else if (pts.length === 1) map.flyTo(pts[0], NZ - 1, { duration: 0.8 })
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
    <div className="fixed inset-0">
      {/* Map canvas — base layer, never moved by the overlays */}
      <div ref={mapEl} className="absolute inset-0 z-0 bg-slate-950" />

      {/* Top toolbar */}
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

      {panelOpen && (
        <div onClick={() => setPanelOpen(false)} className="fixed inset-0 z-[1000] bg-black/50 md:hidden" />
      )}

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
    </div>
  )
}
