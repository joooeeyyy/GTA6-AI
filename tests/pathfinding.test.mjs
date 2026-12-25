import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  findPath, compareAlgorithms, referenceDijkstra, floydWarshall, DStarLite, jps, gridAstar,
  GRAPH_ALGORITHMS, routeBetweenPoints, resolveCosts, shortestPathTree,
} from '../engine/pathfinding/index.js'
import { GraphBuilder, ROAD_CLASS } from '../engine/graph/graph.js'
import { GridMap, gridToGraph, randomGrid } from '../engine/graph/grid.js'
import { RoadSnapper } from '../engine/spatial/snapper.js'
import { Rng } from '../engine/util/rng.js'
import { randomGraph, lineGraph, close } from './helpers.mjs'

function checkPathConsistent(graph, r, costs) {
  let sum = 0
  for (let i = 0; i < r.edges.length; i++) {
    const e = r.edges[i]
    assert.equal(graph.source[e], r.path[i], 'edge starts at previous path node')
    assert.equal(graph.target[e], r.path[i + 1], 'edge ends at next path node')
    sum += costs[e]
  }
  assert.ok(close(sum, r.cost), `edge costs sum ${sum} == reported ${r.cost}`)
}

test('every algorithm matches reference Dijkstra on random graphs (both metrics)', () => {
  let checked = 0, unreachableSeen = 0
  for (let seed = 1; seed <= 40; seed++) {
    const g = randomGraph(seed, 70)
    const rng = new Rng(seed * 7)
    for (const metric of ['distance', 'time']) {
      const costs = g.costs(metric)
      for (let q = 0; q < 6; q++) {
        const s = rng.int(g.nodeCount), t = rng.int(g.nodeCount)
        const ref = referenceDijkstra(g, s, costs).dist[t]
        for (const algorithm of GRAPH_ALGORITHMS) {
          const r = findPath(g, s, t, { algorithm, metric })
          if (ref === Infinity) {
            assert.equal(r.found, false, `${algorithm} seed ${seed}: expected unreachable`)
            assert.equal(r.reason, 'unreachable')
            assert.equal(r.path.length, 0)
          } else {
            assert.ok(r.found, `${algorithm} seed ${seed} ${s}->${t} should find a path`)
            assert.ok(close(r.cost, ref), `${algorithm} seed ${seed} ${s}->${t}: ${r.cost} vs reference ${ref}`)
            assert.equal(r.path[0], s)
            assert.equal(r.path.at(-1), t)
            checkPathConsistent(g, r, costs)
          }
          checked++
        }
        if (ref === Infinity) unreachableSeen++
      }
    }
  }
  assert.ok(checked > 2000)
  assert.ok(unreachableSeen > 0, 'fixture set should include unreachable pairs')
})

test('reference Dijkstra agrees with Floyd–Warshall', () => {
  for (let seed = 100; seed < 110; seed++) {
    const g = randomGraph(seed, 25)
    const costs = g.costs('distance')
    const fw = floydWarshall(g, costs)
    for (let s = 0; s < g.nodeCount; s++) {
      const { dist } = referenceDijkstra(g, s, costs)
      for (let t = 0; t < g.nodeCount; t++) assert.ok(dist[t] === fw[s][t] || close(dist[t], fw[s][t]))
    }
  }
})

test('invalid nodes give explicit errors, not paths', () => {
  const g = lineGraph(5)
  for (const algorithm of GRAPH_ALGORITHMS) {
    for (const bad of [-1, 5, 2.5, NaN, null, '1']) {
      const r = findPath(g, bad, 3, { algorithm })
      assert.equal(r.found, false)
      assert.equal(r.reason, 'invalid-node')
      assert.equal(r.cost, Infinity)
    }
  }
  assert.throws(() => findPath(g, 0, 1, { algorithm: 'teleport' }), /unknown algorithm/)
})

test('source == target is a zero-cost path', () => {
  const g = lineGraph(4)
  for (const algorithm of GRAPH_ALGORITHMS) {
    const r = findPath(g, 2, 2, { algorithm })
    assert.ok(r.found)
    assert.equal(r.cost, 0)
    assert.deepEqual(r.path, [2])
  }
})

test('disconnected components are reported unreachable', () => {
  const b = new GraphBuilder()
  for (let i = 0; i < 6; i++) b.addNode(i, 0)
  b.addEdge(0, 1); b.addEdge(1, 2); b.addEdge(3, 4); b.addEdge(4, 5)
  const g = b.build()
  for (const algorithm of GRAPH_ALGORITHMS) {
    const r = findPath(g, 0, 5, { algorithm })
    assert.equal(r.found, false)
    assert.equal(r.reason, 'unreachable')
  }
})

test('one-way roads are respected', () => {
  const b = new GraphBuilder()
  b.addNode(0, 0); b.addNode(10, 0); b.addNode(5, 20)
  b.addEdge(0, 1, { oneWay: true })                // short way, only 0→1
  b.addEdge(1, 2); b.addEdge(2, 0)                 // long way round
  const g = b.build()
  for (const algorithm of GRAPH_ALGORITHMS) {
    assert.ok(close(findPath(g, 0, 1, { algorithm }).cost, 10))
    const back = findPath(g, 1, 0, { algorithm })
    assert.deepEqual(back.path, [1, 2, 0], algorithm)
    assert.ok(back.cost > 40)
  }
})

test('closures change routes and can make targets unreachable', () => {
  const g = lineGraph(5)
  const e = g.edgeId(2, 3)
  g.closeEdge(e)
  assert.equal(findPath(g, 0, 4).reason, 'unreachable')
  assert.ok(findPath(g, 4, 0).found, 'reverse direction still open')
  g.openEdge(e)
  assert.ok(findPath(g, 0, 4).found)
})

test('weighted routing: time metric prefers fast roads, distance prefers short', () => {
  const b = new GraphBuilder()
  b.addNode(0, 0); b.addNode(100, 0); b.addNode(50, 40)
  b.addEdge(0, 1, { speed: 5 })                     // 100 m at 5 m/s = 20 s
  b.addEdge(0, 2, { speed: 30 }); b.addEdge(2, 1, { speed: 30 }) // ~128 m at 30 m/s ≈ 4.3 s
  const g = b.build()
  assert.deepEqual(findPath(g, 0, 1, { metric: 'distance' }).path, [0, 1])
  assert.deepEqual(findPath(g, 0, 1, { metric: 'time' }).path, [0, 2, 1])
})

test('constraints: avoided classes, blocked nodes/edges, multipliers stay optimal', () => {
  for (let seed = 200; seed < 215; seed++) {
    const g = randomGraph(seed, 60)
    const rng = new Rng(seed)
    const constraints = {
      avoidClasses: ['highway'], blockedNodes: [rng.int(60), rng.int(60)],
      classMultipliers: { local: 1.3, arterial: 0.8 },
    }
    const { costs } = resolveCosts(g, 'distance', constraints)
    for (let q = 0; q < 5; q++) {
      const s = rng.int(60), t = rng.int(60)
      const ref = referenceDijkstra(g, s, costs).dist[t]
      for (const algorithm of ['astar', 'dijkstra', 'bidirectional', 'bidirectional-astar']) {
        const r = findPath(g, s, t, { algorithm, constraints })
        if (ref === Infinity) { assert.equal(r.found, false); continue }
        assert.ok(close(r.cost, ref), `${algorithm} seed ${seed}`)
        for (const e of r.edges) assert.notEqual(g.roadClass[e], ROAD_CLASS.highway)
        for (const v of r.path.slice(1, -1)) assert.ok(!constraints.blockedNodes.includes(v))
      }
    }
  }
})

test('maxCost budget yields exceeds-budget instead of a longer route', () => {
  const g = lineGraph(10)
  const r = findPath(g, 0, 9, { maxCost: 5 })
  assert.equal(r.found, false)
  assert.ok(['exceeds-budget', 'unreachable'].includes(r.reason))
  assert.ok(findPath(g, 0, 9, { maxCost: 9 }).found)
})

test('multi-point sources/targets choose the cheapest combination', () => {
  const g = lineGraph(10)
  const r = findPath(g, [{ node: 0, cost: 0 }, { node: 5, cost: 100 }], [{ node: 9, cost: 0 }, { node: 6, cost: 1 }])
  assert.ok(r.found)
  assert.ok(close(r.cost, 7))
  assert.deepEqual(r.path, [0, 1, 2, 3, 4, 5, 6])
})

test('shortest path tree forward/reverse match reference', () => {
  const g = randomGraph(77, 80)
  const costs = g.costs('distance')
  const fwd = shortestPathTree(g, 3)
  const ref = referenceDijkstra(g, 3, costs).dist
  for (let v = 0; v < g.nodeCount; v++) assert.ok(fwd.dist[v] === ref[v] || close(fwd.dist[v], ref[v]))
  const rev = shortestPathTree(g, 3, { reverse: true })
  for (let v = 0; v < g.nodeCount; v++) {
    const d = referenceDijkstra(g, v, costs).dist[3]
    assert.ok(rev.dist[v] === d || close(rev.dist[v], d))
  }
})

test('compareAlgorithms reports agreement', () => {
  const g = randomGraph(5, 100)
  const { rows, agree } = compareAlgorithms(g, 0, 50)
  assert.equal(rows.length, GRAPH_ALGORITHMS.length)
  assert.ok(agree)
})

test('D* Lite stays optimal through closures, reopenings, congestion and movement', () => {
  for (let seed = 300; seed < 320; seed++) {
    const g = randomGraph(seed, 80, { oneWay: 0.1 })
    const rng = new Rng(seed)
    let s = rng.int(80)
    const t = rng.int(80)
    const planner = new DStarLite(g, s, t)
    for (let step = 0; step < 12; step++) {
      const changed = []
      for (let k = 0; k < 3; k++) {
        const e = rng.int(g.edgeCount)
        g.setFactor(e, rng.chance(0.5) ? Infinity : rng.range(1, 4))
        changed.push(e)
      }
      planner.edgesChanged(changed)
      const r = planner.plan()
      const ref = referenceDijkstra(g, s, g.costs('distance')).dist[t]
      if (ref === Infinity) assert.equal(r.found, false)
      else {
        assert.ok(r.found, `seed ${seed} step ${step}`)
        assert.ok(close(r.cost, ref), `seed ${seed} step ${step}: ${r.cost} vs ${ref}`)
        checkPathConsistent(g, r, g.costs('distance'))
        if (r.path.length > 1) { s = r.path[1]; planner.moveStart(s) }
      }
    }
  }
})

test('D* Lite repairs a change near the agent with far fewer expansions than the initial plan', () => {
  // Wall down the middle with a gap at the bottom: the initial plan must
  // explore a lot. The change happens just ahead of the moving agent, which is
  // the case incremental replanning is designed for.
  const w = 80, h = 80
  const grid = new GridMap(w, h)
  for (let r = 0; r < h - 3; r++) grid.walkable[r * w + 40] = 0
  const { graph, nodeOfCell } = gridToGraph(grid)
  const start = nodeOfCell[2 * w + 2], goal = nodeOfCell[2 * w + 77]
  const planner = new DStarLite(graph, start, goal)
  const first = planner.plan()
  assert.ok(first.found)
  for (let i = 1; i <= 3; i++) planner.moveStart(first.path[i])
  const e = graph.edgeId(first.path[3], first.path[4])
  graph.closeEdge(e)
  planner.edgesChanged([e])
  const second = planner.plan()
  const ref = referenceDijkstra(graph, first.path[3], graph.costs('distance')).dist[goal]
  assert.ok(second.found && close(second.cost, ref))
  assert.ok(second.stats.expanded * 4 < first.stats.expanded, `${second.stats.expanded} vs ${first.stats.expanded}`)
})

test('D* Lite stays correct when the change is near the goal (large repair)', () => {
  const grid = new GridMap(60, 60)
  const { graph } = gridToGraph(grid)
  const planner = new DStarLite(graph, 0, graph.nodeCount - 1)
  const first = planner.plan()
  const e = first.edges[Math.floor(first.edges.length / 2)]
  graph.closeEdge(e)
  planner.edgesChanged([e])
  const second = planner.plan()
  const ref = referenceDijkstra(graph, 0, graph.costs('distance')).dist[graph.nodeCount - 1]
  assert.ok(second.found && close(second.cost, ref))
})

test('JPS and grid A* match Dijkstra on the equivalent graph', () => {
  let found = 0
  for (let seed = 1; seed <= 120; seed++) {
    const rng = new Rng(seed)
    const w = 8 + rng.int(30), h = 8 + rng.int(30)
    const grid = randomGrid(w, h, rng, { obstacleDensity: rng.range(0, 0.4) })
    const { graph, nodeOfCell } = gridToGraph(grid)
    for (let q = 0; q < 4; q++) {
      const a = [rng.int(w), rng.int(h)], b = [rng.int(w), rng.int(h)]
      const sa = nodeOfCell[a[1] * w + a[0]], sb = nodeOfCell[b[1] * w + b[0]]
      const j = jps(grid, a, b), ga = gridAstar(grid, a, b)
      if (sa === -1 || sb === -1) {
        assert.equal(j.found, false); assert.equal(ga.found, false); continue
      }
      const ref = referenceDijkstra(graph, sa, graph.costs('distance')).dist[sb]
      if (ref === Infinity) { assert.equal(j.found, false, `seed ${seed}`); assert.equal(ga.found, false); continue }
      found++
      assert.ok(j.found && close(j.cost, ref), `JPS seed ${seed} ${a}->${b}: ${j.cost} vs ${ref}`)
      assert.ok(ga.found && close(ga.cost, ref), `gridA* seed ${seed}: ${ga.cost} vs ${ref}`)
      // Expanded cell path must be a legal walk with the claimed cost.
      let c = 0
      for (let i = 1; i < j.cells.length; i++) {
        const [c0, r0] = j.cells[i - 1], [c1, r1] = j.cells[i]
        assert.ok(grid.canStep(c0, r0, c1 - c0, r1 - r0), `illegal step seed ${seed}`)
        c += grid.stepCost(c0, r0, c1, r1)
      }
      assert.ok(close(c, j.cost))
    }
  }
  assert.ok(found > 200)
})

test('JPS refuses weighted terrain; grid A* handles it optimally', () => {
  const rng = new Rng(9)
  const grid = randomGrid(25, 25, rng, { obstacleDensity: 0.2, terrain: true })
  grid.walkable[0] = 1; grid.walkable[grid.walkable.length - 1] = 1
  assert.equal(jps(grid, [0, 0], [24, 24]).reason, 'unsupported')
  const { graph, nodeOfCell } = gridToGraph(grid)
  const r = gridAstar(grid, [0, 0], [24, 24])
  const ref = referenceDijkstra(graph, nodeOfCell[0], graph.costs('time')).dist[nodeOfCell[624]]
  if (ref === Infinity) assert.equal(r.found, false)
  else assert.ok(close(r.cost, ref))
})

test('JPS out-of-bounds and blocked endpoints', () => {
  const grid = new GridMap(5, 5)
  grid.walkable[12] = 0
  assert.equal(jps(grid, [-1, 0], [4, 4]).reason, 'out-of-bounds')
  assert.equal(jps(grid, [2, 2], [4, 4]).reason, 'invalid-node')
})

test('routeBetweenPoints: snapping, partial segments, explicit failures', () => {
  const b = new GraphBuilder()
  b.addNode(0, 0); b.addNode(100, 0); b.addNode(100, 100)
  b.addEdge(0, 1); b.addEdge(1, 2)
  const g = b.build()
  const snapper = new RoadSnapper(g)
  const r = routeBetweenPoints(g, snapper, { x: 25, y: 5 }, { x: 95, y: 50 })
  assert.ok(r.found)
  assert.ok(close(r.distance, 75 + 50), `distance ${r.distance}`)
  assert.equal(r.geometry[0].x, 25)
  // same segment, direct
  const d = routeBetweenPoints(g, snapper, { x: 10, y: 0 }, { x: 60, y: 1 })
  assert.ok(d.found && close(d.distance, 50))
  assert.equal(routeBetweenPoints(g, snapper, { x: NaN, y: 0 }, { x: 1, y: 1 }).reason, 'invalid-coordinate')
  assert.equal(routeBetweenPoints(g, snapper, { x: 1e6, y: 0 }, { x: 1, y: 1 }).reason, 'out-of-bounds')
  assert.equal(routeBetweenPoints(g, snapper, { x: 50, y: 60 }, { x: 1, y: 1 }, { maxSnapDistance: 10 }).reason, 'no-road-nearby')
  // a closed road can't be snapped to, and the route never degrades to a line
  g.closeEdge(g.edgeId(1, 2)); g.closeEdge(g.edgeId(2, 1))
  const cut = routeBetweenPoints(g, snapper, { x: 25, y: 5 }, { x: 101, y: 80 }, { maxSnapDistance: 30 })
  assert.equal(cut.found, false)
  assert.equal(cut.geometry, undefined)
})
