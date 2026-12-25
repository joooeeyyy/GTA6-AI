// Jump Point Search (Harabor & Grastien, 2011) on uniform-cost grids.
//
// Movement model matches GridMap/gridToGraph exactly: 8-connected,
// orthogonal step 1, diagonal √2, and no corner cutting (a diagonal step needs
// both orthogonal neighbours walkable). Under that rule diagonal moves never
// have forced neighbours; instead straight moves check the cells *behind* the
// current one, and vertical scans also probe horizontally so that the
// canonical ordering (diagonal first, then straight) still reaches every cell.
//
// JPS is only valid when every step costs the same per unit distance, so it
// refuses grids with terrain costs (`reason: 'unsupported'`); use A* on
// gridToGraph() there. Optimality is verified in tests against Dijkstra on
// the equivalent graph.
//
// Jumps are iterative (no recursion), so long corridors on large maps cannot
// overflow the stack.

import { IndexedMinHeap } from './heap.js'
import { unreachable } from './result.js'

const SQRT2 = Math.SQRT2

export function jps(grid, start, goal) {
  const t0 = performance.now()
  const algorithm = 'jps'
  if (!grid.uniform) return unreachable('unsupported', { algorithm, message: 'JPS requires a uniform-cost grid' })
  const [sc, sr] = start, [gc, gr] = goal
  if (!grid.inBounds(sc, sr) || !grid.inBounds(gc, gr)) return unreachable('out-of-bounds', { algorithm })
  if (!grid.isWalkable(sc, sr) || !grid.isWalkable(gc, gr)) return unreachable('invalid-node', { algorithm, message: 'start or goal cell is blocked' })

  const { w, h } = grid
  const W = grid.walkable
  const ok = (c, r) => c >= 0 && r >= 0 && c < w && r < h && W[r * w + c] === 1
  const goalIdx = gr * w + gc

  let probes = 0
  function jumpH(c, r, dx) {
    for (;;) {
      if (!ok(c, r)) return -1
      probes++
      if (c === gc && r === gr) return r * w + c
      if ((ok(c, r - 1) && !ok(c - dx, r - 1)) || (ok(c, r + 1) && !ok(c - dx, r + 1))) return r * w + c
      c += dx
    }
  }
  function jumpV(c, r, dy) {
    for (;;) {
      if (!ok(c, r)) return -1
      probes++
      if (c === gc && r === gr) return r * w + c
      if ((ok(c - 1, r) && !ok(c - 1, r - dy)) || (ok(c + 1, r) && !ok(c + 1, r - dy))) return r * w + c
      if (jumpH(c + 1, r, 1) !== -1 || jumpH(c - 1, r, -1) !== -1) return r * w + c
      r += dy
    }
  }
  function jumpD(c, r, dx, dy) {
    for (;;) {
      if (!ok(c, r)) return -1
      probes++
      if (c === gc && r === gr) return r * w + c
      if (jumpH(c + dx, r, dx) !== -1 || jumpV(c, r + dy, dy) !== -1) return r * w + c
      if (!(ok(c + dx, r) && ok(c, r + dy))) return -1
      c += dx; r += dy
    }
  }
  function jump(c, r, dx, dy) {
    if (dx && dy) return jumpD(c, r, dx, dy)
    return dx ? jumpH(c, r, dx) : jumpV(c, r, dy)
  }

  // Pruned neighbour directions given the parent direction (dx, dy).
  function directions(c, r, dx, dy) {
    const out = []
    if (dx === 0 && dy === 0) {
      for (const [ex, ey] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (ok(c + ex, r + ey)) out.push([ex, ey])
      for (const [ex, ey] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        if (ok(c + ex, r) && ok(c, r + ey) && ok(c + ex, r + ey)) out.push([ex, ey])
      }
      return out
    }
    if (dx && dy) {
      const hOk = ok(c + dx, r), vOk = ok(c, r + dy)
      if (hOk) out.push([dx, 0])
      if (vOk) out.push([0, dy])
      if (hOk && vOk && ok(c + dx, r + dy)) out.push([dx, dy])
      return out
    }
    if (dx) {
      const next = ok(c + dx, r), up = ok(c, r - 1), down = ok(c, r + 1)
      if (next) {
        out.push([dx, 0])
        if (up && ok(c + dx, r - 1)) out.push([dx, -1])
        if (down && ok(c + dx, r + 1)) out.push([dx, 1])
      }
      if (up) out.push([0, -1])
      if (down) out.push([0, 1])
      return out
    }
    const next = ok(c, r + dy), left = ok(c - 1, r), right = ok(c + 1, r)
    if (next) {
      out.push([0, dy])
      if (left && ok(c - 1, r + dy)) out.push([-1, dy])
      if (right && ok(c + 1, r + dy)) out.push([1, dy])
    }
    if (left) out.push([-1, 0])
    if (right) out.push([1, 0])
    return out
  }

  const octile = (c, r) => {
    const ax = Math.abs(c - gc), ay = Math.abs(r - gr)
    return Math.max(ax, ay) + (SQRT2 - 1) * Math.min(ax, ay)
  }

  const N = w * h
  const g = new Float64Array(N).fill(Infinity)
  const parent = new Int32Array(N).fill(-1)
  const closed = new Uint8Array(N)
  const open = new IndexedMinHeap(N)
  const startIdx = sr * w + sc
  g[startIdx] = 0
  open.set(startIdx, octile(sc, sr), 0)
  let expanded = 0

  while (open.size) {
    const cur = open.pop()
    if (cur === goalIdx) break
    closed[cur] = 1
    expanded++
    const c = cur % w, r = (cur - c) / w
    let dx = 0, dy = 0
    const p = parent[cur]
    if (p !== -1) {
      const pc = p % w, pr = (p - pc) / w
      dx = Math.sign(c - pc); dy = Math.sign(r - pr)
    }
    for (const [ex, ey] of directions(c, r, dx, dy)) {
      const jp = jump(c + ex, r + ey, ex, ey)
      if (jp === -1 || closed[jp]) continue
      const jc = jp % w, jr = (jp - jc) / w
      const ax = Math.abs(jc - c), ay = Math.abs(jr - r)
      const ng = g[cur] + Math.max(ax, ay) + (SQRT2 - 1) * Math.min(ax, ay)
      if (ng < g[jp]) {
        g[jp] = ng
        parent[jp] = cur
        open.set(jp, ng + octile(jc, jr), -ng)
      }
    }
  }

  const stats = { expanded, probes, ms: performance.now() - t0 }
  if (g[goalIdx] === Infinity) return unreachable('unreachable', { algorithm, stats })

  // Expand jump points into the full cell sequence (straight or diagonal runs).
  const jumpPoints = []
  for (let v = goalIdx; v !== -1; v = parent[v]) jumpPoints.push(v)
  jumpPoints.reverse()
  const cells = [[sc, sr]]
  for (let i = 1; i < jumpPoints.length; i++) {
    let c = jumpPoints[i - 1] % w, r = (jumpPoints[i - 1] - c) / w
    const tc = jumpPoints[i] % w, tr = (jumpPoints[i] - tc) / w
    const sx = Math.sign(tc - c), sy = Math.sign(tr - r)
    while (c !== tc || r !== tr) {
      c += c !== tc ? sx : 0
      r += r !== tr ? sy : 0
      cells.push([c, r])
    }
  }
  return {
    found: true, algorithm, cost: g[goalIdx] * grid.cellSize, cells,
    jumpPoints: jumpPoints.map((v) => [v % w, Math.floor(v / w)]), stats,
  }
}

/** Plain grid A* with the same movement model; handles terrain costs. */
export function gridAstar(grid, start, goal) {
  const t0 = performance.now()
  const algorithm = 'grid-astar'
  const [sc, sr] = start, [gc, gr] = goal
  if (!grid.inBounds(sc, sr) || !grid.inBounds(gc, gr)) return unreachable('out-of-bounds', { algorithm })
  if (!grid.isWalkable(sc, sr) || !grid.isWalkable(gc, gr)) return unreachable('invalid-node', { algorithm, message: 'start or goal cell is blocked' })
  const { w, h } = grid
  let minCost = 1
  if (grid.cost) for (let i = 0; i < grid.cost.length; i++) if (grid.walkable[i] && grid.cost[i] < minCost) minCost = grid.cost[i]
  const octile = (c, r) => {
    const ax = Math.abs(c - gc), ay = Math.abs(r - gr)
    return (Math.max(ax, ay) + (SQRT2 - 1) * Math.min(ax, ay)) * minCost
  }
  const N = w * h
  const g = new Float64Array(N).fill(Infinity)
  const parent = new Int32Array(N).fill(-1)
  const closed = new Uint8Array(N)
  const open = new IndexedMinHeap(N)
  const s = sr * w + sc, t = gr * w + gc
  g[s] = 0
  open.set(s, octile(sc, sr), 0)
  let expanded = 0
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
  while (open.size) {
    const cur = open.pop()
    if (cur === t) break
    closed[cur] = 1
    expanded++
    const c = cur % w, r = (cur - c) / w
    for (const [dx, dy] of dirs) {
      if (!grid.canStep(c, r, dx, dy)) continue
      const nb = (r + dy) * w + c + dx
      if (closed[nb]) continue
      const ng = g[cur] + grid.stepCost(c, r, c + dx, r + dy)
      if (ng < g[nb]) { g[nb] = ng; parent[nb] = cur; open.set(nb, ng + octile(c + dx, r + dy), -ng) }
    }
  }
  const stats = { expanded, ms: performance.now() - t0 }
  if (g[t] === Infinity) return unreachable('unreachable', { algorithm, stats })
  const cells = []
  for (let v = t; v !== -1; v = parent[v]) cells.push([v % w, Math.floor(v / w)])
  return { found: true, algorithm, cost: g[t] * grid.cellSize, cells: cells.reverse(), stats }
}
