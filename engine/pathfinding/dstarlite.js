// D* Lite (Koenig & Likhachev, 2002) — incremental replanning.
//
// The search runs backward from the goal, maintaining for every node g (the
// current cost-to-goal estimate) and rhs (a one-step lookahead:
// min over out-edges of c(u,v) + g(v)). A node is consistent when g = rhs.
// When edge costs change, only the edges' source nodes are re-evaluated and
// only the inconsistent region is repaired, instead of searching from scratch.
// When the agent moves, the heuristic origin moves with it; the k_m offset
// keeps already-queued keys valid as lower bounds without re-keying the heap.
//
// Keys are [min(g,rhs) + h(start,u) + k_m, min(g,rhs)], compared
// lexicographically (IndexedMinHeap's two-key mode).
//
// The planner reads the graph's live cost array, so the workflow is:
//   graph.setFactor(e, ...)  →  planner.edgesChanged([e])  →  planner.plan()
// If a change makes some edge cheaper than the heuristic's cost-per-distance
// bound (Graph.minCostRate drops), the heuristic would no longer be
// admissible, so the planner reinitializes instead of repairing.

import { IndexedMinHeap } from './heap.js'
import { unreachable, isNodeId, measureEdges } from './result.js'

export class DStarLite {
  constructor(graph, start, goal, { metric = 'distance' } = {}) {
    if (!isNodeId(graph, start) || !isNodeId(graph, goal)) throw new Error(`D* Lite: invalid start/goal ${start} → ${goal}`)
    this.graph = graph
    this.metric = metric
    this.start = start
    this.goal = goal
    this.stats = { expanded: 0, updates: 0, replans: 0, resets: 0 }
    this._init()
  }

  _init() {
    const n = this.graph.nodeCount
    this.costs = this.graph.costs(this.metric)
    this.rate = this.graph.minCostRate(this.metric)
    this.g = new Float64Array(n).fill(Infinity)
    this.rhs = new Float64Array(n).fill(Infinity)
    this.heap = new IndexedMinHeap(n)
    this.km = 0
    this.last = this.start
    this.rhs[this.goal] = 0
    this._push(this.goal)
    this.dirty = true
  }

  _h(u) {
    const { x, y } = this.graph
    return Math.hypot(x[u] - x[this.start], y[u] - y[this.start]) * this.rate
  }

  _push(u) {
    const m = Math.min(this.g[u], this.rhs[u])
    this.heap.set(u, m + this._h(u) + this.km, m)
  }

  _updateVertex(u) {
    this.stats.updates++
    if (u !== this.goal) {
      const { offsets, target } = this.graph
      let best = Infinity
      for (let e = offsets[u]; e < offsets[u + 1]; e++) {
        const c = this.costs[e]
        if (c === Infinity) continue
        const v = c + this.g[target[e]]
        if (v < best) best = v
      }
      this.rhs[u] = best
    }
    if (this.g[u] !== this.rhs[u]) this._push(u)
    else this.heap.remove(u)
  }

  _updatePredecessors(u) {
    const { rOffsets, rEdges, source } = this.graph
    for (let i = rOffsets[u]; i < rOffsets[u + 1]; i++) this._updateVertex(source[rEdges[i]])
  }

  _computeShortestPath() {
    const { g, rhs, heap } = this
    const s = this.start
    let expanded = 0
    for (;;) {
      if (!heap.size) break
      const ms = Math.min(g[s], rhs[s])
      const sk1 = ms + this.km // h(start, start) = 0
      const k1 = heap.peekKey1(), k2 = heap.peekKey2()
      // With an exact heuristic (straight roads) k1 and sk1 are equal in exact
      // arithmetic but may round either way; treat near-ties as "less" so the
      // repair never stops early. Extra expansions cost time, not correctness.
      const eps = 1e-9 * Math.max(1, Math.abs(sk1))
      const topLess = k1 < sk1 - eps || (k1 <= sk1 + eps && k2 < ms + eps)
      if (!topLess && rhs[s] === g[s]) break
      const u = heap.peek()
      const m = Math.min(g[u], rhs[u])
      const nk1 = m + this._h(u) + this.km
      expanded++
      if (k1 < nk1 || (k1 === nk1 && k2 < m)) {
        heap.set(u, nk1, m) // stale key: re-queue with the current one
      } else if (g[u] > rhs[u]) {
        g[u] = rhs[u]
        heap.remove(u)
        this._updatePredecessors(u)
      } else {
        g[u] = Infinity
        this._updateVertex(u)
        this._updatePredecessors(u)
      }
    }
    this.stats.expanded += expanded
    return expanded
  }

  /** Agent moved to `node` (normally the next node on the current path). */
  moveStart(node) {
    if (!isNodeId(this.graph, node)) throw new Error(`D* Lite: invalid start ${node}`)
    if (node === this.start) return
    this.km += Math.hypot(this.graph.x[this.last] - this.graph.x[node], this.graph.y[this.last] - this.graph.y[node]) * this.rate
    this.last = node
    this.start = node
    this.dirty = true
  }

  /** Costs of these edges changed in the graph (closure, congestion, …). */
  edgesChanged(edgeIds) {
    if (this.graph.costs(this.metric) !== this.costs || this.graph.minCostRate(this.metric) < this.rate) {
      this.stats.resets++
      this._init()
      return
    }
    const seen = new Set()
    for (const e of edgeIds) {
      const u = this.graph.source[e]
      if (seen.has(u)) continue
      seen.add(u)
      this._updateVertex(u)
    }
    this.dirty = true
  }

  /** New destination: the backward search tree is rooted at the goal, so restart. */
  setGoal(goal) {
    if (!isNodeId(this.graph, goal)) throw new Error(`D* Lite: invalid goal ${goal}`)
    this.goal = goal
    this.stats.resets++
    this._init()
  }

  /**
   * Repair the cost-to-goal field (g) without extracting a path. Returns the
   * number of expansions. Simulated agents use this every hop.
   */
  refresh() {
    if (!this.dirty) return 0
    const expanded = this._computeShortestPath()
    this.stats.replans++
    this.dirty = false
    return expanded
  }

  /** (Re)plan and return the current optimal path from start to goal. */
  plan() {
    const t0 = performance.now()
    let expanded = 0
    if (this.dirty) {
      expanded = this._computeShortestPath()
      this.stats.replans++
      this.dirty = false
    }
    const stats = { expanded, ms: 0 }
    const { g, costs } = this
    if (g[this.start] === Infinity) {
      stats.ms = performance.now() - t0
      return unreachable('unreachable', { algorithm: 'dstar-lite', stats })
    }
    const { offsets, target } = this.graph
    const path = [this.start], edges = []
    let u = this.start
    while (u !== this.goal) {
      let bestE = -1, best = Infinity
      for (let e = offsets[u]; e < offsets[u + 1]; e++) {
        const c = costs[e]
        if (c === Infinity) continue
        const v = c + g[target[e]]
        if (v < best) { best = v; bestE = e }
      }
      if (bestE === -1 || path.length > this.graph.nodeCount) {
        stats.ms = performance.now() - t0
        return unreachable('unreachable', { algorithm: 'dstar-lite', stats })
      }
      edges.push(bestE)
      u = target[bestE]
      path.push(u)
    }
    stats.ms = performance.now() - t0
    return { found: true, algorithm: 'dstar-lite', metric: this.metric, path, edges, cost: g[this.start], ...measureEdges(this.graph, edges), stats }
  }
}
