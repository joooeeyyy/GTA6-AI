// Generator public interface: cities → road graphs and occupancy grids, plus a
// direct CSR lattice builder for very large benchmark graphs.

import { generateCity, PRESETS, COMPLEXITY, GENERATOR_VERSION } from './city.js'
import { buildRoadNetwork } from '../graph/network.js'
import { Graph, ROAD_CLASS } from '../graph/graph.js'
import { GridMap } from '../graph/grid.js'
import { rasterizeSegments, rasterizePolygons } from '../graph/raster.js'
import { Rng } from '../util/rng.js'

export { generateCity, PRESETS, COMPLEXITY, GENERATOR_VERSION }

/** City vector roads → routable graph (intersection detection + welding). */
export function buildCityNetwork(city, opts = {}) {
  return buildRoadNetwork(city.segments, { snapTolerance: 0.5, ...opts })
}

/**
 * Rasterize a city at `cellSize` metres per cell. Roads are walkable, water
 * is not; everything else is walkable only if `offroad` is set. With
 * `terrain`, cell costs grow with local slope (1 = flat), which makes the grid
 * non-uniform (A* only, not JPS).
 */
export function cityToGrid(city, { cellSize = 10, offroad = false, terrain = false, roadHalfWidth = 0.75 } = {}) {
  const { width, height } = city.meta
  const w = Math.ceil(width / cellSize) + 1, h = Math.ceil(height / cellSize) + 1
  const toCell = ([x, y]) => [x / cellSize, y / cellSize]
  const walkable = offroad ? new Uint8Array(w * h).fill(1) : new Uint8Array(w * h)
  if (city.river) {
    const water = rasterizePolygons([city.river.polygon], w, h, { toCell })
    for (let i = 0; i < water.length; i++) if (water[i]) walkable[i] = 0
  }
  // Roads last, so bridges cut back through the water.
  rasterizeSegments(city.segments.filter((s) => (s.level ?? 0) === 0), w, h, { toCell, halfWidth: roadHalfWidth, mask: walkable })
  let cost = null
  if (terrain) {
    const t = city.terrain
    cost = new Float32Array(w * h)
    const elev = (x, y) => {
      const c = Math.min(t.w - 1, Math.max(0, Math.round(x / t.cellSize)))
      const r = Math.min(t.h - 1, Math.max(0, Math.round(y / t.cellSize)))
      return t.elevation[r * t.w + c]
    }
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      const x = (c + 0.5) * cellSize, y = (r + 0.5) * cellSize
      const slope = Math.hypot(elev(x + cellSize, y) - elev(x - cellSize, y), elev(x, y + cellSize) - elev(x, y - cellSize)) / (2 * cellSize)
      cost[r * w + c] = 1 + Math.min(4, slope * 20)
    }
  }
  return new GridMap(w, h, { walkable, cost, cellSize })
}

/**
 * Jittered lattice road network built straight into CSR typed arrays — no
 * per-edge objects — for 10⁵–10⁶+ node benchmarks. Roughly `nodes` nodes,
 * 4-connected, `removal` share of streets missing, every 10th line a fast
 * arterial. Lengths are the straight-line distance (admissible heuristics).
 */
export function generateLatticeGraph({ nodes = 10000, seed = 1, removal = 0.08, spacing = 100, jitter = 0.15 } = {}) {
  const side = Math.max(2, Math.round(Math.sqrt(nodes)))
  const n = side * side
  const rng = new Rng(seed)
  const x = new Float64Array(n), y = new Float64Array(n)
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
    x[j * side + i] = i * spacing + rng.range(-jitter, jitter) * spacing
    y[j * side + i] = j * spacing + rng.range(-jitter, jitter) * spacing
  }
  // Decide each undirected street once (right and down), then emit both directions.
  const right = new Uint8Array(n), down = new Uint8Array(n)
  for (let v = 0; v < n; v++) {
    const i = v % side, j = (v - i) / side
    const artH = j % 10 === 0, artV = i % 10 === 0
    if (i + 1 < side) right[v] = artH || rng.next() >= removal ? 1 : 0
    if (j + 1 < side) down[v] = artV || rng.next() >= removal ? 1 : 0
  }
  const offsets = new Int32Array(n + 1)
  const deg = (v) => {
    const i = v % side
    return right[v] + down[v] + (i > 0 ? right[v - 1] : 0) + (v >= side ? down[v - side] : 0)
  }
  for (let v = 0; v < n; v++) offsets[v + 1] = offsets[v] + deg(v)
  const m = offsets[n]
  const target = new Int32Array(m), length = new Float64Array(m), speed = new Float64Array(m), roadClass = new Uint8Array(m)
  let e = 0
  const add = (u, v, arterial) => {
    target[e] = v
    length[e] = Math.hypot(x[v] - x[u], y[v] - y[u])
    speed[e] = arterial ? 17 : 11
    roadClass[e] = arterial ? ROAD_CLASS.arterial : ROAD_CLASS.local
    e++
  }
  for (let v = 0; v < n; v++) {
    const i = v % side, j = (v - i) / side
    if (right[v]) add(v, v + 1, j % 10 === 0)
    if (i > 0 && right[v - 1]) add(v, v - 1, j % 10 === 0)
    if (down[v]) add(v, v + side, i % 10 === 0)
    if (v >= side && down[v - side]) add(v, v - side, i % 10 === 0)
  }
  return new Graph({ x, y, offsets, target, length, speed, roadClass })
}

/** JSON-safe form (typed arrays → arrays). */
export function cityToJSON(city) {
  return { ...city, terrain: { ...city.terrain, elevation: Array.from(city.terrain.elevation, (v) => Math.round(v * 100) / 100) } }
}

export function cityFromJSON(json) {
  if (json?.meta?.generator !== 'spatial-city') throw new Error('not a generated city file')
  if (json.meta.version !== GENERATOR_VERSION) throw new Error(`unsupported city version ${json.meta.version}`)
  return { ...json, terrain: { ...json.terrain, elevation: Float32Array.from(json.terrain.elevation) } }
}
