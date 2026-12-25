// Persistent simulation sessions on top of the event-sourced store.
//
// A session is recorded as events:
//   { type: 'session-start', scenario, config }   how to rebuild the world
//   { type: 'input', time, event }                every external input, in order
//   { type: 'checkpoint', time, processed, fingerprint }
//
// The simulator is deterministic, so the inputs are a complete record: replay
// re-runs them and must reproduce each checkpoint's fingerprint exactly. That
// gives crash recovery a built-in consistency check — after reopening a
// session whose last write was torn, replay to the last surviving checkpoint
// and compare.

import { openStore } from '../persistence/index.js'
import { Simulator } from './simulator.js'

export const SESSION_SCHEMA = 1

export function sessionReducer(state, ev) {
  switch (ev.type) {
    case 'session-start':
      if (state.started) throw new Error('session already started')
      return { started: true, scenario: ev.scenario ?? null, config: ev.config, inputs: [], checkpoints: [] }
    case 'input':
      if (!state.started) throw new Error('session not started')
      state.inputs.push({ time: ev.time, event: ev.event })
      return state
    case 'checkpoint':
      if (!state.started) throw new Error('session not started')
      state.checkpoints.push({ time: ev.time, processed: ev.processed, fingerprint: ev.fingerprint })
      return state
    default:
      throw new Error(`unknown session event ${ev.type}`)
  }
}

const initial = () => ({ started: false, scenario: null, config: null, inputs: [], checkpoints: [] })

export function openSession(dir, opts = {}) {
  return openStore(dir, { reducer: sessionReducer, initialState: initial(), schemaVersion: SESSION_SCHEMA, ...opts })
}

/**
 * Record a running simulator into `dir`: writes the start record, all inputs
 * already scheduled, and every input scheduled from now on.
 * Returns { store, checkpoint(), close() }.
 */
export function recordSession(dir, sim, { scenario, fsync = false } = {}) {
  const store = openSession(dir, { fsync })
  if (store.state.started) throw new Error(`session directory ${dir} already holds a session`)
  store.append({ type: 'session-start', scenario: scenario ?? null, config: sim.config })
  for (const inp of sim.inputs) store.append({ type: 'input', time: inp.time, event: inp.event })
  const original = sim.schedule.bind(sim)
  sim.schedule = (time, event) => {
    original(time, event)
    store.append({ type: 'input', time, event })
  }
  return {
    store,
    /** Record a verification point; `snapshot` also writes a store snapshot. */
    checkpoint({ snapshot = true } = {}) {
      store.append({ type: 'checkpoint', time: sim.time, processed: sim.processed, fingerprint: sim.fingerprint() })
      if (snapshot) store.checkpoint()
    },
    close() { sim.schedule = original; store.close() },
  }
}

/**
 * Rebuild and verify a recorded session. `graph` must be the same base
 * network (the session's `scenario` says how to regenerate it).
 * Returns { sim, verified: [{ time, expected, actual, ok }], recoveryReport }.
 */
export function replaySession(dir, graph, { until } = {}) {
  const store = openSession(dir, { readOnly: true })
  const { state, recoveryReport } = store
  store.close()
  if (!state.started) throw new Error(`no session recorded in ${dir}`)
  const sim = new Simulator(graph, state.config)
  for (const { time, event } of state.inputs) sim.schedule(time, event)
  const verified = []
  for (const cp of state.checkpoints) {
    if (until !== undefined && cp.time > until) break
    sim.run({ until: cp.time, maxEvents: cp.processed - sim.processed })
    const actual = sim.fingerprint()
    verified.push({ time: cp.time, processed: cp.processed, expected: cp.fingerprint, actual, ok: actual === cp.fingerprint })
  }
  if (until !== undefined) sim.run({ until })
  return { sim, state, verified, recoveryReport }
}
