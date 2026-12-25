// Route optimization public interface.
//
//   planJourney(graph, problem)  → plan (see planner.js for the model)
//   planCollectibleRun(graph, snapper, items, opts) — reward-driven tour over
//     map points (collectibles, POIs): snaps each to the road network and
//     makes them optional stops with their reward.

import { planJourney, evaluate, prepare, bruteForce, EXACT_LIMIT } from './planner.js'
import { legMatrix } from './matrix.js'

export { planJourney, evaluate, prepare, bruteForce, legMatrix, EXACT_LIMIT }

export function planCollectibleRun(graph, snapper, items, {
  start, end, maxTime, maxDistance, rewardWeight = 60, timeWeight = 1, distanceWeight = 0,
  mandatory = [], precedence = [], method = 'auto', seed = 1, iterations = 150, windows = true,
} = {}) {
  const nodeOf = (p) => (Number.isInteger(p) ? p : snapper.nearestNode(p.x, p.y))
  const stops = []
  const unsnapped = []
  for (const it of items) {
    const node = nodeOf(it)
    if (node === -1) { unsnapped.push(it.id); continue }
    stops.push({
      id: it.id, node, reward: it.reward ?? 0, mandatory: mandatory.includes(it.id),
      service: it.service ?? 0, window: windows ? it.window ?? null : null,
    })
  }
  const plan = planJourney(graph, {
    start: nodeOf(start), end: end === undefined ? undefined : nodeOf(end), stops, method, seed, iterations,
    precedence: precedence.filter(([a, b]) => stops.some((s) => s.id === a) && stops.some((s) => s.id === b)),
    weights: { time: timeWeight, distance: distanceWeight, reward: rewardWeight },
    budget: { maxTime: maxTime ?? Infinity, maxDistance: maxDistance ?? Infinity },
  })
  return { ...plan, unsnapped }
}
