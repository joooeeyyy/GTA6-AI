// Coordinate-to-coordinate routing: validate the points, snap each to the
// nearest usable road, enter/leave the graph part-way along those segments,
// and run the chosen node-level search.
//
// Every failure is explicit (see result.js). In particular a point with no
// road within `maxSnapDistance`, or a pair of points in disconnected parts of
// the network, yields found: false — never a straight line.

import { findPath } from './index.js'
import { unreachable } from './result.js'

/**
 * Entry points for leaving a snapped point: travelling toward v uses the
 * forward edge u→v for the remaining (1 − t) of it, toward u uses v→u for t.
 */
function departures(graph, snap, costs) {
  const out = []
  if (snap.forward !== -1) out.push({ node: snap.v, cost: (1 - snap.t) * costs[snap.forward] })
  if (snap.backward !== -1) out.push({ node: snap.u, cost: snap.t * costs[snap.backward] })
  return out.filter((p) => p.cost !== Infinity && !Number.isNaN(p.cost))
}

/** Exit points for arriving at a snapped point (mirror of departures). */
function arrivals(graph, snap, costs) {
  const out = []
  if (snap.forward !== -1) out.push({ node: snap.u, cost: snap.t * costs[snap.forward] })
  if (snap.backward !== -1) out.push({ node: snap.v, cost: (1 - snap.t) * costs[snap.backward] })
  return out.filter((p) => p.cost !== Infinity && !Number.isNaN(p.cost))
}

export function validatePoint(graph, p, margin) {
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return 'invalid-coordinate'
  const b = graph.bounds()
  if (p.x < b.minX - margin || p.x > b.maxX + margin || p.y < b.minY - margin || p.y > b.maxY + margin) return 'out-of-bounds'
  return null
}

/**
 * Route between two points { x, y }.
 * Options: algorithm, metric, constraints, maxSnapDistance (default 250),
 * boundsMargin (default = maxSnapDistance).
 * Returns the findPath result plus { from, to, snapFrom, snapTo, geometry }.
 */
export function routeBetweenPoints(graph, snapper, from, to, {
  algorithm = 'astar', metric = 'distance', constraints, maxSnapDistance = 250, boundsMargin,
} = {}) {
  const margin = boundsMargin ?? maxSnapDistance
  for (const p of [from, to]) {
    const bad = validatePoint(graph, p, margin)
    if (bad) return unreachable(bad, { from, to })
  }
  const snapFrom = snapper.snap(from.x, from.y, { maxDistance: maxSnapDistance })
  const snapTo = snapper.snap(to.x, to.y, { maxDistance: maxSnapDistance })
  if (!snapFrom || !snapTo) {
    return unreachable('no-road-nearby', { from, to, snapFrom, snapTo, message: `no open road within ${maxSnapDistance} of ${!snapFrom ? 'origin' : 'destination'}` })
  }

  const costs = graph.costs(metric)
  const sources = departures(graph, snapFrom, costs)
  const targets = arrivals(graph, snapTo, costs)

  // Both points on the same road: driving straight along it may beat any
  // detour through the endpoints (and the endpoint search can't see it).
  let direct = null
  if (snapFrom.u === snapTo.u && snapFrom.v === snapTo.v) {
    const dt = snapTo.t - snapFrom.t
    const e = dt >= 0 ? snapFrom.forward : snapFrom.backward
    if (e !== -1 && costs[e] !== Infinity) direct = { cost: Math.abs(dt) * costs[e], edge: e }
  }

  const res = sources.length && targets.length
    ? findPath(graph, sources, targets, { algorithm, metric, constraints })
    : unreachable('unreachable')
  const base = { from, to, snapFrom, snapTo }

  if (direct && (!res.found || direct.cost <= res.cost)) {
    const g = graph, e = direct.edge
    const len = g.length[e] * Math.abs(snapTo.t - snapFrom.t)
    return {
      found: true, algorithm, metric, path: [], edges: [], cost: direct.cost,
      distance: len, time: (len / g.speed[e]) * g.factor[e], stats: res.stats ?? {},
      ...base, geometry: [{ x: snapFrom.x, y: snapFrom.y }, { x: snapTo.x, y: snapTo.y }],
    }
  }
  if (!res.found) return { ...res, ...base }

  const geometry = [{ x: snapFrom.x, y: snapFrom.y }]
  for (const v of res.path) geometry.push({ x: graph.x[v], y: graph.y[v] })
  geometry.push({ x: snapTo.x, y: snapTo.y })

  // Add the partial-segment lengths at each end to distance/time.
  const first = res.path[0], last = res.path[res.path.length - 1]
  const partial = (snap, node, leaving) => {
    const toV = node === snap.v
    const e = leaving ? (toV ? snap.forward : snap.backward) : (toV ? snap.backward : snap.forward)
    if (e === -1) return { d: 0, t: 0 }
    const frac = leaving ? (toV ? 1 - snap.t : snap.t) : (toV ? 1 - snap.t : snap.t)
    const d = graph.length[e] * frac
    return { d, t: (d / graph.speed[e]) * graph.factor[e] }
  }
  const a = partial(snapFrom, first, true), b = partial(snapTo, last, false)
  return { ...res, ...base, distance: res.distance + a.d + b.d, time: res.time + a.t + b.t, geometry }
}

/** Node path → polyline. */
export function pathGeometry(graph, path) {
  return path.map((v) => ({ x: graph.x[v], y: graph.y[v] }))
}
