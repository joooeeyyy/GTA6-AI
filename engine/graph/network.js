// Vector road segments → routable graph.
//
// Source data (generated cities, digitized maps) arrives as independent line
// segments that cross without sharing vertices and whose endpoints only
// approximately coincide. Building a correct topology takes three passes:
//   1. Intersection detection: find every crossing between same-level segments
//      and record the split parameter on both.
//   2. Splitting: cut each segment at its crossings.
//   3. Endpoint merging: weld endpoints within `snapTolerance` into one node
//      (hash grid with 3×3 neighbourhood lookup, so near-misses across a cell
//      boundary still merge).
// Then each piece becomes one edge (two for two-way roads), duplicates keep the
// shorter length, and zero-length pieces are dropped.

import { GraphBuilder, ROAD_CLASS } from './graph.js'
import { findSegmentIntersections } from '../spatial/intersections.js'

export const DEFAULT_SPEEDS = { // m/s
  [ROAD_CLASS.local]: 11, [ROAD_CLASS.collector]: 14, [ROAD_CLASS.arterial]: 17,
  [ROAD_CLASS.highway]: 27, [ROAD_CLASS.path]: 1.4,
}

export function buildRoadNetwork(segments, { snapTolerance = 0.5, detectIntersections = true, intersectionMethod = 'grid' } = {}) {
  const segs = segments.filter((s) => {
    for (const k of ['ax', 'ay', 'bx', 'by']) if (!Number.isFinite(s[k])) throw new Error(`segment has non-finite ${k}`)
    return true
  })

  // 1. intersections → split parameters per segment
  const splits = segs.map(() => [0, 1])
  let crossings = 0
  if (detectIntersections) {
    for (const hit of findSegmentIntersections(segs, { method: intersectionMethod })) {
      if (hit.kind === 'crossing') crossings++
      splits[hit.i].push(hit.t)
      splits[hit.j].push(hit.u)
    }
  }

  // 3. endpoint welding (done while emitting pieces)
  const builder = new GraphBuilder()
  const cells = new Map()
  const tol = snapTolerance
  const tol2 = tol * tol
  let welded = 0
  const nodeAt = (x, y) => {
    const cx = Math.floor(x / tol), cy = Math.floor(y / tol)
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const list = cells.get(cellKey(cx + dx, cy + dy))
      if (!list) continue
      for (const id of list) {
        const ex = builder.xs[id] - x, ey = builder.ys[id] - y
        if (ex * ex + ey * ey <= tol2) { welded++; return id }
      }
    }
    const id = builder.addNode(x, y)
    const key = cellKey(cx, cy)
    const list = cells.get(key)
    if (list) list.push(id)
    else cells.set(key, [id])
    return id
  }

  // 2. split, emit pieces; dedupe directed edges keeping the shorter one
  const edges = new Map()
  let pieces = 0, dropped = 0
  segs.forEach((s, i) => {
    const ts = splits[i].sort((a, b) => a - b)
    const dx = s.bx - s.ax, dy = s.by - s.ay
    const cls = s.roadClass ?? ROAD_CLASS.local
    const speed = s.speed ?? DEFAULT_SPEEDS[cls] ?? 10
    let prevNode = nodeAt(s.ax + ts[0] * dx, s.ay + ts[0] * dy)
    for (let k = 1; k < ts.length; k++) {
      const node = nodeAt(s.ax + ts[k] * dx, s.ay + ts[k] * dy)
      if (node === prevNode) { if (ts[k] !== ts[k - 1]) dropped++; continue }
      pieces++
      const len = Math.hypot(builder.xs[node] - builder.xs[prevNode], builder.ys[node] - builder.ys[prevNode])
      addDirected(edges, prevNode, node, len, speed, cls)
      if (!s.oneWay) addDirected(edges, node, prevNode, len, speed, cls)
      prevNode = node
    }
  })

  for (const e of edges.values()) builder.addEdge(e.u, e.v, { length: e.len, speed: e.speed, roadClass: e.cls, oneWay: true })
  const graph = builder.build()
  const kinds = classifyNodes(graph)
  let intersectionNodes = 0, deadEnds = 0
  for (const k of kinds) { if (k === NODE_KIND.intersection) intersectionNodes++; else if (k === NODE_KIND.deadEnd) deadEnds++ }
  return {
    graph,
    stats: {
      inputSegments: segs.length, crossings, pieces, droppedZeroLength: dropped, weldedEndpoints: welded,
      nodes: graph.nodeCount, edges: graph.edgeCount, intersectionNodes, deadEnds,
    },
  }
}

// Numeric keys: string keys cost ~10x the memory at a million nodes.
const cellKey = (cx, cy) => (cx + 1048576) * 2097152 + (cy + 1048576)

function addDirected(map, u, v, len, speed, cls) {
  const key = u * 67108864 + v // 2^26 nodes max; exact in a double
  const prev = map.get(key)
  if (!prev || len < prev.len) map.set(key, { u, v, len, speed, cls })
}

export const NODE_KIND = { isolated: 0, deadEnd: 1, through: 2, intersection: 3 }

/** Classify nodes by number of distinct neighbours (direction ignored). */
export function classifyNodes(graph) {
  const kinds = new Uint8Array(graph.nodeCount)
  for (let u = 0; u < graph.nodeCount; u++) {
    const nb = new Set()
    for (let e = graph.offsets[u]; e < graph.offsets[u + 1]; e++) nb.add(graph.target[e])
    for (let i = graph.rOffsets[u]; i < graph.rOffsets[u + 1]; i++) nb.add(graph.source[graph.rEdges[i]])
    nb.delete(u)
    kinds[u] = nb.size === 0 ? 0 : nb.size === 1 ? 1 : nb.size === 2 ? 2 : 3
  }
  return kinds
}
