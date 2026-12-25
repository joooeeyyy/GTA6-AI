// Uniform result shape for every pathfinder, so callers (CLI, optimizer,
// simulator, assistant) never have to special-case an algorithm.
//
//   found:  true  → path/edges/cost describe an optimal route under the model
//           false → reason says why; path is empty and cost is Infinity.
//                   There is never a straight-line fallback.
//   reason: 'invalid-node' | 'invalid-coordinate' | 'out-of-bounds'
//           | 'no-road-nearby' | 'unreachable' | 'exceeds-budget'
//           | 'unsupported'

export function unreachable(reason, extra = {}) {
  return { found: false, reason, path: [], edges: [], cost: Infinity, ...extra }
}

/**
 * Walk prevEdge pointers back from `end`. Returns { path, edges }, with path
 * as node ids from the search origin to `end`.
 */
export function tracePath(graph, ws, end) {
  const nodes = [end]
  const edges = []
  let v = end
  for (let guard = 0; guard <= graph.nodeCount; guard++) {
    const e = ws.prevEdge[v]
    if (e === -1) break
    edges.push(e)
    v = graph.source[e]
    nodes.push(v)
  }
  return { path: nodes.reverse(), edges: edges.reverse() }
}

/** Sum of geometric length and travel time along an edge list. */
export function measureEdges(graph, edges) {
  let distance = 0, time = 0
  for (const e of edges) {
    distance += graph.length[e]
    time += (graph.length[e] / graph.speed[e]) * graph.factor[e]
  }
  return { distance, time }
}

export function isNodeId(graph, v) {
  return Number.isInteger(v) && v >= 0 && v < graph.nodeCount
}

/**
 * Normalize a source/target argument: a node id, or an array of
 * { node, cost } entry points (e.g. both ends of a snapped road segment).
 * Returns null if any entry is invalid.
 */
export function endpoints(graph, spec) {
  const list = Array.isArray(spec) ? spec : [{ node: spec, cost: 0 }]
  const out = []
  for (const p of list) {
    if (!isNodeId(graph, p?.node) || !(p.cost >= 0)) return null
    if (p.cost !== Infinity) out.push({ node: p.node, cost: p.cost })
  }
  return out
}
