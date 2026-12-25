import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { TransformWrapper, TransformComponent } from 'react-zoom-pan-pinch'
import { loadMapData, saveMapData, fetchProgress, saveProgress } from './api/gta6.js'
import { attachPinMedia, fetchPinMedia, fetchPinMediaCounts, mediaKindOf } from './api/pinMedia.js'
import AssistantChat from './components/AssistantChat.jsx'
import AuthBar from './components/AuthBar.jsx'
import ChatPeek from './components/ChatPeek.jsx'
import ChatRoom from './components/ChatRoom.jsx'
import ClipsFeed from './components/ClipsFeed.jsx'
import ClipsRewardPopup from './components/ClipsRewardPopup.jsx'
import DiscordIcon from './components/DiscordIcon.jsx'
import MapSidebar from './components/MapSidebar.jsx'
import PinMedia from './components/PinMedia.jsx'
import { DISCORD_INVITE } from './config/community.js'
import { MARKER_TYPES, MISSION_SUBTYPES } from './config/markers.js'
import { track } from './firebase.js'
import { computeStage } from './lib/stage.js'
import { useRotatedMapGestures } from './lib/useRotatedMapGestures.js'
import { useAuth } from './contexts/AuthContext.jsx'
import { loadRoadNetwork, routeThrough, isRoadNetworkReady, describeRouteFailure } from './lib/router.js'

const FALLBACK_MAP = '/gtav-map.svg'

// Width at which a window is roomy enough for the two-pane layout regardless of
// how it's held (big tablets in portrait, desktop browsers). A phone in landscape
// also reports this width — see lib/viewportMeta.js — so it gets the same layout.
const WIDE_BREAKPOINT = 1024

// Coarse pointer with no hover ≈ phone or tablet: a device that can physically
// rotate. Desktop windows in a portrait-ish aspect must never see the rotate
// gate, since there's nothing for the user to turn.
function detectRotatableDevice() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(hover: none) and (pointer: coarse)').matches
}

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

// Chip in the bubble above a selected pin. Inline styles because it lives inside the
// counter-scaled marker layer, alongside the pins' own inline styling.
function bubbleStyle(background) {
  return {
    background,
    color: '#fff',
    fontSize: 10,
    fontWeight: 800,
    lineHeight: 1.2,
    padding: '4px 9px',
    borderRadius: 9,
    border: '1px solid rgba(255,255,255,0.55)',
    boxShadow: '0 2px 10px rgba(0,0,0,0.7)',
    cursor: 'pointer',
  }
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
  const { userId } = useAuth()
  const [mapImage, setMapImage] = useState(FALLBACK_MAP)
  // Defaults match the bundled fallback SVG (/gtav-map.svg) so it renders at the
  // right aspect ratio before the Firestore map data loads.
  const [mapSize, setMapSize] = useState({ width: 8837, height: 12432 })
  const [layers, setLayers] = useState([])
  const [selected, setSelected] = useState(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const [mobileTab, setMobileTab] = useState('map')
  // "View all clips" from the side panel: every clip as a grid, over the map.
  const [clipsGrid, setClipsGrid] = useState(false)
  // The creator-rewards pitch, over the landing map. Open on every load — this
  // is the first thing a visitor sees each time they open the site, so it is
  // deliberately not remembered between visits.
  const [showRewards, setShowRewards] = useState(true)
  // Raised to ask the clips feed to open its share-a-clip form; see ClipsFeed's
  // `shareNonce` prop.
  const [shareNonce, setShareNonce] = useState(0)
  // Whether the map chat room is open (the icon in the map's top-right corner).
  const [chatOpen, setChatOpen] = useState(false)
  // Pin the photo/video gallery is open for, and which kind it opened on:
  // { marker, filter } or null.
  const [mediaMarker, setMediaMarker] = useState(null)
  // What the selected pin is carrying: { videos, images }, or null when it has
  // nothing. Drives the bubble offering to open the gallery.
  const [selectedMedia, setSelectedMedia] = useState(null)
  // { [markerId]: count } for the pins that have media, so they can be badged.
  const [mediaCounts, setMediaCounts] = useState({})
  const [scale, setScale] = useState(1)
  // User's location in native map-space coords ({ x, y }), or null if unset.
  const [userLocation, setUserLocation] = useState(null)
  // Route destination: { x, y, name, custom } or null. Set by tapping a marker
  // or by dropping an arbitrary point in "set destination" mode.
  const [destination, setDestination] = useState(null)
  // Which point the next map tap sets: 'location', 'destination', 'add', or null.
  const [tapMode, setTapMode] = useState(null)
  // Drawer marker-adding: which layer sections are expanded, the in-progress
  // "add" input, and the pending placement (layer + name) awaiting a map tap.
  const [expandedLayers, setExpandedLayers] = useState(() => new Set())
  const [visibleLayerIds, setVisibleLayerIds] = useState(() => new Set(MARKER_TYPES.map((t) => t.id)))
  const [saving, setSaving] = useState(false)
  // Details dialog for a marker being created after a map tap:
  // { x, y, type, name, note, missionStep, missionSubtype, file, fileError } or null.
  const [markerDialog, setMarkerDialog] = useState(null)
  // Upload state for a photo/video attached in that dialog.
  const [markerBusy, setMarkerBusy] = useState(false)
  const [markerUpload, setMarkerUpload] = useState(0)
  // Full loaded map doc (mapImage, size, tiles, layers) preserved so saves don't
  // drop fields the editor doesn't surface.
  const mapMetaRef = useRef(null)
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
  // Size of the map pane itself (the viewport minus the clips rail), measured so
  // the map box is fitted to the space it actually occupies.
  const [pane, setPane] = useState({ w: 0, h: 0 })
  const [isRotatable] = useState(detectRotatableDevice)
  // A phone held upright renders into a landscape stage turned a quarter turn, so
  // from here on the layout only ever deals with a wide box: `view` is the stage
  // when rotated, and the plain viewport otherwise.
  const stage = useMemo(() => computeStage(vp.w, vp.h, isRotatable), [vp, isRotatable])
  const view = { w: stage.width, h: stage.height }
  // The horizontal "web" layout: map and clips feed side by side. Used on wide
  // windows and on anything landscape, which now includes upright phones.
  const horizontal = view.w > 0 && (view.w >= WIDE_BREAKPOINT || view.w > view.h)
  // Full web chrome: a top bar plus a permanently open control panel, instead of
  // the phone's floating toolbar and ☰ drawer. A phone reports this width too
  // (see lib/viewportMeta.js and lib/stage.js), so it gets the same thing.
  const desktop = view.w >= WIDE_BREAKPOINT
  // Columns for the all-clips grid, from the layout box rather than a media query
  // (which would see the device viewport, not the stage).
  const clipsColumns = view.w >= 1500 ? 4 : view.w >= 1100 ? 3 : view.w >= 700 ? 2 : 1
  // Column widths. At the low end — a phone, which reports exactly 1024 — a 300px
  // panel plus a 420px rail would squeeze the map into a third of the screen, so
  // both give ground until the window can afford them. The map keeps roughly half
  // the width at every size.
  const panelWidth = view.w >= 1200 ? 300 : 240
  const railWidth = view.w >= 1400 ? 420 : Math.min(420, Math.max(240, Math.round(view.w * 0.28)))
  const apiRef = useRef(null)
  const paneRef = useRef(null)

  // Track completed markers locally for this user only.
  const [completedMarkers, setCompletedMarkers] = useState(new Set())

  // Load per-user progress from the local store when signed in.
  useEffect(() => {
    if (userId) {
      fetchProgress(userId).then((found) => {
        // found is { id1: true, id2: true, ... }
        const next = new Set()
        for (const id in found) if (found[id]) next.add(id)
        setCompletedMarkers(next)
      })
    } else {
      // Clear progress when logged out, or fallback to local storage if desired.
      // For now, let's keep it strictly per-user and synced.
      setCompletedMarkers(new Set())
    }
  }, [userId])

  useEffect(() => {
    let cancelled = false
    loadMapData().then((data) => {
      if (cancelled || !data) return
      mapMetaRef.current = data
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
    if (!layers.length) return
    setVisibleLayerIds((prev) => {
      const next = new Set(prev)
      let changed = false
      for (const layer of layers) {
        if (!next.has(layer.id)) {
          next.add(layer.id)
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [layers])

  // Which pins have photos or videos attached, for the camera badge on the map.
  useEffect(() => {
    let cancelled = false
    fetchPinMediaCounts().then((counts) => {
      if (!cancelled) setMediaCounts(counts)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Split the selected pin's media into videos and photos, so the bubble over it
  // can offer the right thing. Only the selected pin is fetched, and only when the
  // badge counts say there is something to fetch. Keyed on that count as well as
  // the id, so an upload refreshes it.
  const selectedId = selected?.item?.id
  const selectedCount = selectedId ? mediaCounts[selectedId] || 0 : 0
  useEffect(() => {
    if (!selectedId || !selectedCount) {
      setSelectedMedia(null)
      return
    }
    let cancelled = false
    fetchPinMedia(selectedId).then((media) => {
      if (cancelled) return
      const videos = media.filter((m) => m.kind === 'video').length
      setSelectedMedia({ videos, images: media.length - videos })
    })
    return () => {
      cancelled = true
    }
  }, [selectedId, selectedCount])

  // Keep the badge in step when the gallery adds or removes something, instead of
  // refetching every count.
  const adjustMediaCount = useCallback((markerId, delta) => {
    setMediaCounts((prev) => {
      const next = { ...prev }
      const count = (Number(next[markerId]) || 0) + delta
      if (count > 0) next[markerId] = count
      else delete next[markerId]
      return next
    })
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
    let timer
    const read = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    const onResize = () => {
      read()
      // iOS still reports the pre-rotation dimensions while orientationchange is
      // dispatching, so take a second reading once the rotation has settled.
      clearTimeout(timer)
      timer = setTimeout(read, 300)
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
    }
  }, [])

  // Track the map pane's own box. It's narrower than the window whenever the
  // clips rail is beside it, and that difference is what the map is fitted to.
  useEffect(() => {
    const el = paneRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => {
      const box = entry.contentRect
      setPane({ w: Math.round(box.width), h: Math.round(box.height) })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useRotatedMapGestures({
    enabled: stage.rotated,
    stageScale: stage.scale,
    apiRef,
    paneRef,
  })

  // Re-centre after the layout flips (rotation, or a window crossing the
  // breakpoint): the pane's aspect ratio changed, so the old pan offset would
  // leave the map hanging off one edge.
  useEffect(() => {
    const api = apiRef.current
    if (!api || !vp.w) return
    const raf = requestAnimationFrame(() => api.centerView(undefined, 200))
    return () => cancelAnimationFrame(raf)
  }, [horizontal])

  // Displayed map box: the map's real aspect ratio, scaled to fit ("contain")
  // inside the viewport. Marker percentage coordinates map onto this box, so
  // they align with the rendered image regardless of the map's shape.
  const disp = useMemo(() => {
    // Measured pane when available (it excludes the clips rail), the stage as the
    // first-paint fallback and while the pane is hidden.
    const boxW = pane.w || view.w
    const boxH = pane.h || view.h
    if (!boxW || !boxH) return { w: 0, h: 0 }
    const mapAr = mapSize.width / mapSize.height
    return boxW / boxH > mapAr
      ? { w: boxH * mapAr, h: boxH } // pane wider → fit to height
      : { w: boxW, h: boxW / mapAr } // pane taller → fit to width
  }, [pane, view.w, view.h, mapSize])

  // Manual destination route: from the user to the dropped/tapped destination,
  // along roads. Until the network loads, or when no road connects the two
  // points, nothing is drawn and the toolbar says why — never a straight line
  // posing as a route.
  const manualRoute = useMemo(() => {
    if (!userLocation || !destination) return null
    if (!netReady) return { status: 'loading', segments: [] }
    const r = routeThrough([
      { x: userLocation.x, y: userLocation.y },
      { x: destination.x, y: destination.y },
    ])
    return r.complete
      ? { status: 'ok', segments: r.segments }
      : { status: 'unreachable', segments: r.segments, reason: r.legs[r.unreachableLegs[0]].reason }
  }, [userLocation, destination, netReady])

  // Road distance along the manual route (only when it was actually routed).
  const routeDistance = useMemo(
    () =>
      manualRoute?.status === 'ok'
        ? formatDistance(manualRoute.segments.reduce((sum, s) => sum + pathLength(s), 0))
        : null,
    [manualRoute],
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

  const toggleLayerVisibility = useCallback((layerId) => {
    setVisibleLayerIds((prev) => {
      const next = new Set(prev)
      if (next.has(layerId)) next.delete(layerId)
      else next.add(layerId)
      return next
    })
  }, [])

  const layerVisibilityOptions = useMemo(() => {
    const base = MARKER_TYPES.map((t) => ({
      id: t.id,
      label: t.label,
      icon: t.icon || '•',
      color: t.color,
    }))
    const extra = layers
      .filter((layer) => !base.some((opt) => opt.id === layer.id))
      .map((layer) => ({ id: layer.id, label: layer.label || layer.id, icon: '•', color: layer.color || '#94a3b8' }))
    return [...base, ...extra]
  }, [layers])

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

  // The guide's route along roads, leg by leg. Legs with no road route are
  // left undrawn and counted in the banner rather than drawn as straight lines.
  const aiRouteResult = useMemo(() => {
    if (aiPathPoints.length < 2 || !netReady) return null
    return routeThrough(aiPathPoints)
  }, [aiPathPoints, netReady])
  const drawnSegments = useMemo(() => aiRouteResult?.segments ?? [], [aiRouteResult])

  const aiRouteDistance = useMemo(() => {
    if (!aiRouteResult) return null
    const routed = drawnSegments.reduce((sum, s) => sum + pathLength(s), 0)
    const missing = aiRouteResult.unreachableLegs.length
    if (!missing) return formatDistance(routed)
    return `${missing} leg${missing > 1 ? 's' : ''} unreachable by road`
  }, [aiRouteResult, drawnSegments])

  // Bounding box (native map space) that frames every stop and the drawn
  // route, padded a little. Rendered as an invisible element the zoom lib
  // flies to fit.
  const routeBounds = useMemo(() => {
    const framed = [...aiPathPoints, ...drawnSegments.flat()]
    if (!framed.length) return null
    const xs = framed.map((p) => p.x)
    const ys = framed.map((p) => p.y)
    const pad = Math.max(mapSize.width, mapSize.height) * 0.04
    return {
      minX: Math.max(0, Math.min(...xs) - pad),
      minY: Math.max(0, Math.min(...ys) - pad),
      maxX: Math.min(mapSize.width, Math.max(...xs) + pad),
      maxY: Math.min(mapSize.height, Math.max(...ys) + pad),
    }
  }, [aiPathPoints, drawnSegments, mapSize])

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
    // drawnSegments identity changes with the route (and once roads load); keying on
    // it also reframes if the player sets their location after asking.
  }, [aiRoute, focusId, drawnSegments])

  // ---- Sidebar: browse items & add markers ----
  const toggleLayer = useCallback((id) => {
    setExpandedLayers((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  // Fly to a marker and select it (from the drawer list).
  const focusItem = useCallback((item, layer) => {
    setVisibleLayerIds((prev) => {
      if (prev.has(layer.id)) return prev
      const next = new Set(prev)
      next.add(layer.id)
      return next
    })
    setSelected({ item, layer })
    setPanelOpen(false)
    requestAnimationFrame(() => {
      const el = document.getElementById(`marker-${item.id}`)
      if (el && apiRef.current) apiRef.current.zoomToElement(el, 6, 600)
    })
  }, [])
  // Persist the current layers to the shared gta6 node (best-effort), preserving
  // any fields the editor doesn't surface (tiles, etc.).
  const persistLayers = useCallback(
    async (updated) => {
      setSaving(true)
      try {
        await saveMapData({
          ...(mapMetaRef.current || {}),
          mapImage,
          mapWidth: mapSize.width,
          mapHeight: mapSize.height,
          layers: updated,
        })
      } finally {
        setSaving(false)
      }
    },
    [mapImage, mapSize],
  )
  // Start adding a marker: close the drawer and arm the next map tap to drop the
  // point (which then opens the details dialog).
  const beginAddMarker = useCallback(() => {
    setPanelOpen(false)
    setTapMode('add')
  }, [])
  // The landing popup's "start earning" button: close the pitch and land the
  // reader in the share form. On the stacked layout the clips feed isn't on
  // screen yet, so switch to its tab first.
  const startEarning = useCallback(() => {
    setShowRewards(false)
    setPanelOpen(false)
    if (!horizontal) setMobileTab('clips')
    setShareNonce((n) => n + 1)
  }, [horizontal])
  // Show every clip as a grid. Closes the ☰ drawer behind it on narrow layouts.
  const openClipsGrid = useCallback(() => {
    setPanelOpen(false)
    setClipsGrid(true)
    track('gta6_clips_grid_open')
  }, [])
  // Commit the details dialog: create the marker in the type's layer (creating
  // the layer if needed), select it, and persist.
  const saveMarker = useCallback(async () => {
    if (!markerDialog || markerBusy) return
    const def = MARKER_TYPES.find((t) => t.type === markerDialog.type) || MARKER_TYPES[0]

    const newItem = {
      id: `itm-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4)}`,
      name: markerDialog.name.trim() || `New ${def.type}`,
      note: markerDialog.note.trim(),
      x: markerDialog.x,
      y: markerDialog.y,
      subtype: markerDialog.type === 'mission' ? markerDialog.missionSubtype : null
    }
    const updated = layers.some((l) => l.id === def.id)
      ? layers.map((l) => (l.id === def.id ? { ...l, items: [...(l.items || []), newItem] } : l))
      : [...layers, { id: def.id, label: def.label, color: def.color, items: [newItem] }]

    // A photo or video picked in the dialog can only be uploaded once the pin has
    // an id, so the marker is saved first and the file follows. Hold the dialog
    // open while it uploads — closing it would hide the only progress there is.
    const file = markerDialog.file
    if (file) {
      setMarkerBusy(true)
      setMarkerUpload(0)
      try {
        await attachPinMedia({
          markerId: newItem.id,
          file,
          // The note describes the spot, which is exactly what the attachment's
          // comment is for; the gallery has its own field for anything more.
          comment: newItem.note,
          userId,
          username: userId,
          onProgress: setMarkerUpload,
        })
        adjustMediaCount(newItem.id, 1)
      } catch (err) {
        // The marker itself is still worth keeping, so say what failed rather
        // than throwing the whole dialog away.
        setMarkerBusy(false)
        setMarkerDialog((d) =>
          d ? { ...d, fileError: `${err.message} The marker was not saved — try again.` } : d,
        )
        return
      }
      setMarkerBusy(false)
    }

    setLayers(updated)
    const finalLayer = updated.find((l) => l.id === def.id)
    setSelected(finalLayer ? { item: newItem, layer: finalLayer } : null)
    setMarkerDialog(null)
    persistLayers(updated)
  }, [markerDialog, markerBusy, layers, persistLayers, userId, adjustMediaCount])

  const toggleMarkerCompletion = useCallback(async (id) => {
    // 1. Update local UI state immediately.
    const next = new Set(completedMarkers)
    const isAdding = !next.has(id)
    if (isAdding) next.add(id)
    else next.delete(id)
    setCompletedMarkers(next)
    
    // Deselect if we just completed it.
    if (isAdding && selected && selected.item.id === id) setSelected(null)

    // 2. Save to the signed-in profile's local progress.
    if (userId) {
      // Progress map: { [markerId]: true/false }
      const progressMap = {}
      next.forEach(markerId => progressMap[markerId] = true)
      // The API expects the full map of found items.
      await saveProgress(userId, progressMap)
    }
  }, [completedMarkers, userId, selected])

  const app = (
    <div
      className="app-root bg-slate-950 flex flex-col"
      style={view.h ? { minHeight: `${view.h}px` } : undefined}
    >
      {/* Desktop chrome: one bar across the full width, above every column. The
          narrow layout keeps its compact toolbar over the map instead. */}
      {desktop && (
        <header className="z-[1000] flex h-12 flex-shrink-0 items-center gap-4 border-b border-white/10 bg-slate-900 px-4">
          <h1 className="text-sm font-black leading-none text-slate-100">
            GTA 6 MAP
            <span className="ml-2 text-[9px] font-semibold uppercase tracking-widest text-cyan-400">
              unofficial
            </span>
          </h1>

          <nav className="flex items-center gap-2">
            <button
              onClick={beginAddMarker}
              className="rounded-lg bg-gradient-to-r from-cyan-500 to-fuchsia-600 px-3 py-1.5 text-xs font-bold text-white shadow ring-1 ring-white/15 hover:brightness-110"
            >
              ➕ Add marker
            </button>
            <button
              onClick={() => setTapMode('location')}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold ring-1 ring-white/15 ${
                userLocation
                  ? 'bg-sky-600 text-white hover:bg-sky-500'
                  : 'bg-slate-800 text-sky-300 hover:bg-slate-700'
              }`}
            >
              {userLocation ? '📍 Move my location' : '📍 Put my location on map'}
            </button>
            {userLocation && (
              <button
                onClick={() => setUserLocation(null)}
                aria-label="Clear my location"
                className="rounded-lg bg-slate-800 px-2 py-1.5 text-xs font-bold text-slate-300 ring-1 ring-white/15 hover:bg-slate-700 hover:text-white"
              >
                ✕
              </button>
            )}
          </nav>

          <div className="ml-auto flex items-center gap-3">
            {DISCORD_INVITE && (
              <a
                href={DISCORD_INVITE}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 rounded-lg bg-[#5865F2] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#4752C4]"
              >
                <DiscordIcon />
                <span>Join Discord</span>
              </a>
            )}
            <AuthBar variant="bar" />
          </div>
        </header>
      )}

      {/* Body: sidebar · map · clips rail on the web layout, stacked on mobile. */}
      <div className={`flex min-h-0 flex-1 ${horizontal ? 'flex-row' : 'flex-col'}`}>
      {desktop && (
        <MapSidebar
          variant="panel"
          width={panelWidth}
          layers={layers}
          layerVisibilityOptions={layerVisibilityOptions}
          visibleLayerIds={visibleLayerIds}
          onToggleLayerVisibility={toggleLayerVisibility}
          completedMarkers={completedMarkers}
          onToggleCompletion={toggleMarkerCompletion}
          expandedLayers={expandedLayers}
          onToggleLayer={toggleLayer}
          onFocusItem={focusItem}
          onAddMarker={beginAddMarker}
          onViewAllClips={openClipsGrid}
          saving={saving}
        />
      )}

      <div
        ref={paneRef}
        className={`relative flex-1 min-w-0 overflow-hidden ${!horizontal && mobileTab === 'clips' ? 'hidden' : ''}`}
      >
          {/* On the rotated stage the library's own touch handling pans at ninety
              degrees to the finger, so its gestures are disabled below and
              useRotatedMapGestures drives the transform instead. */}
          <TransformWrapper
            ref={apiRef}
            minScale={1}
            maxScale={30}
            initialScale={1}
            centerOnInit
            limitToBounds
            centerZoomedOut
            wheel={{ step: 0.15 }}
            doubleClick={{ mode: 'zoomIn', step: 0.7, disabled: stage.rotated }}
            pinch={{ step: 5, disabled: stage.rotated }}
            panning={{ velocityDisabled: false, disabled: stage.rotated }}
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
                  } else if (tapMode === 'add') {
                    // Drop the point, then collect details in the dialog.
                    setMarkerDialog({ x: point.x, y: point.y, type: 'collectible', name: '', note: '', missionStep: 0, missionSubtype: null, file: null, fileError: '' })
                    setMarkerUpload(0)
                  } else if (tapMode === 'destination') {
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
                {manualRoute?.segments.length > 0 && (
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
                    {manualRoute.segments.map((seg, i) => (
                    <polyline
                      key={i}
                      points={seg.map((p) => `${p.x},${p.y}`).join(' ')}
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth={3}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeDasharray="10 8"
                      vectorEffect="non-scaling-stroke"
                    />
                    ))}
                  </svg>
                )}

                {/* AI-directed route: dashed road-following polylines from the
                    player's location (when set) through each ordered stop.
                    Legs with no road route are not drawn (see the banner). */}
                {drawnSegments.length > 0 && (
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
                    {drawnSegments.map((seg, i) => (
                    <polyline
                      key={i}
                      points={seg.map((p) => `${p.x},${p.y}`).join(' ')}
                      fill="none"
                      stroke="#f472b6"
                      strokeWidth={3}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeDasharray="10 8"
                      vectorEffect="non-scaling-stroke"
                    />
                    ))}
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

                {layers
                  .filter((layer) => visibleLayerIds.has(layer.id))
                  .flatMap((layer) => (layer.items || []).map((item) => ({ item, layer })))
                  .map(({ item, layer }) => {
                    if (completedMarkers.has(item.id)) return null
                    const left = (item.x / mapSize.width) * 100
                    const top = (item.y / mapSize.height) * 100
                    const isSelected = selected && selected.item.id === item.id
                    const isHighlighted = highlightIds.has(item.id)
                    const subtype = MISSION_SUBTYPES.find(s => s.id === item.subtype)
                    // Icon drawn inside the pin: mission subtype icon, else the
                    // marker type's own icon (e.g. 🔫 for weapons).
                    const markerIcon = subtype?.icon || MARKER_TYPES.find(t => t.id === layer.id)?.icon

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
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            width: isHighlighted ? 24 : 18,
                            height: isHighlighted ? 24 : 18,
                            borderRadius: '50%',
                            background: layer.color || '#22d3ee',
                            border: '2px solid rgba(255,255,255,0.9)',
                            boxShadow: isHighlighted
                              ? '0 0 0 4px rgba(244,114,182,0.55), 0 0 14px 3px rgba(244,114,182,0.7)'
                              : isSelected
                                ? `0 0 0 4px ${layer.color || '#22d3ee'}66`
                                : '0 1px 4px rgba(0,0,0,0.6)',
                          }}
                        >
                          {markerIcon && (
                            <span style={{ fontSize: isHighlighted ? 12 : 9 }}>
                              {markerIcon}
                            </span>
                          )}
                        </span>
                        {/* Camera badge: this spot has photos or videos on it. */}
                        {mediaCounts[item.id] > 0 && (
                          <span
                            aria-hidden="true"
                            style={{
                              position: 'absolute',
                              top: -6,
                              right: -8,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              minWidth: 14,
                              height: 14,
                              padding: '0 3px',
                              borderRadius: 7,
                              background: '#0f172a',
                              border: '1px solid rgba(255,255,255,0.85)',
                              color: '#fff',
                              fontSize: 8,
                              fontWeight: 800,
                              lineHeight: 1,
                              pointerEvents: 'none',
                            }}
                          >
                            📷{mediaCounts[item.id] > 1 ? mediaCounts[item.id] : ''}
                          </span>
                        )}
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
                  })}

                {/* Bubble over the selected pin offering what's been posted from
                    there. A sibling of the pins rather than a child, so its
                    buttons aren't nested inside the pin's own button — and
                    counter-scaled the same way so it keeps its on-screen size. */}
                {selected && selectedMedia && !completedMarkers.has(selected.item.id) && (
                  <div
                    style={{
                      position: 'absolute',
                      left: `${(selected.item.x / mapSize.width) * 100}%`,
                      top: `${(selected.item.y / mapSize.height) * 100}%`,
                      width: 0,
                      height: 0,
                      transform: `scale(${1 / scale})`,
                      transformOrigin: 'center',
                      zIndex: 950,
                      // The wrapper spans the pin; only the chips should swallow
                      // clicks, or dragging the map here would stop working.
                      pointerEvents: 'none',
                    }}
                  >
                    <div
                      style={{
                        position: 'absolute',
                        bottom: 16,
                        left: '50%',
                        transform: 'translateX(-50%)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                        alignItems: 'center',
                        whiteSpace: 'nowrap',
                        pointerEvents: 'auto',
                      }}
                    >
                      {selectedMedia.videos > 0 && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            setMediaMarker({ marker: selected.item, filter: 'video' })
                          }}
                          style={bubbleStyle('#7c3aed')}
                        >
                          ▶ Click to view {selectedMedia.videos} video
                          {selectedMedia.videos > 1 ? 's' : ''}
                        </button>
                      )}
                      {selectedMedia.images > 0 && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            setMediaMarker({ marker: selected.item, filter: 'image' })
                          }}
                          style={bubbleStyle('#0891b2')}
                        >
                          📷 Click to view {selectedMedia.images} picture
                          {selectedMedia.images > 1 ? 's' : ''}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </TransformComponent>

            {/* Compact toolbar over the map. The web layout has a real top bar
                above the columns instead, so this is narrow-only. */}
            {!desktop && (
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
            )}

            {/* Missions / Weapons / Discord shortcuts. The web layout lists both
                categories in the always-open panel and puts Discord in the top
                bar, so these floating pills are narrow-only. */}
            {!desktop && (
            <>
            <div className="absolute left-3 top-[60px] z-[900]">
              <button
                onClick={() => {
                  setPanelOpen(true)
                  setExpandedLayers(prev => {
                    const next = new Set(prev)
                    next.add('missions')
                    return next
                  })
                }}
                className="flex items-center gap-2 rounded-full bg-[#a855f7] px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-white shadow-2xl ring-2 ring-white/20 transition-all hover:scale-105 hover:bg-[#9333ea] active:scale-95"
                aria-label="View Missions"
                title="View Missions"
              >
                <svg className="h-5 w-5 fill-current text-white" viewBox="0 0 24 24">
                  <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
                </svg>
                <span>View Missions</span>
              </button>
            </div>

            {/* View Weapons Floating Button - stacked just below View Missions */}
            <div className="absolute left-3 top-[108px] z-[900]">
              <button
                onClick={() => setPanelOpen(true)}
                className="flex items-center gap-2 rounded-full bg-[#ef4444] px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-white shadow-2xl ring-2 ring-white/20 transition-all hover:scale-105 hover:bg-[#dc2626] active:scale-95"
                aria-label="View Weapons"
                title="View Weapons"
              >
                <span className="text-base leading-none">🔫</span>
                <span>View Weapons</span>
              </button>
            </div>

            {/* Discord Floating Button - below the chat room icon, which takes the
                top-right corner. */}
            {DISCORD_INVITE && (
              <div className="absolute right-3 top-[112px] z-[900]">
                <a
                  href={DISCORD_INVITE}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 rounded-full bg-[#5865F2] px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-white shadow-2xl ring-2 ring-white/20 transition-all hover:scale-105 hover:bg-[#4752C4] active:scale-95"
                  aria-label="Join Discord"
                  title="Join our Discord"
                >
                  <DiscordIcon />
                  <span>Join Discord</span>
                </a>
              </div>
            )}
            </>
            )}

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

            {/* Selected marker info card / dialog */}
            {selected && (
              <div className="absolute bottom-4 right-3 z-[1000] w-72 max-w-[85vw] rounded-2xl bg-slate-900/95 p-4 text-slate-100 shadow-2xl ring-1 ring-white/15 backdrop-blur-md transition-all animate-in fade-in slide-in-from-bottom-2">
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="flex flex-col">
                    <div className="flex items-center gap-2">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-full"
                        style={{ background: selected.layer.color || '#22d3ee' }}
                      />
                      <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                        {selected.item.subtype 
                          ? MISSION_SUBTYPES.find(s => s.id === selected.item.subtype)?.label 
                          : selected.layer.label}
                      </span>
                    </div>
                  </div>
                  <button
                    onClick={() => setSelected(null)}
                    aria-label="Close"
                    className="rounded-full bg-white/5 p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                  >
                    ✕
                  </button>
                </div>
                
                <div className="mb-1 text-base font-black leading-tight text-white flex items-center gap-2">
                  {(() => {
                    const icon = selected.item.subtype
                      ? MISSION_SUBTYPES.find(s => s.id === selected.item.subtype)?.icon
                      : MARKER_TYPES.find(t => t.id === selected.layer.id)?.icon
                    return icon ? <span className="text-lg">{icon}</span> : null
                  })()}
                  {selected.item.name}
                </div>
                
                {selected.item.note && (
                  <p className="mb-4 text-xs leading-relaxed text-slate-400">
                    {selected.item.note}
                  </p>
                )}

                <div className="flex flex-col gap-2">
                  {userLocation ? (
                    <button
                      onClick={() => {
                        if (apiRef.current && routeBoundsRef.current) {
                           apiRef.current.zoomToElement(routeBoundsRef.current, undefined, 600)
                        }
                      }}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 py-2.5 text-xs font-bold text-white shadow-lg transition-all hover:bg-sky-500 active:scale-95"
                    >
                      <span>🧭</span>
                      <span>Start Navigation</span>
                    </button>
                  ) : (
                    <button
                      onClick={() => setTapMode('location')}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-800 py-2.5 text-xs font-bold text-sky-400 ring-1 ring-white/5 transition-all hover:bg-slate-700 active:scale-95"
                    >
                      <span>📍</span>
                      <span>Set location to navigate</span>
                    </button>
                  )}
                  
                  {/* What players have posted from this spot, and the way to add
                      your own. Count comes from the badge map, so it reflects
                      uploads made this session too. */}
                  <button
                    onClick={() => setMediaMarker({ marker: selected.item, filter: 'all' })}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500/15 py-2 text-xs font-bold text-cyan-300 ring-1 ring-cyan-400/30 transition-all hover:bg-cyan-500 hover:text-white active:scale-95"
                  >
                    <span>📷</span>
                    <span>
                      {mediaCounts[selected.item.id] > 0
                        ? `Photos & videos (${mediaCounts[selected.item.id]})`
                        : 'Add a photo or video'}
                    </span>
                  </button>

                  <button
                    onClick={() => toggleMarkerCompletion(selected.item.id)}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600/20 py-2 text-xs font-bold text-emerald-400 ring-1 ring-emerald-500/30 transition-all hover:bg-emerald-600 hover:text-white active:scale-95"
                  >
                    <span>✅</span>
                    <span>Mark as Completed</span>
                  </button>
                </div>
              </div>
            )}

            {/* Drawer: the narrow layout’s ☰ panel. The web layout renders the
                same controls as a permanent column beside the map instead. */}
            {!desktop && (
              <>
                {panelOpen && (
                  <div onClick={() => setPanelOpen(false)} className="fixed inset-0 z-[1000] bg-black/50" />
                )}
                <MapSidebar
                  variant="drawer"
                  open={panelOpen}
                  onClose={() => setPanelOpen(false)}
                  layers={layers}
                  layerVisibilityOptions={layerVisibilityOptions}
                  visibleLayerIds={visibleLayerIds}
                  onToggleLayerVisibility={toggleLayerVisibility}
                  completedMarkers={completedMarkers}
                  onToggleCompletion={toggleMarkerCompletion}
                  expandedLayers={expandedLayers}
                  onToggleLayer={toggleLayer}
                  onFocusItem={focusItem}
                  onAddMarker={beginAddMarker}
          onViewAllClips={openClipsGrid}
                  saving={saving}
                />
              </>
            )}
          </>
        )}
      </TransformWrapper>

      {/* Tap-mode hint banner. Clears the map's own toolbar on narrow layouts;
          on the web layout the bar is outside the pane, so it sits at the top. */}
      {tapMode && (
        <div
          className={`pointer-events-none absolute inset-x-0 z-[1000] flex justify-center ${
            desktop ? 'top-3' : 'top-14'
          }`}
        >
          <div className="pointer-events-auto flex items-center gap-3 rounded-full bg-sky-500/95 px-4 py-2 text-xs font-bold text-white shadow-lg">
            {tapMode === 'location'
              ? 'Tap the map to set your location'
              : tapMode === 'add'
                ? 'Tap the map to place the new marker'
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
          {manualRoute && manualRoute.status !== 'ok' && (
            <div
              role="status"
              className="flex items-center justify-between gap-2 rounded-lg bg-amber-950/90 px-3 py-1.5 text-xs text-amber-200 shadow-lg ring-1 ring-amber-400/30 backdrop-blur"
            >
              <span>
                {manualRoute.status === 'loading'
                  ? 'Loading road network…'
                  : `No road route → ${destination.name}: ${describeRouteFailure(manualRoute.reason)}`}
              </span>
              <button
                onClick={() => setDestination(null)}
                aria-label="Clear route"
                className="rounded px-1 text-amber-300 hover:bg-white/10 hover:text-white"
              >
                ✕
              </button>
            </div>
          )}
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
        <div
          className={`absolute inset-x-0 z-[1000] flex justify-center px-3 ${
            desktop ? 'top-3' : 'top-14'
          }`}
        >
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


      {/* New-marker details dialog (opens after placing the point). */}
      {markerDialog && (
        <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-slate-900 p-4 text-slate-100 shadow-2xl ring-1 ring-white/10">
            {markerDialog.type === 'mission' && markerDialog.missionStep === 0 ? (
              <>
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-sm font-black">Select mission type</h2>
                  <button
                    onClick={() => setMarkerDialog(null)}
                    aria-label="Cancel"
                    className="rounded px-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                  >
                    ✕
                  </button>
                </div>
                <div className="grid gap-2">
                  {MISSION_SUBTYPES.map(sub => (
                    <button
                      key={sub.id}
                      onClick={() => setMarkerDialog(d => ({ ...d, missionStep: 1, missionSubtype: sub.id }))}
                      className="flex items-center gap-3 rounded-xl bg-slate-800 p-3 text-left hover:bg-slate-700 transition-colors ring-1 ring-white/5"
                    >
                      <span className="text-xl">{sub.icon}</span>
                      <div>
                        <div className="text-[11px] font-bold">{sub.label}</div>
                        <div className="text-[10px] text-slate-400 leading-tight">{sub.desc}</div>
                      </div>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {markerDialog.type === 'mission' && (
                      <button 
                        onClick={() => setMarkerDialog(d => ({ ...d, missionStep: 0 }))}
                        className="text-slate-400 hover:text-white"
                        title="Go back"
                      >
                        ←
                      </button>
                    )}
                    <h2 className="text-sm font-black">
                      {markerDialog.type === 'mission' ? 'Mission details' : 'Add a marker'}
                    </h2>
                  </div>
                  <button
                    onClick={() => setMarkerDialog(null)}
                    aria-label="Cancel"
                    className="rounded px-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                  >
                    ✕
                  </button>
                </div>

                {markerDialog.type !== 'mission' && (
                  <>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-widest text-slate-500">
                      Type
                    </label>
                    <select
                      value={markerDialog.type}
                      onChange={(e) => setMarkerDialog((d) => ({ ...d, type: e.target.value, missionStep: e.target.value === 'mission' ? 0 : 0 }))}
                      className="mb-3 w-full rounded-lg border border-white/10 bg-slate-800 px-3 py-2 text-sm focus:border-cyan-400 focus:outline-none"
                    >
                      {MARKER_TYPES.map((t) => (
                        <option key={t.type} value={t.type}>
                          {t.type.charAt(0).toUpperCase() + t.type.slice(1)}
                        </option>
                      ))}
                    </select>
                  </>
                )}

                {markerDialog.type === 'mission' && (
                  <div className="mb-4 flex items-center gap-2 rounded-lg bg-purple-500/10 p-2 ring-1 ring-purple-500/20">
                    <span className="text-lg">
                      {MISSION_SUBTYPES.find(s => s.id === markerDialog.missionSubtype)?.icon}
                    </span>
                    <span className="text-[10px] font-bold uppercase text-purple-300">
                      {MISSION_SUBTYPES.find(s => s.id === markerDialog.missionSubtype)?.label}
                    </span>
                  </div>
                )}

                <label className="mb-1 block text-[10px] font-semibold uppercase tracking-widest text-slate-500">
                  Name
                </label>
                <input
                  autoFocus
                  value={markerDialog.name}
                  onChange={(e) => setMarkerDialog((d) => ({ ...d, name: e.target.value }))}
                  onKeyDown={(e) => e.key === 'Enter' && saveMarker()}
                  placeholder={markerDialog.type === 'mission' ? "Mission name..." : markerDialog.type === 'weapon' ? "Weapon name (e.g. Combat Pistol)" : "e.g. Playing Card #7"}
                  className="mb-3 w-full rounded-lg border border-white/10 bg-slate-800 px-3 py-2 text-sm placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                />

                <label className="mb-1 block text-[10px] font-semibold uppercase tracking-widest text-slate-500">
                  Note <span className="normal-case text-slate-600">(optional)</span>
                </label>
                <input
                  value={markerDialog.note}
                  onChange={(e) => setMarkerDialog((d) => ({ ...d, note: e.target.value }))}
                  onKeyDown={(e) => e.key === 'Enter' && saveMarker()}
                  placeholder={markerDialog.type === 'mission' ? "What happens in this mission?" : markerDialog.type === 'weapon' ? "e.g. Inside the gun store safe" : "e.g. On the rooftop bar"}
                  className="mb-3 w-full rounded-lg border border-white/10 bg-slate-800 px-3 py-2 text-sm placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                />

                {/* Attach a photo or video straight away. It uploads after the
                    marker is saved, since the pin needs an id first, and the note
                    rides along as its comment. More can be added later from the
                    pin's own gallery. */}
                <label className="mb-1 block text-[10px] font-semibold uppercase tracking-widest text-slate-500">
                  Photo or video <span className="normal-case text-slate-600">(optional)</span>
                </label>
                <input
                  type="file"
                  accept="image/*,video/*"
                  onChange={(e) => {
                    const picked = e.target.files?.[0] || null
                    setMarkerDialog((d) => ({
                      ...d,
                      file: picked && mediaKindOf(picked) !== 'unknown' ? picked : null,
                      fileError:
                        picked && mediaKindOf(picked) === 'unknown'
                          ? 'That file type is not supported. Pick a photo or a video.'
                          : '',
                    }))
                  }}
                  className="mb-1 w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-700 file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-slate-100 hover:file:bg-slate-600"
                />
                {markerDialog.fileError ? (
                  <p className="mb-3 text-[11px] font-semibold text-rose-400">{markerDialog.fileError}</p>
                ) : (
                  <p className="mb-4 text-[11px] text-slate-500">
                    {markerDialog.file
                      ? `${markerDialog.file.name} — ${(markerDialog.file.size / 1024 / 1024).toFixed(1)}MB`
                      : 'Show what this spot looks like.'}
                  </p>
                )}

                <div className="flex gap-2">
                  <button
                    onClick={saveMarker}
                    disabled={markerBusy}
                    className="flex-1 rounded-lg bg-cyan-500 px-3 py-2 text-sm font-bold text-white hover:bg-cyan-400 disabled:opacity-50"
                  >
                    {markerBusy ? `Uploading ${Math.round(markerUpload)}%` : 'Save marker'}
                  </button>
                  <button
                    onClick={() => setMarkerDialog(null)}
                    disabled={markerBusy}
                    className="rounded-lg bg-slate-700 px-3 py-2 text-sm font-bold text-slate-300 hover:bg-slate-600 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Chat room: a chat icon in the map's top-right corner, with the room
          hanging from it. Distinct from the AI guide below, which stays where it
          was. The narrow layout runs its own toolbar across that strip, so both
          drop below it there. */}
      <div
        style={{ top: desktop ? 12 : 60 }}
        className="absolute right-3 z-[1100] flex flex-row-reverse items-start gap-2"
      >
        <button
          onClick={() => setChatOpen((o) => !o)}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-fuchsia-600 to-cyan-500 text-lg shadow-xl ring-1 ring-white/25 transition hover:brightness-110 active:scale-95"
          aria-label={chatOpen ? 'Close the map chat room' : 'Open the map chat room'}
          title={chatOpen ? 'Close chat' : 'Chat room'}
        >
          <span aria-hidden="true">{chatOpen ? '✕' : '💬'}</span>
        </button>
        {/* Latest message, beside the icon on arrival. Stays mounted so that
            opening the room retires it for good rather than re-popping when the
            room is closed again. */}
        <ChatPeek suppressed={chatOpen} onOpen={() => setChatOpen(true)} />
      </div>
      {chatOpen && <ChatRoom top={desktop ? 12 : 60} onClose={() => setChatOpen(false)} />}

      {/* AI map guide */}
      <AssistantChat
        currentLocation={userLocation}
        onDirective={applyDirective}
        onRequestSetLocation={() => setTapMode('location')}
        isVisible={!selected && !markerDialog && !panelOpen}
      />
    </div>

    {/* Clips rail: full 420px once the window is wide enough, a share of the
        width below that (see railWidth). */}
    {horizontal && (
      <aside
        className="flex flex-shrink-0 flex-col border-l border-white/10 bg-slate-950/95"
        style={{ width: railWidth }}
      >
        <ClipsFeed inline shareNonce={shareNonce} onShowAll={openClipsGrid} />
      </aside>
    )}
    </div>

    {/* Map/Clips tabs only exist in the stacked layout; the horizontal one shows
        both panes at once. */}
    {!horizontal && (
      <div className="fixed right-3 top-[140px] z-[1100] flex rounded-full bg-slate-900/90 p-1 shadow-lg ring-1 ring-white/10 backdrop-blur">
        <button
          onClick={() => setMobileTab('map')}
          className={`rounded-full px-4 py-2 text-sm font-bold transition ${
            mobileTab === 'map'
              ? 'bg-slate-100 text-slate-950 shadow'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          🗺 Map
        </button>
        <button
          onClick={() => setMobileTab('clips')}
          className={`rounded-full px-4 py-2 text-sm font-bold transition ${
            mobileTab === 'clips'
              ? 'bg-slate-100 text-slate-950 shadow'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          🎬 Clips
        </button>
      </div>
    )}

    {!horizontal && mobileTab === 'clips' && (
      <ClipsFeed
        shareNonce={shareNonce}
        onShowAll={openClipsGrid}
        onClose={() => setMobileTab('map')}
      />
    )}

    {/* All-clips grid, opened from the side panel. Covers the whole app — inside
        the rotated stage that means the stage, since a transform contains fixed
        descendants. */}
    {clipsGrid && (
      <ClipsFeed grid columns={clipsColumns} onClose={() => setClipsGrid(false)} />
    )}

    {/* Photos and videos players have attached to the selected pin. */}
    {mediaMarker && (
      <PinMedia
        marker={mediaMarker.marker}
        initialFilter={mediaMarker.filter}
        columns={view.w >= 700 ? 2 : 1}
        onCountChange={adjustMediaCount}
        onClose={() => setMediaMarker(null)}
      />
    )}
  </div>
  )

  // Creator rewards, over everything, on every landing.
  //
  // Deliberately a sibling of the stage rather than a child of `app`: on an
  // upright phone the stage turns the whole landscape app a quarter turn, and a
  // dialog the reader has to tilt their head to read is worse than no dialog.
  // Outside the transform it measures the real device viewport, so it stands
  // upright in portrait while the turned map shows through behind it.
  const rewardsPopup = showRewards ? (
    <ClipsRewardPopup onClose={() => setShowRewards(false)} onShare={startEarning} />
  ) : null

  // Upright phone: hand the landscape app to the rotated stage. Everything inside
  // measured the stage, so it is already laid out for the wide box.
  return stage.rotated ? (
    <>
      <div className="rotated-stage" style={stage.style}>
        {app}
      </div>
      {rewardsPopup}
    </>
  ) : (
    <>
      {app}
      {rewardsPopup}
    </>
  )
}
