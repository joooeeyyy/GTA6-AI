import { useEffect, useMemo, useRef, useState } from 'react'
import { TransformWrapper, TransformComponent } from 'react-zoom-pan-pinch'
import { useAuth } from '../contexts/AuthContext.jsx'
import { isAdmin } from '../config/admin.js'
import {
  loadMapData,
  saveMapData,
  loadMissions,
  saveMissions,
} from '../api/gta6.js'
import { fetchClips, deleteClip, backfillClipThumbnails } from '../api/clips.js'
import { fetchVisitStats } from '../api/visits.js'
import { getAdminToken, setAdminToken } from '../lib/adminToken.js'
import { API } from '../config/api.js'
import AuthBar from '../components/AuthBar.jsx'
import bundledMissions from '../data/missions.json'

const clone = (o) => JSON.parse(JSON.stringify(o))

// Empty scaffold used only until the real map loads from the Firestore gta6/map
// node. The map data is NOT bundled — Firestore is the single source of truth.
// The map document is kept in localStorage (a few MB per origin), so embedded
// images are capped. Larger images belong in public/ and are referenced by path.
const MAX_MARKER_IMAGE_BYTES = 512 * 1024
const MAX_MAP_IMAGE_BYTES = 2 * 1024 * 1024

function fileToDataUrl(file, limit) {
  if (file.size > limit) {
    return Promise.reject(new Error(`file is over ${Math.round(limit / 1024)} KB; put it in public/ and paste its path`))
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error || new Error('could not read file'))
    reader.readAsDataURL(file)
  })
}

const EMPTY_MAP = { mapImage: '', mapWidth: 8837, mapHeight: 12432, tiles: null, layers: [] }

const PALETTE = ['#22d3ee', '#f59e0b', '#a78bfa', '#34d399', '#f472b6', '#60a5fa', '#f87171']

// Default category layers the dashboard can seed with one click.
const PRESET_LAYERS = [
  { id: 'weapons', label: 'Weapons', color: '#f87171' },
  { id: 'cars', label: 'Cars', color: '#60a5fa' },
  { id: 'missions', label: 'Missions', color: '#34d399' },
  { id: 'collectibles', label: 'Collectibles', color: '#22d3ee' },
  { id: 'businesses', label: 'Businesses', color: '#a78bfa' },
]

let idSeq = 0
const newId = (prefix) => `${prefix}-${Date.now().toString(36)}-${idSeq++}`

// TEMP: set back to true to require an admin sign-in before showing the dashboard.
const REQUIRE_ADMIN = false

export default function AdminDashboard() {
  const { user, loading } = useAuth()
  const admin = REQUIRE_ADMIN ? isAdmin(user) : true

  // Initialise from bundled data so the editor renders instantly; the server
  // copy (if any) overlays it once loaded. Never blocks the UI on the network.
  const [config, setConfig] = useState(() => clone(EMPTY_MAP))
  const [missionsDoc, setMissionsDoc] = useState(bundledMissions)
  const [missionsText, setMissionsText] = useState(() => JSON.stringify(bundledMissions, null, 2))
  const [selectedLayerId, setSelectedLayerId] = useState(null)
  const [placingItemId, setPlacingItemId] = useState(null)
  const [uploadingItemId, setUploadingItemId] = useState(null)
  const [uploadingMap, setUploadingMap] = useState(false)
  const [status, setStatus] = useState('')

  // AI generation panel
  const [aiCategory, setAiCategory] = useState('weapons')
  const [aiPrompt, setAiPrompt] = useState('')
  const [aiBusy, setAiBusy] = useState(false)

  // Refresh from the gta6 node if it's reachable. The editor renders instantly
  // from the empty scaffold, so a slow/failed backend never blocks it — each
  // load is independent and tolerant of errors.
  useEffect(() => {
    if (!admin) return
    let cancelled = false
    loadMapData()
      .then((map) => {
        if (cancelled || !map || !Array.isArray(map.layers)) return
        const cloned = clone(map) // don't mutate the service cache while editing
        setConfig(cloned)
        setSelectedLayerId((prev) =>
          cloned.layers.some((l) => l.id === prev) ? prev : cloned.layers[0]?.id || null,
        )
      })
      .catch(() => {})
    loadMissions()
      .then((missions) => {
        if (cancelled || !missions) return
        setMissionsDoc(missions)
        setMissionsText(JSON.stringify(missions, null, 2))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [admin])

  // Place the currently-selected item at the given map-pixel coordinates.
  const placeItemAt = (x, y) => {
    if (!placingItemId) return
    setConfig((prev) => moveItem(prev, placingItemId, x, y))
    setPlacingItemId(null)
    setStatus('Pin placed. Remember to Save map.')
  }

  // Live-update an item's position while it's being dragged on the map.
  const moveItemTo = (id, x, y) => {
    setConfig((prev) => moveItem(prev, id, x, y))
    setStatus('Marker moved. Remember to Save map.')
  }

  if (REQUIRE_ADMIN && loading) {
    return <Centered>Checking sign-in…</Centered>
  }
  if (REQUIRE_ADMIN && (!user || !admin)) {
    return (
      <Centered>
        <div className="w-80 rounded-2xl bg-slate-900 p-5 text-center ring-1 ring-white/10">
          <h1 className="text-lg font-black">Admin access required</h1>
          <p className="mt-1 text-xs text-slate-400">
            {user
              ? 'Your account is not an administrator for the gta6 node.'
              : 'Sign in with an administrator account to edit the map.'}
          </p>
          <AuthBar />
          <a href="/" className="mt-3 block text-xs text-cyan-400 hover:underline">
            ← Back to the map
          </a>
        </div>
      </Centered>
    )
  }
  const selectedLayer = config.layers.find((l) => l.id === selectedLayerId) || null

  // ---- Layer ops ----
  const addPresetLayer = (preset) => {
    if (config.layers.some((l) => l.id === preset.id)) {
      setSelectedLayerId(preset.id)
      return
    }
    setConfig((prev) => ({
      ...prev,
      layers: [...prev.layers, { ...preset, items: [] }],
    }))
    setSelectedLayerId(preset.id)
  }

  const addCustomLayer = () => {
    const id = newId('layer')
    const color = PALETTE[config.layers.length % PALETTE.length]
    setConfig((prev) => ({
      ...prev,
      layers: [...prev.layers, { id, label: 'New layer', color, items: [] }],
    }))
    setSelectedLayerId(id)
  }

  const updateLayer = (layerId, patch) =>
    setConfig((prev) => ({
      ...prev,
      layers: prev.layers.map((l) => (l.id === layerId ? { ...l, ...patch } : l)),
    }))

  const deleteLayer = (layerId) => {
    if (!confirm('Delete this layer and all its items?')) return
    setConfig((prev) => {
      const layers = prev.layers.filter((l) => l.id !== layerId)
      return { ...prev, layers }
    })
    setSelectedLayerId((prev) => (prev === layerId ? config.layers[0]?.id || null : prev))
  }

  // ---- Item ops ----
  const addItem = (layerId) => {
    const item = {
      id: newId('itm'),
      name: 'New marker',
      note: '',
      imageUrl: '',
      x: Math.round(config.mapWidth / 2),
      y: Math.round(config.mapHeight / 2),
    }
    setConfig((prev) => ({
      ...prev,
      layers: prev.layers.map((l) =>
        l.id === layerId ? { ...l, items: [...l.items, item] } : l,
      ),
    }))
    setPlacingItemId(item.id)
    setStatus('Click the map to place the new marker.')
  }

  const updateItem = (layerId, itemId, patch) =>
    setConfig((prev) => ({
      ...prev,
      layers: prev.layers.map((l) =>
        l.id === layerId
          ? { ...l, items: l.items.map((i) => (i.id === itemId ? { ...i, ...patch } : i)) }
          : l,
      ),
    }))

  const deleteItem = (layerId, itemId) =>
    setConfig((prev) => ({
      ...prev,
      layers: prev.layers.map((l) =>
        l.id === layerId ? { ...l, items: l.items.filter((i) => i.id !== itemId) } : l,
      ),
    }))

  // Embed a marker image in the map document as a data URL (offline: there is
  // no storage service). Admins can also paste a path to a file in public/.
  const handleImageUpload = async (layerId, itemId, file) => {
    if (!file) return
    setUploadingItemId(itemId)
    setStatus('Uploading image…')
    try {
      const url = await fileToDataUrl(file, MAX_MARKER_IMAGE_BYTES)
      updateItem(layerId, itemId, { imageUrl: url })
      setStatus('Image uploaded. Remember to Save map.')
    } catch (err) {
      setStatus(`Image upload failed (${err.code || err.message}). You can paste an image URL instead.`)
    } finally {
      setUploadingItemId(null)
    }
  }

  // Embed the MAIN map image in the map document as a data URL, and
  // auto-fill width/height from the image's natural pixel size — the marker
  // coordinate space is these dimensions. Admins can still paste a URL instead.
  const handleMapImageUpload = async (file) => {
    if (!file) return
    setUploadingMap(true)
    setStatus('Uploading map image…')
    try {
      // Read natural dimensions before upload so width/height match the image.
      const dims = await new Promise((resolve) => {
        const img = new Image()
        img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight })
        img.onerror = () => resolve(null)
        img.src = URL.createObjectURL(file)
      })
      const url = await fileToDataUrl(file, MAX_MAP_IMAGE_BYTES)
      setConfig((p) => ({
        ...p,
        mapImage: url,
        tiles: null, // a freshly uploaded single image supersedes any tile set
        ...(dims ? { mapWidth: dims.w, mapHeight: dims.h } : {}),
      }))
      setStatus(
        dims
          ? `Map image uploaded (${dims.w}×${dims.h}). Remember to Save map.`
          : 'Map image uploaded. Set width/height, then Save map.',
      )
    } catch (err) {
      setStatus(`Map upload failed (${err.code || err.message}). You can paste an image URL instead.`)
    } finally {
      setUploadingMap(false)
    }
  }

  // ---- AI generation ----
  const generate = async () => {
    if (!aiPrompt.trim() || aiBusy || !selectedLayer) return
    setAiBusy(true)
    setStatus('Generating with AI…')
    try {
      const res = await fetch(API.ai.generateLocations, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: aiCategory,
          prompt: aiPrompt,
          mapWidth: config.mapWidth,
          mapHeight: config.mapHeight,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
      const items = (data.items || []).map((i) => ({ ...i, id: newId('itm') }))
      if (!items.length) {
        setStatus('AI returned no items — try a more specific prompt.')
        return
      }
      setConfig((prev) => ({
        ...prev,
        layers: prev.layers.map((l) =>
          l.id === selectedLayerId ? { ...l, items: [...l.items, ...items] } : l,
        ),
      }))
      setStatus(`Added ${items.length} AI marker(s) to "${selectedLayer.label}". Review, reposition, then Save map.`)
      setAiPrompt('')
    } catch (err) {
      setStatus(`AI error: ${err.message}`)
    } finally {
      setAiBusy(false)
    }
  }

  // ---- Saving ----
  // A 401 means the backend has GTA6_ADMIN_TOKEN set and this device hasn't been
  // given it, so ask for it and retry — same flow as deleting clips and chat
  // messages. Without this the save just fails into the console.
  const saveWithToken = async (write, prompt) => {
    let result = await write()
    if (result.unauthorized) {
      const entered = window.prompt(prompt)
      if (entered && entered.trim()) {
        setAdminToken(entered)
        result = await write(entered.trim())
      }
    }
    return result
  }

  const saveMap = async () => {
    setStatus('Saving map…')
    const result = await saveWithToken(
      (token) => saveMapData(config, token),
      'This backend requires an admin token to save.\nPaste GTA6_ADMIN_TOKEN:',
    )
    setStatus(
      result.ok
        ? 'Map saved to the gta6 node. ✓'
        : result.unauthorized
          ? 'Admin token missing or rejected — map not saved.'
          : `Map save failed (${result.error}) — the backend gta6 endpoint may not be live yet.`,
    )
  }

  const saveMissionsDoc = async () => {
    let parsed
    try {
      parsed = JSON.parse(missionsText)
    } catch (err) {
      setStatus(`Missions JSON is invalid: ${err.message}`)
      return
    }
    if (!Array.isArray(parsed?.missions)) {
      setStatus('Missions JSON must have a top-level "missions" array.')
      return
    }
    setStatus('Saving missions…')
    const result = await saveWithToken(
      (token) => saveMissions(parsed, token),
      'This backend requires an admin token to save.\nPaste GTA6_ADMIN_TOKEN:',
    )
    setMissionsDoc(parsed)
    setStatus(
      result.ok
        ? 'Missions saved to the gta6 node. ✓'
        : result.unauthorized
          ? 'Admin token missing or rejected — missions not saved.'
          : `Missions save failed (${result.error}) — the backend gta6 endpoint may not be live yet.`,
    )
  }

  return (
    <div className="flex h-full w-full flex-col-reverse overflow-hidden bg-slate-950 text-slate-100 md:flex-row">
      {/* Editor panel */}
      <div className="flex w-full flex-1 min-h-0 flex-col overflow-y-auto border-r border-white/10 md:w-[420px] md:flex-none">
        <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-white/10 bg-slate-950/95 px-4 py-3 backdrop-blur">
          <div>
            <h1 className="text-base font-black">gta6 Admin</h1>
            <p className="text-[10px] text-slate-400">Map areas · AI markers · missions</p>
          </div>
          <a href="/" className="text-xs font-bold text-cyan-400 hover:underline">
            View map →
          </a>
        </header>

        <div className="space-y-4 p-4">
          {status && (
            <div className="rounded-lg bg-slate-800/80 px-3 py-2 text-xs text-cyan-200">{status}</div>
          )}

          {/* Map dimensions */}
          <Section title="Map image">
            <label className="block text-[11px] text-slate-400">Image URL / path</label>
            <div className="flex gap-2">
              <input
                value={config.mapImage}
                onChange={(e) => setConfig((p) => ({ ...p, mapImage: e.target.value }))}
                className={`${inputCls} flex-1`}
              />
              <label
                className="inline-flex cursor-pointer items-center rounded-lg bg-slate-700 px-3 text-sm font-semibold hover:bg-slate-600"
                title="Upload a map image — auto-fills width & height"
              >
                {uploadingMap ? '…' : '📤 Upload'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={uploadingMap}
                  onChange={(e) => handleMapImageUpload(e.target.files?.[0])}
                />
              </label>
            </div>
            <div className="mt-2 flex gap-2">
              <NumberField
                label="Width"
                value={config.mapWidth}
                onChange={(v) => setConfig((p) => ({ ...p, mapWidth: v }))}
              />
              <NumberField
                label="Height"
                value={config.mapHeight}
                onChange={(v) => setConfig((p) => ({ ...p, mapHeight: v }))}
              />
            </div>
          </Section>

          {/* Layers */}
          <Section title="Layers">
            <div className="flex flex-wrap gap-1.5">
              {config.layers.map((l) => (
                <button
                  key={l.id}
                  onClick={() => setSelectedLayerId(l.id)}
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${
                    l.id === selectedLayerId
                      ? 'bg-slate-700 ring-cyan-400'
                      : 'bg-slate-800/60 ring-white/10'
                  }`}
                  style={{ color: l.color }}
                >
                  {l.label} ({l.items.length})
                </button>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PRESET_LAYERS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => addPresetLayer(p)}
                  disabled={config.layers.some((l) => l.id === p.id)}
                  className="rounded border border-white/10 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-30"
                >
                  + {p.label}
                </button>
              ))}
              <button
                onClick={addCustomLayer}
                className="rounded border border-white/10 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
              >
                + Custom
              </button>
            </div>
          </Section>

          {/* Selected layer editor */}
          {selectedLayer && (
            <Section title={`Edit "${selectedLayer.label}"`}>
              <div className="flex items-center gap-2">
                <input
                  value={selectedLayer.label}
                  onChange={(e) => updateLayer(selectedLayer.id, { label: e.target.value })}
                  className={inputCls}
                />
                <input
                  type="color"
                  value={selectedLayer.color}
                  onChange={(e) => updateLayer(selectedLayer.id, { color: e.target.value })}
                  className="h-9 w-9 shrink-0 cursor-pointer rounded border border-white/10 bg-transparent"
                />
                <button
                  onClick={() => deleteLayer(selectedLayer.id)}
                  className="shrink-0 rounded border border-rose-500/40 px-2 py-1.5 text-xs text-rose-300 hover:bg-rose-500/10"
                >
                  Delete
                </button>
              </div>

              {/* AI generation */}
              <div className="mt-3 rounded-lg border border-fuchsia-500/30 bg-fuchsia-500/5 p-2.5">
                <p className="text-[11px] font-bold text-fuchsia-300">✨ Generate markers with AI</p>
                <div className="mt-1.5 flex gap-2">
                  <select
                    value={aiCategory}
                    onChange={(e) => setAiCategory(e.target.value)}
                    className="rounded border border-white/10 bg-slate-800 px-2 py-1.5 text-xs"
                  >
                    {['weapons', 'cars', 'missions', 'collectibles', 'businesses'].map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <textarea
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder='e.g. "5 weapon stashes hidden around the downtown marina"'
                  rows={2}
                  className={`${inputCls} mt-1.5 resize-none`}
                />
                <button
                  onClick={generate}
                  disabled={aiBusy || !aiPrompt.trim()}
                  className="mt-1.5 w-full rounded bg-gradient-to-r from-fuchsia-500 to-cyan-500 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40"
                >
                  {aiBusy ? 'Generating…' : `Generate into "${selectedLayer.label}"`}
                </button>
                <p className="mt-1 text-[10px] text-slate-500">
                  AI places approximate pins — click 📍 then the map to fine-tune any marker.
                </p>
              </div>

              {/* Items */}
              <div className="mt-3 space-y-2">
                {selectedLayer.items.map((item) => (
                  <div key={item.id} className="rounded-lg bg-slate-800/60 p-2">
                    <div className="flex gap-1.5">
                      <input
                        value={item.name}
                        onChange={(e) => updateItem(selectedLayer.id, item.id, { name: e.target.value })}
                        className={`${inputCls} text-xs`}
                      />
                      <button
                        onClick={() => setPlacingItemId(placingItemId === item.id ? null : item.id)}
                        title="Place on map"
                        className={`shrink-0 rounded px-2 text-xs ${
                          placingItemId === item.id
                            ? 'bg-cyan-500 text-white'
                            : 'border border-white/10 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        📍
                      </button>
                      <button
                        onClick={() => deleteItem(selectedLayer.id, item.id)}
                        className="shrink-0 rounded border border-rose-500/30 px-2 text-xs text-rose-300 hover:bg-rose-500/10"
                      >
                        ✕
                      </button>
                    </div>
                    <input
                      value={item.note}
                      onChange={(e) => updateItem(selectedLayer.id, item.id, { note: e.target.value })}
                      placeholder="Note / hint"
                      className={`${inputCls} mt-1 text-[11px]`}
                    />

                    {/* Picture: paste a URL or upload a file (stored locally) */}
                    <div className="mt-1 flex gap-1.5">
                      <input
                        value={item.imageUrl || ''}
                        onChange={(e) => updateItem(selectedLayer.id, item.id, { imageUrl: e.target.value })}
                        placeholder="Image URL (or upload →)"
                        className={`${inputCls} text-[11px]`}
                      />
                      <label
                        title="Upload image"
                        className="flex shrink-0 cursor-pointer items-center rounded border border-white/10 px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                      >
                        {uploadingItemId === item.id ? '…' : '📤'}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            handleImageUpload(selectedLayer.id, item.id, e.target.files?.[0])
                            e.target.value = ''
                          }}
                        />
                      </label>
                      {item.imageUrl && (
                        <button
                          onClick={() => updateItem(selectedLayer.id, item.id, { imageUrl: '' })}
                          title="Remove image"
                          className="shrink-0 rounded border border-rose-500/30 px-2 text-xs text-rose-300 hover:bg-rose-500/10"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                    {item.imageUrl && (
                      <img
                        src={item.imageUrl}
                        alt=""
                        className="mt-1 h-16 w-full rounded object-cover ring-1 ring-white/10"
                      />
                    )}

                    <p className="mt-1 text-[10px] text-slate-500">
                      x {item.x}, y {item.y}
                    </p>
                  </div>
                ))}
                <button
                  onClick={() => addItem(selectedLayer.id)}
                  className="w-full rounded border border-dashed border-white/15 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                >
                  + Add marker
                </button>
              </div>
            </Section>
          )}

          <button
            onClick={saveMap}
            className="w-full rounded-lg bg-cyan-500 px-3 py-2.5 text-sm font-bold text-slate-950 hover:bg-cyan-400"
          >
            Save map to gta6 node
          </button>

          {/* Missions KB */}
          <Section title="Mission knowledge base (AI training)">
            <p className="text-[11px] text-slate-400">
              The assistant uses these missions to advise stuck players. Edit the JSON, then save.
              See AI_TRAINING.md for the schema and how the assistant is steered.
            </p>
            <textarea
              value={missionsText}
              onChange={(e) => setMissionsText(e.target.value)}
              rows={12}
              spellCheck={false}
              className={`${inputCls} mt-2 font-mono text-[11px] leading-relaxed`}
            />
            <button
              onClick={saveMissionsDoc}
              className="mt-2 w-full rounded-lg bg-emerald-500 px-3 py-2 text-sm font-bold text-slate-950 hover:bg-emerald-400"
            >
              Save missions to gta6 node
            </button>
          </Section>

          {/* Site traffic */}
          <TrafficPanel />

          {/* Community clips moderation */}
          <ClipsPanel onStatus={setStatus} />
        </div>
      </div>

      {/* Map */}
      <div className="relative flex-1 min-h-0">
        <MapCanvas
          config={config}
          placingItemId={placingItemId}
          onPlace={placeItemAt}
          onMoveItem={moveItemTo}
        />
        {placingItemId && (
          <div className="pointer-events-none absolute left-1/2 top-3 z-[1000] -translate-x-1/2 rounded-full bg-cyan-500 px-4 py-1.5 text-xs font-bold text-slate-950 shadow-lg">
            Click the map to place this marker
          </div>
        )}
      </div>
    </div>
  )
}

// Interactive map for the editor. Uses the SAME renderer as the public map
// (react-zoom-pan-pinch + percentage-positioned dots) so the two stay in sync.
// Click-to-place and drag-to-reposition are both direct calculations from the
// pointer position within the rendered image box — no projection math, and
// correct at any zoom/pan because getBoundingClientRect reflects the transform.
function MapCanvas({ config, placingItemId, onPlace, onMoveItem }) {
  const { mapImage, mapWidth, mapHeight, layers } = config
  const wrapRef = useRef(null)
  const mapBoxRef = useRef(null) // the disp-sized image box; drags map into it
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [scale, setScale] = useState(1)
  const [dragId, setDragId] = useState(null)

  // Track the panel's pixel size so we can fit the map to its aspect ratio.
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect
      setBox({ w: r.width, h: r.height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // While a marker is being dragged, follow the pointer globally (so the drag
  // continues even if the cursor leaves the dot) and commit the new position.
  useEffect(() => {
    if (!dragId) return
    const toCoords = (clientX, clientY) => {
      const rect = mapBoxRef.current?.getBoundingClientRect()
      if (!rect || !rect.width || !rect.height) return null
      const fx = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
      const fy = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height))
      return { x: Math.round(fx * mapWidth), y: Math.round(fy * mapHeight) }
    }
    const onMove = (ev) => {
      const c = toCoords(ev.clientX, ev.clientY)
      if (c) onMoveItem(dragId, c.x, c.y)
    }
    const onUp = () => setDragId(null)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [dragId, mapWidth, mapHeight, onMoveItem])

  // Contain-fit the map's real aspect ratio inside the panel.
  const disp = useMemo(() => {
    if (!box.w || !box.h || !mapWidth || !mapHeight) return { w: 0, h: 0 }
    const mapAr = mapWidth / mapHeight
    const boxAr = box.w / box.h
    return boxAr > mapAr ? { w: box.h * mapAr, h: box.h } : { w: box.w, h: box.w / mapAr }
  }, [box, mapWidth, mapHeight])

  const handleClick = (e) => {
    if (!placingItemId) return
    const rect = e.currentTarget.getBoundingClientRect()
    const fx = (e.clientX - rect.left) / rect.width
    const fy = (e.clientY - rect.top) / rect.height
    if (fx < 0 || fx > 1 || fy < 0 || fy > 1) return
    onPlace(Math.round(fx * mapWidth), Math.round(fy * mapHeight))
  }

  // Start dragging an existing marker. stopPropagation on the down events keeps
  // react-zoom-pan-pinch from panning the map at the same time.
  const startDrag = (id) => (e) => {
    if (placingItemId) return // placement mode: let the click fall through to place
    e.stopPropagation()
    setDragId(id)
  }
  const blockPan = (e) => {
    if (!placingItemId) e.stopPropagation()
  }

  return (
    <div ref={wrapRef} className="absolute inset-0">
      {mapImage && disp.w ? (
        <TransformWrapper
          minScale={1}
          maxScale={30}
          centerOnInit
          limitToBounds
          centerZoomedOut
          wheel={{ step: 0.15 }}
          doubleClick={{ mode: 'zoomIn', step: 0.7 }}
          pinch={{ step: 5 }}
          // Suspend map panning while a marker is being dragged (belt-and-braces
          // alongside stopPropagation, and the path that covers touch input).
          panning={{ disabled: !!dragId }}
          onTransformed={(ref) => setScale(ref.state.scale)}
        >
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
            <div
              ref={mapBoxRef}
              onClick={handleClick}
              style={{
                position: 'relative',
                width: `${disp.w}px`,
                height: `${disp.h}px`,
                cursor: placingItemId ? 'crosshair' : 'grab',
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
                  const placing = item.id === placingItemId
                  const dragging = item.id === dragId
                  return (
                    <span
                      key={item.id}
                      title={`${item.name} (${layer.label}) — drag to move`}
                      onPointerDown={startDrag(item.id)}
                      onMouseDown={blockPan}
                      onTouchStart={blockPan}
                      style={{
                        position: 'absolute',
                        left: `${(item.x / mapWidth) * 100}%`,
                        top: `${(item.y / mapHeight) * 100}%`,
                        transform: `translate(-50%, -50%) scale(${1 / scale})`,
                        transformOrigin: 'center',
                        width: 16,
                        height: 16,
                        borderRadius: '50%',
                        background: layer.color || '#22d3ee',
                        border: '2px solid rgba(255,255,255,0.9)',
                        opacity: placing ? 0.4 : 1,
                        boxShadow: dragging
                          ? '0 0 0 4px rgba(255,255,255,0.35)'
                          : '0 1px 4px rgba(0,0,0,0.6)',
                        // Draggable when idle; ignore pointer during placement so
                        // clicks always fall through to place the new marker.
                        pointerEvents: placingItemId ? 'none' : 'auto',
                        cursor: 'grab',
                        touchAction: 'none',
                      }}
                    />
                  )
                })
              )}
            </div>
          </TransformComponent>
        </TransformWrapper>
      ) : (
        <div className="flex h-full w-full items-center justify-center px-6 text-center text-sm text-slate-500">
          {mapImage ? 'Sizing map…' : 'No map image yet — upload one in "Map image" above.'}
        </div>
      )}
    </div>
  )
}

// Move an item to new coords across whatever layer holds it.
function moveItem(config, itemId, x, y) {
  return {
    ...config,
    layers: config.layers.map((l) => ({
      ...l,
      items: l.items.map((i) => (i.id === itemId ? { ...i, x, y } : i)),
    })),
  }
}

const inputCls =
  'w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-sm placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none'

// ---------------------------------------------------------------------------
// Site traffic. Two headline numbers plus daily visits.
//
// One series, not two: uniques are a subset of visits, so stacking them would
// double-count and a second axis is never the answer. Uniques live in the tile
// and the hover readout instead. Bar fill is cyan-600 (#0891b2) — the step that
// clears the dark-surface lightness band and 3:1 contrast against slate-900;
// cyan-400 is too light for a fill and fails both.
// ---------------------------------------------------------------------------
const RANGES = [7, 30, 90]

function TrafficPanel() {
  const [days, setDays] = useState(30)
  const [stats, setStats] = useState(null)
  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [hovered, setHovered] = useState(null)

  const load = async (range = days, token = getAdminToken()) => {
    setLoading(true)
    const data = await fetchVisitStats({ days: range, token })
    setStats(data)
    setDenied(data === null)
    setLoading(false)
  }

  useEffect(() => {
    load(days)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days])

  const promptForToken = async () => {
    const entered = window.prompt('Paste GTA6_ADMIN_TOKEN to read visitor stats:')
    if (entered && entered.trim()) {
      setAdminToken(entered)
      await load(days, entered.trim())
    }
  }

  const rows = stats?.rows || []
  const peak = rows.reduce((max, r) => Math.max(max, r.pageviews || 0), 0)
  const active = hovered !== null ? rows[hovered] : null
  const hasTraffic = peak > 0

  return (
    <Section title="Site traffic">
      {/* Range filter — one row above the chart. */}
      <div className="flex items-center gap-1.5">
        {RANGES.map((r) => (
          <button
            key={r}
            onClick={() => setDays(r)}
            className={`rounded-full px-2.5 py-1 text-[11px] font-bold ring-1 transition ${
              r === days
                ? 'bg-slate-700 text-slate-100 ring-cyan-400'
                : 'bg-slate-800/60 text-slate-400 ring-white/10 hover:text-slate-200'
            }`}
          >
            {r}d
          </button>
        ))}
        <button
          onClick={() => load()}
          className="ml-auto text-[11px] font-bold text-cyan-400 hover:underline"
        >
          Refresh
        </button>
      </div>

      {denied ? (
        <div className="mt-3 rounded-lg bg-slate-800/70 px-3 py-2.5">
          <p className="text-[11px] text-slate-300">
            Visitor stats need the admin token (or the backend isn&apos;t reachable).
          </p>
          <button
            onClick={promptForToken}
            className="mt-2 rounded-lg bg-cyan-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-cyan-500"
          >
            Enter admin token
          </button>
        </div>
      ) : (
        <>
          {/* Headline numbers. Plain ink, never the series colour. */}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <StatTile label="Visits" value={stats?.totalPageviews} loading={loading} />
            <StatTile label="Unique visitors" value={stats?.totalUniques} loading={loading} />
          </div>

          {/* Daily bars. Hover reads out the exact day. */}
          <div className="mt-3 rounded-xl bg-slate-900 p-3">
            <div className="flex items-baseline justify-between">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Visits per day
              </p>
              <p className="text-[10px] text-slate-400">
                {active
                  ? `${active.date} · ${active.pageviews} visits · ${active.uniques} unique`
                  : `peak ${peak}`}
              </p>
            </div>

            {hasTraffic ? (
              <div
                className="mt-2 flex h-24 items-end gap-[2px]"
                onMouseLeave={() => setHovered(null)}
              >
                {rows.map((row, i) => {
                  const pct = peak ? Math.round((row.pageviews / peak) * 100) : 0
                  return (
                    <button
                      key={row.date}
                      onMouseEnter={() => setHovered(i)}
                      onFocus={() => setHovered(i)}
                      title={`${row.date}: ${row.pageviews} visits, ${row.uniques} unique`}
                      aria-label={`${row.date}: ${row.pageviews} visits, ${row.uniques} unique visitors`}
                      className="group flex h-full flex-1 items-end"
                    >
                      <span
                        style={{ height: `${pct}%` }}
                        className={`w-full rounded-t-[4px] transition-colors ${
                          hovered === i ? 'bg-cyan-400' : 'bg-cyan-600'
                        }`}
                      />
                    </button>
                  )
                })}
              </div>
            ) : (
              <p className="mt-3 text-[11px] text-slate-500">
                {loading ? 'Loading…' : 'No visits recorded in this window yet.'}
              </p>
            )}

            {/* Recessive axis: only the endpoints get labels. */}
            {rows.length > 1 && (
              <div className="mt-1.5 flex justify-between border-t border-white/10 pt-1 text-[9px] text-slate-500">
                <span>{rows[0].date.slice(5)}</span>
                <span>{rows[rows.length - 1].date.slice(5)}</span>
              </div>
            )}
          </div>

          {/* Which pages the visits landed on. */}
          {stats && Object.keys(stats.pageTotals || {}).length > 0 && (
            <div className="mt-2 space-y-1">
              {Object.entries(stats.pageTotals)
                .sort((a, b) => b[1] - a[1])
                .map(([page, count]) => (
                  <div key={page} className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">{page}</span>
                    <span className="font-bold text-slate-200">{count}</span>
                  </div>
                ))}
            </div>
          )}
        </>
      )}
    </Section>
  )
}

function StatTile({ label, value, loading }) {
  return (
    <div className="rounded-xl bg-slate-900 px-3 py-2.5">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{label}</p>
      <p className="mt-0.5 text-xl font-black tabular-nums text-slate-100">
        {loading && value == null ? '—' : (value ?? 0).toLocaleString()}
      </p>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Community clips moderation — list what's in the feed and remove clips.
// ---------------------------------------------------------------------------
function ClipsPanel({ onStatus }) {
  const [clips, setClips] = useState([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState(null)
  const [confirmId, setConfirmId] = useState(null)
  const [thumbBusy, setThumbBusy] = useState(false)

  // Clips whose share card is still the site's generic advert. Only our own
  // uploads count: a clip that links to YouTube or Twitch has a thumbnail on
  // that page, which api/play-meta.js reads at share time.
  const missingThumbnails = clips.filter(
    (clip) => !clip.thumbnailUrl && /\.(mp4|webm|mov|m4v)(\?|$)/i.test(clip.videoUrl || ''),
  ).length

  const load = async () => {
    setLoading(true)
    const { videos } = await fetchClips({ limit: 50 })
    setClips(videos)
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, [])

  const remove = async (clip) => {
    const id = clip.videoId
    setBusyId(id)
    let result = await deleteClip(id, getAdminToken())
    if (result.unauthorized) {
      const entered = window.prompt('Paste GTA6_ADMIN_TOKEN to delete clips:')
      if (entered && entered.trim()) {
        setAdminToken(entered)
        result = await deleteClip(id, entered.trim())
      }
    }
    setBusyId(null)
    setConfirmId(null)

    if (result.ok || result.notFound) {
      setClips((prev) => prev.filter((c) => c.videoId !== id))
      onStatus?.('Clip deleted. The video file stays in R2 — this unlists it. ✓')
    } else {
      onStatus?.(
        result.unauthorized
          ? 'Admin token rejected — clip not deleted.'
          : `Delete failed: ${result.error}`,
      )
    }
  }

  // Ask the backend to take a frame from every upload that has no thumbnail.
  // This has to run server-side: our storage serves clips without CORS
  // headers, so the browser cannot read a frame back out of one.
  const fillThumbnails = async () => {
    setThumbBusy(true)
    let result = await backfillClipThumbnails(getAdminToken())
    if (result.unauthorized) {
      const entered = window.prompt('Paste GTA6_ADMIN_TOKEN to generate thumbnails:')
      if (entered && entered.trim()) {
        setAdminToken(entered)
        result = await backfillClipThumbnails(entered.trim())
      }
    }
    setThumbBusy(false)

    if (!result.ok) {
      onStatus?.(
        result.unauthorized
          ? 'Admin token rejected — no thumbnails generated.'
          : `Thumbnail run failed: ${result.error}`,
      )
      return
    }
    onStatus?.(
      result.filled
        ? `Generated ${result.filled} thumbnail${result.filled === 1 ? '' : 's'}.` +
            (result.failed ? ` ${result.failed} could not be read.` : '') +
            ' Share cards refresh within 5 minutes. ✓'
        : 'Nothing to do — every clip we host already has a thumbnail. ✓',
    )
    load()
  }

  return (
    <Section title={`Community clips (${clips.length})`}>
      <div className="flex items-center justify-between">
        <p className="text-[11px] text-slate-400">
          Deleting removes the clip and its comments from the feed.
        </p>
        <button onClick={load} className="text-[11px] font-bold text-cyan-400 hover:underline">
          Refresh
        </button>
      </div>

      {/* Only offered when there is something to fix, so the dashboard does
          not carry a button that does nothing most of the time. */}
      {missingThumbnails > 0 && (
        <div className="mt-2 flex items-center justify-between gap-3 rounded-lg bg-amber-500/10 px-2.5 py-2">
          <p className="text-[11px] text-amber-200">
            {missingThumbnails} uploaded clip{missingThumbnails === 1 ? '' : 's'} have no thumbnail,
            so sharing {missingThumbnails === 1 ? 'it' : 'them'} shows the site advert instead of the
            clip.
          </p>
          <button
            onClick={fillThumbnails}
            disabled={thumbBusy}
            className="shrink-0 rounded-lg bg-amber-400 px-2.5 py-1.5 text-[11px] font-bold text-slate-900 disabled:opacity-50"
          >
            {thumbBusy ? 'Generating…' : 'Generate thumbnails'}
          </button>
        </div>
      )}

      {loading && <p className="mt-2 text-[11px] text-slate-500">Loading clips…</p>}
      {!loading && clips.length === 0 && (
        <p className="mt-2 text-[11px] text-slate-500">No clips have been shared yet.</p>
      )}

      <div className="mt-2 space-y-1.5">
        {clips.map((clip) => (
          <div key={clip.videoId} className="rounded-lg bg-slate-800/70 px-2.5 py-2">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12px] font-bold text-slate-100">
                  {clip.title || '(untitled clip)'}
                </p>
                <p className="truncate text-[10px] text-slate-400">
                  {clip.username || clip.userId || 'anonymous'} ·{' '}
                  {clip.createdAt ? new Date(clip.createdAt).toLocaleDateString() : 'unknown date'} ·{' '}
                  {clip.views || 0} views · {clip.likes || 0} likes
                </p>
                <a
                  href={clip.videoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block truncate text-[10px] text-cyan-400 hover:underline"
                >
                  {clip.videoUrl}
                </a>
              </div>

              {confirmId === clip.videoId ? (
                <div className="flex shrink-0 flex-col gap-1">
                  <button
                    onClick={() => remove(clip)}
                    disabled={busyId === clip.videoId}
                    className="rounded bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-rose-500 disabled:opacity-50"
                  >
                    {busyId === clip.videoId ? '…' : 'Delete'}
                  </button>
                  <button
                    onClick={() => setConfirmId(null)}
                    disabled={busyId === clip.videoId}
                    className="rounded bg-white/10 px-2 py-0.5 text-[10px] font-bold text-slate-300 hover:bg-white/15"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmId(clip.videoId)}
                  title="Delete this clip"
                  className="shrink-0 text-slate-500 hover:text-rose-400"
                >
                  🗑
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </Section>
  )
}

function Section({ title, children }) {
  return (
    <section>
      <h2 className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">{title}</h2>
      {children}
    </section>
  )
}

function NumberField({ label, value, onChange }) {
  return (
    <label className="flex-1">
      <span className="block text-[11px] text-slate-400">{label}</span>
      <input
        type="number"
        value={value}
        onChange={(e) => onChange(Math.max(1, Math.round(Number(e.target.value) || 0)))}
        className={inputCls}
      />
    </label>
  )
}

function Centered({ children }) {
  return (
    <div className="flex h-full w-full items-center justify-center bg-slate-950 text-sm text-slate-300">
      {children}
    </div>
  )
}
