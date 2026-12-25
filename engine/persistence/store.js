// Event-sourced state store: append-only log + periodic snapshots.
//
// The state is never written directly. Every change is an event appended to
// events.log; the state is whatever a deterministic reducer produces from
// those events. Checkpoints write the state to a snapshot so recovery doesn't
// replay from the beginning.
//
// Directory layout:
//   store.json                 { format, schemaVersion } (written atomically)
//   events.log                 see eventlog.js
//   snapshot-<seq>.snap        see snapshot.js
//
// Recovery (openStore):
//   1. delete stray temp files from interrupted atomic writes
//   2. open the log, truncating a torn tail (crash mid-append)
//   3. load the newest valid snapshot, falling back past corrupt ones
//   4. replay log records with seq > snapshot.seq through the reducer,
//      migrating each record from its own schema version first
//
// Reducer contract: reducer(state, event, { seq }) → next state. It must be
// deterministic (no clocks, no Math.random) and may mutate `state` for speed,
// but must throw *before* mutating when it rejects an event. append() runs the
// reducer before writing the log, so a rejected event is never persisted; if
// the log write itself fails, the store refuses further use until reopened
// (reopening rebuilds the state from what actually reached disk).

import fs from 'node:fs'
import path from 'node:path'
import { fingerprint } from '../util/hash.js'
import { writeFileAtomic, removeStaleTemps } from './atomic.js'
import { openEventLog, readLog } from './eventlog.js'
import { writeSnapshot, loadLatestSnapshot, listSnapshots, readSnapshot } from './snapshot.js'
import { createMigrator } from './migrations.js'

const META = 'store.json'
const LOG = 'events.log'

function toMigrator(schemaVersion, migrations) {
  if (migrations && typeof migrations.event === 'function') {
    if (migrations.version !== schemaVersion) throw new Error(`migrator targets v${migrations.version}, store schema is v${schemaVersion}`)
    return migrations
  }
  return createMigrator({ version: schemaVersion, ...(migrations ?? {}) })
}

export function openStore(dir, {
  reducer,
  initialState = {},
  schemaVersion = 1,
  migrations,
  snapshotEvery = 0,
  keepSnapshots = 3,
  fsync = false,
  onCorruption = 'stop',
  readOnly = false,
} = {}) {
  if (typeof reducer !== 'function') throw new Error('openStore requires a reducer')
  const migrator = toMigrator(schemaVersion, migrations)
  if (!readOnly) fs.mkdirSync(dir, { recursive: true })
  const t0 = performance.now()

  // 1. stale temps
  const tempFilesRemoved = readOnly ? [] : removeStaleTemps(dir)

  // schema guard via metadata
  const metaFile = path.join(dir, META)
  let meta = null
  if (fs.existsSync(metaFile)) {
    meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'))
    if (meta.format !== 'store1') throw new Error(`unknown store format ${JSON.stringify(meta.format)}`)
    if (meta.schemaVersion > schemaVersion) throw new Error(`store was written by schema v${meta.schemaVersion}, newer than supported v${schemaVersion}`)
  }
  if (!readOnly && meta?.schemaVersion !== schemaVersion) {
    writeFileAtomic(metaFile, JSON.stringify({ format: 'store1', schemaVersion }), { fsync })
  }

  // 2. log
  const log = openEventLog(path.join(dir, LOG), { onCorruption, fsync, readOnly })
  const recovered = log.takeRecovered()

  // 3. snapshot
  const { snapshot, rejected } = loadLatestSnapshot(dir, {
    accept: (snap) => ({ ...snap, state: migrator.state(snap.state, snap.schema) }),
  })
  let state = snapshot ? snapshot.state : structuredClone(initialState)
  let lastSeq = snapshot ? snapshot.seq : 0
  const warnings = []
  if (snapshot && snapshot.seq > log.lastSeq) {
    // The log lost records the snapshot still covers (e.g. truncated after
    // corruption). Keep the snapshot's state; new events continue after it.
    warnings.push(`snapshot covers seq ${snapshot.seq} but log ends at ${log.lastSeq}; full-log replay will not reproduce this state`)
    log.advanceTo(snapshot.seq)
  }

  // 4. replay
  let eventsReplayed = 0
  for (const rec of recovered) {
    if (rec.seq <= lastSeq) continue
    state = reducer(state, migrator.event(rec.event, rec.schema), { seq: rec.seq })
    lastSeq = rec.seq
    eventsReplayed++
  }

  const recoveryReport = {
    snapshot: snapshot ? { file: path.basename(snapshot.file), seq: snapshot.seq, schema: snapshot.schema } : null,
    snapshotsRejected: rejected,
    eventsReplayed,
    lastSeq,
    log: log.report,
    tempFilesRemoved,
    warnings,
    millis: performance.now() - t0,
  }

  let sinceCheckpoint = eventsReplayed
  let failed = null
  let closed = false
  const guard = () => {
    if (closed) throw new Error('store is closed')
    if (failed) throw new Error(`store is unusable after a failed write (${failed.message}); reopen it to recover`)
  }

  const store = {
    dir,
    schemaVersion,
    recoveryReport,
    get state() { return state },
    get lastSeq() { return lastSeq },

    /** Apply and persist one event. Returns its sequence number. */
    append(event) {
      guard()
      const seq = log.lastSeq + 1
      const next = reducer(state, event, { seq })
      try {
        log.append(event, { schema: schemaVersion })
      } catch (err) {
        failed = err
        throw err
      }
      state = next
      lastSeq = seq
      sinceCheckpoint++
      if (snapshotEvery > 0 && sinceCheckpoint >= snapshotEvery) store.checkpoint()
      return seq
    },

    /** Write a snapshot of the current state. */
    checkpoint() {
      guard()
      log.sync() // the snapshot must never be ahead of the durable log
      const res = writeSnapshot(dir, { seq: lastSeq, schema: schemaVersion, state }, { keep: keepSnapshots, fsync })
      sinceCheckpoint = 0
      return { seq: lastSeq, ...res }
    },

    /**
     * Rebuild state from the log on disk, independent of the live state.
     * From initialState by default; `fromSnapshot: true` starts at the
     * newest valid snapshot ≤ untilSeq instead.
     */
    replay({ untilSeq = Infinity, fromSnapshot = false } = {}) {
      let s = structuredClone(initialState)
      let seq = 0
      if (fromSnapshot) {
        for (const snap of listSnapshots(dir)) {
          if (snap.seq > untilSeq) continue
          try {
            const d = readSnapshot(snap.file)
            s = migrator.state(d.state, d.schema)
            seq = d.seq
            break
          } catch { /* try older */ }
        }
      }
      let applied = 0
      for (const rec of readLog(path.join(dir, LOG)).records) {
        if (rec.seq <= seq) continue
        if (rec.seq > untilSeq) break
        s = reducer(s, migrator.event(rec.event, rec.schema), { seq: rec.seq })
        seq = rec.seq
        applied++
      }
      return { state: s, lastSeq: seq, eventsApplied: applied, fingerprint: fingerprint(s) }
    },

    /** Validated events from disk with seq > fromSeq, migrated to the current schema. */
    *events({ fromSeq = 0 } = {}) {
      for (const rec of log.entries({ fromSeq })) yield { seq: rec.seq, event: migrator.event(rec.event, rec.schema) }
    },

    fingerprint() { return fingerprint(state) },

    close() {
      if (closed) return
      log.close()
      closed = true
    },
  }
  return store
}

/**
 * Read-only integrity check of a store directory: every log record and every
 * snapshot is validated; nothing is repaired. `ok` is false if anything is
 * damaged. Pass `schemaVersion` to also flag records from a newer schema.
 */
export function verifyStore(dir, { schemaVersion } = {}) {
  const report = { dir, ok: true, meta: null, log: null, snapshots: [], tempFiles: [], problems: [] }
  const problem = (msg) => { report.ok = false; report.problems.push(msg) }
  if (!fs.existsSync(dir)) { problem('store directory does not exist'); return report }

  const metaFile = path.join(dir, META)
  if (fs.existsSync(metaFile)) {
    try { report.meta = JSON.parse(fs.readFileSync(metaFile, 'utf8')) } catch (err) { problem(`store.json unreadable: ${err.message}`) }
  } else problem('store.json missing')

  try {
    const scan = readLog(path.join(dir, LOG), { onCorruption: 'skip' })
    const schemas = {}
    for (const r of scan.records) schemas[r.schema] = (schemas[r.schema] ?? 0) + 1
    report.log = { records: scan.records.length, lastSeq: scan.lastSeq, schemas, tornTail: scan.tornTail, corruptions: scan.corruptions }
    if (scan.tornTail) problem(`log has a torn tail of ${scan.tornTail.bytes} byte(s) at offset ${scan.tornTail.offset}: ${scan.tornTail.reason}`)
    for (const c of scan.corruptions) problem(`log corrupted at offset ${c.offset} (${c.skippedBytes} byte(s)): ${c.reason}`)
    if (schemaVersion) for (const v of Object.keys(schemas)) if (Number(v) > schemaVersion) problem(`${schemas[v]} log record(s) use schema v${v}, newer than v${schemaVersion}`)
  } catch (err) {
    problem(`log unreadable: ${err.message}`)
  }

  for (const s of listSnapshots(dir)) {
    try {
      const d = readSnapshot(s.file)
      const entry = { file: s.name, seq: d.seq, schema: d.schema, ok: true }
      if (report.log && d.seq > report.log.lastSeq) entry.warning = `snapshot is ahead of the log (log ends at ${report.log.lastSeq})`
      report.snapshots.push(entry)
    } catch (err) {
      report.snapshots.push({ file: s.name, seq: s.seq, ok: false, error: err.message })
      problem(`snapshot ${s.name}: ${err.message}`)
    }
  }
  report.tempFiles = fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'))
  return report
}
