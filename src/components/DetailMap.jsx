import { useEffect, useRef } from 'react'
import L from 'leaflet'

// Full-screen high-resolution tiled map. Opens when the user zooms into the
// overview and shows crisp, deep, smooth zoom via the tile pyramid. Zooming
// all the way back out (to the whole-map level) calls onClose to return.
//
// It runs its OWN Leaflet instance in an isolated container, so it never
// touches the overview map's state or positioning.
export default function DetailMap({ tiles, focus, onClose }) {
  const el = useRef(null)
  const mapRef = useRef(null)

  useEffect(() => {
    if (!el.current || mapRef.current) return

    const map = L.map(el.current, {
      crs: L.CRS.Simple,
      zoomSnap: 0,
      attributionControl: false,
      zoomControl: false,
    })
    L.control.zoom({ position: 'bottomleft' }).addTo(map)
    mapRef.current = map

    const tileSize = tiles.tileSize || 256
    const nz = tiles.maxNativeZoom
    // The tile pyramid's native pixel size (e.g. 256 * 2^5 = 8192).
    const dim = tileSize * 2 ** nz

    // Standard XYZ tiles: pixel (0,0) is the top-left, so anchor via unproject.
    const bounds = L.latLngBounds(map.unproject([0, 0], nz), map.unproject([dim, dim], nz))
    L.tileLayer(tiles.url, {
      tileSize,
      maxNativeZoom: nz,
      maxZoom: nz + 2,
      bounds,
      noWrap: true,
    }).addTo(map)

    map.invalidateSize()
    const containZoom = map.getBoundsZoom(bounds) // whole map visible = "zoomed out"
    map.setMinZoom(containZoom)
    map.setMaxZoom(nz + 2)
    map.setMaxBounds(bounds.pad(0.3))

    // Open focused on the point the user was viewing, a few levels zoomed in.
    const startZoom = Math.min(nz, containZoom + 3)
    const center = map.unproject([focus.fx * dim, focus.fy * dim], nz)
    map.setView(center, startZoom, { animate: false })

    // Zooming back out to the whole-map level returns to the overview.
    const onZoom = () => {
      if (map.getZoom() <= containZoom + 0.02) onClose()
    }
    map.on('zoomend', onZoom)

    return () => {
      map.off('zoomend', onZoom)
      map.remove()
      mapRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="fixed inset-0 z-[2000]">
      <div ref={el} className="absolute inset-0 bg-slate-950" />
      <div className="pointer-events-none absolute left-1/2 top-3 z-[2001] -translate-x-1/2 rounded-full bg-slate-900/85 px-3 py-1.5 text-[11px] font-bold text-cyan-200 ring-1 ring-white/10 backdrop-blur">
        🔍 High-detail view · zoom out to return
      </div>
      <button
        onClick={onClose}
        className="absolute right-3 top-3 z-[2001] rounded-lg bg-slate-900/90 px-3 py-2 text-sm font-bold text-cyan-300 ring-1 ring-white/10 backdrop-blur hover:bg-slate-800"
      >
        ✕ Overview
      </button>
    </div>
  )
}
