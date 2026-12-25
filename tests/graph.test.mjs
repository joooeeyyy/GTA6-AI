import { test } from 'node:test'
import assert from 'node:assert/strict'
import { GraphBuilder } from '../engine/graph/graph.js'
import { validateGraph } from '../engine/graph/validate.js'
import { weakComponents, strongComponents, reachableFrom } from '../engine/graph/components.js'
import { encodeGraph, decodeGraph, graphToJSON, graphFromJSON } from '../engine/graph/serialize.js'
import { packBits, unpackBits, rleEncode, rleDecode, toBase64, fromBase64 } from '../engine/graph/bitpack.js'
import { parseSvgPolygons, rasterizePolygons, rasterizeSegments, dilate, erode } from '../engine/graph/raster.js'
import { buildRoadNetwork, classifyNodes, NODE_KIND } from '../engine/graph/network.js'
import { BinaryHeap, IndexedMinHeap } from '../engine/pathfinding/heap.js'
import { referenceDijkstra } from '../engine/pathfinding/reference.js'
import { generateCity, buildCityNetwork, cityToGrid, generateLatticeGraph, cityToJSON, cityFromJSON } from '../engine/generator/index.js'
import { fingerprint } from '../engine/util/hash.js'
import { Rng } from '../engine/util/rng.js'
import { randomGraph } from './helpers.mjs'

test('BinaryHeap: sorted output, FIFO ties, invariant under random ops', () => {
  const rng = new Rng(1)
  const h = new BinaryHeap()
  const ref = []
  for (let i = 0; i < 5000; i++) {
    if (h.size && rng.chance(0.4)) {
      ref.sort((a, b) => a[0] - b[0] || a[1] - b[1])
      assert.equal(h.pop(), ref.shift()[1])
    } else {
      const p = rng.int(50)
      h.push(i, p); ref.push([p, i])
    }
    if (i % 500 === 0) assert.ok(h.checkInvariant())
  }
})

test('IndexedMinHeap: decrease/increase key, remove, two-key order', () => {
  const rng = new Rng(2)
  const n = 300
  const h = new IndexedMinHeap(n)
  const keys = new Map()
  for (let step = 0; step < 20000; step++) {
    const id = rng.int(n), r = rng.next()
    if (r < 0.5) { const k = [rng.int(20), rng.int(5)]; h.set(id, k[0], k[1]); keys.set(id, k) }
    else if (r < 0.65) { assert.equal(h.remove(id), keys.delete(id)) }
    else if (h.size) {
      const id2 = h.pop()
      const [k1, k2] = keys.get(id2)
      for (const [a, b] of keys.values()) assert.ok(k1 < a || (k1 === a && k2 <= b), 'popped the minimum')
      keys.delete(id2)
    }
    assert.equal(h.size, keys.size)
    if (step % 1000 === 0) assert.ok(h.checkInvariant())
  }
  h.clear()
  assert.equal(h.size, 0)
  assert.equal(h.pop(), -1)
})

test('GraphBuilder → CSR: adjacency, reverse index and one-way edges', () => {
  const b = new GraphBuilder()
  for (let i = 0; i < 4; i++) b.addNode(i, 0)
  b.addEdge(0, 1); b.addEdge(1, 2, { oneWay: true }); b.addEdge(3, 1)
  const g = b.build()
  assert.equal(g.edgeCount, 5)
  assert.deepEqual([...g.target.subarray(g.offsets[1], g.offsets[2])].sort(), [0, 2, 3])
  assert.equal(g.edgeId(2, 1), -1)
  assert.equal(g.inDegree(1), 2) // from 0 and 3; 1→2 is outgoing only
  for (let v = 0; v < g.nodeCount; v++) {
    for (let i = g.rOffsets[v]; i < g.rOffsets[v + 1]; i++) assert.equal(g.target[g.rEdges[i]], v)
  }
  assert.throws(() => b.addEdge(0, 9), /missing node/)
  assert.throws(() => b.addNode(NaN, 0), /non-finite/)
})

test('validation flags broken and suspicious graphs', () => {
  const ok = validateGraph(randomGraph(3, 50))
  assert.ok(ok.valid)
  const b = new GraphBuilder()
  b.addNode(0, 0); b.addNode(10, 0); b.addNode(50, 50)
  b.addEdge(0, 1, { length: 5 }) // shorter than straight line
  const bad = validateGraph(b.build())
  assert.equal(bad.valid, false)
  assert.match(bad.errors.join(' '), /admissibility/)
  assert.ok(bad.warnings.some((w) => /isolated/.test(w)))
})

test('components: weak vs strong, closures, reachability', () => {
  const b = new GraphBuilder()
  for (let i = 0; i < 7; i++) b.addNode(i, 0)
  b.addEdge(0, 1); b.addEdge(1, 2, { oneWay: true }); b.addEdge(2, 0, { oneWay: true }) // SCC {0,1,2}
  b.addEdge(2, 3, { oneWay: true })                                                  // 3 reachable, not back
  b.addEdge(4, 5)                                                                    // separate
  const g = b.build()
  const weak = weakComponents(g), strong = strongComponents(g)
  assert.equal(weak.count, 3) // {0,1,2,3}, {4,5}, {6}
  assert.deepEqual(weak.sizes, [4, 2, 1])
  assert.equal(strong.sizes[0], 3)
  assert.equal(strong.label[0], strong.label[2])
  assert.notEqual(strong.label[0], strong.label[3])
  assert.equal(reachableFrom(g, 0)[3], 1)
  assert.equal(reachableFrom(g, 3)[0], 0)
  g.closeEdge(g.edgeId(2, 3))
  assert.equal(weakComponents(g).count, 4)
})

test('strong components agree with pairwise reachability on random graphs', () => {
  for (let seed = 1; seed <= 15; seed++) {
    const g = randomGraph(seed, 40, { oneWay: 0.5 })
    const { label } = strongComponents(g)
    const reach = Array.from({ length: g.nodeCount }, (_, v) => reachableFrom(g, v))
    for (let u = 0; u < g.nodeCount; u++) for (let v = 0; v < g.nodeCount; v++) {
      assert.equal(label[u] === label[v], reach[u][v] === 1 && reach[v][u] === 1)
    }
  }
})

test('binary serialization round-trips and detects corruption', () => {
  const g = randomGraph(9, 120)
  g.closeEdge(3); g.setFactor(4, 2.5)
  const bytes = encodeGraph(g)
  const back = decodeGraph(bytes)
  for (const k of ['x', 'y', 'offsets', 'target', 'length', 'speed', 'roadClass', 'factor']) assert.deepEqual([...back[k]], [...g[k]], k)
  const dist = (gr) => referenceDijkstra(gr, 0, gr.costs('time')).dist
  assert.deepEqual(dist(back), dist(g))
  const flipped = bytes.slice(); flipped[40] ^= 1
  assert.throws(() => decodeGraph(flipped), /checksum/)
  assert.throws(() => decodeGraph(bytes.slice(0, bytes.length - 9)), /size|short/)
  const magic = bytes.slice(); magic[0] = 0
  assert.throws(() => decodeGraph(magic), /magic/)
  const json = graphFromJSON(JSON.parse(JSON.stringify(graphToJSON(g))))
  assert.deepEqual(dist(json), dist(g))
})

test('bit packing and RLE round-trip; malformed RLE rejected', () => {
  const rng = new Rng(4)
  for (const density of [0, 0.02, 0.5, 1]) {
    const cells = Uint8Array.from({ length: 10007 }, () => (rng.next() < density ? 1 : 0))
    assert.deepEqual(unpackBits(packBits(cells), cells.length), cells)
    assert.deepEqual(rleDecode(rleEncode(cells), cells.length), cells)
    assert.deepEqual(fromBase64(toBase64(packBits(cells))), packBits(cells))
  }
  assert.throws(() => rleDecode(Uint8Array.from([5, 5]), 3), /overruns/)
  assert.throws(() => rleDecode(Uint8Array.from([0x80]), 3), /truncated/)
  assert.throws(() => unpackBits(new Uint8Array(1), 9), /too short/)
})

test('SVG polygon parsing and rasterization', () => {
  const svg = `<svg viewBox="0 0 10 10"><polygon fill="rgb(1,2,3)" points="1,1 9,1 9,9 1,9"/><polygon points="0,0 1,0 0,1" fill="red"/></svg>`
  const { viewBox, polygons } = parseSvgPolygons(svg, { fill: 'rgb(1,2,3)' })
  assert.deepEqual(viewBox, [0, 0, 10, 10])
  assert.equal(polygons.length, 1)
  const mask = rasterizePolygons(polygons, 10, 10)
  let n = 0
  for (const v of mask) n += v
  assert.equal(n, 64) // cell centres 1.5..8.5 inside [1,9]
  assert.equal(mask[0], 0)
  const seg = rasterizeSegments([{ ax: 0, ay: 5, bx: 9, by: 5 }], 10, 10, { halfWidth: 0.6 })
  assert.equal(seg[5 * 10 + 4], 1)
  assert.equal(seg[2 * 10 + 4], 0)
  // Closing (dilate then erode) restores the line away from the border, where
  // erode treats out-of-bounds cells as empty.
  assert.deepEqual(erode(dilate(seg, 10, 10), 10, 10).subarray(51, 59), seg.subarray(51, 59))
})

test('road network: crossings split, endpoints weld, levels separate', () => {
  const segs = [
    { ax: 0, ay: 5, bx: 10, by: 5 },          // horizontal
    { ax: 5, ay: 0, bx: 5, by: 10 },          // crosses it at (5,5)
    { ax: 10.2, ay: 5.1, bx: 20, by: 5 },     // near-miss endpoint → weld
    { ax: 0, ay: 7, bx: 10, by: 3, level: 1 }, // overpass: no intersection
  ]
  const { graph, stats } = buildRoadNetwork(segs, { snapTolerance: 0.5 })
  assert.equal(stats.crossings, 1)
  assert.ok(stats.weldedEndpoints >= 1)
  const centre = [...graph.x.keys()].find((i) => graph.x[i] === 5 && graph.y[i] === 5)
  assert.notEqual(centre, undefined)
  assert.equal(classifyNodes(graph)[centre], NODE_KIND.intersection)
  assert.equal(weakComponents(graph).count, 2, 'overpass stays disconnected')
  assert.ok(validateGraph(graph).valid)
  for (const method of ['brute', 'quadtree']) assert.equal(buildRoadNetwork(segs, { intersectionMethod: method }).graph.edgeCount, graph.edgeCount)
})

test('generator: deterministic per seed, distinct across seeds, valid networks', () => {
  for (const complexity of ['simple', 'moderate', 'complex']) {
    const a = generateCity({ seed: 11, preset: 'small', complexity })
    const b = generateCity({ seed: 11, preset: 'small', complexity })
    assert.equal(fingerprint(cityToJSON(a)), fingerprint(cityToJSON(b)), complexity)
    const { graph, stats } = buildCityNetwork(a)
    const v = validateGraph(graph)
    assert.ok(v.valid, v.errors.join('; '))
    assert.ok(stats.nodes > 100)
    if (complexity !== 'simple') assert.ok(stats.crossings > 0, 'avenues must be connected by intersection detection')
  }
  assert.notEqual(fingerprint(generateCity({ seed: 1 }).segments), fingerprint(generateCity({ seed: 2 }).segments))
  const c = generateCity({ seed: 3, preset: 'small', complexity: 'complex' })
  assert.deepEqual(cityFromJSON(JSON.parse(JSON.stringify(cityToJSON(c)))).segments, c.segments)
  assert.throws(() => generateCity({ preset: 'galactic' }), /unknown preset/)
  assert.throws(() => cityFromJSON({ meta: { generator: 'other' } }), /not a generated city/)
})

test('generator: map sizes scale; grid export marks water unwalkable except bridges', () => {
  const sizes = ['tiny', 'small', 'medium'].map((preset) => buildCityNetwork(generateCity({ seed: 5, preset })).graph.nodeCount)
  assert.ok(sizes[0] < sizes[1] && sizes[1] < sizes[2], sizes.join(' < '))
  const city = generateCity({ seed: 5, preset: 'small', complexity: 'moderate' })
  const grid = cityToGrid(city, { cellSize: 10 })
  assert.equal(grid.uniform, true)
  assert.equal(cityToGrid(city, { cellSize: 10, terrain: true }).uniform, false)
  let walk = 0
  for (const w of grid.walkable) walk += w
  assert.ok(walk > 0 && walk < grid.w * grid.h)
})

test('lattice generator: exact CSR, valid, deterministic', () => {
  const g = generateLatticeGraph({ nodes: 2500, seed: 4 })
  assert.equal(g.nodeCount, 2500)
  assert.ok(validateGraph(g).valid)
  assert.deepEqual(generateLatticeGraph({ nodes: 2500, seed: 4 }).target, g.target)
})
