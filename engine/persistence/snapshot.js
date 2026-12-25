// State snapshots (checkpoints).
//
// One file per checkpoint, named by the last event sequence it covers:
//   snapshot-000000001234.snap
// Content is a one-line JSON header, a newline, then the state as JSON:
//   {"format":"snap1","schema":2,"seq":1234,"bytes":5678,"crc":"89abcdef"}
//   {...state...}
// The CRC and byte count cover the body exactly as written, so any truncation
// or bit flip is caught before the state is trusted. Files are written with
// writeFileAtomic, so a crash mid-checkpoint leaves only a stray temp file.
//
// Loading tries the newest snapshot first and falls back to older ones; every
// rejected file is reported with its reason. The newest `keep` snapshots are
// retained so one corrupt checkpoint never forces a full-log replay.

import fs from 'node:fs'
import path from 'node:path'
import { crc32 } from '../util/hash.js'
import { writeFileAtomic } from './atomic.js'

const NAME = /^snapshot-(\d{12})\.snap$/

export function snapshotName(seq) {
  return `snapshot-${String(seq).padStart(12, '0')}.snap`
}

/** Snapshot files in `dir`, newest (highest seq) first. */
export function listSnapshots(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir)
    .map((name) => { const m = NAME.exec(name); return m ? { file: path.join(dir, name), name, seq: Number(m[1]) } : null })
    .filter(Boolean)
    .sort((a, b) => b.seq - a.seq)
}

export function encodeSnapshot({ seq, schema, state }) {
  const body = JSON.stringify(state)
  if (body === undefined) throw new Error('state is not JSON-serializable')
  const bodyBytes = Buffer.from(body, 'utf8')
  const header = { format: 'snap1', schema, seq, bytes: bodyBytes.length, crc: crc32(bodyBytes).toString(16).padStart(8, '0') }
  return Buffer.concat([Buffer.from(JSON.stringify(header) + '\n', 'utf8'), bodyBytes])
}

export function decodeSnapshot(buf) {
  const nl = buf.indexOf(0x0a)
  if (nl === -1) throw new Error('missing snapshot header')
  let header
  try { header = JSON.parse(buf.subarray(0, nl).toString('utf8')) } catch { throw new Error('unreadable snapshot header') }
  if (header.format !== 'snap1') throw new Error(`unknown snapshot format ${JSON.stringify(header.format)}`)
  const body = buf.subarray(nl + 1)
  if (body.length !== header.bytes) throw new Error(`snapshot body is ${body.length} bytes, header says ${header.bytes}`)
  const crc = crc32(body).toString(16).padStart(8, '0')
  if (crc !== header.crc) throw new Error(`snapshot checksum mismatch (stored ${header.crc}, computed ${crc})`)
  return { seq: header.seq, schema: header.schema, state: JSON.parse(body.toString('utf8')) }
}

export function readSnapshot(file) {
  return decodeSnapshot(fs.readFileSync(file))
}

/** Write a checkpoint and prune all but the newest `keep`. */
export function writeSnapshot(dir, { seq, schema, state }, { keep = 3, fsync = true } = {}) {
  const file = path.join(dir, snapshotName(seq))
  const bytes = encodeSnapshot({ seq, schema, state })
  writeFileAtomic(file, bytes, { fsync })
  const pruned = []
  for (const s of listSnapshots(dir).slice(Math.max(1, keep))) {
    try { fs.unlinkSync(s.file); pruned.push(s.name) } catch { /* leave it */ }
  }
  return { file, bytes: bytes.length, pruned }
}

/**
 * Newest snapshot that validates, or null. `accept(snap)` may throw to reject
 * a snapshot that decodes but can't be used (e.g. unmigratable schema).
 * Returns { snapshot: { seq, schema, state, file } | null, rejected: [{ file, reason }] }.
 */
export function loadLatestSnapshot(dir, { accept } = {}) {
  const rejected = []
  for (const s of listSnapshots(dir)) {
    try {
      const snap = readSnapshot(s.file)
      if (snap.seq !== s.seq) throw new Error(`file name says seq ${s.seq}, header says ${snap.seq}`)
      const value = accept ? accept(snap) : snap
      return { snapshot: { ...value, file: s.file }, rejected }
    } catch (err) {
      rejected.push({ file: s.name, reason: err.message })
    }
  }
  return { snapshot: null, rejected }
}
