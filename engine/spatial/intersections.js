// Segment–segment intersection detection.
//
// Three strategies with identical output, so the fast ones can be checked
// against the exhaustive one:
//   brute     O(n²) pair test — reference only
//   grid      uniform hash grid; each segment registers in the cells its bbox
//             covers, candidate pairs come from shared cells. Near-linear for
//             road networks, whose segments are short relative to the map.
//   quadtree  bbox quadtree; each segment queries its own bbox.
//
// Segments are { ax, ay, bx, by, level? }. Segments on different `level`s
// (overpasses, tunnels) never intersect. Output pairs have i < j and carry the
// crossing point plus parameters t (along i) and u (along j). `kind` is
// 'touch' when the meeting point is an endpoint of either segment.

import { segmentIntersection, bboxOfSegment } from '../util/geometry.js'
import { Quadtree } from './quadtree.js'

const END_EPS = 1e-7

function test(segs, i, j, out) {
  const a = segs[i], b = segs[j]
  if ((a.level ?? 0) !== (b.level ?? 0)) return
  const hit = segmentIntersection(a.ax, a.ay, a.bx, a.by, b.ax, b.ay, b.bx, b.by)
  if (!hit) return
  const atEnd = hit.t < END_EPS || hit.t > 1 - END_EPS || hit.u < END_EPS || hit.u > 1 - END_EPS
  out.push({ i, j, x: hit.x, y: hit.y, t: hit.t, u: hit.u, kind: atEnd ? 'touch' : 'crossing' })
}

export function bruteForceIntersections(segs) {
  const out = []
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) test(segs, i, j, out)
  return out
}

export function gridIntersections(segs, { cellSize } = {}) {
  const n = segs.length
  if (n < 2) return []
  if (!cellSize) {
    // Median segment length: most segments then touch 1–4 cells.
    const lens = segs.map((s) => Math.hypot(s.bx - s.ax, s.by - s.ay)).sort((a, b) => a - b)
    cellSize = Math.max(lens[n >> 1], 1e-6)
  }
  const cells = new Map()
  const keyOf = (cx, cy) => cx * 73856093 ^ cy * 19349663 // hash; collisions only add candidates
  for (let i = 0; i < n; i++) {
    const s = segs[i]
    const x0 = Math.floor(Math.min(s.ax, s.bx) / cellSize), x1 = Math.floor(Math.max(s.ax, s.bx) / cellSize)
    const y0 = Math.floor(Math.min(s.ay, s.by) / cellSize), y1 = Math.floor(Math.max(s.ay, s.by) / cellSize)
    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
      const k = keyOf(cx, cy)
      let list = cells.get(k)
      if (!list) cells.set(k, (list = []))
      list.push(i)
    }
  }
  // stamp[j] === i marks pair (i, j) as already tested during i's pass.
  const stamp = new Int32Array(n).fill(-1)
  const segCells = new Map()
  for (const list of cells.values()) for (const i of list) {
    let arr = segCells.get(i)
    if (!arr) segCells.set(i, (arr = []))
    arr.push(list)
  }
  const out = []
  for (let i = 0; i < n; i++) {
    for (const list of segCells.get(i) ?? []) {
      for (const j of list) {
        if (j <= i || stamp[j] === i) continue
        stamp[j] = i
        test(segs, i, j, out)
      }
    }
  }
  return sortPairs(out)
}

export function quadtreeIntersections(segs) {
  if (segs.length < 2) return []
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const s of segs) {
    minX = Math.min(minX, s.ax, s.bx); maxX = Math.max(maxX, s.ax, s.bx)
    minY = Math.min(minY, s.ay, s.by); maxY = Math.max(maxY, s.ay, s.by)
  }
  const qt = new Quadtree({ bounds: { minX, minY, maxX, maxY }, capacity: 16 })
  segs.forEach((s, i) => qt.insert({ id: i, ...bboxOfSegment(s.ax, s.ay, s.bx, s.by) }))
  const out = []
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]
    for (const it of qt.queryBox(bboxOfSegment(s.ax, s.ay, s.bx, s.by))) if (it.id > i) test(segs, i, it.id, out)
  }
  return sortPairs(out)
}

function sortPairs(out) {
  return out.sort((p, q) => p.i - q.i || p.j - q.j)
}

export function findSegmentIntersections(segs, { method = 'grid', cellSize } = {}) {
  if (method === 'brute') return bruteForceIntersections(segs)
  if (method === 'quadtree') return quadtreeIntersections(segs)
  if (method === 'grid') return gridIntersections(segs, { cellSize })
  throw new Error(`unknown intersection method "${method}"`)
}
