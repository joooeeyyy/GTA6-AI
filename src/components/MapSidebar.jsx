import AuthBar from './AuthBar.jsx'
import { MISSION_SUBTYPES } from '../config/markers.js'

// Map controls: filters, the mission and weapon lists, and the layer browser.
//
// Two shells over identical content. `variant="drawer"` is the phone/narrow-window
// overlay that slides in from the ☰ button; `variant="panel"` is the desktop
// column that is always open, so the web layout has no hamburger at all.
export default function MapSidebar({
  variant = 'drawer',
  open = false,
  width = 300,
  onClose,
  layers,
  layerVisibilityOptions,
  visibleLayerIds,
  onToggleLayerVisibility,
  completedMarkers,
  onToggleCompletion,
  expandedLayers,
  onToggleLayer,
  onFocusItem,
  onAddMarker,
  onViewAllClips,
  saving,
}) {
  const isPanel = variant === 'panel'
  const singular = (label) => {
    const s = (label || 'marker').trim().toLowerCase()
    return s.endsWith('s') ? s.slice(0, -1) : s
  }

  const missionLayer = layers.find((l) => l.id === 'missions')
  const missions = missionLayer?.items || []
  const missionsDone = missions.filter((it) => completedMarkers.has(it.id)).length
  const weaponLayer = layers.find((l) => l.id === 'weapons')
  const weapons = (weaponLayer?.items || []).filter((it) => !completedMarkers.has(it.id))

  return (
    <aside
      style={isPanel ? { width } : undefined}
      className={
        isPanel
          ? 'flex flex-shrink-0 flex-col overflow-y-auto border-r border-white/10 bg-slate-900/95 p-4 text-slate-100'
          : `fixed left-0 top-0 z-[1001] flex h-full w-[300px] max-w-[85vw] transform flex-col overflow-y-auto bg-slate-900/95 p-4 text-slate-100 shadow-2xl ring-1 ring-white/10 backdrop-blur transition-transform duration-200 ${
              open ? 'translate-x-0' : '-translate-x-full'
            }`
      }
    >
      {/* The desktop layout carries the title in the top bar, so the panel opens
          straight into the controls. */}
      {!isPanel && (
        <>
          <div className="mb-2 flex items-center justify-between">
            <h1 className="text-base font-black leading-tight">
              GTA 6 Interactive Map
              <span className="ml-1 align-top text-[9px] font-semibold uppercase tracking-widest text-cyan-400">
                unofficial
              </span>
            </h1>
            <button
              onClick={onClose}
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

          {/* Add marker: pick a point on the map, then fill the dialog. */}
          <button
            onClick={onAddMarker}
            className="mb-3 w-full rounded-lg bg-gradient-to-r from-cyan-500 to-fuchsia-600 px-3 py-2 text-xs font-bold text-white shadow ring-1 ring-white/15 hover:brightness-110"
          >
            ➕ Add marker to map
          </button>
        </>
      )}

      {/* Opens every shared clip as a grid, over the map. */}
      {onViewAllClips && (
        <button
          onClick={onViewAllClips}
          className="mb-4 flex w-full items-center justify-between gap-2 rounded-xl border border-fuchsia-500/40 bg-fuchsia-500/10 px-3 py-2.5 text-left text-xs font-bold text-fuchsia-200 transition-colors hover:bg-fuchsia-500/20 hover:text-white"
        >
          <span className="flex items-center gap-2">
            <span className="text-base leading-none">🎬</span>
            <span>View all clips</span>
          </span>
          <span aria-hidden="true" className="text-sm">
            ▦
          </span>
        </button>
      )}

      <div className="mb-4 rounded-2xl border border-white/10 bg-slate-800/70 p-3 text-slate-100">
        <div className="mb-3 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-widest text-slate-400">
          <span className="inline-block rounded-full bg-slate-700 px-2 py-0.5 text-[10px] font-black text-white">
            Filter
          </span>
          Show on map
        </div>
        <div className="grid gap-2">
          {layerVisibilityOptions.map((opt) => {
            const isVisible = visibleLayerIds.has(opt.id)
            return (
              <button
                key={opt.id}
                onClick={() => onToggleLayerVisibility(opt.id)}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-sm transition-colors ${
                  isVisible
                    ? 'border-cyan-400 bg-cyan-500/10 text-slate-100 hover:bg-cyan-500/15'
                    : 'border-white/10 bg-slate-900 text-slate-400 hover:bg-white/5'
                }`}
              >
                <span className="flex items-center gap-2">
                  <span className="text-base">{opt.icon}</span>
                  <span>{opt.label}</span>
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    isVisible ? 'bg-cyan-400 text-slate-950' : 'bg-slate-700 text-slate-300'
                  }`}
                >
                  {isVisible ? 'On' : 'Off'}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Missions: dedicated list of every mission. Tapping the name flies the
          map to it; the checkbox toggles completion, which takes the marker off
          the map (completed ones stay listed here, dimmed, so the toggle works
          both ways). */}
      <div className="mb-3">
        <div className="mb-1 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
          <span>💀</span>
          <span>Missions</span>
          <span className="ml-auto rounded-full bg-slate-700 px-1.5 text-[10px] font-bold text-slate-300">
            {missionsDone}/{missions.length}
          </span>
        </div>
        {missions.length > 0 ? (
          <ul className="max-h-60 space-y-0.5 overflow-y-auto rounded-lg bg-slate-800/50 p-1 ring-1 ring-white/10">
            {missions.map((it) => {
              const done = completedMarkers.has(it.id)
              const icon = MISSION_SUBTYPES.find((s) => s.id === it.subtype)?.icon || '💀'
              return (
                <li key={it.id} className="flex items-center gap-1">
                  <button
                    onClick={() => onToggleCompletion(it.id)}
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border text-[10px] font-black transition-colors ${
                      done
                        ? 'border-emerald-500 bg-emerald-500 text-white'
                        : 'border-white/20 bg-slate-700/50 text-transparent hover:border-emerald-400'
                    }`}
                    title={done ? 'Mark as not completed' : 'Mark as completed'}
                    aria-label={done ? 'Mark as not completed' : 'Mark as completed'}
                  >
                    ✓
                  </button>
                  <button
                    onClick={() => onFocusItem(it, missionLayer)}
                    disabled={done}
                    className={`flex flex-1 items-center gap-2 truncate rounded px-2 py-1.5 text-left text-[11px] ${
                      done
                        ? 'text-slate-500 line-through'
                        : 'text-slate-200 hover:bg-white/10 hover:text-white'
                    }`}
                    title={it.name}
                  >
                    <span className="shrink-0">{icon}</span>
                    <span className="truncate">{it.name}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="rounded-lg bg-slate-800/50 px-2.5 py-2 text-[11px] text-slate-500 ring-1 ring-white/10">
            No missions added yet. Use “Add marker to map” and pick the Mission type.
          </p>
        )}
      </div>

      {/* Weapons: dedicated list of every weapon on the map. Tapping one flies
          the map to its position and selects it. */}
      <div className="mb-3">
        <div className="mb-1 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
          <span>🔫</span>
          <span>Weapons</span>
          <span className="ml-auto rounded-full bg-slate-700 px-1.5 text-[10px] font-bold text-slate-300">
            {weapons.length}
          </span>
        </div>
        {weapons.length > 0 ? (
          <ul className="max-h-60 space-y-0.5 overflow-y-auto rounded-lg bg-slate-800/50 p-1 ring-1 ring-white/10">
            {weapons.map((it) => (
              <li key={it.id}>
                <button
                  onClick={() => onFocusItem(it, weaponLayer)}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[11px] text-slate-200 hover:bg-white/10 hover:text-white"
                  title={it.name}
                >
                  <span className="shrink-0">🔫</span>
                  <span className="truncate">{it.name}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-lg bg-slate-800/50 px-2.5 py-2 text-[11px] text-slate-500 ring-1 ring-white/10">
            No weapons added yet. Use “Add marker to map” and pick the Weapon type.
          </p>
        )}
      </div>

      {/* Layers: expand to see item names + count. */}
      {layers.length > 0 && (
        <div className="mb-3">
          <div className="mb-1 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
            Layers
            {saving && <span className="normal-case text-cyan-400">saving…</span>}
          </div>
          <ul className="space-y-2">
            {layers.map((layer) => {
              const items = (layer.items || []).filter((it) => !completedMarkers.has(it.id))
              const expanded = expandedLayers.has(layer.id)
              return (
                <li key={layer.id} className="overflow-hidden rounded-lg bg-slate-800/50 ring-1 ring-white/10">
                  <button
                    onClick={() => onToggleLayer(layer.id)}
                    className="flex w-full items-center gap-2 px-2.5 py-2 text-xs hover:bg-white/5"
                  >
                    <span
                      className="inline-block h-3 w-3 shrink-0 rounded-full"
                      style={{ background: layer.color || '#22d3ee' }}
                    />
                    <span className="truncate font-semibold text-slate-100">{layer.label}</span>
                    <span className="ml-auto shrink-0 rounded-full bg-slate-700 px-1.5 text-[10px] font-bold text-slate-300">
                      {items.length}
                    </span>
                    <span className="shrink-0 text-slate-500">{expanded ? '▾' : '▸'}</span>
                  </button>

                  {expanded && (
                    <div className="px-2.5 pb-2.5">
                      {items.length > 0 ? (
                        <ul className="mb-2 max-h-52 space-y-0.5 overflow-y-auto">
                          {items.map((it) => (
                            <li key={it.id}>
                              <button
                                onClick={() => onFocusItem(it, layer)}
                                className="block w-full truncate rounded px-1.5 py-1 text-left text-[11px] text-slate-300 hover:bg-white/10 hover:text-white"
                                title={it.name}
                              >
                                {it.name}
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="px-1.5 text-[11px] text-slate-500">No {singular(layer.label)}s yet.</p>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {/* The desktop top bar carries the account widget instead. */}
      {!isPanel && <AuthBar />}
    </aside>
  )
}
