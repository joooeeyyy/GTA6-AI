// Persistence: event log framing and recovery, snapshots, migrations, atomic
// writes, deterministic replay, and the progress store built on top.

import { test, describe, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  openStore, verifyStore, openEventLog, readLog, encodeRecord, createMigrator,
  writeFileAtomic, listSnapshots, openProgress, progressReducer, initialProgress, PROGRESS_SCHEMA,
} from '../engine/persistence/index.js'
import { fingerprint } from '../engine/util/hash.js'

const roots = []
function tmpDir() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'spe-persist-'))
  roots.push(d)
  return d
}
after(() => { for (const d of roots) fs.rmSync(d, { recursive: true, force: true }) })

// Counter/ledger reducer used by most store tests.
const ledger = (state, ev, { seq }) => {
  if (typeof ev.amount !== 'number') throw new Error('amount required')
  state.total += ev.amount
  state.count++
  state.last = seq
  ;(state.byKey[ev.key ?? 'none'] ??= 0)
  state.byKey[ev.key ?? 'none'] += ev.amount
  return state
}
const ledgerInit = { total: 0, count: 0, last: 0, byKey: {} }
const open = (dir, extra = {}) => openStore(dir, { reducer: ledger, initialState: ledgerInit, ...extra })

describe('event log', () => {
  test('append/read roundtrip preserves order, seq and payload', () => {
    const file = path.join(tmpDir(), 'events.log')
    const log = openEventLog(file)
    const events = [{ a: 1 }, { b: 'two', nested: [1, 2, { c: null }] }, { unicode: 'héllo ✓' }]
    const seqs = events.map((e) => log.append(e, { schema: 3 }))
    log.close()
    assert.deepEqual(seqs, [1, 2, 3])
    const scan = readLog(file)
    assert.equal(scan.records.length, 3)
    assert.deepEqual(scan.records.map((r) => r.event), events)
    assert.deepEqual(scan.records.map((r) => r.schema), [3, 3, 3])
    assert.equal(scan.tornTail, null)
    assert.equal(scan.corruptions.length, 0)
  })

  test('rejects non-serializable events and bad magic', () => {
    const dir = tmpDir()
    const log = openEventLog(path.join(dir, 'events.log'))
    assert.throws(() => log.append(undefined), /not JSON-serializable/)
    log.close()
    fs.writeFileSync(path.join(dir, 'bogus.log'), 'NOPE0000')
    assert.throws(() => openEventLog(path.join(dir, 'bogus.log')), /bad magic/)
  })

  test('torn tail (crash mid-append) is truncated, complete records kept', () => {
    const file = path.join(tmpDir(), 'events.log')
    const log = openEventLog(file)
    for (let i = 0; i < 10; i++) log.append({ i })
    log.close()
    const full = fs.statSync(file).size
    const partial = encodeRecord(11, 1, { i: 10, pad: 'x'.repeat(40) })
    fs.appendFileSync(file, partial.subarray(0, 23)) // header + a few payload bytes
    const reopened = openEventLog(file)
    assert.equal(reopened.report.records, 10)
    assert.ok(reopened.report.tornTail, 'torn tail reported')
    assert.equal(reopened.report.truncatedBytes, 23)
    assert.equal(fs.statSync(file).size, full)
    assert.equal(reopened.append({ i: 10 }), 11, 'appending continues at the next seq')
    reopened.close()
    assert.equal(readLog(file).records.length, 11)
  })

  test('truncation inside a record header is also a torn tail', () => {
    const file = path.join(tmpDir(), 'events.log')
    const log = openEventLog(file)
    for (let i = 0; i < 3; i++) log.append({ i })
    log.close()
    fs.truncateSync(file, fs.statSync(file).size - 1)
    const r = openEventLog(file)
    assert.equal(r.report.records, 2)
    assert.ok(r.report.tornTail)
    r.close()
  })

  test('bit flip in the middle is detected and not silently skipped', () => {
    const dir = tmpDir()
    const file = path.join(dir, 'events.log')
    const log = openEventLog(file)
    const offsets = []
    for (let i = 0; i < 20; i++) { offsets.push(fs.statSync(file).size); log.append({ i, text: `event number ${i}` }) }
    log.close()
    const bytes = fs.readFileSync(file)
    bytes[offsets[7] + 20] ^= 0x10 // flip a payload bit of record seq 8
    fs.writeFileSync(file, bytes)

    const scan = readLog(file)
    assert.equal(scan.records.length, 7, 'default scan stops at the damage')
    assert.equal(scan.corruptions.length, 1)
    assert.match(scan.corruptions[0].reason, /checksum mismatch/)

    // 'stop' (default): prefix readable, appends refused, file untouched
    const stopped = openEventLog(file)
    assert.equal(stopped.report.records, 7)
    assert.equal(stopped.report.writable, false)
    assert.throws(() => stopped.append({ x: 1 }), /mid-file corruption/)
    stopped.close()
    assert.equal(fs.statSync(file).size, bytes.length)

    // verifyStore-style skip scan sees every other record
    const skipScan = readLog(file, { onCorruption: 'skip' })
    assert.equal(skipScan.records.length, 19)
    assert.equal(skipScan.records.find((r) => r.seq === 8), undefined)

    // 'skip' repairs: rewrites without the bad record, then appends continue
    const copy = path.join(dir, 'copy.log')
    fs.copyFileSync(file, copy)
    const skipped = openEventLog(copy, { onCorruption: 'skip' })
    assert.equal(skipped.report.records, 19)
    assert.equal(skipped.report.rewritten, true)
    assert.equal(skipped.append({ after: true }), 21)
    skipped.close()
    const clean = readLog(copy)
    assert.equal(clean.corruptions.length, 0)
    assert.equal(clean.records.length, 20)

    // 'truncate': cut at the damage, later records reported as dropped
    const truncated = openEventLog(file, { onCorruption: 'truncate' })
    assert.equal(truncated.report.records, 7)
    assert.equal(truncated.report.droppedRecords, 12)
    assert.equal(truncated.append({ y: 1 }), 8)
    truncated.close()
  })

  test('bit flip in the final record is treated as a torn tail', () => {
    const file = path.join(tmpDir(), 'events.log')
    const log = openEventLog(file)
    for (let i = 0; i < 5; i++) log.append({ i })
    log.close()
    const bytes = fs.readFileSync(file)
    bytes[bytes.length - 2] ^= 0x01
    fs.writeFileSync(file, bytes)
    const r = openEventLog(file)
    assert.equal(r.report.records, 4)
    assert.ok(r.report.tornTail)
    assert.equal(r.report.corruptions.length, 0)
    r.close()
  })
})

describe('atomic writes', () => {
  test('replaces content and leaves no temp files', () => {
    const dir = tmpDir()
    const f = path.join(dir, 'state.json')
    writeFileAtomic(f, 'old')
    writeFileAtomic(f, 'new')
    assert.equal(fs.readFileSync(f, 'utf8'), 'new')
    assert.deepEqual(fs.readdirSync(dir), ['state.json'])
  })

  test('a stray temp file from an interrupted write is ignored and cleaned on open', () => {
    const dir = tmpDir()
    const s = open(dir)
    s.append({ amount: 5 })
    s.checkpoint()
    s.close()
    // Simulate a crash between writing the temp file and renaming it.
    const stray = path.join(dir, 'snapshot-000000000002.snap.1234.0.tmp')
    fs.writeFileSync(stray, 'half-written garbage')
    const metaStray = path.join(dir, 'store.json.99.1.tmp')
    fs.writeFileSync(metaStray, '{"format":"store1","schemaVers')
    const r = open(dir)
    assert.deepEqual(r.recoveryReport.tempFilesRemoved.sort(), [path.basename(stray), path.basename(metaStray)].sort())
    assert.equal(r.state.total, 5, 'old content intact')
    assert.equal(fs.existsSync(stray), false)
    r.close()
  })
})

describe('store', () => {
  test('crash without checkpoint: reopen rebuilds identical state from the log', () => {
    const dir = tmpDir()
    const s = open(dir)
    for (let i = 0; i < 100; i++) s.append({ amount: i, key: `k${i % 7}` })
    const fp = s.fingerprint()
    const snapshotState = structuredClone(s.state)
    // no checkpoint, no close: simulate process death by just dropping it
    const r = open(dir)
    assert.equal(r.recoveryReport.snapshot, null)
    assert.equal(r.recoveryReport.eventsReplayed, 100)
    assert.deepEqual(r.state, snapshotState)
    assert.equal(r.fingerprint(), fp)
    s.close(); r.close()
  })

  test('rejected events are not persisted', () => {
    const dir = tmpDir()
    const s = open(dir)
    s.append({ amount: 1 })
    assert.throws(() => s.append({ nope: true }), /amount required/)
    s.append({ amount: 2 })
    s.close()
    const r = open(dir)
    assert.equal(r.state.total, 3)
    assert.equal(r.lastSeq, 2)
    r.close()
  })

  test('snapshot + tail replay; replay() from scratch matches the live fingerprint', () => {
    const dir = tmpDir()
    const s = open(dir, { snapshotEvery: 25 })
    for (let i = 0; i < 110; i++) s.append({ amount: (i * 37) % 11, key: `k${i % 3}` })
    assert.equal(listSnapshots(dir).length, 3, 'pruned to keepSnapshots')
    const live = s.fingerprint()
    const full = s.replay()
    assert.equal(full.fingerprint, live)
    assert.equal(full.eventsApplied, 110)
    const viaSnap = s.replay({ fromSnapshot: true })
    assert.equal(viaSnap.fingerprint, live)
    assert.ok(viaSnap.eventsApplied < 110)
    // historical state at seq 50
    const at50 = s.replay({ untilSeq: 50 })
    assert.equal(at50.state.count, 50)
    s.close()

    const r = open(dir)
    assert.equal(r.recoveryReport.snapshot.seq, 100)
    assert.equal(r.recoveryReport.eventsReplayed, 10)
    assert.equal(r.fingerprint(), live)
    r.close()
  })

  test('corrupt newest snapshot falls back to an older one', () => {
    const dir = tmpDir()
    const s = open(dir)
    for (let i = 1; i <= 30; i++) {
      s.append({ amount: i })
      if (i % 10 === 0) s.checkpoint()
    }
    const fp = s.fingerprint()
    s.close()
    const [newest, second] = listSnapshots(dir)
    assert.equal(newest.seq, 30)
    const bytes = fs.readFileSync(newest.file)
    bytes[bytes.length - 3] ^= 0x04
    fs.writeFileSync(newest.file, bytes)

    const r = open(dir)
    assert.equal(r.recoveryReport.snapshot.seq, second.seq)
    assert.equal(r.recoveryReport.snapshotsRejected.length, 1)
    assert.match(r.recoveryReport.snapshotsRejected[0].reason, /checksum mismatch/)
    assert.equal(r.recoveryReport.eventsReplayed, 10)
    assert.equal(r.fingerprint(), fp)
    r.close()

    const v = verifyStore(dir)
    assert.equal(v.ok, false)
    assert.equal(v.snapshots.filter((x) => !x.ok).length, 1)
  })

  test('truncated snapshot is rejected; all snapshots bad → full replay', () => {
    const dir = tmpDir()
    const s = open(dir)
    for (let i = 0; i < 20; i++) s.append({ amount: 1 })
    s.checkpoint()
    s.close()
    for (const snap of listSnapshots(dir)) fs.truncateSync(snap.file, 10)
    const r = open(dir)
    assert.equal(r.recoveryReport.snapshot, null)
    assert.equal(r.recoveryReport.eventsReplayed, 20)
    assert.equal(r.state.total, 20)
    r.close()
  })

  test('torn log tail + snapshot: recovery keeps every complete event', () => {
    const dir = tmpDir()
    const s = open(dir)
    for (let i = 0; i < 10; i++) s.append({ amount: 1 })
    s.checkpoint()
    for (let i = 0; i < 5; i++) s.append({ amount: 10 })
    s.close()
    const logFile = path.join(dir, 'events.log')
    fs.truncateSync(logFile, fs.statSync(logFile).size - 4)
    const r = open(dir)
    assert.ok(r.recoveryReport.log.tornTail)
    assert.equal(r.recoveryReport.eventsReplayed, 4)
    assert.equal(r.state.total, 10 + 40)
    assert.equal(r.append({ amount: 100 }), 15)
    r.close()
    assert.equal(verifyStore(dir).ok, true)
  })

  test('verifyStore reports a clean store as ok', () => {
    const dir = tmpDir()
    const s = open(dir, { snapshotEvery: 5 })
    for (let i = 0; i < 12; i++) s.append({ amount: i })
    s.close()
    const v = verifyStore(dir, { schemaVersion: 1 })
    assert.equal(v.ok, true, v.problems.join('; '))
    assert.equal(v.log.records, 12)
    assert.equal(v.snapshots.length, 2)
    assert.ok(v.snapshots.every((x) => x.ok))
  })

  test('store refuses use after close', () => {
    const s = open(tmpDir())
    s.close()
    assert.throws(() => s.append({ amount: 1 }), /closed/)
  })
})

describe('migrations', () => {
  // v1: { add: n }   v2: { amount: n }   v3: { amount: n, key }
  const migrations = {
    events: {
      1: (ev) => ({ amount: ev.add }),
      2: (ev) => ({ ...ev, key: ev.key ?? 'legacy' }),
    },
    state: {
      1: (s) => ({ total: s.sum, count: s.n, last: s.n, byKey: {} }),
      2: (s) => ({ ...s, byKey: { legacy: s.total, ...s.byKey } }),
    },
  }

  test('migrator applies steps in order and rejects gaps and future versions', () => {
    const m = createMigrator({ version: 3, ...migrations })
    assert.deepEqual(m.event({ add: 4 }, 1), { amount: 4, key: 'legacy' })
    assert.deepEqual(m.event({ amount: 4 }, 2), { amount: 4, key: 'legacy' })
    assert.deepEqual(m.event({ amount: 4, key: 'k' }, 3), { amount: 4, key: 'k' })
    assert.throws(() => m.event({}, 4), /newer than supported v3/)
    assert.throws(() => m.event({}, 0), /invalid schema version/)
    const gappy = createMigrator({ version: 3, events: { 1: (e) => e } })
    assert.throws(() => gappy.event({}, 1), /no event migration from schema v2 to v3/)
  })

  test('v1 → v2 → v3: logs and snapshots written by older code are upgraded on read', () => {
    const dir = tmpDir()
    // Written by "v1 code"
    const v1 = openStore(dir, {
      schemaVersion: 1,
      initialState: { sum: 0, n: 0 },
      reducer: (s, ev) => { s.sum += ev.add; s.n++; return s },
    })
    v1.append({ add: 2 }); v1.append({ add: 3 })
    v1.checkpoint()
    v1.append({ add: 5 })
    v1.close()

    // Written by "v2 code" (reads v1 records through its migrations)
    const v2 = openStore(dir, {
      schemaVersion: 2, reducer: ledger, initialState: ledgerInit,
      migrations: { events: { 1: migrations.events[1] }, state: { 1: migrations.state[1] } },
    })
    assert.equal(v2.state.total, 10)
    v2.append({ amount: 7 })
    v2.close()

    // v3 code reads a log mixing v1 and v2 records plus a v1 snapshot
    const v3 = openStore(dir, { schemaVersion: 3, reducer: ledger, initialState: ledgerInit, migrations })
    assert.equal(v3.state.total, 17)
    assert.equal(v3.state.byKey.legacy, 17)
    v3.append({ amount: 1, key: 'new' })
    assert.equal(v3.replay().fingerprint, v3.fingerprint(), 'replay through migrations is deterministic')
    v3.close()
    const v = verifyStore(dir, { schemaVersion: 3 })
    assert.deepEqual(v.log.schemas, { 1: 3, 2: 1, 3: 1 })
  })

  test('opening a store written by a newer schema fails explicitly', () => {
    const dir = tmpDir()
    const s = openStore(dir, { schemaVersion: 4, reducer: ledger, initialState: ledgerInit,
      migrations: { events: { 1: (e) => e, 2: (e) => e, 3: (e) => e } } })
    s.append({ amount: 1 })
    s.close()
    assert.throws(() => open(dir, { schemaVersion: 3, migrations }), /newer than supported v3/)
    // Even with store.json removed, the record-level version is still checked.
    fs.unlinkSync(path.join(dir, 'store.json'))
    assert.throws(() => open(dir, { schemaVersion: 3, migrations }), /newer than supported v3/)
  })
})

describe('progress store', () => {
  test('reducer validates before mutating and is deterministic', () => {
    const s = initialProgress()
    progressReducer(s, { type: 'item.found', profile: 'p', item: 'a' }, { seq: 1 })
    const before = fingerprint(s)
    assert.throws(() => progressReducer(s, { type: 'item.found', profile: 'p' }, { seq: 2 }), /item/)
    assert.throws(() => progressReducer(s, { type: 'bogus', profile: 'p' }, { seq: 2 }), /unknown/)
    assert.throws(() => progressReducer(s, { type: 'item.found', item: 'x' }, { seq: 2 }), /profile/)
    assert.equal(fingerprint(s), before)
  })

  test('mark, unmark, missions, summary, persistence across reopen', () => {
    const dir = tmpDir()
    const p = openProgress(dir)
    assert.equal(p.store.schemaVersion, PROGRESS_SCHEMA)
    assert.ok(p.markFound('alice', 'card-3'))
    assert.ok(p.markFound('alice', 'card-1'))
    assert.equal(p.markFound('alice', 'card-1'), null, 'idempotent')
    assert.ok(p.markFound('bob', 'card-1'))
    assert.ok(p.unmarkFound('alice', 'card-3'))
    assert.equal(p.unmarkFound('alice', 'card-3'), null)
    assert.ok(p.completeMission('alice', 'heist'))
    p.toggleFound('alice', 'card-2')
    assert.deepEqual(p.foundItems('alice'), ['card-1', 'card-2'])
    const sum = p.summary('alice', { items: ['card-1', 'card-2', 'card-3', 'card-4'], missions: ['heist', 'race'] })
    assert.equal(sum.itemsFound, 2)
    assert.equal(sum.itemsPercent, 50)
    assert.equal(sum.missionsCompleted, 1)
    const fp = p.store.fingerprint()
    p.close()

    const q = openProgress(dir)
    assert.equal(q.store.fingerprint(), fp)
    assert.deepEqual(q.profiles(), ['alice', 'bob'])
    assert.deepEqual(q.completedMissions('alice'), ['heist'])
    q.resetProfile('alice')
    assert.deepEqual(q.foundItems('alice'), [])
    assert.deepEqual(q.foundItems('bob'), ['card-1'])
    q.close()
  })

  test('legacy cloud document import and v1 event logs', () => {
    const dir = tmpDir()
    // A log written under progress schema v1.
    const v1 = openStore(dir, { schemaVersion: 1, initialState: { profiles: {} }, reducer: (s) => s })
    v1.append({ type: 'found', user: 'carol', itemId: 'x1' })
    v1.append({ type: 'found', user: 'carol', itemId: 'x2' })
    v1.append({ type: 'unfound', user: 'carol', itemId: 'x1' })
    v1.close()
    const p = openProgress(dir)
    assert.deepEqual(p.foundItems('carol'), ['x2'])
    const imported = p.importLegacy('dave', { found: { b: true, a: true, z: false }, updatedAt: 123 })
    assert.equal(imported, 2)
    assert.deepEqual(p.foundItems('dave'), ['a', 'b'])
    p.close()
  })
})

describe('scale', () => {
  test('50k-event log recovers and replays consistently', (t) => {
    const dir = tmpDir()
    const s = open(dir)
    const N = 50000
    for (let i = 0; i < N; i++) s.append({ amount: i % 13, key: `k${i % 17}` })
    const fp = s.fingerprint()
    s.close()
    const t0 = performance.now()
    const r = open(dir)
    const ms = performance.now() - t0
    assert.equal(r.recoveryReport.eventsReplayed, N)
    assert.equal(r.fingerprint(), fp)
    assert.equal(r.replay().fingerprint, fp)
    r.checkpoint()
    r.close()
    const r2 = open(dir)
    assert.equal(r2.recoveryReport.eventsReplayed, 0)
    assert.equal(r2.fingerprint(), fp)
    r2.close()
    assert.ok(ms < 30000, `recovery took ${ms.toFixed(0)} ms`)
    t.diagnostic(`50k-event recovery: ${ms.toFixed(1)} ms`)
  })
})
