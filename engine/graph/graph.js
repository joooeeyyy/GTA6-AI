// Directed, weighted road graph in compressed sparse row (CSR) form.
//
// Static topology lives in typed arrays (cache-friendly, ~40 bytes/edge), so a
// million-node network fits comfortably in memory and serializes as raw
// buffers. Dynamic state — closures, congestion, terrain changes — is a single
// per-edge multiplier `factor` (1 = normal, Infinity = closed), so changing
// traffic never rebuilds the graph.
//
// Two cost metrics are built in:
//   distance: length * factor              (map units, e.g. meters)
//   time:     length / speed * factor      (seconds when speed is m/s)

export const METRICS = ['distance', 'time']

export const ROAD_CLASS = { local: 0, collector: 1, arterial: 2, highway: 3, path: 4 }
export const ROAD_CLASS_NAMES = ['local', 'collector', 'arterial', 'highway', 'path']

export class Graph {
  /**
   * Use GraphBuilder or decodeGraph rather than calling this directly.
   * `offsets[u]..offsets[u+1]` indexes the outgoing edges of node u.
   */
  constructor({ x, y, offsets, target, length, speed, roadClass, factor }) {
    this.x = x
    this.y = y
    this.offsets = offsets
    this.target = target
    this.length = length
    this.speed = speed
    this.roadClass = roadClass
    const m = target.length
    this.factor = factor ?? new Float64Array(m).fill(1)

    // source[e]: needed to report edges and to walk backward searches.
    const n = x.length
    this.source = new Int32Array(m)
    for (let u = 0; u < n; u++) for (let e = offsets[u]; e < offsets[u + 1]; e++) this.source[e] = u

    // Reverse CSR: rEdges lists forward edge ids grouped by their target, so a
    // backward search reads the *same* factor/cost entries as a forward one.
    this.rOffsets = new Int32Array(n + 1)
    for (let e = 0; e < m; e++) this.rOffsets[target[e] + 1]++
    for (let v = 0; v < n; v++) this.rOffsets[v + 1] += this.rOffsets[v]
    this.rEdges = new Int32Array(m)
    const fill = this.rOffsets.slice(0, n)
    for (let e = 0; e < m; e++) this.rEdges[fill[target[e]]++] = e

    this.version = 0
    this._costCache = new Map()
    this._baseRate = new Map()
    this._minFactor = 1
    for (let e = 0; e < m; e++) if (this.factor[e] < this._minFactor) this._minFactor = this.factor[e]
  }

  get nodeCount() { return this.x.length }
  get edgeCount() { return this.target.length }

  outDegree(u) { return this.offsets[u + 1] - this.offsets[u] }
  inDegree(v) { return this.rOffsets[v + 1] - this.rOffsets[v] }

  /** First edge u→v, or -1. Linear in out-degree (road degrees are tiny). */
  edgeId(u, v) {
    for (let e = this.offsets[u]; e < this.offsets[u + 1]; e++) if (this.target[e] === v) return e
    return -1
  }

  baseCost(e, metric = 'distance') {
    return metric === 'time' ? this.length[e] / this.speed[e] : this.length[e]
  }

  cost(e, metric = 'distance') {
    return this.baseCost(e, metric) * this.factor[e]
  }

  /**
   * Effective cost per edge for a metric, as a Float64Array kept in sync with
   * factor changes. Pathfinders read this in their inner loops.
   */
  costs(metric = 'distance') {
    if (!METRICS.includes(metric)) throw new Error(`unknown metric "${metric}"`)
    let arr = this._costCache.get(metric)
    if (!arr) {
      arr = new Float64Array(this.edgeCount)
      for (let e = 0; e < arr.length; e++) arr[e] = this.cost(e, metric)
      this._costCache.set(metric, arr)
    }
    return arr
  }

  /** Set the dynamic multiplier for one edge (Infinity closes it). */
  setFactor(e, f) {
    if (!(f >= 0)) throw new Error(`invalid factor ${f} for edge ${e}`)
    this.factor[e] = f
    if (f < this._minFactor) this._minFactor = f
    for (const [metric, arr] of this._costCache) arr[e] = this.cost(e, metric)
    this.version++
  }

  closeEdge(e) { this.setFactor(e, Infinity) }
  openEdge(e) { this.setFactor(e, 1) }
  isClosed(e) { return this.factor[e] === Infinity }

  resetDynamicState() {
    this.factor.fill(1)
    this._minFactor = 1
    this._costCache.clear()
    this.version++
  }

  /**
   * Lower bound on cost per unit of straight-line distance, over all edges.
   * A* multiplies Euclidean distance by this to get an admissible heuristic.
   * The base rate is computed once; the dynamic part only ever decreases
   * (minFactor is monotone), so the bound stays admissible without rescans.
   */
  minCostRate(metric = 'distance') {
    let base = this._baseRate.get(metric)
    if (base === undefined) {
      base = Infinity
      for (let e = 0; e < this.edgeCount; e++) {
        const u = this.source[e], v = this.target[e]
        const d = Math.hypot(this.x[v] - this.x[u], this.y[v] - this.y[u])
        if (d > 0) {
          const r = this.baseCost(e, metric) / d
          if (r < base) base = r
        }
      }
      if (base === Infinity) base = 0
      this._baseRate.set(metric, base)
    }
    const f = Number.isFinite(this._minFactor) ? this._minFactor : 0
    return base * f
  }

  /** Admissible straight-line heuristic factory for A*-family searches. */
  heuristic(metric = 'distance') {
    const rate = this.minCostRate(metric)
    const { x, y } = this
    return (u, v) => Math.hypot(x[v] - x[u], y[v] - y[u]) * rate
  }

  /** Total cost of a node path under the current state, or Infinity. */
  pathCost(path, metric = 'distance') {
    let total = 0
    for (let i = 1; i < path.length; i++) {
      let best = Infinity
      for (let e = this.offsets[path[i - 1]]; e < this.offsets[path[i - 1] + 1]; e++) {
        if (this.target[e] === path[i]) best = Math.min(best, this.cost(e, metric))
      }
      total += best
    }
    return total
  }

  bounds() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (let i = 0; i < this.nodeCount; i++) {
      if (this.x[i] < minX) minX = this.x[i]
      if (this.x[i] > maxX) maxX = this.x[i]
      if (this.y[i] < minY) minY = this.y[i]
      if (this.y[i] > maxY) maxY = this.y[i]
    }
    return { minX, minY, maxX, maxY }
  }

  /** Independent copy (topology arrays shared, dynamic state copied). */
  clone() {
    return new Graph({
      x: this.x, y: this.y, offsets: this.offsets, target: this.target,
      length: this.length, speed: this.speed, roadClass: this.roadClass,
      factor: this.factor.slice(),
    })
  }

  /** Approximate resident size of the typed arrays, in bytes. */
  byteSize() {
    let s = 0
    for (const a of [this.x, this.y, this.offsets, this.target, this.length, this.speed,
      this.roadClass, this.factor, this.source, this.rOffsets, this.rEdges]) s += a.byteLength
    return s
  }
}

/**
 * Incremental builder. Nodes and edges are appended in any order; build()
 * sorts edges into CSR with a counting sort (O(n + m)).
 */
export class GraphBuilder {
  constructor() {
    this.xs = []
    this.ys = []
    this.eu = []
    this.ev = []
    this.elen = []
    this.espeed = []
    this.eclass = []
  }

  get nodeCount() { return this.xs.length }

  addNode(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`non-finite node coordinate (${x}, ${y})`)
    this.xs.push(x)
    this.ys.push(y)
    return this.xs.length - 1
  }

  /**
   * Add u→v (and v→u unless oneWay). `length` defaults to the straight-line
   * distance; it must not be shorter than that or A* loses admissibility.
   */
  addEdge(u, v, { length, speed = 1, roadClass = 0, oneWay = false } = {}) {
    const n = this.xs.length
    if (!(u >= 0 && u < n && v >= 0 && v < n)) throw new Error(`edge ${u}->${v} references a missing node`)
    const len = length ?? Math.hypot(this.xs[v] - this.xs[u], this.ys[v] - this.ys[u])
    this._push(u, v, len, speed, roadClass)
    if (!oneWay) this._push(v, u, len, speed, roadClass)
  }

  _push(u, v, len, speed, cls) {
    this.eu.push(u); this.ev.push(v); this.elen.push(len); this.espeed.push(speed); this.eclass.push(cls)
  }

  build() {
    const n = this.xs.length, m = this.eu.length
    const offsets = new Int32Array(n + 1)
    for (let i = 0; i < m; i++) offsets[this.eu[i] + 1]++
    for (let u = 0; u < n; u++) offsets[u + 1] += offsets[u]
    const pos = offsets.slice(0, n)
    const target = new Int32Array(m)
    const length = new Float64Array(m)
    const speed = new Float64Array(m)
    const roadClass = new Uint8Array(m)
    for (let i = 0; i < m; i++) {
      const e = pos[this.eu[i]]++
      target[e] = this.ev[i]
      length[e] = this.elen[i]
      speed[e] = this.espeed[i]
      roadClass[e] = this.eclass[i]
    }
    return new Graph({ x: Float64Array.from(this.xs), y: Float64Array.from(this.ys), offsets, target, length, speed, roadClass })
  }
}
