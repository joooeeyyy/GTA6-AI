import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import bundledConfig from './data/layers.json'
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

// A circular photo "pin" for markers that have an image. Found = full opacity +
// a green check badge; not-found is dimmed. Markers without an image keep the
// plain colored-dot style.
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

// Click popup for a marker: full image (if any) + name + layer + note + a button
// to toggle the found state. Returns a DOM node so we can wire the button click.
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
  const overlayRef = useRef(null) // image overlay
  const markerLayerRef = useRef(null) // collectible markers
  const guideLayerRef = useRef(null) // you-are-here + route + highlights
  const settingLocRef = useRef(false)

  const { userId } = useAuth()

  const [config, setConfig] = useState(bundledConfig)
  const [found, setFound] = useState(loadFound)
  const [visible, setVisible] = useState(() =>
    Object.fromEntries(bundledConfig.layers.map((l) => [l.id, true])),
  )
  const [query, setQuery] = useState('')
  const [panelOpen, setPanelOpen] = useState(true)

  // Directions: the player's current location + the active AI map directive.
  const [youLoc, setYouLoc] = useState(loadLoc)
  const [settingLoc, setSettingLoc] = useState(false)
  const [directive, setDirective] = useState(null) // { route:[ids], focus:id, highlight:[ids] }

  useEffect(() => {
    settingLocRef.current = settingLoc
  }, [settingLoc])

  // Resolve an item id (or, as a fallback, an item name) to its item + layer.
  const resolveItem = (idOrName) => {
    if (!idOrName) return null
    const key = String(idOrName).toLowerCase()
    for (const layer of config.layers) {
      for (const item of layer.items) {
        if (item.id === idOrName) return { item, layer }
      }
    }
    for (const layer of config.layers) {
      for (const item of layer.items) {
        if (item.name.toLowerCase() === key) return { item, layer }
      }
    }
    return null
  }

  // Load shared map data from the gta6 node (falls back to bundled JSON).
  useEffect(() => {
    let cancelled = false
    loadMapData().then((data) => {
      if (!cancelled) setConfig(data)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Default any newly-introduced layers to visible.
  useEffect(() => {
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

  // On sign-in, merge cloud progress with this device (union).
  const mergedForRef = useRef(null)
  useEffect(() => {
    if (!userId) {
      mergedForRef.current = null
      return
    }
    if (mergedForRef.current === userId) return
    mergedForRef.current = userId
    fetchProgress(userId).then((remote) => {
      setFound((local) => ({ ...remote, ...local }))
    })
  }, [userId])

  // Cache progress on-device.
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(found))
    } catch {
      /* ignore */
    }
  }, [found])

  // Persist current location.
  useEffect(() => {
    try {
      if (youLoc) localStorage.setItem(LOC_KEY, JSON.stringify(youLoc))
      else localStorage.removeItem(LOC_KEY)
    } catch {
      /* ignore */
    }
  }, [youLoc])

  // Debounced cloud sync when signed in.
  useEffect(() => {
    if (!userId) return
    const t = setTimeout(() => {
      saveProgress(userId, found)
    }, 800)
    return () => clearTimeout(t)
  }, [found, userId])

  // Initialise the Leaflet map once.
  useEffect(() => {
    if (mapRef.current || !mapEl.current) return

    const map = L.map(mapEl.current, {
      crs: L.CRS.Simple,
      zoomSnap: 0,
      attributionControl: false,
    })

    markerLayerRef.current = L.layerGroup().addTo(map)
    guideLayerRef.current = L.layerGroup().addTo(map)
    mapRef.current = map

    // Click to drop the player's current location (only in "set location" mode).
    map.on('click', (e) => {
      if (!settingLocRef.current) return
      const h = map._gta6Height || 6000
      setYouLoc({ x: Math.round(e.latlng.lng), y: Math.round(h - e.latlng.lat) })
      setSettingLoc(false)
    })

    return () => {
      map.remove()
      mapRef.current = null
      overlayRef.current = null
    }
  }, [])

  // (Re)build the image overlay + bounds when dimensions/image change.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const { mapWidth: w, mapHeight: h, mapImage } = config
    map._gta6Height = h
    const bounds = [
      [0, 0],
      [h, w],
    ]
    if (overlayRef.current) overlayRef.current.remove()
    const overlay = L.imageOverlay(mapImage, bounds).addTo(map)
    overlayRef.current = overlay
    const llBounds = L.latLngBounds(bounds)
    // Make the map FILL the viewport (cover) so there's never a band/space
    // above or below it. minZoom is the "contain" zoom, so you can still zoom
    // out to see the whole map. Re-run after layout (rAF) and image load.
    const fit = () => {
      if (!map.getContainer()) return
      map.invalidateSize()
      const containZoom = map.getBoundsZoom(llBounds, false) // whole map visible
      const coverZoom = map.getBoundsZoom(llBounds, true) // fills the viewport
      map.setMinZoom(containZoom)
      map.setMaxZoom(coverZoom + 5)
      map.setView(llBounds.getCenter(), coverZoom, { animate: false })
      map.setMaxBounds(llBounds.pad(0.2))
    }
    fit()
    const raf = requestAnimationFrame(fit)
    overlay.once('load', fit)
    return () => cancelAnimationFrame(raf)
  }, [config.mapImage, config.mapWidth, config.mapHeight])

  // Draw collectible markers.
  useEffect(() => {
    const group = markerLayerRef.current
    if (!group) return
    group.clearLayers()

    const h = config.mapHeight
    const q = query.trim().toLowerCase()

    const toggleFound = (item, layer) =>
      setFound((prev) => {
        const next = { ...prev }
        if (next[item.id]) {
          delete next[item.id]
        } else {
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

        // Photo markers render as a circular thumbnail; the rest stay colored dots.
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
        // Click opens a popup (image + details + a found toggle). In "set
        // location" mode a marker click instead drops the player there.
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

  // Draw the guide overlay: you-are-here, route line, waypoints, highlights.
  useEffect(() => {
    const group = guideLayerRef.current
    if (!group) return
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
        L.polyline(latlngs, {
          color: '#f0abfc',
          weight: 4,
          opacity: 0.95,
          dashArray: '10 8',
        }).addTo(group)
      }

      // Numbered waypoint badges.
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

      // Highlight rings.
      ;(directive.highlight || []).map(resolveItem).filter(Boolean).forEach(({ item }) => {
        L.circleMarker([h - item.y, item.x], {
          radius: 14,
          color: '#fbbf24',
          weight: 3,
          fill: false,
        }).addTo(group)
      })

      // Focus ring.
      const f = directive.focus ? resolveItem(directive.focus) : null
      if (f) {
        L.circleMarker([h - f.item.y, f.item.x], {
          radius: 14,
          color: '#22d3ee',
          weight: 3,
          fill: false,
        }).addTo(group)
      }
    }
  }, [config, youLoc, directive])

  // When a new directive arrives: reveal involved layers and fly/zoom to fit it.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !directive) return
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
        layerIds.forEach((id) => {
          next[id] = true
        })
        return next
      })
    }

    if (pts.length >= 2) {
      map.flyToBounds(L.latLngBounds(pts).pad(0.35), { maxZoom: 1, duration: 0.8 })
    } else if (pts.length === 1) {
      map.flyTo(pts[0], 1, { duration: 0.8 })
    }
    // Only react to a new directive; coords/loc are read from the current closure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directive])

  const stats = useMemo(() => {
    const per = {}
    let total = 0
    let done = 0
    config.layers.forEach((l) => {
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
      {/* Map canvas */}
      <div ref={mapEl} className="absolute inset-0 z-0" />

      {/* "Set location" banner */}
      {settingLoc && (
        <div className="pointer-events-none absolute left-1/2 top-3 z-[1000] -translate-x-1/2 rounded-full bg-sky-500 px-4 py-1.5 text-xs font-bold text-white shadow-lg">
          Click the map to set where you are
        </div>
      )}

      {/* Toggle button (always visible) */}
      <button
        onClick={() => setPanelOpen((o) => !o)}
        className="absolute top-3 left-3 z-[1000] rounded-lg bg-slate-900/90 px-3 py-2 text-sm font-bold text-cyan-300 shadow-lg ring-1 ring-cyan-400/30 backdrop-blur hover:bg-slate-800"
      >
        {panelOpen ? '✕ Hide' : '☰ Layers'}
      </button>

      {/* Control panel */}
      {panelOpen && (
        <aside className="absolute top-16 left-3 z-[1000] max-h-[calc(100vh-5rem)] w-[300px] max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-2xl bg-slate-900/90 p-4 text-slate-100 shadow-2xl ring-1 ring-white/10 backdrop-blur">
          <h1 className="text-lg font-black leading-tight">
            GTA 6 Interactive Map
            <span className="ml-1 align-top text-[10px] font-semibold uppercase tracking-widest text-cyan-400">
              unofficial
            </span>
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Fan-made collectibles tracker · sign in to sync across devices
          </p>

          {/* Overall progress */}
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

          {/* Directions controls */}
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
                settingLoc
                  ? 'bg-sky-500 text-white'
                  : 'bg-slate-700 text-sky-300 hover:bg-slate-600'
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
            <p className="mt-1.5 text-[10px] leading-relaxed text-slate-500">
              Set where you are, then ask the guide for directions — it draws the route from here.
            </p>
          </div>

          {/* Search */}
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search locations…"
            className="mt-3 w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
          />

          {/* Layer toggles + per-layer progress */}
          <div className="mt-3 space-y-2">
            {config.layers.map((layer) => {
              const s = stats.per[layer.id]
              return (
                <div key={layer.id} className="rounded-lg bg-slate-800/60 p-2.5">
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
                    <input
                      type="checkbox"
                      checked={!!visible[layer.id]}
                      onChange={() =>
                        setVisible((v) => ({ ...v, [layer.id]: !v[layer.id] }))
                      }
                      className="h-4 w-4 accent-cyan-400"
                    />
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-full"
                      style={{ background: layer.color }}
                    />
                    <span className="flex-1">{layer.label}</span>
                    <span className="text-xs text-slate-400">
                      {s.done}/{s.total}
                    </span>
                  </label>
                </div>
              )
            })}
          </div>

          {/* Account / cloud sync */}
          <AuthBar />

          <button
            onClick={resetAll}
            className="mt-3 w-full rounded-lg border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 hover:bg-slate-800"
          >
            Reset progress
          </button>

          <p className="mt-3 text-[10px] leading-relaxed text-slate-500">
            Unofficial fan project. Not affiliated with or endorsed by Rockstar Games or
            Take-Two. Map and data are placeholders.
          </p>
        </aside>
      )}

      {/* AI map guide */}
      <AssistantChat
        currentLocation={youLoc}
        onDirective={setDirective}
        onRequestSetLocation={() => setSettingLoc(true)}
      />
    </div>
  )
}
