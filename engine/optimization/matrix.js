// Leg matrix between journey points. One one-to-many Dijkstra per origin
// (stopping once every other point is settled) gives the optimal leg under
// `legMetric`; walking each leg's tree path then measures its distance and
// travel time, so the optimizer can trade them off without re-routing.
//
// Cost: k searches for k points; each is bounded by the farthest point, not
// the whole graph.

import { shortestPathTree } from '../pathfinding/astar.js'

export function legMatrix(graph, nodes, { legMetric = 'time', constraints } = {}) {
  const k = nodes.length
  const time = Array.from({ length: k }, () => new Array(k).fill(Infinity))
  const dist = Array.from({ length: k }, () => new Array(k).fill(Infinity))
  const paths = Array.from({ length: k }, () => new Array(k).fill(null))
  const unique = [...new Set(nodes)]
  for (let a = 0; a < k; a++) {
    const tree = shortestPathTree(graph, nodes[a], { metric: legMetric, constraints, targets: unique })
    for (let b = 0; b < k; b++) {
      if (tree.dist[nodes[b]] === Infinity) continue
      const edges = []
      for (let v = nodes[b], guard = 0; v !== nodes[a] && guard <= graph.nodeCount; guard++) {
        const e = tree.prevEdge[v]
        if (e === -1) break
        edges.push(e)
        v = graph.source[e]
      }
      edges.reverse()
      let d = 0, t = 0
      for (const e of edges) { d += graph.length[e]; t += (graph.length[e] / graph.speed[e]) * graph.factor[e] }
      time[a][b] = t
      dist[a][b] = d
      paths[a][b] = edges
    }
  }
  return { time, dist, paths }
}
