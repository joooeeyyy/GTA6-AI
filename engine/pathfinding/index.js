// Public pathfinding interface.
//
//   findPath(graph, source, target, { algorithm, metric, constraints, maxCost })
//     source/target: node id, or [{ node, cost }] entry points
//     → { found, path, edges, cost, distance, time, stats } | { found: false, reason }
//
//   compareAlgorithms(graph, source, target, opts) runs every exact graph
//   algorithm on the same query and reports whether their costs agree.
//
// Optimality: astar, dijkstra, bidirectional, bidirectional-astar and
// dstar-lite all return minimum-cost paths under the cost model (non-negative
// costs, admissible/consistent straight-line heuristic). jps/gridAstar
// (grid-only, see jps.js) are optimal for their movement model.

import { astar, dijkstra, shortestPathTree, bestFirst } from './astar.js'
import { bidirectional } from './bidirectional.js'
import { DStarLite } from './dstarlite.js'
import { jps, gridAstar } from './jps.js'
import { referenceDijkstra, floydWarshall } from './reference.js'
import { resolveCosts } from './constraints.js'
import { unreachable, isNodeId } from './result.js'

export { astar, dijkstra, bidirectional, DStarLite, jps, gridAstar, shortestPathTree, bestFirst, referenceDijkstra, floydWarshall, resolveCosts, unreachable }
export { BinaryHeap, IndexedMinHeap } from './heap.js'
export { routeBetweenPoints, pathGeometry, validatePoint } from './route.js'

export const GRAPH_ALGORITHMS = ['astar', 'dijkstra', 'bidirectional', 'bidirectional-astar', 'dstar-lite']

export function findPath(graph, source, target, opts = {}) {
  const { algorithm = 'astar' } = opts
  if (!graph || graph.nodeCount === 0) return unreachable('invalid-node', { algorithm, message: 'empty graph' })
  switch (algorithm) {
    case 'astar': return astar(graph, source, target, opts)
    case 'dijkstra': return dijkstra(graph, source, target, opts)
    case 'bidirectional': return bidirectional(graph, source, target, { ...opts, heuristic: false })
    case 'bidirectional-astar': return bidirectional(graph, source, target, { ...opts, heuristic: true })
    case 'dstar-lite': {
      if (!isNodeId(graph, source) || !isNodeId(graph, target)) return unreachable('invalid-node', { algorithm })
      if (opts.constraints) return unreachable('unsupported', { algorithm, message: 'D* Lite reads live graph costs; apply constraints as edge factors' })
      return new DStarLite(graph, source, target, opts).plan()
    }
    default: throw new Error(`unknown algorithm "${algorithm}" (expected one of ${GRAPH_ALGORITHMS.join(', ')})`)
  }
}

export function compareAlgorithms(graph, source, target, { algorithms = GRAPH_ALGORITHMS, ...opts } = {}) {
  const rows = algorithms.map((algorithm) => {
    const t0 = performance.now()
    const r = findPath(graph, source, target, { ...opts, algorithm })
    return {
      algorithm, found: r.found, reason: r.reason, cost: r.cost, hops: r.edges.length,
      expanded: r.stats?.expanded ?? null, ms: performance.now() - t0,
    }
  })
  const costs = rows.filter((r) => r.found).map((r) => r.cost)
  const allFound = rows.every((r) => r.found), noneFound = rows.every((r) => !r.found)
  const tol = 1e-9 * Math.max(1, ...costs.filter(Number.isFinite))
  const agree = (allFound && costs.every((c) => Math.abs(c - costs[0]) <= tol)) || noneFound
  return { rows, agree }
}
