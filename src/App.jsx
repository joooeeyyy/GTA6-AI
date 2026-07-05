import { useEffect, useRef } from 'react'
import L from 'leaflet'
import { loadMapData } from './api/gta6.js'

// Map-only screen: a single full-viewport Leaflet map and nothing else.
export default function App() {
  const mapEl = useRef(null)
  const mapRef = useRef(null)

  useEffect(() => {
    if (mapRef.current || !mapEl.current) return

    const map = L.map(mapEl.current, {
      crs: L.CRS.Simple,
      zoomSnap: 0,
      attributionControl: false,
    })
    mapRef.current = map

    let cancelled = false
    loadMapData().then((cfg) => {
      if (cancelled || !cfg || !map.getContainer()) return
      const { mapWidth: w, mapHeight: h, mapImage } = cfg
      const bounds = L.latLngBounds([
        [0, 0],
        [h, w],
      ])
      const overlay = L.imageOverlay(mapImage, bounds).addTo(map)

      // Show the WHOLE map, fit to the viewport (contain) and centered — the
      // full map is clearly visible. Re-run after layout (rAF) and image load.
      const fit = () => {
        if (!map.getContainer()) return
        map.invalidateSize()
        map.setMinZoom(-8)
        const z = map.getBoundsZoom(bounds)
        map.setMinZoom(z)
        map.setMaxZoom(z + 5)
        map.fitBounds(bounds, { animate: false })
        map.setMaxBounds(bounds.pad(0.2))
      }
      fit()
      requestAnimationFrame(fit)
      overlay.once('load', fit)
    })

    return () => {
      cancelled = true
      map.remove()
      mapRef.current = null
    }
  }, [])

  return <div ref={mapEl} className="fixed inset-0 bg-slate-950" />
}
