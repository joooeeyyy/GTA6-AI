// Shared fixtures for the test suite. Everything is seeded, so a failing case
// reproduces exactly from its seed.

import { GraphBuilder } from '../engine/graph/graph.js'
import { Rng } from '../engine/util/rng.js'

/**
 * Random geometric graph: n points in a square, each joined to its k nearest
 * neighbours; a fraction of edges one-way, lengths ≥ straight-line distance,
 * random speeds and road classes. May be disconnected — on purpose.
 */
export function randomGraph(seed, n = 60, { k = 3, oneWay = 0.2, size = 1000 } = {}) {
  const rng = new Rng(seed)
  const b = new GraphBuilder()
  const pts = []
  for (let i = 0; i < n; i++) {
    const p = [rng.range(0, size), rng.range(0, size)]
    pts.push(p)
    b.addNode(p[0], p[1])
  }
  const seen = new Set()
  for (let i = 0; i < n; i++) {
    const near = pts.map((p, j) => [Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), j])
      .filter(([, j]) => j !== i).sort((a, c) => a[0] - c[0]).slice(0, k)
    for (const [d, j] of near) {
      const key = i < j ? `${i}-${j}` : `${j}-${i}`
      if (seen.has(key)) continue
      seen.add(key)
      b.addEdge(i, j, {
        length: d * rng.range(1, 1.5), speed: rng.range(5, 30), roadClass: rng.int(4),
        oneWay: rng.chance(oneWay),
      })
    }
  }
  return b.build()
}

/** Straight chain 0-1-2-…-(n-1), unit spacing, two-way. */
export function lineGraph(n) {
  const b = new GraphBuilder()
  for (let i = 0; i < n; i++) b.addNode(i, 0)
  for (let i = 1; i < n; i++) b.addEdge(i - 1, i)
  return b.build()
}

export const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b))
