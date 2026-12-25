// Cost model: turns a metric plus movement constraints into the per-edge cost
// array the searches read, and the factor the straight-line heuristic must be
// scaled by to stay admissible.
//
// Constraints (all optional):
//   avoidClasses     road classes never used (names or ids), e.g. ['highway']
//   classMultipliers { highway: 1.5, path: 3 } — preference weights
//   blockedEdges     iterable of edge ids treated as closed
//   blockedNodes     iterable of node ids that may not be entered or left
//   allowedEdge      (e) => boolean predicate, for anything else
//
// Without constraints the graph's live cost cache is returned as-is (no copy),
// so the common case stays O(1) per query.

import { ROAD_CLASS } from '../graph/graph.js'

function classId(c) {
  if (typeof c === 'number') return c
  if (!(c in ROAD_CLASS)) throw new Error(`unknown road class "${c}"`)
  return ROAD_CLASS[c]
}

export function hasConstraints(c) {
  if (!c) return false
  return Boolean(c.avoidClasses?.length || (c.classMultipliers && Object.keys(c.classMultipliers).length) ||
    c.blockedEdges || c.blockedNodes || c.allowedEdge)
}

export function resolveCosts(graph, metric = 'distance', constraints) {
  const live = graph.costs(metric)
  if (!hasConstraints(constraints)) return { costs: live, hScale: 1 }

  const costs = Float64Array.from(live)
  let hScale = 1
  const mult = new Float64Array(5).fill(1)
  for (const [k, v] of Object.entries(constraints.classMultipliers ?? {})) {
    if (!(v > 0)) throw new Error(`class multiplier for ${k} must be > 0`)
    mult[classId(k)] = v
  }
  for (const c of constraints.avoidClasses ?? []) mult[classId(c)] = Infinity
  // The heuristic is admissible for the unweighted metric; any multiplier
  // below 1 makes edges cheaper than that bound, so shrink it to match.
  for (let k = 0; k < mult.length; k++) if (mult[k] < hScale) hScale = mult[k]

  const { roadClass, source, target } = graph
  for (let e = 0; e < costs.length; e++) {
    const m = mult[roadClass[e]]
    if (m !== 1) costs[e] *= m
  }
  for (const e of constraints.blockedEdges ?? []) if (e >= 0 && e < costs.length) costs[e] = Infinity
  if (constraints.blockedNodes) {
    const blocked = new Set(constraints.blockedNodes)
    for (let e = 0; e < costs.length; e++) if (blocked.has(source[e]) || blocked.has(target[e])) costs[e] = Infinity
  }
  if (constraints.allowedEdge) {
    for (let e = 0; e < costs.length; e++) if (!constraints.allowedEdge(e)) costs[e] = Infinity
  }
  return { costs, hScale }
}
