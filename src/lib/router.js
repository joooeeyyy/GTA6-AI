// Road-following routing on the client. Loads the road mask built offline by
// scripts/build-road-graph.mjs (public/roads.json), snaps points to the nearest
// road cell, and searches it with the engine's Jump Point Search
// (engine/pathfinding/jps.js). All inputs/outputs are in app map-space
// (0..mapW, 0..mapH) — the same coordinates markers use.
//
// A leg with no road route is reported as unreachable, never papered over
// with a straight line: callers get { found: false, reason } and decide how
// to tell the player.

import { GridMap } from '../../engine/graph/grid.js'
import { unpackBits, fromBase64 } from '../../engine/graph/bitpack.js'
import { jps } from '../../engine/pathfinding/index.js'

let net = null // { grid: GridMap, w, h, mapW, mapH }
let inflight = null

export async function loadRoadNetwork() {
  if (net) return net
  if (inflight) return inflight
  inflight = (async () => {
    const res = await fetch('/roads.json')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    const walkable = unpackBits(fromBase64(data.bits), data.w * data.h)
    net = { grid: new GridMap(data.w, data.h, { walkable }), w: data.w, h: data.h, mapW: data.mapW, mapH: data.mapH }
    return net
  })()
  try {
    return await inflight
  } catch (err) {
    console.warn('[router] road network unavailable:', err.message)
    return null
  } finally {
    inflight = null
  }
}

// Whether the network is loaded (sync check for render paths).
export function isRoadNetworkReady() {
  return !!net
}

// App-space point → nearest road cell, or a reason it has none.
function snap(n, ax, ay) {
  if (!Number.isFinite(ax) || !Number.isFinite(ay)) return { reason: 'invalid-coordinate' }
  if (ax < 0 || ay < 0 || ax > n.mapW || ay > n.mapH) return { reason: 'out-of-bounds' }
  const c = Math.min(n.w - 1, Math.floor((ax / n.mapW) * n.w))
  const r = Math.min(n.h - 1, Math.floor((ay / n.mapH) * n.h))
  const cell = n.grid.nearestWalkable(c, r)
  return cell ? { cell } : { reason: 'no-road-nearby' }
}

// Line-of-sight (Bresenham): true if the straight segment between two cells
// stays entirely on road. Used to pull the grid path taut.
function lineOfSight(n, x0, y0, x1, y1) {
  const { walkable, w } = n.grid
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1
  let err = dx - dy, x = x0, y = y0
  for (;;) {
    if (!walkable[y * w + x]) return false
    if (x === x1 && y === y1) return true
    const e2 = 2 * err
    if (e2 > -dy) { err -= dy; x += sx }
    if (e2 < dx) { err += dx; y += sy }
  }
}

// String-pull the grid path: greedily keep the farthest cell still reachable by
// an on-road straight line. Removes grid-staircase detours; every kept segment
// is verified to stay on road.
function losSmooth(n, cells) {
  if (cells.length <= 2) return cells
  const out = [cells[0]]
  let i = 0
  while (i < cells.length - 1) {
    let j = i + 1
    while (j + 1 < cells.length && lineOfSight(n, cells[i][0], cells[i][1], cells[j + 1][0], cells[j + 1][1])) j++
    out.push(cells[j])
    i = j
  }
  return out
}

const toApp = (n, [c, r]) => ({
  x: Math.round(((c + 0.5) / n.w) * n.mapW),
  y: Math.round(((r + 0.5) / n.h) * n.mapH),
})

/**
 * Road route between two app-space points.
 * @returns {{ found: true, points: {x,y}[], cost: number }
 *         | { found: false, reason: string, points: [] }}
 *   reason: 'network-unavailable' | 'invalid-coordinate' | 'out-of-bounds'
 *           | 'no-road-nearby' | 'unreachable'
 */
export function planRoute(ax, ay, bx, by) {
  if (!net) return { found: false, reason: 'network-unavailable', points: [] }
  const a = snap(net, ax, ay), b = snap(net, bx, by)
  if (!a.cell) return { found: false, reason: a.reason, points: [] }
  if (!b.cell) return { found: false, reason: b.reason, points: [] }
  const result = jps(net.grid, a.cell, b.cell)
  if (!result.found) return { found: false, reason: result.reason, points: [] }
  // Grid cost is in cells; convert to app units along the cell width.
  const cost = result.cost * (net.mapW / net.w)
  return { found: true, points: losSmooth(net, result.cells).map((c) => toApp(net, c)), cost }
}

/** Points of a road route between two app-space points, or null if none. */
export function routeBetween(ax, ay, bx, by) {
  const r = planRoute(ax, ay, bx, by)
  return r.found ? r.points : null
}

/**
 * Route through an ordered list of app-space points [{x,y}, ...], leg by leg.
 *
 * @returns {{
 *   complete: boolean,              // every leg has a road route
 *   legs: { from: number, to: number, found: boolean, reason?: string, points: {x,y}[] }[],
 *   unreachableLegs: number[],      // indices into legs
 *   segments: {x,y}[][],            // drawable polylines, one per run of routed legs
 * }}
 * A leg that cannot be routed contributes no geometry: it splits the drawing
 * into separate segments and is listed in unreachableLegs.
 */
export function routeThrough(points) {
  const legs = []
  const segments = []
  let current = null
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1], q = points[i]
    const r = planRoute(p.x, p.y, q.x, q.y)
    legs.push({ from: i - 1, to: i, found: r.found, reason: r.reason, points: r.points })
    if (r.found && r.points.length >= 2) {
      if (current) current.push(...r.points.slice(1))
      else segments.push((current = [...r.points]))
    } else {
      current = null
    }
  }
  const unreachableLegs = legs.flatMap((l, i) => (l.found ? [] : [i]))
  return { complete: unreachableLegs.length === 0, legs, unreachableLegs, segments }
}

const REASON_TEXT = {
  'network-unavailable': 'the road network is not loaded',
  'invalid-coordinate': 'a point has invalid coordinates',
  'out-of-bounds': 'a point is outside the map',
  'no-road-nearby': 'there is no road near that point',
  unreachable: 'no road connects those points',
  'invalid-node': 'a point is not on a road',
}

/** Human-readable explanation for an unreachable reason code. */
export function describeRouteFailure(reason) {
  return REASON_TEXT[reason] || 'no road route was found'
}
