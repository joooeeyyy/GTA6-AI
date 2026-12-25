// Deterministic discrete-event simulator for agents moving through a dynamic
// road network.
//
// Time advances by jumping to the next scheduled event. Events:
//   spawn            add an agent { id, node, goal, speed? }
//   set-goal         change an agent's destination mid-trip
//   close / open     close or reopen edges (road works, accidents)
//   traffic          set an edge's congestion multiplier (≥ 0)
//   obstacle-add     a moving obstacle on a cyclic node route (optional
//                    `until`: stop patrolling at that time)
//   obstacle-step    (internal) obstacle advances; blocks its current node
//   agent-depart     (internal) agent picks its next edge
//   agent-arrive     (internal) agent reaches the end of an edge
//
// Edge state has three independent layers — closure, obstacle occupancy and
// traffic — combined into the graph's dynamic factor, so lifting one never
// clobbers another. The simulator owns a clone of the input graph.
//
// Routing: each agent holds a cost-to-goal field. In 'incremental' mode that
// field is a D* Lite planner repaired after each change; in 'full' mode it is
// a backward Dijkstra tree recomputed from scratch. Both pick the next hop the
// same way — the out-edge minimizing cost + cost-to-goal, ties (within 1e-9
// relative) broken by lowest edge id — so both modes produce identical
// trajectories, which the tests check. Agents commit to an edge once they
// enter it (a closure mid-edge takes effect at the next node).
//
// Determinism: event order is (time, policy rank, sequence number); the only
// randomness is a seeded Rng whose state is part of snapshots. Identical
// config + inputs ⇒ identical trace hash.
//
// Scheduling policies decide the order of simultaneous events:
//   fifo               insertion order
//   environment-first  road changes before agent moves at the same instant
//   agents-first       the reverse
//   random             seeded random order among ties

import { DStarLite } from '../pathfinding/dstarlite.js'
import { shortestPathTree } from '../pathfinding/astar.js'
import { Rng } from '../util/rng.js'
import { fnv1a, canonicalJson, fingerprint } from '../util/hash.js'

export const POLICIES = ['fifo', 'environment-first', 'agents-first', 'random']
const AGENT_EVENTS = new Set(['agent-depart', 'agent-arrive'])
const METRIC = 'time'

class EventQueue {
  constructor() { this.a = [] }
  get size() { return this.a.length }
  static less(x, y) { return x.time < y.time || (x.time === y.time && (x.rank < y.rank || (x.rank === y.rank && x.seq < y.seq))) }
  push(ev) {
    const a = this.a
    a.push(ev)
    let i = a.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (!EventQueue.less(a[i], a[p])) break
      ;[a[i], a[p]] = [a[p], a[i]]
      i = p
    }
  }
  peek() { return this.a[0] }
  pop() {
    const a = this.a
    const top = a[0], last = a.pop()
    if (a.length) {
      a[0] = last
      let i = 0
      for (;;) {
        const l = 2 * i + 1, r = l + 1
        let s = i
        if (l < a.length && EventQueue.less(a[l], a[s])) s = l
        if (r < a.length && EventQueue.less(a[r], a[s])) s = r
        if (s === i) break
        ;[a[i], a[s]] = [a[s], a[i]]
        i = s
      }
    }
    return top
  }
  toArray() { return [...this.a].sort((x, y) => (EventQueue.less(x, y) ? -1 : 1)) }
}

export class Simulator {
  /**
   * @param graph  road graph (cloned; the original is never modified)
   * @param opts   { seed, policy, replanning: 'incremental'|'full', traceLimit }
   */
  constructor(graph, { seed = 1, policy = 'fifo', replanning = 'incremental', traceLimit = 100000 } = {}) {
    if (!POLICIES.includes(policy)) throw new Error(`unknown policy "${policy}" (expected ${POLICIES.join(', ')})`)
    if (!['incremental', 'full'].includes(replanning)) throw new Error(`unknown replanning mode "${replanning}"`)
    this.graph = graph.clone()
    this.config = { seed, policy, replanning }
    this.rng = new Rng(seed)
    this.time = 0
    this.seq = 0
    this.queue = new EventQueue()
    this.agents = new Map()
    this.obstacles = new Map()
    this.layers = new Map() // edge → { closed, occupied, traffic }
    this.paused = false
    this.processed = 0
    this.traceHash = 0x811c9dc5
    this.trace = []
    this.traceLimit = traceLimit
    this.inputs = [] // external inputs, for recording/replay
    this.listeners = []
    this.stats = { replans: 0, expansions: 0, environmentChanges: 0 }
  }

  // ------------------------------------------------------------ inputs --

  /** Schedule an external input event. Recorded for replay. */
  schedule(time, event) {
    if (!(time >= this.time)) throw new Error(`cannot schedule in the past (${time} < ${this.time})`)
    this._validate(event)
    this.inputs.push({ time, event })
    this._push(time, event)
  }

  spawn(time, agent) { this.schedule(time, { type: 'spawn', agent }) }
  setGoal(time, id, goal) { this.schedule(time, { type: 'set-goal', agent: id, goal }) }
  closeEdges(time, edges) { this.schedule(time, { type: 'close', edges }) }
  openEdges(time, edges) { this.schedule(time, { type: 'open', edges }) }
  setTraffic(time, edge, factor) { this.schedule(time, { type: 'traffic', edge, factor }) }
  addObstacle(time, obstacle) { this.schedule(time, { type: 'obstacle-add', obstacle }) }

  /** Both directions of the road between u and v. */
  roadEdges(u, v) {
    return [this.graph.edgeId(u, v), this.graph.edgeId(v, u)].filter((e) => e !== -1)
  }

  onEvent(fn) { this.listeners.push(fn) }

  _validate(ev) {
    const g = this.graph
    const node = (v) => Number.isInteger(v) && v >= 0 && v < g.nodeCount
    const edge = (e) => Number.isInteger(e) && e >= 0 && e < g.edgeCount
    switch (ev.type) {
      case 'spawn':
        if (!ev.agent?.id || !node(ev.agent.node) || !node(ev.agent.goal)) throw new Error('spawn needs agent { id, node, goal } with valid nodes')
        if (ev.agent.speed !== undefined && !(ev.agent.speed > 0)) throw new Error('agent speed must be > 0')
        return
      case 'set-goal': if (!node(ev.goal)) throw new Error(`invalid goal ${ev.goal}`); return
      case 'close': case 'open': if (!Array.isArray(ev.edges) || !ev.edges.every(edge)) throw new Error('close/open need valid edge ids'); return
      case 'traffic': if (!edge(ev.edge) || !(ev.factor >= 0) || ev.factor === Infinity) throw new Error('traffic needs a valid edge and finite factor ≥ 0'); return
      case 'obstacle-add':
        if (!ev.obstacle?.id || !Array.isArray(ev.obstacle.route) || !ev.obstacle.route.length || !ev.obstacle.route.every(node) || !(ev.obstacle.period > 0)) {
          throw new Error('obstacle needs { id, route: [nodes], period > 0 }')
        }
        return
      default: throw new Error(`unknown external event type "${ev.type}"`)
    }
  }

  _push(time, event) {
    const policy = this.config.policy
    let rank = 0
    if (policy === 'environment-first') rank = AGENT_EVENTS.has(event.type) ? 1 : 0
    else if (policy === 'agents-first') rank = AGENT_EVENTS.has(event.type) ? 0 : 1
    else if (policy === 'random') rank = this.rng.next()
    this.queue.push({ time, rank, seq: this.seq++, event })
  }

  // ----------------------------------------------------------- running --

  /** Process events up to and including `until` (or `maxEvents`). */
  run({ until = Infinity, maxEvents = Infinity } = {}) {
    this.paused = false
    let n = 0
    const t0 = performance.now()
    while (this.queue.size && !this.paused && n < maxEvents) {
      if (this.queue.peek().time > until) break
      this.step()
      n++
    }
    // Nothing else happens before `until`, so the clock can move there.
    if (until !== Infinity && !this.paused && (!this.queue.size || this.queue.peek().time > until)) {
      this.time = Math.max(this.time, until)
    }
    return { events: n, ms: performance.now() - t0, time: this.time, pending: this.queue.size }
  }

  pause() { this.paused = true }
  resume(opts) { return this.run(opts) }

  step() {
    const item = this.queue.pop()
    if (!item) return null
    this.time = item.time
    const ev = item.event
    const out = this._handle(ev)
    this.processed++
    const rec = { t: item.time, ...ev, ...(out ?? {}) }
    const line = canonicalJson(rec)
    // Rolling FNV-1a over the trace — equal hashes ⇔ (practically) equal runs.
    let h = this.traceHash
    for (let i = 0; i < line.length; i++) { h ^= line.charCodeAt(i); h = Math.imul(h, 0x01000193) }
    this.traceHash = h >>> 0
    if (this.trace.length < this.traceLimit) this.trace.push(rec)
    for (const fn of this.listeners) fn(rec, this)
    return rec
  }

  _handle(ev) {
    switch (ev.type) {
      case 'spawn': return this._spawn(ev.agent)
      case 'set-goal': return this._setGoal(ev.agent, ev.goal)
      case 'close': return this._layer(ev.edges, (l) => { l.closed = true })
      case 'open': return this._layer(ev.edges, (l) => { l.closed = false })
      case 'traffic': return this._layer([ev.edge], (l) => { l.traffic = ev.factor })
      case 'obstacle-add': return this._addObstacle(ev.obstacle)
      case 'obstacle-step': return this._stepObstacle(ev.obstacle)
      case 'agent-depart': return this._depart(ev.agent)
      case 'agent-arrive': return this._arrive(ev.agent, ev.edge)
      default: throw new Error(`unhandled event ${ev.type}`)
    }
  }

  // -------------------------------------------------------- environment --

  _layer(edges, mutate) {
    const g = this.graph
    const changed = []
    for (const e of edges) {
      let l = this.layers.get(e)
      if (!l) this.layers.set(e, (l = { closed: false, occupied: 0, traffic: 1 }))
      mutate(l)
      const f = l.closed || l.occupied > 0 ? Infinity : l.traffic
      if (g.factor[e] !== f) { g.setFactor(e, f); changed.push(e) }
      if (!l.closed && !l.occupied && l.traffic === 1) this.layers.delete(e)
    }
    if (changed.length) this._environmentChanged(changed)
    return { changed: changed.length }
  }

  _environmentChanged(edges) {
    this.stats.environmentChanges++
    for (const a of this.agents.values()) {
      if (a.state === 'arrived') continue
      if (a.planner) a.planner.edgesChanged(edges)
      a.fieldVersion = -1
      if (a.state === 'waiting') { a.state = 'retrying'; this._push(this.time, { type: 'agent-depart', agent: a.id }) }
    }
  }

  _incident(node) {
    const g = this.graph
    const out = []
    for (let e = g.offsets[node]; e < g.offsets[node + 1]; e++) out.push(e)
    for (let i = g.rOffsets[node]; i < g.rOffsets[node + 1]; i++) out.push(g.rEdges[i])
    return out
  }

  _addObstacle(o) {
    if (this.obstacles.has(o.id)) throw new Error(`duplicate obstacle ${o.id}`)
    const ob = { id: o.id, route: [...o.route], period: o.period, index: 0, until: o.until ?? null }
    this.obstacles.set(o.id, ob)
    const r = this._layer(this._incident(ob.route[0]), (l) => { l.occupied++ })
    if (ob.route.length > 1 && (ob.until === null || this.time + ob.period <= ob.until)) {
      this._push(this.time + ob.period, { type: 'obstacle-step', obstacle: o.id })
    }
    return { at: ob.route[0], ...r }
  }

  _stepObstacle(id) {
    const ob = this.obstacles.get(id)
    const from = ob.route[ob.index]
    ob.index = (ob.index + 1) % ob.route.length
    const to = ob.route[ob.index]
    // Occupy the new node before releasing the old one, as one change set.
    const changed = new Set()
    const g = this.graph
    const apply = (edges, delta) => {
      for (const e of edges) {
        let l = this.layers.get(e)
        if (!l) this.layers.set(e, (l = { closed: false, occupied: 0, traffic: 1 }))
        l.occupied += delta
        const f = l.closed || l.occupied > 0 ? Infinity : l.traffic
        if (g.factor[e] !== f) { g.setFactor(e, f); changed.add(e) }
        if (!l.closed && !l.occupied && l.traffic === 1) this.layers.delete(e)
      }
    }
    apply(this._incident(to), +1)
    apply(this._incident(from), -1)
    if (changed.size) this._environmentChanged([...changed].sort((a, b) => a - b))
    // Patrols run until `until` (if set), then park on their last node.
    if (ob.until === null || this.time + ob.period <= ob.until) this._push(this.time + ob.period, { type: 'obstacle-step', obstacle: id })
    return { from, to, changed: changed.size }
  }

  // ------------------------------------------------------------- agents --

  _spawn(spec) {
    if (this.agents.has(spec.id)) throw new Error(`duplicate agent ${spec.id}`)
    const a = {
      id: spec.id, node: spec.node, goal: spec.goal, speed: spec.speed ?? 1, state: 'idle',
      edge: -1, departed: this.time, distance: 0, travelTime: 0, replans: 0, waits: 0, hops: 0,
      arrivedAt: null, history: [spec.node], planner: null, field: null, fieldVersion: -1,
    }
    this.agents.set(a.id, a)
    this._makePlanner(a)
    this._push(this.time, { type: 'agent-depart', agent: a.id })
    return { node: a.node, goal: a.goal }
  }

  _makePlanner(a) {
    a.planner = this.config.replanning === 'incremental' && a.node !== a.goal
      ? new DStarLite(this.graph, a.node, a.goal, { metric: METRIC })
      : null
    a.fieldVersion = -1
  }

  _setGoal(id, goal) {
    const a = this.agents.get(id)
    if (!a) return { error: 'unknown-agent' }
    a.goal = goal
    a.arrivedAt = null
    if (a.planner && a.node !== goal) a.planner.setGoal(goal)
    else this._makePlanner(a)
    a.fieldVersion = -1
    if (a.state === 'arrived' || a.state === 'waiting' || a.state === 'idle') {
      a.state = 'retrying'
      this._push(this.time, { type: 'agent-depart', agent: a.id })
    }
    return { goal }
  }

  /** Cost-to-goal for `v` under the agent's current field. */
  _costToGoal(a, v) {
    if (a.planner) return a.planner.g[v]
    return a.field[v]
  }

  // A "replan" is counted whenever the network changed since the agent last
  // looked, in both modes, so the counts are comparable. The incremental
  // planner is also repaired after every move (cheap: only k_m changed).
  _refreshField(a) {
    const stale = a.fieldVersion !== this.graph.version
    if (a.planner) {
      if (a.planner.start !== a.node) a.planner.moveStart(a.node)
      this.stats.expansions += a.planner.refresh()
    } else if (stale) {
      const tree = shortestPathTree(this.graph, a.goal, { metric: METRIC, reverse: true })
      a.field = tree.dist
      this.stats.expansions += tree.settled
    }
    if (stale) { a.replans++; this.stats.replans++ }
    a.fieldVersion = this.graph.version
  }

  _nextEdge(a) {
    this._refreshField(a)
    if (this._costToGoal(a, a.node) === Infinity) return -1
    const g = this.graph
    const costs = g.costs(METRIC)
    let best = Infinity, bestE = -1
    for (let e = g.offsets[a.node]; e < g.offsets[a.node + 1]; e++) {
      const c = costs[e]
      if (c === Infinity) continue
      const v = c + this._costToGoal(a, g.target[e])
      // Ties within 1e-9 keep the lower edge id (edges are scanned in id order).
      if (bestE === -1 ? v < Infinity : v < best - 1e-9 * Math.max(1, best)) { best = v; bestE = e }
    }
    return best === Infinity ? -1 : bestE
  }

  _depart(id) {
    const a = this.agents.get(id)
    if (a.state === 'moving') return { skipped: true } // a stale retry
    if (a.node === a.goal) {
      a.state = 'arrived'
      a.arrivedAt ??= this.time
      return { state: 'arrived', node: a.node }
    }
    if (a.planner && a.planner.start !== a.node) a.planner.moveStart(a.node)
    const e = this._nextEdge(a)
    if (e === -1) {
      a.state = 'waiting'
      a.waits++
      return { state: 'waiting', node: a.node }
    }
    const dt = this.graph.cost(e, METRIC) / a.speed
    a.state = 'moving'
    a.edge = e
    this._push(this.time + dt, { type: 'agent-arrive', agent: id, edge: e })
    return { state: 'moving', edge: e, to: this.graph.target[e], eta: this.time + dt }
  }

  _arrive(id, e) {
    const a = this.agents.get(id)
    const g = this.graph
    a.node = g.target[e]
    a.edge = -1
    a.distance += g.length[e]
    a.hops++
    a.history.push(a.node)
    a.travelTime = this.time - a.departed
    if (a.planner) a.planner.moveStart(a.node)
    if (a.node === a.goal) {
      a.state = 'arrived'
      a.arrivedAt = this.time
      return { state: 'arrived', node: a.node }
    }
    a.state = 'idle'
    return { node: a.node, ...this._depart(id) }
  }

  // ------------------------------------------------- state & snapshots --

  /** Compact, order-independent view of the observable state. */
  observableState() {
    const agents = [...this.agents.values()].map((a) => ({
      id: a.id, node: a.node, goal: a.goal, state: a.state, edge: a.edge, distance: round(a.distance),
      hops: a.hops, waits: a.waits, arrivedAt: a.arrivedAt === null ? null : round(a.arrivedAt),
    })).sort((x, y) => (x.id < y.id ? -1 : 1))
    const layers = [...this.layers.entries()].sort((x, y) => x[0] - y[0])
    return { time: round(this.time), agents, layers }
  }

  fingerprint() { return fingerprint({ state: this.observableState(), trace: this.traceHash }) }

  snapshot() {
    return {
      format: 'sim-snapshot', version: 1, config: this.config, time: this.time, seq: this.seq,
      processed: this.processed, traceHash: this.traceHash, rng: this.rng.getState(),
      queue: this.queue.toArray(), inputs: this.inputs, stats: { ...this.stats },
      layers: [...this.layers.entries()],
      obstacles: [...this.obstacles.values()],
      agents: [...this.agents.values()].map(({ planner, field, fieldVersion, ...rest }) => ({ ...rest, history: [...rest.history] })),
    }
  }

  /** Rebuild a simulator from a snapshot on the same base graph. */
  static restore(graph, snap) {
    if (snap?.format !== 'sim-snapshot' || snap.version !== 1) throw new Error('not a simulator snapshot (v1)')
    const sim = new Simulator(graph, snap.config)
    sim.time = snap.time
    sim.seq = snap.seq
    sim.processed = snap.processed
    sim.traceHash = snap.traceHash
    sim.rng.setState(snap.rng)
    sim.inputs = snap.inputs.map((x) => ({ ...x }))
    sim.stats = { ...snap.stats }
    for (const [e, l] of snap.layers) {
      sim.layers.set(e, { ...l })
      sim.graph.setFactor(e, l.closed || l.occupied > 0 ? Infinity : l.traffic)
    }
    for (const o of snap.obstacles) sim.obstacles.set(o.id, { ...o, route: [...o.route] })
    for (const item of snap.queue) sim.queue.push({ ...item, event: { ...item.event } })
    for (const a of snap.agents) {
      const agent = { ...a, history: [...a.history], planner: null, field: null, fieldVersion: -1 }
      sim.agents.set(agent.id, agent)
      if (agent.state !== 'arrived') sim._makePlanner(agent)
    }
    return sim
  }

  /** Re-run a recorded input list from scratch (same config). */
  static replay(graph, { config, inputs }, runOpts) {
    const sim = new Simulator(graph, config)
    for (const { time, event } of inputs) sim.schedule(time, event)
    sim.run(runOpts)
    return sim
  }

  summary() {
    const agents = [...this.agents.values()]
    const arrived = agents.filter((a) => a.state === 'arrived')
    return {
      time: this.time, events: this.processed, pending: this.queue.size,
      agents: agents.length, arrived: arrived.length,
      waiting: agents.filter((a) => a.state === 'waiting').length,
      meanTravelTime: arrived.length ? arrived.reduce((s, a) => s + (a.arrivedAt - a.departed), 0) / arrived.length : null,
      ...this.stats, traceHash: this.traceHash.toString(16).padStart(8, '0'), fingerprint: this.fingerprint(),
    }
  }
}

const round = (v) => Math.round(v * 1e6) / 1e6
export { fnv1a }
