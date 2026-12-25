// Multi-stop journey optimization.
//
// Problem (a prize-collecting TSP path with time windows):
//   start node, optional end node (else the route ends at its last stop),
//   stops { id, node, mandatory, reward, service, window: [open, close] },
//   precedence pairs [a, b]: b may only be visited after a (so visiting b
//     requires visiting a),
//   budget { maxTime, maxDistance },
//   weights { time, distance, reward }: minimize
//       w.time·T + w.distance·D − w.reward·R
//   Arriving before a window opens waits; arriving after it closes is
//   infeasible. Leg costs come from optimal shortest paths (matrix.js).
//
// Exact method (≤ EXACT_LIMIT stops): dynamic programming over (visited set,
// last stop). Because waiting is allowed and the objective is monotone in
// both time and distance, it suffices to keep, per state, the Pareto front of
// (arrival time, distance) labels; reward depends only on the set. Optimal
// for the model above. O(2ⁿ·n²·P) time, P = Pareto front size.
//
// Heuristic method (larger instances): penalty-based cheapest insertion of
// mandatory stops (tightest window first), greedy profitable insertion of
// optional ones, then iterated local search (relocate, swap, 2-opt, drop,
// add) with seeded perturbation. Returns feasible, usually good solutions with NO optimality
// guarantee; results say `optimal: false`.

import { legMatrix } from './matrix.js'
import { Rng } from '../util/rng.js'

export const EXACT_LIMIT = 12

export function planJourney(graph, problem) {
  const t0 = performance.now()
  const prep = prepare(graph, problem)
  if (prep.error) return { feasible: false, reason: prep.error, details: prep.details, stats: { ms: performance.now() - t0 } }
  const method = problem.method ?? 'auto'
  const n = prep.stops.length
  if (method === 'exact' && n > 20) throw new Error(`exact optimization limited to 20 stops (got ${n})`)
  const useExact = method === 'exact' || (method === 'auto' && n <= EXACT_LIMIT)
  const sol = useExact ? solveExact(prep) : solveHeuristic(prep, problem)
  const ms = performance.now() - t0
  if (!sol) {
    return {
      feasible: false, reason: 'infeasible', method: useExact ? 'exact' : 'heuristic',
      message: useExact
        ? 'no ordering satisfies the mandatory stops, time windows, precedence and budget'
        : 'heuristic found no feasible ordering (the instance may still be feasible)',
      stats: { ms, ...(sol?.stats ?? {}) },
    }
  }
  return describe(prep, sol, useExact ? 'exact' : 'heuristic', ms)
}

export function prepare(graph, p) {
  if (!Number.isInteger(p.start) || p.start < 0 || p.start >= graph.nodeCount) return { error: 'invalid-node', details: ['start'] }
  const stops = (p.stops ?? []).map((s, i) => ({
    id: s.id ?? `stop-${i}`, node: s.node, mandatory: s.mandatory !== false, reward: s.reward ?? 0,
    service: s.service ?? 0, window: s.window ?? null,
  }))
  const bad = stops.filter((s) => !Number.isInteger(s.node) || s.node < 0 || s.node >= graph.nodeCount)
  if (bad.length) return { error: 'invalid-node', details: bad.map((s) => s.id) }
  for (const s of stops) if (s.window && !(s.window[0] <= s.window[1])) return { error: 'invalid-window', details: [s.id] }
  const ids = new Map(stops.map((s, i) => [s.id, i]))
  if (ids.size !== stops.length) return { error: 'duplicate-stop-id' }
  const prec = []
  for (const [a, b] of p.precedence ?? []) {
    if (!ids.has(a) || !ids.has(b)) return { error: 'unknown-precedence-stop', details: [a, b] }
    prec.push([ids.get(a), ids.get(b)])
  }
  const hasEnd = Number.isInteger(p.end)
  // Points: 0 = start, 1..n = stops, n+1 = end (if any).
  const nodes = [p.start, ...stops.map((s) => s.node), ...(hasEnd ? [p.end] : [])]
  const M = legMatrix(graph, nodes, { legMetric: p.legMetric ?? 'time', constraints: p.constraints })

  // Unreachable mandatory stops make the instance infeasible up front, with
  // the reason spelled out; unreachable optional stops are just dropped.
  const n = stops.length
  const reach = (i) => M.time[0][i] < Infinity && (!hasEnd || M.time[i][n + 1] < Infinity)
  const unreachable = stops.filter((s, i) => !reach(i + 1))
  const blockedMandatory = unreachable.filter((s) => s.mandatory)
  if (hasEnd && M.time[0][n + 1] === Infinity) return { error: 'unreachable', details: ['end'] }
  if (blockedMandatory.length) return { error: 'unreachable', details: blockedMandatory.map((s) => s.id) }

  const before = stops.map(() => 0) // bitmask of stops that must precede i
  for (const [a, b] of prec) before[b] |= 1 << a // bitmasks: exact solver only (n ≤ 20)
  return {
    graph, stops, M, n, hasEnd, prec, before, unusable: new Set(unreachable.map((s) => ids.get(s.id))),
    weights: { time: 1, distance: 0, reward: 0, ...(p.weights ?? {}) },
    budget: { maxTime: Infinity, maxDistance: Infinity, ...(p.budget ?? {}) },
    startTime: p.startTime ?? 0,
  }
}

/** Simulate an order (stop indices). Returns null if infeasible. */
export function evaluate(prep, order) {
  const { stops, M, n, hasEnd, budget, weights, prec } = prep
  let t = prep.startTime, d = 0, reward = 0, at = 0
  const pos = new Map(order.map((s, k) => [s, k]))
  for (const [a, b] of prec) if (pos.has(b) && (!pos.has(a) || pos.get(a) > pos.get(b))) return null
  for (const s of stops.keys()) if (stops[s].mandatory && !pos.has(s)) return null
  const schedule = []
  for (const s of order) {
    const leg = M.time[at][s + 1]
    if (leg === Infinity) return null
    t += leg
    d += M.dist[at][s + 1]
    const st = stops[s]
    const arrive = t
    if (st.window) {
      if (t > st.window[1]) return null
      if (t < st.window[0]) t = st.window[0]
    }
    schedule.push({ stop: s, arrive, start: t, depart: t + st.service })
    t += st.service
    reward += st.reward
    at = s + 1
  }
  if (hasEnd) {
    if (M.time[at][n + 1] === Infinity) return null
    t += M.time[at][n + 1]
    d += M.dist[at][n + 1]
  }
  if (t - prep.startTime > budget.maxTime || d > budget.maxDistance) return null
  const objective = weights.time * (t - prep.startTime) + weights.distance * d - weights.reward * reward
  return { order, time: t - prep.startTime, distance: d, reward, objective, schedule, endTime: t }
}

// ---------------------------------------------------------------- exact --

function solveExact(prep) {
  const { stops, M, n, hasEnd, budget, weights, before, unusable } = prep
  const full = 1 << n
  let mandatoryMask = 0
  stops.forEach((s, i) => { if (s.mandatory) mandatoryMask |= 1 << i })
  const rewardOf = new Float64Array(full)
  for (let mask = 1; mask < full; mask++) {
    const low = 31 - Math.clz32(mask & -mask)
    rewardOf[mask] = rewardOf[mask & (mask - 1)] + stops[low].reward
  }
  // labels[mask * n + last] = [{ t, d, prev: label|null, stop }]
  const labels = new Array(full * n)
  let created = 0
  const addLabel = (key, lab) => {
    const list = labels[key] ?? (labels[key] = [])
    for (const o of list) if (o.t <= lab.t && o.d <= lab.d) return false
    labels[key] = list.filter((o) => !(lab.t <= o.t && lab.d <= o.d))
    labels[key].push(lab)
    created++
    return true
  }
  const extend = (from, prevLab, t, d, mask, s) => {
    if (unusable.has(s) || (mask & (1 << s)) || (before[s] & ~mask)) return
    const leg = M.time[from][s + 1]
    if (leg === Infinity) return
    let nt = t + leg
    const st = stops[s]
    if (st.window) {
      if (nt > st.window[1]) return
      if (nt < st.window[0]) nt = st.window[0]
    }
    nt += st.service
    const nd = d + M.dist[from][s + 1]
    if (nt - prep.startTime > budget.maxTime || nd > budget.maxDistance) return
    addLabel((mask | (1 << s)) * n + s, { t: nt, d: nd, prev: prevLab, stop: s })
  }
  for (let s = 0; s < n; s++) extend(0, null, prep.startTime, 0, 0, s)
  // Masks in increasing popcount order are implied by increasing numeric
  // order (a superset is always numerically larger).
  for (let mask = 1; mask < full; mask++) {
    for (let last = 0; last < n; last++) {
      const list = labels[mask * n + last]
      if (!list) continue
      for (const lab of list) for (let s = 0; s < n; s++) extend(last + 1, lab, lab.t, lab.d, mask, s)
    }
  }
  // Close each label (append end leg) and pick the best objective.
  let best = null
  const consider = (mask, lab, from) => {
    if ((mask & mandatoryMask) !== mandatoryMask) return
    let t = lab ? lab.t : prep.startTime, d = lab ? lab.d : 0
    if (hasEnd) {
      if (M.time[from][n + 1] === Infinity) return
      t += M.time[from][n + 1]
      d += M.dist[from][n + 1]
    }
    if (t - prep.startTime > budget.maxTime || d > budget.maxDistance) return
    const obj = weights.time * (t - prep.startTime) + weights.distance * d - weights.reward * rewardOf[mask]
    if (!best || obj < best.obj - 1e-9) best = { obj, lab }
  }
  consider(0, null, 0)
  for (let mask = 1; mask < full; mask++) for (let last = 0; last < n; last++) {
    for (const lab of labels[mask * n + last] ?? []) consider(mask, lab, last + 1)
  }
  if (!best) return null
  const order = []
  for (let l = best.lab; l; l = l.prev) order.push(l.stop)
  order.reverse()
  const ev = evaluate(prep, order)
  return { ...ev, stats: { labels: created } }
}

// ------------------------------------------------------------ heuristic --
//
// Penalty formulation: soft() scores any order by (violation, objective),
// where violation sums window lateness, budget overrun and large penalties
// for broken precedence, missing mandatory stops or impossible legs. Search
// compares lexicographically, so it first drives violation to zero and then
// optimizes the objective among feasible orders. This lets tight time windows
// be satisfied even when no greedy insertion sequence is feasible throughout.

const BIG = 1e7

function soft(prep, order) {
  const { stops, M, n, hasEnd, budget, weights, prec } = prep
  let t = prep.startTime, d = 0, reward = 0, at = 0, violation = 0
  const pos = new Map(order.map((s, k) => [s, k]))
  for (const [a, b] of prec) if (pos.has(b) && (!pos.has(a) || pos.get(a) > pos.get(b))) violation += BIG
  for (const s of stops.keys()) if (stops[s].mandatory && !pos.has(s)) violation += BIG
  for (const s of order) {
    const leg = M.time[at][s + 1]
    if (leg === Infinity) { violation += BIG; at = s + 1; continue }
    t += leg
    d += M.dist[at][s + 1]
    const w = stops[s].window
    if (w) {
      if (t > w[1]) violation += t - w[1]
      else if (t < w[0]) t = w[0]
    }
    t += stops[s].service
    reward += stops[s].reward
    at = s + 1
  }
  if (hasEnd) {
    if (M.time[at][n + 1] === Infinity) violation += BIG
    else { t += M.time[at][n + 1]; d += M.dist[at][n + 1] }
  }
  const T = t - prep.startTime
  if (T > budget.maxTime) violation += T - budget.maxTime
  if (d > budget.maxDistance) violation += d - budget.maxDistance
  return { order, violation, objective: weights.time * T + weights.distance * d - weights.reward * reward }
}

const better = (a, b) => a.violation < b.violation - 1e-9 ||
  (Math.abs(a.violation - b.violation) <= 1e-9 && a.objective < b.objective - 1e-9)

function solveHeuristic(prep, problem) {
  const rng = new Rng(problem.seed ?? 1)
  const iterations = problem.iterations ?? 200
  const { stops, n, unusable } = prep
  const usable = [...Array(n).keys()].filter((s) => !unusable.has(s))
  const mandatory = usable.filter((s) => stops[s].mandatory)
  const optional = usable.filter((s) => !stops[s].mandatory)
  let evals = 0
  const ev = (order) => { evals++; return soft(prep, order) }

  const insertBest = (order, s) => {
    let best = null
    for (let k = 0; k <= order.length; k++) {
      const r = ev([...order.slice(0, k), s, ...order.slice(k)])
      if (!best || better(r, best)) best = r
    }
    return best
  }

  // Construction: mandatory stops in precedence order, tightest window first.
  const closeOf = (s) => stops[s].window?.[1] ?? Infinity
  let cur = ev([])
  for (const s of topoOrder(prep, [...mandatory].sort((a, b) => closeOf(a) - closeOf(b)))) cur = insertBest(cur.order, s)

  const addOptional = (sol) => {
    for (;;) {
      let best = null
      for (const s of optional) {
        if (sol.order.includes(s)) continue
        const r = insertBest(sol.order, s)
        if (better(r, sol) && (!best || better(r, best))) best = r
      }
      if (!best) return sol
      sol = best
    }
  }

  const localSearch = (sol) => {
    for (let improved = true; improved;) {
      improved = false
      const o = sol.order
      outer:
      for (let i = 0; i < o.length; i++) {
        if (!stops[o[i]].mandatory) {
          const r = ev([...o.slice(0, i), ...o.slice(i + 1)]) // drop
          if (better(r, sol)) { sol = r; improved = true; break }
        }
        for (let j = 0; j < o.length; j++) {
          if (i === j) continue
          const rel = [...o]; const [x] = rel.splice(i, 1); rel.splice(j, 0, x)
          const cands = [rel] // relocate
          if (j > i) {
            const sw = [...o]; sw[i] = o[j]; sw[j] = o[i]
            cands.push(sw, [...o.slice(0, i), ...o.slice(i, j + 1).reverse(), ...o.slice(j + 1)]) // swap, 2-opt
          }
          for (const c of cands) {
            const r = ev(c)
            if (better(r, sol)) { sol = r; improved = true; break outer }
          }
        }
      }
      if (!improved) {
        const added = addOptional(sol)
        if (better(added, sol)) { sol = added; improved = true }
      }
    }
    return sol
  }

  cur = localSearch(addOptional(cur))
  let best = cur
  for (let it = 0; it < iterations && best.order.length + optional.length > 1; it++) {
    // Perturb the incumbent: random segment reversal, random optional toggle.
    const o = [...best.order]
    if (o.length > 1) {
      const i = rng.int(o.length), j = rng.int(o.length)
      const [a, b] = i < j ? [i, j] : [j, i]
      o.splice(a, b - a + 1, ...o.slice(a, b + 1).reverse())
    }
    if (optional.length && rng.chance(0.5)) {
      const s = rng.pick(optional)
      const k = o.indexOf(s)
      if (k >= 0) o.splice(k, 1)
      else o.splice(rng.int(o.length + 1), 0, s)
    }
    const cand = localSearch(ev(o))
    if (better(cand, best)) best = cand
  }
  if (best.violation > 1e-9) return null
  return { ...evaluate(prep, best.order), stats: { evaluations: evals, iterations } }
}

function topoOrder(prep, subset) {
  const set = new Set(subset)
  const indeg = new Map(subset.map((s) => [s, 0]))
  for (const [a, b] of prep.prec) if (set.has(a) && set.has(b)) indeg.set(b, indeg.get(b) + 1)
  const out = []
  const ready = subset.filter((s) => indeg.get(s) === 0)
  while (ready.length) {
    const s = ready.shift()
    out.push(s)
    for (const [a, b] of prep.prec) if (a === s && set.has(b)) {
      indeg.set(b, indeg.get(b) - 1)
      if (indeg.get(b) === 0) ready.push(b)
    }
  }
  return out.length === subset.length ? out : subset // cycle: soft() penalizes it
}

function describe(prep, sol, method, ms) {
  const { stops, M, n, hasEnd } = prep
  const legs = []
  let at = 0
  const seq = [...sol.order.map((s) => s + 1), ...(hasEnd ? [n + 1] : [])]
  for (const p of seq) {
    const edges = M.paths[at][p] ?? []
    legs.push({
      from: at === 0 ? 'start' : stops[at - 1].id, to: p === n + 1 ? 'end' : stops[p - 1].id,
      time: M.time[at][p], distance: M.dist[at][p], edges,
      nodes: edges.length ? [prep.graph.source[edges[0]], ...edges.map((e) => prep.graph.target[e])] : [],
    })
    at = p
  }
  const visited = new Set(sol.order)
  return {
    feasible: true, method, optimal: method === 'exact',
    order: sol.order.map((s) => stops[s].id),
    skipped: stops.filter((s, i) => !visited.has(i)).map((s) => s.id),
    unreachable: [...prep.unusable].map((s) => stops[s].id),
    totals: { time: sol.time, distance: sol.distance, reward: sol.reward, objective: sol.objective },
    schedule: sol.schedule.map((x) => ({ id: stops[x.stop].id, arrive: x.arrive, start: x.start, depart: x.depart, wait: x.start - x.arrive })),
    legs, stats: { ms, ...(sol.stats ?? {}) },
  }
}

/**
 * Reference solver: enumerate every subset and ordering (n ≤ 7). Shares only
 * evaluate() with the real solvers, so it independently checks the DP and the
 * heuristic's search.
 */
export function bruteForce(prep) {
  const n = prep.n
  if (n > 7) throw new Error('bruteForce is for n ≤ 7')
  let best = null
  const used = new Array(n).fill(false)
  const order = []
  const visit = () => {
    const r = evaluate(prep, order)
    if (r && (!best || r.objective < best.objective - 1e-9)) best = { ...r, order: [...order] }
    for (let s = 0; s < n; s++) {
      if (used[s] || prep.unusable.has(s)) continue
      used[s] = true; order.push(s)
      visit()
      order.pop(); used[s] = false
    }
  }
  visit()
  return best
}
