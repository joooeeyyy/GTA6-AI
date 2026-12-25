// Occupancy grid: a w×h raster of walkable cells with optional per-cell
// terrain cost. Grid-native algorithms (JPS) run on this directly; everything
// else runs on the Graph produced by gridToGraph, which carries the same costs.
//
// Movement model (shared by gridToGraph and JPS so their optima match):
//   - 8-connected; orthogonal step = 1 cell, diagonal = √2 cells
//   - no corner cutting: a diagonal move needs both adjacent orthogonal cells
//     walkable (agents can't squeeze between two diagonal obstacles)
//   - terrain: step cost = distance × mean(cost[from], cost[to])

import { GraphBuilder } from './graph.js'

export const SQRT2 = Math.SQRT2

export class GridMap {
  constructor(w, h, { walkable, cost, cellSize = 1, originX = 0, originY = 0 } = {}) {
    if (!(w > 0 && h > 0)) throw new Error(`invalid grid size ${w}x${h}`)
    this.w = w
    this.h = h
    this.walkable = walkable ?? new Uint8Array(w * h).fill(1)
    this.cost = cost ?? null // Float32Array of per-cell multipliers ≥ 1, or null = uniform
    this.cellSize = cellSize
    this.originX = originX
    this.originY = originY
    if (this.walkable.length !== w * h) throw new Error('walkable mask size mismatch')
  }

  get uniform() { return this.cost === null }
  inBounds(c, r) { return c >= 0 && r >= 0 && c < this.w && r < this.h }
  isWalkable(c, r) { return this.inBounds(c, r) && this.walkable[r * this.w + c] === 1 }
  index(c, r) { return r * this.w + c }

  /** World point → containing cell, or null if outside the grid. */
  cellAt(x, y) {
    const c = Math.floor((x - this.originX) / this.cellSize), r = Math.floor((y - this.originY) / this.cellSize)
    return this.inBounds(c, r) ? [c, r] : null
  }

  cellCenter(c, r) {
    return [this.originX + (c + 0.5) * this.cellSize, this.originY + (r + 0.5) * this.cellSize]
  }

  /**
   * Nearest walkable cell to (c, r) by ring search (Chebyshev rings, then the
   * Euclidean-closest within the first ring that has any). Null if none.
   */
  nearestWalkable(c, r, maxRadius = Math.max(this.w, this.h)) {
    if (this.isWalkable(c, r)) return [c, r]
    for (let rad = 1; rad <= maxRadius; rad++) {
      let best = null, bestD = Infinity
      for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
        if (Math.abs(dx) !== rad && Math.abs(dy) !== rad) continue
        if (this.isWalkable(c + dx, r + dy)) {
          const d = dx * dx + dy * dy
          if (d < bestD) { bestD = d; best = [c + dx, r + dy] }
        }
      }
      if (best) return best
    }
    return null
  }

  stepCost(c0, r0, c1, r1) {
    const base = c0 !== c1 && r0 !== r1 ? SQRT2 : 1
    if (!this.cost) return base
    return base * 0.5 * (this.cost[r0 * this.w + c0] + this.cost[r1 * this.w + c1])
  }

  canStep(c, r, dx, dy) {
    if (!this.isWalkable(c + dx, r + dy)) return false
    if (dx !== 0 && dy !== 0) return this.isWalkable(c + dx, r) && this.isWalkable(c, r + dy)
    return true
  }
}

/**
 * Build a Graph with one node per walkable cell. Returns the graph plus maps
 * between cell index and node id. Edge length is the geometric distance in
 * world units; terrain cost enters as reduced speed, so the 'time' metric
 * (with base speed 1) equals the grid step cost × cellSize.
 */
export function gridToGraph(grid, { diagonal = true } = {}) {
  const { w, h, cellSize } = grid
  const nodeOfCell = new Int32Array(w * h).fill(-1)
  const b = new GraphBuilder()
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    if (grid.walkable[r * w + c]) {
      const [x, y] = grid.cellCenter(c, r)
      nodeOfCell[r * w + c] = b.addNode(x, y)
    }
  }
  const dirs = diagonal
    ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
    : [[1, 0], [-1, 0], [0, 1], [0, -1]]
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const u = nodeOfCell[r * w + c]
    if (u === -1) continue
    for (const [dx, dy] of dirs) {
      if (!grid.canStep(c, r, dx, dy)) continue
      const v = nodeOfCell[(r + dy) * w + (c + dx)]
      const geo = (dx && dy ? SQRT2 : 1) * cellSize
      const step = grid.stepCost(c, r, c + dx, r + dy) * cellSize
      b.addEdge(u, v, { length: geo, speed: geo / step, oneWay: true })
    }
  }
  const graph = b.build()
  const cellOfNode = new Int32Array(graph.nodeCount)
  for (let i = 0; i < nodeOfCell.length; i++) if (nodeOfCell[i] !== -1) cellOfNode[nodeOfCell[i]] = i
  return { graph, nodeOfCell, cellOfNode }
}

/** Random-obstacle grid for tests and benchmarks (seeded). */
export function randomGrid(w, h, rng, { obstacleDensity = 0.25, terrain = false } = {}) {
  const walkable = new Uint8Array(w * h)
  for (let i = 0; i < walkable.length; i++) walkable[i] = rng.next() >= obstacleDensity ? 1 : 0
  let cost = null
  if (terrain) {
    cost = new Float32Array(w * h)
    for (let i = 0; i < cost.length; i++) cost[i] = 1 + Math.floor(rng.next() * 4) // 1..4
  }
  return new GridMap(w, h, { walkable, cost })
}
