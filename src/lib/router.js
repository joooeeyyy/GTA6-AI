// Road-following routing on the client. Loads the road mask built offline by
// scripts/build-road-graph.mjs (public/roads.json), snaps points to the nearest
// road, and runs A* over walkable cells. All inputs/outputs are in app map-space
// (0..mapW, 0..mapH) — the same coordinates markers use.
//
// Mirrors the reference implementation in scripts/build-road-graph.mjs; keep the
// two in sync if the algorithm changes.

let net = null // { w, h, mapW, mapH, road: Uint8Array }
let inflight = null

export async function loadRoadNetwork() {
  if (net) return net
  if (inflight) return inflight
  inflight = (async () => {
    const res = await fetch('/roads.json')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    const bin = atob(data.bits)
    const road = new Uint8Array(data.w * data.h)
    for (let i = 0; i < road.length; i++) road[i] = (bin.charCodeAt(i >> 3) >> (i & 7)) & 1
    net = { w: data.w, h: data.h, mapW: data.mapW, mapH: data.mapH, road }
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

function snap(n, ax, ay) {
  const { w, h, mapW, mapH, road } = n
  let c = Math.min(w - 1, Math.max(0, Math.round((ax / mapW) * w - 0.5)))
  let r = Math.min(h - 1, Math.max(0, Math.round((ay / mapH) * h - 0.5)))
  if (road[r * w + c]) return [c, r]
  for (let rad = 1; rad < Math.max(w, h); rad++) {
    for (let dy = -rad; dy <= rad; dy++)
      for (let dx = -rad; dx <= rad; dx++) {
        if (Math.abs(dx) !== rad && Math.abs(dy) !== rad) continue
        const nx = c + dx, ny = r + dy
        if (nx >= 0 && nx < w && ny >= 0 && ny < h && road[ny * w + nx]) return [nx, ny]
      }
  }
  return null
}

class MinHeap {
  constructor() { this.k = []; this.p = [] }
  get size() { return this.k.length }
  push(key, pri) { this.k.push(key); this.p.push(pri); this._up(this.k.length - 1) }
  pop() {
    const top = this.k[0], lk = this.k.pop(), lp = this.p.pop()
    if (this.k.length) { this.k[0] = lk; this.p[0] = lp; this._down(0) }
    return top
  }
  _up(i) { while (i) { const par = (i - 1) >> 1; if (this.p[par] <= this.p[i]) break; this._swap(i, par); i = par } }
  _down(i) { const n = this.k.length; for (;;) { let s = i, l = 2*i+1, r = 2*i+2; if (l<n&&this.p[l]<this.p[s]) s=l; if (r<n&&this.p[r]<this.p[s]) s=r; if (s===i) break; this._swap(i, s); i = s } }
  _swap(a, b) { const k=this.k, p=this.p; [k[a],k[b]]=[k[b],k[a]]; [p[a],p[b]]=[p[b],p[a]] }
}

const DIRS = [[1,0,1],[-1,0,1],[0,1,1],[0,-1,1],[1,1,1.414],[1,-1,1.414],[-1,1,1.414],[-1,-1,1.414]]

function astar(n, a, b) {
  const { w, h, road } = n
  const N = w * h
  const start = a[1] * w + a[0], goal = b[1] * w + b[0]
  const g = new Float64Array(N).fill(Infinity)
  const prev = new Int32Array(N).fill(-1)
  const seen = new Uint8Array(N)
  const open = new MinHeap()
  g[start] = 0
  open.push(start, 0)
  while (open.size) {
    const cur = open.pop()
    if (cur === goal) break
    if (seen[cur]) continue
    seen[cur] = 1
    const cc = cur % w, cr = (cur - cc) / w
    for (const [dx, dy, wt] of DIRS) {
      const nc = cc + dx, nr = cr + dy
      if (nc < 0 || nc >= w || nr < 0 || nr >= h) continue
      const ni = nr * w + nc
      if (!road[ni] || seen[ni]) continue
      const ng = g[cur] + wt
      if (ng < g[ni]) {
        g[ni] = ng; prev[ni] = cur
        open.push(ni, ng + Math.hypot(nc - b[0], nr - b[1]))
      }
    }
  }
  if (prev[goal] === -1 && goal !== start) return null
  const path = []
  for (let cur = goal; cur !== -1; cur = prev[cur]) { path.push([cur % w, (cur - (cur % w)) / w]); if (cur === start) break }
  return path.reverse()
}

// Line-of-sight (Bresenham): true if the straight segment between two cells
// stays entirely on road. Used to pull the A* path taut toward the shortest.
function lineOfSight(road, w, x0, y0, x1, y1) {
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1
  let err = dx - dy, x = x0, y = y0
  for (;;) {
    if (!road[y * w + x]) return false
    if (x === x1 && y === y1) return true
    const e2 = 2 * err
    if (e2 > -dy) { err -= dy; x += sx }
    if (e2 < dx) { err += dx; y += sy }
  }
}

// String-pull the grid path to the shortest taut any-angle path: greedily keep
// the farthest cell still reachable by an on-road straight line. Removes the
// grid-staircase detours the coarse/dilated mask would otherwise leave.
function losSmooth(n, cells) {
  if (cells.length <= 2) return cells
  const { road, w } = n
  const out = [cells[0]]
  let i = 0
  while (i < cells.length - 1) {
    let j = i + 1
    while (j + 1 < cells.length && lineOfSight(road, w, cells[i][0], cells[i][1], cells[j + 1][0], cells[j + 1][1])) j++
    out.push(cells[j])
    i = j
  }
  return out
}

// Road-following route between two app-space points → [{x,y}, ...] or null.
export function routeBetween(ax, ay, bx, by) {
  if (!net) return null
  const a = snap(net, ax, ay), b = snap(net, bx, by)
  if (!a || !b) return null
  const cells = astar(net, a, b)
  if (!cells) return null
  const smooth = losSmooth(net, cells)
  return smooth.map(([c, r]) => ({
    x: Math.round(((c + 0.5) / net.w) * net.mapW),
    y: Math.round(((r + 0.5) / net.h) * net.mapH),
  }))
}

// Route through an ordered list of app-space points [{x,y}, ...]. Each leg
// follows roads; a leg that can't be routed falls back to a straight segment so
// the path is never broken. Returns the concatenated polyline [{x,y}, ...].
export function routeThrough(points) {
  if (points.length < 2) return points
  const out = [points[0]]
  for (let i = 1; i < points.length; i++) {
    const leg = routeBetween(points[i - 1].x, points[i - 1].y, points[i].x, points[i].y)
    if (leg && leg.length >= 2) out.push(...leg.slice(1))
    else out.push(points[i]) // fallback: straight to the next stop
  }
  return out
}
