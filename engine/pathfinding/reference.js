// Reference shortest paths — the oracle the optimized searches are tested
// against. Deliberately written separately from astar.js: plain arrays, the
// generic BinaryHeap with lazy deletion, no workspaces, no early exit tricks.
// If this and an optimized search disagree, one of them is wrong.

import { BinaryHeap } from './heap.js'

/**
 * Single-source shortest distances. `costs[e]` is the cost of edge e
 * (Infinity = unusable). Returns { dist, prevEdge } as plain arrays.
 */
export function referenceDijkstra(graph, source, costs) {
  const n = graph.nodeCount
  const dist = new Array(n).fill(Infinity)
  const prevEdge = new Array(n).fill(-1)
  const done = new Array(n).fill(false)
  const heap = new BinaryHeap()
  dist[source] = 0
  heap.push(source, 0)
  while (heap.size) {
    const u = heap.pop()
    if (done[u]) continue
    done[u] = true
    for (let e = graph.offsets[u]; e < graph.offsets[u + 1]; e++) {
      const c = costs[e]
      if (c === Infinity) continue
      const v = graph.target[e]
      const nd = dist[u] + c
      if (nd < dist[v]) {
        dist[v] = nd
        prevEdge[v] = e
        heap.push(v, nd)
      }
    }
  }
  return { dist, prevEdge }
}

/** Reference all-pairs on a small graph (Floyd–Warshall), for tiny fixtures. */
export function floydWarshall(graph, costs) {
  const n = graph.nodeCount
  const d = Array.from({ length: n }, (_, i) => {
    const row = new Array(n).fill(Infinity)
    row[i] = 0
    return row
  })
  for (let e = 0; e < graph.edgeCount; e++) {
    const u = graph.source[e], v = graph.target[e]
    if (costs[e] < d[u][v]) d[u][v] = costs[e]
  }
  for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) {
    const dik = d[i][k]
    if (dik === Infinity) continue
    for (let j = 0; j < n; j++) if (dik + d[k][j] < d[i][j]) d[i][j] = dik + d[k][j]
  }
  return d
}
