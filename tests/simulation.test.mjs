import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Simulator, buildScenario, runScenario, recordSession, replaySession, POLICIES } from '../engine/simulation/index.js'
import { generateCity, buildCityNetwork } from '../engine/generator/index.js'
import { referenceDijkstra } from '../engine/pathfinding/index.js'
import { lineGraph, close } from './helpers.mjs'

const city = generateCity({ seed: 'sim', preset: 'small', complexity: 'moderate' })
const { graph } = buildCityNetwork(city)
const scenario = buildScenario(graph, { seed: 5, agents: 12, duration: 1200, closures: 8, obstacles: 2 })

test('identical seed + inputs ⇒ identical trace and final state', () => {
  const a = runScenario(graph, scenario)
  const b = runScenario(graph, scenario)
  assert.ok(a.summary.events > 50)
  assert.equal(a.summary.traceHash, b.summary.traceHash)
  assert.equal(a.summary.fingerprint, b.summary.fingerprint)
  assert.deepEqual(a.sim.trace, b.sim.trace)
})

test('a different scenario seed gives a different run', () => {
  const other = buildScenario(graph, { seed: 6, agents: 12, duration: 1200, closures: 8, obstacles: 2 })
  assert.notEqual(runScenario(graph, scenario).summary.traceHash, runScenario(graph, other).summary.traceHash)
})

test('incremental (D* Lite) and full replanning produce identical trajectories', () => {
  const inc = runScenario(graph, scenario, { replanning: 'incremental' })
  const full = runScenario(graph, scenario, { replanning: 'full' })
  assert.equal(inc.summary.traceHash, full.summary.traceHash)
  for (const [id, a] of inc.sim.agents) assert.deepEqual(a.history, full.sim.agents.get(id).history, id)
  assert.equal(inc.summary.replans, full.summary.replans)
})

test('every policy is deterministic; the source graph is never mutated', () => {
  const before = graph.factor.slice()
  for (const policy of POLICIES) {
    const a = runScenario(graph, scenario, { policy })
    const b = runScenario(graph, scenario, { policy })
    assert.equal(a.summary.traceHash, b.summary.traceHash, policy)
  }
  assert.deepEqual(graph.factor, before)
})

test('agents follow optimal routes on a static network', () => {
  const sim = new Simulator(graph)
  const s = 0, t = graph.nodeCount - 1
  const ref = referenceDijkstra(graph, s, graph.costs('time')).dist[t]
  sim.spawn(0, { id: 'a', node: s, goal: t })
  sim.run()
  const a = sim.agents.get('a')
  if (ref === Infinity) { assert.equal(a.state, 'waiting'); return }
  assert.equal(a.state, 'arrived')
  assert.ok(close(a.arrivedAt, ref), `${a.arrivedAt} vs ${ref}`)
})

test('closure with no alternative: agent waits (never teleports) and resumes on reopen', () => {
  const g = lineGraph(6)
  const sim = new Simulator(g)
  sim.spawn(0, { id: 'a', node: 0, goal: 5 })
  sim.closeEdges(0.5, sim.roadEdges(3, 4))
  sim.run({ until: 10 })
  const a = sim.agents.get('a')
  assert.equal(a.state, 'waiting', 'no alternative on a line: wait, never teleport')
  assert.equal(a.node, 1, 'agents know the network state, so it stops where the goal became unreachable')
  sim.openEdges(20, sim.roadEdges(3, 4))
  sim.run()
  assert.equal(a.state, 'arrived')
  assert.equal(a.arrivedAt, 24) // waited at node 1 until t=20, then 4 unit edges
  assert.deepEqual(a.history, [0, 1, 2, 3, 4, 5])
})

test('layers combine: reopening a closure keeps an obstacle block in place', () => {
  const g = lineGraph(4)
  const sim = new Simulator(g)
  const road = sim.roadEdges(1, 2)
  sim.addObstacle(0, { id: 'o', route: [2], period: 1 })
  sim.closeEdges(0, road)
  sim.openEdges(1, road)
  sim.run()
  for (const e of road) assert.equal(sim.graph.factor[e], Infinity, 'still blocked by obstacle')
  assert.equal(g.factor[road[0]], 1, 'input graph untouched')
})

test('dynamic destination change mid-trip', () => {
  const g = lineGraph(10)
  const sim = new Simulator(g)
  sim.spawn(0, { id: 'a', node: 0, goal: 9 })
  sim.setGoal(3.5, 'a', 1)
  sim.run()
  const a = sim.agents.get('a')
  assert.equal(a.state, 'arrived')
  assert.equal(a.node, 1)
  assert.deepEqual(a.history, [0, 1, 2, 3, 4, 3, 2, 1]) // commits to edge 3→4 first
})

test('pause / resume yields the same result as an uninterrupted run', () => {
  const whole = runScenario(graph, scenario)
  const sim = new Simulator(graph, { seed: scenario.seed })
  for (const { time, event } of scenario.inputs) sim.schedule(time, event)
  let n = 0
  sim.onEvent(() => { if (++n % 37 === 0) sim.pause() })
  while (sim.queue.size) sim.resume()
  assert.equal(sim.summary().traceHash, whole.summary.traceHash)
})

test('snapshot mid-run and restore → identical continuation', () => {
  const sim = new Simulator(graph, { seed: scenario.seed })
  for (const { time, event } of scenario.inputs) sim.schedule(time, event)
  sim.run({ until: 400 })
  const snap = JSON.parse(JSON.stringify(sim.snapshot()))
  sim.run()
  const restored = Simulator.restore(graph, snap)
  restored.run()
  assert.equal(restored.fingerprint(), sim.fingerprint())
  assert.equal(restored.traceHash, sim.traceHash)
})

test('replay from recorded inputs reproduces the run', () => {
  const { sim } = runScenario(graph, scenario)
  const again = Simulator.replay(graph, { config: sim.config, inputs: sim.inputs })
  assert.equal(again.fingerprint(), sim.fingerprint())
})

test('invalid inputs are rejected up front', () => {
  const sim = new Simulator(lineGraph(3))
  assert.throws(() => sim.spawn(0, { id: 'x', node: 7, goal: 0 }), /valid nodes/)
  assert.throws(() => sim.closeEdges(0, [999]), /edge ids/)
  assert.throws(() => sim.setTraffic(0, 0, -1), /factor/)
  assert.throws(() => sim.schedule(0, { type: 'teleport' }), /unknown/)
  sim.run({ until: 5 })
  assert.throws(() => sim.spawn(1, { id: 'late', node: 0, goal: 1 }), /past/)
  assert.throws(() => new Simulator(lineGraph(2), { policy: 'chaos' }), /policy/)
})

test('session recording: crash recovery and checkpoint verification', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-session-'))
  try {
    const sim = new Simulator(graph, { seed: scenario.seed })
    const rec = recordSession(dir, sim, { scenario: { city: { seed: 'sim', preset: 'small' } } })
    for (const { time, event } of scenario.inputs) sim.schedule(time, event)
    sim.run({ until: 300 }); rec.checkpoint()
    sim.run({ until: 700 }); rec.checkpoint()
    sim.run()
    rec.checkpoint({ snapshot: false }) // only in the log, like a crash before the next snapshot
    rec.close()

    const r = replaySession(dir, graph)
    assert.equal(r.verified.length, 3)
    assert.ok(r.verified.every((v) => v.ok), JSON.stringify(r.verified))
    assert.equal(r.sim.fingerprint(), sim.fingerprint())

    // Simulate a crash mid-append: chop bytes off the log tail.
    const log = path.join(dir, 'events.log')
    const size = fs.statSync(log).size
    fs.truncateSync(log, size - 7)
    const torn = replaySession(dir, graph)
    // The torn record was the final checkpoint: it is dropped, the rest survive.
    assert.equal(torn.state.checkpoints.length, 2)
    assert.equal(torn.verified.length, 2)
    assert.ok(torn.verified.every((v) => v.ok), 'surviving checkpoints still verify')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
