// Nearest-road snapping. Arbitrary map points (a clicked location, a POI that
// sits inside a building) are projected onto the closest road segment, which
// is what routing actually starts from. Segments are indexed in a quadtree;
// a brute-force scan is available for verification and benchmarks.

import { Quadtree } from './quadtree.js'
import { LinearIndex } from './linear.js'
import { projectToSegment, bboxOfSegment } from '../util/geometry.js'

/**
 * A snapped location on a road segment between nodes u and v.
 *   forward:  edge id u→v or -1     backward: edge id v→u or -1
 *   t:        position along u→v (0 at u, 1 at v)
 */
export class RoadSnapper {
  constructor(graph, { index = 'quadtree' } = {}) {
    this.graph = graph
    const { x, y } = graph
    const segDist2 = (px, py, it) => projectToSegment(px, py, x[it.u], y[it.u], x[it.v], y[it.v]).d2
    this.index = index === 'linear'
      ? new LinearIndex({ itemDist2: segDist2 })
      : new Quadtree({ bounds: graph.nodeCount ? graph.bounds() : undefined, capacity: 12, itemDist2: segDist2 })
    // One entry per undirected road (u < v), remembering both directions' edges.
    const seen = new Map()
    for (let e = 0; e < graph.edgeCount; e++) {
      const a = graph.source[e], b = graph.target[e]
      if (a === b) continue
      const u = Math.min(a, b), v = Math.max(a, b)
      const key = u * graph.nodeCount + v
      let item = seen.get(key)
      if (!item) {
        item = { id: seen.size, u, v, forward: -1, backward: -1, ...bboxOfSegment(x[u], y[u], x[v], y[v]) }
        seen.set(key, item)
        this.index.insert(item)
      }
      if (a === u) { if (item.forward === -1) item.forward = e } else if (item.backward === -1) item.backward = e
    }
  }

  get segmentCount() { return this.index.size }

  /**
   * Snap (px, py) to the nearest road. Returns null if nothing lies within
   * maxDistance. `usable` filters out roads (e.g. fully closed ones).
   */
  snap(px, py, { maxDistance = Infinity, includeClosed = false } = {}) {
    if (!Number.isFinite(px) || !Number.isFinite(py)) return null
    const g = this.graph
    const filter = includeClosed ? undefined : (it) =>
      (it.forward !== -1 && !g.isClosed(it.forward)) || (it.backward !== -1 && !g.isClosed(it.backward))
    const [hit] = this.index.nearest(px, py, 1, { maxDistance, filter })
    if (!hit) return null
    const it = hit.item
    const p = projectToSegment(px, py, g.x[it.u], g.y[it.u], g.x[it.v], g.y[it.v])
    return { u: it.u, v: it.v, forward: it.forward, backward: it.backward, t: p.t, x: p.x, y: p.y, distance: hit.distance }
  }

  /** Whichever endpoint of the nearest road is closer to the point. */
  nearestNode(px, py) {
    const s = this.snap(px, py, { includeClosed: true })
    if (!s) return -1
    return s.t < 0.5 ? s.u : s.v
  }
}
