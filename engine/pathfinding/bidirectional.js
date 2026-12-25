// Bidirectional search: a forward search from the source over outgoing edges
// and a backward search from the target over incoming edges, meeting in the
// middle. Both read the same per-edge cost array, so one-way streets and
// closures are respected identically in each direction.
//
// Plain mode (bidirectional Dijkstra) is exact for any non-negative costs,
// including multi-point sources/targets. Stop rule: once
// topF + topB ≥ μ (best meeting cost seen), no undiscovered path can be
// shorter.
//
// Heuristic mode (bidirectional A*) uses the average potential
// p(v) = (h_t(v) − h_s(v)) / 2 for the forward side and −p(v) for the
// backward side. Both sides then run Dijkstra on the same reduced costs
// c(u,v) − p(u) + p(v) ≥ 0, and the stop rule becomes keyF + keyB ≥ μ.
// It needs a single source and target node with zero entry costs.

import { workspaceFor } from './workspace.js'
import { unreachable, endpoints, measureEdges } from './result.js'
import { resolveCosts } from './constraints.js'

export function bidirectional(graph, sourceSpec, targetSpec, { metric = 'distance', constraints, heuristic = false, maxCost = Infinity } = {}) {
  const algorithm = heuristic ? 'bidirectional-astar' : 'bidirectional'
  const t0 = performance.now()
  const sources = endpoints(graph, sourceSpec)
  const targets = endpoints(graph, targetSpec)
  if (!sources || !targets) return unreachable('invalid-node', { algorithm })
  if (heuristic && (sources.length !== 1 || targets.length !== 1 || sources[0].cost || targets[0].cost)) {
    return bidirectional(graph, sourceSpec, targetSpec, { metric, constraints, heuristic: false, maxCost })
  }
  const { costs, hScale } = resolveCosts(graph, metric, constraints)
  const { x, y, offsets, target, rOffsets, rEdges, source } = graph

  let pot = () => 0
  if (heuristic) {
    const rate = graph.minCostRate(metric) * hScale
    const s = sources[0].node, t = targets[0].node
    const sx = x[s], sy = y[s], tx = x[t], ty = y[t]
    pot = (v) => 0.5 * rate * (Math.hypot(x[v] - tx, y[v] - ty) - Math.hypot(x[v] - sx, y[v] - sy))
  }

  const F = workspaceFor(graph, 'f')
  const B = workspaceFor(graph, 'b')
  F.begin(); B.begin()
  for (const s of sources) if (s.cost < F.getG(s.node)) { F.setG(s.node, s.cost, -1); F.heap.set(s.node, s.cost + pot(s.node)) }
  for (const t of targets) if (t.cost < B.getG(t.node)) { B.setG(t.node, t.cost, -1); B.heap.set(t.node, t.cost - pot(t.node)) }

  let mu = Infinity, meet = -1
  for (const s of sources) {
    const total = F.getG(s.node) + B.getG(s.node)
    if (total < mu) { mu = total; meet = s.node }
  }

  let expanded = 0, relaxed = 0
  while (F.heap.size && B.heap.size) {
    if (F.heap.peekKey1() + B.heap.peekKey1() >= mu) break
    const forward = F.heap.size <= B.heap.size
    const S = forward ? F : B, O = forward ? B : F
    const u = S.heap.pop()
    S.close(u)
    expanded++
    const gu = S.g[u]
    const lo = forward ? offsets[u] : rOffsets[u], hi = forward ? offsets[u + 1] : rOffsets[u + 1]
    for (let i = lo; i < hi; i++) {
      const e = forward ? i : rEdges[i]
      const c = costs[e]
      if (c === Infinity) continue
      const v = forward ? target[e] : source[e]
      if (S.isClosed(v)) continue
      const ng = gu + c
      if (ng < S.getG(v)) {
        S.setG(v, ng, e)
        S.heap.set(v, ng + (forward ? pot(v) : -pot(v)))
        relaxed++
      }
      const total = ng + O.getG(v)
      if (total < mu) { mu = total; meet = v }
    }
  }

  const stats = { expanded, relaxed, ms: performance.now() - t0 }
  if (meet === -1 || mu === Infinity) return unreachable('unreachable', { algorithm, stats })
  if (mu > maxCost) return unreachable('exceeds-budget', { algorithm, stats, cost: mu })

  // Stitch: source …→ meet from F's tree, meet →… target from B's tree.
  const edges = []
  for (let v = meet, guard = 0; F.prevEdge[v] !== -1 && guard <= graph.nodeCount; guard++) {
    const e = F.prevEdge[v]
    edges.push(e)
    v = source[e]
  }
  edges.reverse()
  for (let v = meet, guard = 0; B.prevEdge[v] !== -1 && guard <= graph.nodeCount; guard++) {
    const e = B.prevEdge[v]
    edges.push(e)
    v = target[e]
  }
  const path = edges.length ? [source[edges[0]], ...edges.map((e) => target[e])] : [meet]
  return { found: true, algorithm, metric, path, edges, cost: mu, ...measureEdges(graph, edges), stats }
}
