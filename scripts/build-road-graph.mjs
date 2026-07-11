// Build a routable road mask from the vector map, and (optionally) verify A*
// routing by rendering a test route over the map. Dependency-free.
//
//   node scripts/build-road-graph.mjs                       # build public/roads.json
//   node scripts/build-road-graph.mjs 1500,1700 2793,4478   # + render /tmp/route.png
//
// The road layer is the polygons filled rgb(180,180,180) (verified visually).
// We rasterize them to a binary mask, dilate to bridge hairline gaps, then A*
// over walkable cells. Output maps cells ↔ app map-space (0..mapW, 0..mapH).
import { readFileSync, writeFileSync } from 'node:fs'
import zlib from 'node:zlib'

const SVG = readFileSync(new URL('../public/gtav-map.svg', import.meta.url), 'utf8')
const ROAD = 'rgb(180,180,180)'
const W = 700
const vb = SVG.match(/viewBox="([-\d. ]+)"/)[1].trim().split(/\s+/).map(Number)
const [minX, minY, vbW, vbH] = vb
const H = Math.round(W * (vbH / vbW))
// App map-space size (markers use 0..mapW / 0..mapH). Matches the SVG viewBox
// extent; app coord = svg coord - viewBox min. So app→cell is a pure scale.
const mapW = Math.round(vbW)
const mapH = Math.round(vbH)

const cx = (appX) => (appX / mapW) * W
const cy = (appY) => (appY / mapH) * H
const appX = (col) => ((col + 0.5) / W) * mapW
const appY = (row) => ((row + 0.5) / H) * mapH

// --- rasterize road polygons → binary mask ---
const mask = new Uint8Array(W * H)
function fillPoly(pts) {
  const ys = pts.map((p) => p[1])
  const yTop = Math.max(0, Math.floor(Math.min(...ys)))
  const yBot = Math.min(H - 1, Math.ceil(Math.max(...ys)))
  for (let y = yTop; y <= yBot; y++) {
    const yc = y + 0.5
    const xs = []
    for (let i = 0, n = pts.length; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n]
      if ((a[1] <= yc && b[1] > yc) || (b[1] <= yc && a[1] > yc)) {
        xs.push(a[0] + ((yc - a[1]) / (b[1] - a[1])) * (b[0] - a[0]))
      }
    }
    xs.sort((p, q) => p - q)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.round(xs[k])), xb = Math.min(W - 1, Math.round(xs[k + 1]))
      for (let x = xa; x <= xb; x++) mask[y * W + x] = 1
    }
  }
}
let roadPolys = 0
for (const m of SVG.matchAll(/<polygon points="([-\d.,\s]+)"\s+fill="([^"]+)"/g)) {
  if (m[2] !== ROAD) continue
  const pts = m[1].trim().split(/\s+/).map((pair) => {
    const [x, y] = pair.split(',').map(Number)
    return [((x - minX) / vbW) * W, ((y - minY) / vbH) * H]
  })
  if (pts.length >= 3) { fillPoly(pts); roadPolys++ }
}

// Dilate once (8-neighborhood) to bridge hairline gaps and thicken thin roads.
function dilate(src) {
  const dst = new Uint8Array(src.length)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!src[y * W + x]) continue
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy
      if (nx >= 0 && nx < W && ny >= 0 && ny < H) dst[ny * W + nx] = 1
    }
  }
  return dst
}
const road = dilate(mask)
const roadCells = road.reduce((s, v) => s + v, 0)

// --- snap an app-space point to the nearest road cell (spiral search) ---
function snap(ax, ay) {
  let c = Math.min(W - 1, Math.max(0, Math.round(cx(ax) - 0.5)))
  let r = Math.min(H - 1, Math.max(0, Math.round(cy(ay) - 0.5)))
  if (road[r * W + c]) return [c, r]
  for (let rad = 1; rad < Math.max(W, H); rad++) {
    for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
      if (Math.abs(dx) !== rad && Math.abs(dy) !== rad) continue
      const nx = c + dx, ny = r + dy
      if (nx >= 0 && nx < W && ny >= 0 && ny < H && road[ny * W + nx]) return [nx, ny]
    }
  }
  return null
}

// --- A* over walkable cells (8-connected) ---
function astar(a, b) {
  const N = W * H
  const idx = (c, r) => r * W + c
  const start = idx(a[0], a[1]), goal = idx(b[0], b[1])
  const g = new Float64Array(N).fill(Infinity)
  const f = new Float64Array(N).fill(Infinity)
  const prev = new Int32Array(N).fill(-1)
  const open = new MinHeap()
  g[start] = 0; f[start] = 0; open.push(start, 0)
  const seen = new Uint8Array(N)
  const dirs = [[1,0,1],[-1,0,1],[0,1,1],[0,-1,1],[1,1,1.414],[1,-1,1.414],[-1,1,1.414],[-1,-1,1.414]]
  while (open.size) {
    const cur = open.pop()
    if (cur === goal) break
    if (seen[cur]) continue
    seen[cur] = 1
    const cc = cur % W, cr = (cur - cc) / W
    for (const [dx, dy, w] of dirs) {
      const nc = cc + dx, nr = cr + dy
      if (nc < 0 || nc >= W || nr < 0 || nr >= H) continue
      const ni = nr * W + nc
      if (!road[ni] || seen[ni]) continue
      const ng = g[cur] + w
      if (ng < g[ni]) {
        g[ni] = ng; prev[ni] = cur
        const h = Math.hypot(nc - b[0], nr - b[1])
        f[ni] = ng + h
        open.push(ni, f[ni])
      }
    }
  }
  if (prev[goal] === -1 && goal !== start) return null
  const path = []
  for (let cur = goal; cur !== -1; cur = prev[cur]) { path.push([cur % W, (cur - (cur % W)) / W]); if (cur === start) break }
  return path.reverse()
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
  _down(i) { const n = this.k.length; for (;;) { let s = i, l = 2*i+1, r = 2*i+2; if (l < n && this.p[l] < this.p[s]) s = l; if (r < n && this.p[r] < this.p[s]) s = r; if (s === i) break; this._swap(i, s); i = s } }
  _swap(a, b) { [this.k[a], this.k[b]] = [this.k[b], this.k[a]]; [this.p[a], this.p[b]] = [this.p[b], this.p[a]] }
}

// Line-of-sight (Bresenham): true if the straight segment between two cells
// stays entirely on road. Used to pull the A* path taut toward the shortest.
function lineOfSight(x0, y0, x1, y1) {
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1
  let err = dx - dy, x = x0, y = y0
  for (;;) {
    if (!road[y * W + x]) return false
    if (x === x1 && y === y1) return true
    const e2 = 2 * err
    if (e2 > -dy) { err -= dy; x += sx }
    if (e2 < dx) { err += dx; y += sy }
  }
}

// String-pull the grid path to the shortest taut any-angle path.
function losSmooth(cells) {
  if (cells.length <= 2) return cells
  const out = [cells[0]]
  let i = 0
  while (i < cells.length - 1) {
    let j = i + 1
    while (j + 1 < cells.length && lineOfSight(cells[i][0], cells[i][1], cells[j + 1][0], cells[j + 1][1])) j++
    out.push(cells[j])
    i = j
  }
  return out
}

// Public helper the client mirrors: route between two app-space points.
export function route(ax, ay, bx, by) {
  const a = snap(ax, ay), b = snap(bx, by)
  if (!a || !b) return null
  const cells = astar(a, b)
  if (!cells) return null
  const smooth = losSmooth(cells)
  return smooth.map(([c, r]) => [Math.round(appX(c)), Math.round(appY(r))])
}

// --- write the mask for the client (bit-packed base64) ---
const bytes = new Uint8Array(Math.ceil(road.length / 8))
for (let i = 0; i < road.length; i++) if (road[i]) bytes[i >> 3] |= 1 << (i & 7)
writeFileSync(new URL('../public/roads.json', import.meta.url), JSON.stringify({
  w: W, h: H, mapW, mapH, dilated: 1,
  bits: Buffer.from(bytes).toString('base64'),
}))
console.log(`roads: ${roadPolys} polygons → mask ${W}x${H}, ${roadCells} road cells → public/roads.json (${(bytes.length/1024).toFixed(0)} KB packed)`)

// --- optional verification overlay ---
const args = process.argv.slice(2).filter((a) => a.includes(','))
if (args.length === 2) {
  const [sx, sy] = args[0].split(',').map(Number)
  const [ex, ey] = args[1].split(',').map(Number)
  const path = route(sx, sy, ex, ey)
  console.log('route points:', path ? path.length : 'NO ROUTE', path && `(${path.length} after simplify)`)
  if (path) {
    // Render: dim base (roads faint gray), route bright red, endpoints cyan.
    const buf = new Uint8Array(W * H * 3)
    for (let i = 0; i < road.length; i++) if (road[i]) { buf[i*3]=70; buf[i*3+1]=70; buf[i*3+2]=70 }
    const plot = (col, row, rgb, s = 1) => {
      for (let dy = -s; dy <= s; dy++) for (let dx = -s; dx <= s; dx++) {
        const x = col + dx, y = row + dy
        if (x>=0&&x<W&&y>=0&&y<H){const o=(y*W+x)*3;buf[o]=rgb[0];buf[o+1]=rgb[1];buf[o+2]=rgb[2]}
      }
    }
    for (let i = 1; i < path.length; i++) {
      const [x0,y0]=[cx(path[i-1][0]),cy(path[i-1][1])], [x1,y1]=[cx(path[i][0]),cy(path[i][1])]
      const steps = Math.ceil(Math.hypot(x1-x0,y1-y0))
      for (let s=0;s<=steps;s++){plot(Math.round(x0+(x1-x0)*s/steps),Math.round(y0+(y1-y0)*s/steps),[255,40,40],1)}
    }
    plot(Math.round(cx(sx)),Math.round(cy(sy)),[0,220,255],3)
    plot(Math.round(cx(ex)),Math.round(cy(ey)),[0,220,255],3)
    // PNG encode
    const crc32=(b)=>{let c=~0;for(let i=0;i<b.length;i++){c^=b[i];for(let k=0;k<8;k++)c=(c>>>1)^(0xedb88320&-(c&1))}return ~c>>>0}
    const chunk=(t,d)=>{const ty=Buffer.from(t);const ln=Buffer.alloc(4);ln.writeUInt32BE(d.length);const bd=Buffer.concat([ty,d]);const cr=Buffer.alloc(4);cr.writeUInt32BE(crc32(bd));return Buffer.concat([ln,bd,cr])}
    const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(W,0);ihdr.writeUInt32BE(H,4);ihdr[8]=8;ihdr[9]=2
    const raw=Buffer.alloc(H*(1+W*3));for(let y=0;y<H;y++){raw[y*(1+W*3)]=0;Buffer.from(buf.buffer,y*W*3,W*3).copy(raw,y*(1+W*3)+1)}
    const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])
    writeFileSync('/tmp/route.png', png)
    console.log('overlay → /tmp/route.png')
  }
}
