// Seeded scenario builder: turns a few knobs into a concrete, reproducible
// list of simulator inputs (agent spawns, goal changes, closures, traffic
// waves, moving obstacles). The scenario is plain data, so it can be saved,
// diffed and replayed.

import { Rng } from '../util/rng.js'
import { strongComponents } from '../graph/components.js'

export function buildScenario(graph, {
  seed = 1, agents = 10, duration = 1800, closures = 6, closureLength = 300, trafficWaves = 6,
  obstacles = 2, obstacleRouteLength = 8, obstaclePeriod = 20, goalChanges = 3,
} = {}) {
  const rng = new Rng(seed).fork('scenario')
  // Agents spawn and travel inside the largest strongly connected component,
  // so every trip is possible before the environment starts changing.
  const scc = strongComponents(graph)
  const main = []
  for (let v = 0; v < graph.nodeCount; v++) if (scc.label[v] === 0) main.push(v)
  if (main.length < 2) throw new Error('graph too small for a scenario')
  const inputs = []
  const at = (time, event) => inputs.push({ time: Math.round(time * 1000) / 1000, event })

  for (let i = 0; i < agents; i++) {
    const node = rng.pick(main)
    let goal = rng.pick(main)
    if (goal === node) goal = main[(main.indexOf(node) + 1) % main.length]
    at(rng.range(0, duration * 0.2), { type: 'spawn', agent: { id: `agent-${i}`, node, goal, speed: rng.range(0.8, 1.2) } })
  }
  for (let k = 0; k < goalChanges && agents > 0; k++) {
    at(rng.range(duration * 0.2, duration * 0.6), { type: 'set-goal', agent: `agent-${rng.int(agents)}`, goal: rng.pick(main) })
  }
  const roadOf = (e) => {
    const u = graph.source[e], v = graph.target[e]
    const back = graph.edgeId(v, u)
    return back === -1 ? [e] : [Math.min(e, back), Math.max(e, back)]
  }
  for (let k = 0; k < closures; k++) {
    const edges = roadOf(rng.int(graph.edgeCount))
    const t = rng.range(0, duration * 0.7)
    at(t, { type: 'close', edges })
    at(t + closureLength * rng.range(0.5, 1.5), { type: 'open', edges })
  }
  for (let k = 0; k < trafficWaves; k++) {
    const e = rng.int(graph.edgeCount)
    const t = rng.range(0, duration * 0.8)
    at(t, { type: 'traffic', edge: e, factor: Math.round(rng.range(1.5, 5) * 100) / 100 })
    at(t + rng.range(60, 400), { type: 'traffic', edge: e, factor: 1 })
  }
  for (let k = 0; k < obstacles; k++) {
    // A random walk that returns along itself: a patrol route.
    const route = [rng.pick(main)]
    for (let s = 1; s < obstacleRouteLength; s++) {
      const u = route[s - 1]
      const deg = graph.offsets[u + 1] - graph.offsets[u]
      if (!deg) break
      route.push(graph.target[graph.offsets[u] + rng.int(deg)])
    }
    at(rng.range(0, duration * 0.3), { type: 'obstacle-add', obstacle: { id: `obstacle-${k}`, route: [...route, ...route.slice(1, -1).reverse()], period: obstaclePeriod, until: duration } })
  }
  inputs.sort((a, b) => a.time - b.time)
  return { seed, duration, inputs }
}
