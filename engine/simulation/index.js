// Simulation public interface.
export { Simulator, POLICIES } from './simulator.js'
export { buildScenario } from './scenario.js'
export { openSession, recordSession, replaySession, sessionReducer, SESSION_SCHEMA } from './session.js'

import { Simulator } from './simulator.js'

/** Convenience: build a simulator, schedule a scenario's inputs, run it. */
export function runScenario(graph, scenario, { seed, policy, replanning, until } = {}) {
  const sim = new Simulator(graph, { seed: seed ?? scenario.seed, policy, replanning })
  for (const { time, event } of scenario.inputs) sim.schedule(time, event)
  const run = sim.run({ until: until ?? Infinity })
  return { sim, run, summary: sim.summary() }
}
