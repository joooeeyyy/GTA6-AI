// A* and Dijkstra over the CSR graph.
//
// One best-first loop serves both: Dijkstra is A* with h ≡ 0. The heuristic is
// straight-line distance times the graph's minimum cost-per-unit-distance
// (Graph.minCostRate), which is consistent, so every node is settled at most
// once and the first settled target bound is optimal.
//
// Sources and targets may each be several { node, cost } entry points. That is
// how a route starts or ends part-way along a road: the snapped point enters
// the graph at both segment ends, each with the partial-segment cost. The
// search stops once the smallest open key can no longer beat the best
// complete route (g(t) + exit cost of t).
//
// Complexity: O((V + E) log V) with the indexed binary heap; A* typically
// settles far fewer nodes. Memory per query is O(settled) thanks to the
// generation-stamped workspace.

import { workspaceFor } from './workspace.js'
import { unreachable, tracePath, measureEdges, endpoints } from './result.js'
import { resolveCosts } from './constraints.js'

export function bestFirst(graph, sourceSpec, targetSpec, {
  metric = 'distance', constraints, heuristic = true, maxCost = Infinity, algorithm,
} = {}) {
  const t0 = performance.now()
  const sources = endpoints(graph, sourceSpec)
  const targets = endpoints(graph, targetSpec)
  if (!sources || !targets) return unreachable('invalid-node', { algorithm })
  const { costs, hScale } = resolveCosts(graph, metric, constraints)

  const exitCost = new Map()
  for (const t of targets) if (!exitCost.has(t.node) || t.cost < exitCost.get(t.node)) exitCost.set(t.node, t.cost)

  const { x, y, offsets, target } = graph
  const rate = heuristic ? graph.minCostRate(metric) * hScale : 0
  const tx = targets.map((t) => x[t.node]), ty = targets.map((t) => y[t.node])
  const h = rate === 0
    ? () => 0
    : tx.length === 1
      ? (v) => Math.hypot(x[v] - tx[0], y[v] - ty[0]) * rate
      : (v) => {
        let best = Infinity
        for (let i = 0; i < tx.length; i++) {
          const d = Math.hypot(x[v] - tx[i], y[v] - ty[i])
          if (d < best) best = d
        }
        return best * rate
      }

  const ws = workspaceFor(graph, 'f')
  ws.begin()
  const heap = ws.heap
  for (const s of sources) {
    if (s.cost < ws.getG(s.node)) {
      ws.setG(s.node, s.cost, -1)
      heap.set(s.node, s.cost + h(s.node), -s.cost)
    }
  }

  let best = Infinity, bestNode = -1
  let expanded = 0, relaxed = 0, maxFrontier = heap.size
  while (heap.size) {
    if (heap.peekKey1() >= best || heap.peekKey1() > maxCost) break
    const u = heap.pop()
    ws.close(u)
    expanded++
    const gu = ws.g[u]
    const exit = exitCost.get(u)
    if (exit !== undefined && gu + exit < best) { best = gu + exit; bestNode = u }
    for (let e = offsets[u]; e < offsets[u + 1]; e++) {
      const c = costs[e]
      if (c === Infinity) continue
      const v = target[e]
      if (ws.isClosed(v)) continue
      const ng = gu + c
      if (ng < ws.getG(v)) {
        ws.setG(v, ng, e)
        heap.set(v, ng + h(v), -ng)
        relaxed++
      }
    }
    if (heap.size > maxFrontier) maxFrontier = heap.size
  }

  const stats = { expanded, relaxed, maxFrontier, ms: performance.now() - t0 }
  if (bestNode === -1) return unreachable('unreachable', { algorithm, stats })
  if (best > maxCost) return unreachable('exceeds-budget', { algorithm, stats, cost: best })
  const { path, edges } = tracePath(graph, ws, bestNode)
  return { found: true, algorithm, metric, path, edges, cost: best, ...measureEdges(graph, edges), stats }
}

export function astar(graph, source, target, opts = {}) {
  return bestFirst(graph, source, target, { ...opts, heuristic: true, algorithm: 'astar' })
}

export function dijkstra(graph, source, target, opts = {}) {
  return bestFirst(graph, source, target, { ...opts, heuristic: false, algorithm: 'dijkstra' })
}

/**
 * One-to-all (or one-to-many) shortest distances. With `targets`, stops once
 * all are settled. With `reverse`, distances are *to* the source over
 * incoming edges (what a distance-matrix column needs).
 * Returns { dist: Float64Array, prevEdge: Int32Array, settled }.
 */
export function shortestPathTree(graph, source, { metric = 'distance', constraints, targets, reverse = false, maxCost = Infinity } = {}) {
  const sources = endpoints(graph, source)
  if (!sources) throw new Error(`invalid source ${JSON.stringify(source)}`)
  const { costs } = resolveCosts(graph, metric, constraints)
  const n = graph.nodeCount
  const dist = new Float64Array(n).fill(Infinity)
  const prevEdge = new Int32Array(n).fill(-1)
  const ws = workspaceFor(graph, reverse ? 'tree-r' : 'tree-f')
  ws.begin()
  const heap = ws.heap
  for (const s of sources) if (s.cost < dist[s.node]) { dist[s.node] = s.cost; heap.set(s.node, s.cost) }
  let remaining = targets ? new Set(targets) : null
  let settled = 0
  const { offsets, target, rOffsets, rEdges, source: src } = graph
  while (heap.size) {
    if (heap.peekKey1() > maxCost) break
    const u = heap.pop()
    ws.close(u)
    settled++
    if (remaining) { remaining.delete(u); if (!remaining.size) break }
    const du = dist[u]
    const lo = reverse ? rOffsets[u] : offsets[u], hi = reverse ? rOffsets[u + 1] : offsets[u + 1]
    for (let i = lo; i < hi; i++) {
      const e = reverse ? rEdges[i] : i
      const c = costs[e]
      if (c === Infinity) continue
      const v = reverse ? src[e] : target[e]
      if (ws.isClosed(v)) continue
      if (du + c < dist[v]) { dist[v] = du + c; prevEdge[v] = e; heap.set(v, du + c) }
    }
  }
  return { dist, prevEdge, settled }
}
