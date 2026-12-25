// Structural validation for road graphs. Errors make the graph unsafe to route
// on (broken indices, non-finite values, lengths that would make A* return
// non-optimal routes). Warnings flag data that is legal but suspicious.

import { weakComponents, strongComponents } from './components.js'

const TOL = 1e-6

export function validateGraph(graph, { components = true } = {}) {
  const errors = []
  const warnings = []
  const n = graph.nodeCount, m = graph.edgeCount
  const { offsets, target, length, speed, x, y } = graph
  const report = (list, msg) => { if (list.length < 50) list.push(msg) }

  if (offsets.length !== n + 1) report(errors, `offsets length ${offsets.length} != nodeCount+1 (${n + 1})`)
  if (offsets[0] !== 0 || offsets[n] !== m) report(errors, `offsets must span 0..${m}, got ${offsets[0]}..${offsets[n]}`)
  for (let u = 0; u < n; u++) if (offsets[u + 1] < offsets[u]) { report(errors, `offsets decrease at node ${u}`); break }

  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(x[i]) || !Number.isFinite(y[i])) report(errors, `node ${i} has non-finite coordinates`)
  }

  let selfLoops = 0, parallel = 0, shortEdges = 0
  for (let u = 0; u < n && errors.length < 50; u++) {
    const seen = new Set()
    for (let e = offsets[u]; e < offsets[u + 1]; e++) {
      const v = target[e]
      if (!(v >= 0 && v < n)) { report(errors, `edge ${e} targets missing node ${v}`); continue }
      if (!(length[e] > 0) || !Number.isFinite(length[e])) report(errors, `edge ${e} (${u}->${v}) has invalid length ${length[e]}`)
      if (!(speed[e] > 0) || !Number.isFinite(speed[e])) report(errors, `edge ${e} (${u}->${v}) has invalid speed ${speed[e]}`)
      const straight = Math.hypot(x[v] - x[u], y[v] - y[u])
      if (length[e] + TOL * Math.max(1, straight) < straight) { shortEdges++; report(errors, `edge ${e} (${u}->${v}) length ${length[e]} is shorter than straight-line ${straight.toFixed(3)} (breaks A* admissibility)`) }
      if (v === u) selfLoops++
      if (seen.has(v)) parallel++
      seen.add(v)
    }
  }
  if (selfLoops) warnings.push(`${selfLoops} self-loop edge(s)`)
  if (parallel) warnings.push(`${parallel} parallel duplicate edge(s)`)

  let isolated = 0
  for (let i = 0; i < n; i++) if (graph.outDegree(i) === 0 && graph.inDegree(i) === 0) isolated++
  if (isolated) warnings.push(`${isolated} isolated node(s)`)

  let deadEnds = 0
  for (let i = 0; i < n; i++) if (graph.outDegree(i) === 0 && graph.inDegree(i) > 0) deadEnds++
  if (deadEnds) warnings.push(`${deadEnds} node(s) can be entered but not left (one-way sinks)`)

  const stats = { nodes: n, edges: m, selfLoops, parallel, isolated, sinks: deadEnds, shortEdges }
  if (components && errors.length === 0 && n > 0) {
    const weak = weakComponents(graph)
    const strong = strongComponents(graph)
    stats.weakComponents = weak.count
    stats.largestWeakComponent = weak.sizes[0]
    stats.strongComponents = strong.count
    stats.largestStrongComponent = strong.sizes[0]
    if (weak.count > 1) warnings.push(`${weak.count} disconnected components; largest holds ${weak.sizes[0]} of ${n} nodes`)
    if (strong.sizes[0] < weak.sizes[0]) warnings.push(`one-way restrictions leave ${weak.sizes[0] - strong.sizes[0]} node(s) of the main component not mutually reachable`)
  }
  return { valid: errors.length === 0, errors, warnings, stats }
}
