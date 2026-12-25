import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Quadtree } from '../engine/spatial/quadtree.js'
import { LinearIndex } from '../engine/spatial/linear.js'
import { RoadSnapper } from '../engine/spatial/snapper.js'
import { bruteForceIntersections, gridIntersections, quadtreeIntersections } from '../engine/spatial/intersections.js'
import { generateCity, buildCityNetwork } from '../engine/generator/index.js'
import { Rng } from '../engine/util/rng.js'

const ids = (items) => items.map((i) => i.id ?? i.item.id).sort((a, b) => a - b)

test('quadtree matches the linear index under random insert/remove/move', () => {
  const rng = new Rng(7)
  const qt = new Quadtree({ bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 }, capacity: 4 })
  const lin = new LinearIndex()
  let next = 0
  const live = []
  for (let step = 0; step < 3000; step++) {
    const r = rng.next()
    if (r < 0.5 || !live.length) {
      // Some points fall outside the initial bounds → root must grow.
      const x = rng.range(-50, 200), y = rng.range(-50, 200)
      qt.insertPoint(next, x, y); lin.insertPoint(next, x, y); live.push(next++)
    } else if (r < 0.7) {
      const k = rng.int(live.length), id = live[k]
      assert.equal(qt.remove(id), lin.remove(id))
      live.splice(k, 1)
    } else if (r < 0.8) {
      const id = live[rng.int(live.length)]
      const x = rng.range(0, 100), y = rng.range(0, 100)
      const it = { id, minX: x, minY: y, maxX: x, maxY: y }
      qt.update(it); lin.update(it)
    } else {
      const x = rng.range(-60, 210), y = rng.range(-60, 210)
      const box = { minX: x, minY: y, maxX: x + rng.range(0, 60), maxY: y + rng.range(0, 60) }
      assert.deepEqual(ids(qt.queryBox(box)), ids(lin.queryBox(box)))
      const rad = rng.range(0, 40)
      assert.deepEqual(ids(qt.queryRadius(x, y, rad)), ids(lin.queryRadius(x, y, rad)))
      const k = 1 + rng.int(6)
      const a = qt.nearest(x, y, k), b = lin.nearest(x, y, k)
      assert.deepEqual(a.map((h) => h.distance), b.map((h) => h.distance))
    }
    assert.equal(qt.size, lin.size)
  }
  assert.throws(() => qt.insertPoint(live[0] ?? -1, 1, 1), /duplicate/)
  assert.throws(() => qt.insertPoint(99999, NaN, 1), /non-finite/)
})

test('quadtree handles many identical points (depth limit)', () => {
  const qt = new Quadtree({ capacity: 2, maxDepth: 8 })
  for (let i = 0; i < 200; i++) qt.insertPoint(i, 0.5, 0.5)
  assert.equal(qt.queryRadius(0.5, 0.5, 0).length, 200)
  assert.ok(qt.stats().maxDepth <= 8)
})

test('segment intersections: grid and quadtree equal brute force', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const rng = new Rng(seed)
    const segs = Array.from({ length: 200 }, () => {
      const x = rng.range(0, 1000), y = rng.range(0, 1000), a = rng.range(0, Math.PI), l = rng.range(5, 150)
      return { ax: x, ay: y, bx: x + Math.cos(a) * l, by: y + Math.sin(a) * l, level: rng.chance(0.1) ? 1 : 0 }
    })
    const key = (h) => `${h.i}-${h.j}-${h.kind}`
    const ref = bruteForceIntersections(segs).map(key).sort()
    assert.deepEqual(gridIntersections(segs).map(key).sort(), ref)
    assert.deepEqual(quadtreeIntersections(segs).map(key).sort(), ref)
  }
})

test('road snapping: indexed result equals exhaustive scan; closed roads skipped', () => {
  const city = generateCity({ seed: 'snap', preset: 'small', complexity: 'complex' })
  const { graph } = buildCityNetwork(city)
  const fast = new RoadSnapper(graph)
  const slow = new RoadSnapper(graph, { index: 'linear' })
  const rng = new Rng(3)
  const { width, height } = city.meta
  for (let i = 0; i < 400; i++) {
    const x = rng.range(-100, width + 100), y = rng.range(-100, height + 100)
    const a = fast.snap(x, y), b = slow.snap(x, y)
    assert.ok(Math.abs(a.distance - b.distance) < 1e-9, `snap distance at (${x}, ${y})`)
  }
  assert.equal(fast.snap(NaN, 0), null)
  assert.equal(fast.snap(-1e6, -1e6, { maxDistance: 10 }), null)
  // Close the road nearest a point: the snap must move to another road.
  const p = { x: width / 2, y: height / 2 }
  const s = fast.snap(p.x, p.y)
  for (const e of [s.forward, s.backward]) if (e !== -1) graph.closeEdge(e)
  const s2 = fast.snap(p.x, p.y)
  assert.ok(!(s2.u === s.u && s2.v === s.v))
  assert.ok(s2.distance >= s.distance)
  graph.resetDynamicState()
})
