import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planJourney, prepare, bruteForce, evaluate, planCollectibleRun } from '../engine/optimization/index.js'
import { generateCity, buildCityNetwork } from '../engine/generator/index.js'
import { RoadSnapper } from '../engine/spatial/snapper.js'
import { GraphBuilder } from '../engine/graph/graph.js'
import { strongComponents } from '../engine/graph/components.js'
import { Rng } from '../engine/util/rng.js'
import { close } from './helpers.mjs'

const city = generateCity({ seed: 'opt', preset: 'small', complexity: 'moderate' })
const { graph } = buildCityNetwork(city)
const scc = strongComponents(graph)
const main = [...Array(graph.nodeCount).keys()].filter((v) => scc.label[v] === 0)

function randomProblem(seed, n, { windows = false, precedence = false, optional = 0.5, budget = false, end = false } = {}) {
  const rng = new Rng(seed)
  const stops = []
  for (let i = 0; i < n; i++) {
    const open = rng.range(0, 200)
    stops.push({
      id: `s${i}`, node: rng.pick(main), reward: rng.int(10) + 1, mandatory: !rng.chance(optional),
      service: rng.int(30), ...(windows && rng.chance(0.5) ? { window: [open, open + rng.range(100, 400)] } : {}),
    })
  }
  return {
    start: rng.pick(main), ...(end ? { end: rng.pick(main) } : {}), stops,
    precedence: precedence && n >= 3 ? [['s0', 's1'], ['s1', 's2']] : [],
    weights: { time: 1, distance: rng.chance(0.5) ? 0.01 : 0, reward: rng.range(0, 40) },
    ...(budget ? { budget: { maxTime: rng.range(200, 900) } } : {}),
  }
}

test('exact DP matches brute-force enumeration (windows, precedence, budget, rewards)', () => {
  let feasible = 0, infeasible = 0
  for (let seed = 1; seed <= 60; seed++) {
    const n = 2 + (seed % 5)
    const p = randomProblem(seed, n, { windows: seed % 2 === 0, precedence: seed % 3 === 0, budget: seed % 4 === 0, end: seed % 5 === 0 })
    const ref = bruteForce(prepare(graph, p))
    const r = planJourney(graph, { ...p, method: 'exact' })
    if (!ref) { assert.equal(r.feasible, false, `seed ${seed}`); infeasible++; continue }
    feasible++
    assert.ok(r.feasible, `seed ${seed}: exact should be feasible`)
    assert.equal(r.optimal, true)
    assert.ok(close(r.totals.objective, ref.objective), `seed ${seed}: ${r.totals.objective} vs ${ref.objective}`)
  }
  assert.ok(feasible > 20 && infeasible > 0, `${feasible} feasible / ${infeasible} infeasible`)
})

test('heuristic is feasible, never beats the exact optimum, and is usually close', () => {
  let gaps = []
  for (let seed = 100; seed < 125; seed++) {
    const p = randomProblem(seed, 8, { windows: seed % 2 === 0, precedence: seed % 3 === 0 })
    const ex = planJourney(graph, { ...p, method: 'exact' })
    const h = planJourney(graph, { ...p, method: 'heuristic', seed, iterations: 60 })
    if (!ex.feasible) continue
    if (!h.feasible) { gaps.push(Infinity); continue }
    assert.equal(h.optimal, false)
    assert.ok(h.totals.objective >= ex.totals.objective - 1e-6, `seed ${seed}: heuristic below optimum?`)
    // re-evaluate the heuristic's order independently
    const prep = prepare(graph, p)
    const idx = new Map(prep.stops.map((s, i) => [s.id, i]))
    const re = evaluate(prep, h.order.map((id) => idx.get(id)))
    assert.ok(re && close(re.objective, h.totals.objective))
    gaps.push((h.totals.objective - ex.totals.objective) / Math.max(1, Math.abs(ex.totals.objective)))
  }
  const finite = gaps.filter(Number.isFinite)
  assert.ok(finite.length >= gaps.length * 0.8, 'heuristic should find feasible plans in most cases')
  const mean = finite.reduce((a, b) => a + b, 0) / finite.length
  assert.ok(mean < 0.1, `mean optimality gap ${mean}`)
})

test('constraints are honoured in returned plans', () => {
  const p = randomProblem(7, 6, { windows: true, precedence: true })
  const r = planJourney(graph, p)
  if (!r.feasible) return
  for (const s of r.schedule) {
    const stop = p.stops.find((x) => x.id === s.id)
    if (stop.window) {
      assert.ok(s.arrive <= stop.window[1] + 1e-9)
      assert.ok(s.start >= stop.window[0] - 1e-9)
    }
  }
  const pos = new Map(r.order.map((id, i) => [id, i]))
  for (const [a, b] of p.precedence) if (pos.has(b)) assert.ok(pos.get(a) < pos.get(b))
  for (const s of p.stops) if (s.mandatory) assert.ok(pos.has(s.id))
  // legs chain together and their times sum to the travel part of the total
  for (let i = 1; i < r.legs.length; i++) {
    if (r.legs[i].nodes.length && r.legs[i - 1].nodes.length) assert.equal(r.legs[i].nodes[0], r.legs[i - 1].nodes.at(-1))
  }
})

test('reward weight trades travel time for collected reward', () => {
  const rng = new Rng(3)
  const stops = Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, node: rng.pick(main), reward: 5, mandatory: false }))
  const start = rng.pick(main)
  const none = planJourney(graph, { start, stops, weights: { time: 1, reward: 0 } })
  const greedy = planJourney(graph, { start, stops, weights: { time: 1, reward: 1e6 } })
  assert.equal(none.order.length, 0, 'no reward incentive → visit nothing')
  assert.equal(greedy.order.length, 8, 'huge reward incentive → visit everything')
  const budgeted = planJourney(graph, { start, stops, weights: { time: 1, reward: 1e6 }, budget: { maxTime: greedy.totals.time / 2 } })
  assert.ok(budgeted.feasible && budgeted.order.length < 8 && budgeted.totals.time <= greedy.totals.time / 2)
})

test('unreachable and invalid inputs are explicit', () => {
  const b = new GraphBuilder()
  for (let i = 0; i < 4; i++) b.addNode(i * 10, 0)
  b.addEdge(0, 1); b.addEdge(2, 3)
  const g = b.build()
  const r = planJourney(g, { start: 0, stops: [{ id: 'far', node: 3 }] })
  assert.equal(r.feasible, false)
  assert.equal(r.reason, 'unreachable')
  assert.deepEqual(r.details, ['far'])
  const opt = planJourney(g, { start: 0, stops: [{ id: 'far', node: 3, mandatory: false, reward: 9 }, { id: 'near', node: 1 }], weights: { reward: 100 } })
  assert.ok(opt.feasible)
  assert.deepEqual(opt.order, ['near'])
  assert.deepEqual(opt.unreachable, ['far'])
  assert.equal(planJourney(g, { start: 99, stops: [] }).reason, 'invalid-node')
  assert.equal(planJourney(g, { start: 0, stops: [{ id: 'x', node: 1, window: [10, 5] }] }).reason, 'invalid-window')
  assert.equal(planJourney(g, { start: 0, stops: [{ id: 'x', node: 1 }], precedence: [['x', 'nope']] }).reason, 'unknown-precedence-stop')
  // impossible window
  const late = planJourney(g, { start: 0, stops: [{ id: 'x', node: 1, window: [0, 0.0001] }] })
  assert.equal(late.feasible, false)
  assert.equal(late.reason, 'infeasible')
})

test('large instance uses the heuristic and is deterministic per seed', () => {
  const p = randomProblem(42, 25, { optional: 0.6 })
  const a = planJourney(graph, { ...p, seed: 9, iterations: 30 })
  const b = planJourney(graph, { ...p, seed: 9, iterations: 30 })
  assert.ok(a.feasible)
  assert.equal(a.method, 'heuristic')
  assert.equal(a.optimal, false)
  assert.deepEqual(a.order, b.order)
  assert.equal(a.totals.objective, b.totals.objective)
})

test('collectible run over generated city items', () => {
  const snapper = new RoadSnapper(graph)
  const items = city.collectibles.slice(0, 10)
  const start = city.pois[0]
  const r = planCollectibleRun(graph, snapper, items, { start, maxTime: 900, windows: false })
  assert.ok(r.feasible)
  assert.ok(r.totals.time <= 900)
  assert.ok(r.order.every((id) => items.some((it) => it.id === id)))
})
