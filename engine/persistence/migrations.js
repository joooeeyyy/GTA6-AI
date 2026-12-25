// Schema versioning for persisted events and snapshots.
//
// Every log record and snapshot carries the schema version it was written
// under. A migrator upgrades old records one version at a time on read:
// events[v] turns a v-shaped event into a (v+1)-shaped one, likewise state[v].
// Records are never rewritten in place — the log stays append-only and the
// upgrade is re-applied on every replay, which keeps replay deterministic.
//
// Records from a *newer* schema than the running code are rejected rather
// than guessed at: silently misreading future data is worse than failing.

export function createMigrator({ version = 1, events = {}, state = {} } = {}) {
  if (!(Number.isInteger(version) && version >= 1)) throw new Error(`invalid schema version ${version}`)

  const run = (kind, steps, value, from) => {
    if (!(Number.isInteger(from) && from >= 1)) throw new Error(`${kind} has invalid schema version ${from}`)
    if (from > version) throw new Error(`${kind} was written by schema v${from}, newer than supported v${version}`)
    for (let v = from; v < version; v++) {
      const step = steps[v]
      if (typeof step !== 'function') throw new Error(`no ${kind} migration from schema v${v} to v${v + 1}`)
      value = step(value)
    }
    return value
  }

  return {
    version,
    event: (ev, from) => run('event', events, ev, from),
    state: (s, from) => run('snapshot', state, s, from),
  }
}
