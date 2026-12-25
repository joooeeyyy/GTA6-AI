// Append-only event log with per-record framing and integrity checks.
//
// File layout (little-endian):
//   0   magic "EVL1" (4 bytes)   4  format u16 (=1)   6  reserved u16
//   8.. records, each:
//         0  length  u32   payload byte count
//         4  crc32   u32   over bytes 8..end of the record (seq, schema,
//                          flags, payload); a wrong length shifts that window,
//                          so length damage is caught too
//         8  seq     u32   strictly increasing (gaps allowed, see advanceTo)
//         12 schema  u16   schema version the payload was written under
//         14 flags   u16   reserved, 0
//         16 payload       UTF-8 JSON of the event
//
// Recovery on open. A record that fails validation is classified by whether
// any valid record exists after it (found by resynchronising byte-by-byte):
//   - none   → torn tail: the process died mid-append. The partial bytes are
//              truncated and reported; every complete record is kept.
//   - some   → mid-file corruption (bit rot, a bad copy). Never silently
//              dropped. `onCorruption` decides:
//                'stop'     (default) keep the valid prefix, refuse appends
//                'truncate' cut the file at the damage (later records lost)
//                'skip'     keep every valid record, rewrite the file without
//                           the damaged bytes (atomic), report what was skipped
//
// Records are fully re-validated on every read, so a log damaged after open
// is detected by the next reader rather than trusted.

import fs from 'node:fs'
import { crc32 } from '../util/hash.js'
import { writeFileAtomic } from './atomic.js'

export const LOG_FORMAT = 1
const MAGIC = [0x45, 0x56, 0x4c, 0x31] // "EVL1"
const FILE_HEADER = 8
const REC_HEADER = 16
export const MAX_RECORD_BYTES = 64 * 1024 * 1024
const MAX_SEQ = 0xffffffff

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

function fileHeader() {
  const b = new Uint8Array(FILE_HEADER)
  b.set(MAGIC, 0)
  new DataView(b.buffer).setUint16(4, LOG_FORMAT, true)
  return b
}

export function encodeRecord(seq, schema, event) {
  const json = JSON.stringify(event)
  if (json === undefined) throw new Error('event is not JSON-serializable')
  const payload = encoder.encode(json)
  if (payload.length > MAX_RECORD_BYTES) throw new Error(`event too large (${payload.length} bytes)`)
  if (!(Number.isInteger(seq) && seq > 0 && seq <= MAX_SEQ)) throw new Error(`invalid sequence number ${seq}`)
  if (!(Number.isInteger(schema) && schema > 0 && schema <= 0xffff)) throw new Error(`invalid schema version ${schema}`)
  const buf = new Uint8Array(REC_HEADER + payload.length)
  const view = new DataView(buf.buffer)
  view.setUint32(0, payload.length, true)
  view.setUint32(8, seq, true)
  view.setUint16(12, schema, true)
  buf.set(payload, REC_HEADER)
  view.setUint32(4, crc32(buf.subarray(8)), true)
  return buf
}

// Validate the record starting at `pos`. Returns { ok: true, seq, schema,
// start, end } or { ok: false, reason }.
function recordAt(bytes, view, pos) {
  const len = bytes.length
  if (len - pos < REC_HEADER) return { ok: false, reason: `incomplete record header (${len - pos} of ${REC_HEADER} bytes)` }
  const n = view.getUint32(pos, true)
  if (n > MAX_RECORD_BYTES) return { ok: false, reason: `implausible record length ${n}` }
  const end = pos + REC_HEADER + n
  if (end > len) return { ok: false, reason: `record payload cut short (${len - pos - REC_HEADER} of ${n} bytes)` }
  const stored = view.getUint32(pos + 4, true)
  const actual = crc32(bytes.subarray(pos + 8, end))
  if (stored !== actual) return { ok: false, reason: `checksum mismatch (stored ${stored.toString(16)}, computed ${actual.toString(16)})` }
  return { ok: true, seq: view.getUint32(pos + 8, true), schema: view.getUint16(pos + 12, true), start: pos, end }
}

function resync(bytes, view, from, afterSeq) {
  for (let p = from; p + REC_HEADER <= bytes.length; p++) {
    const r = recordAt(bytes, view, p)
    if (r.ok && r.seq > afterSeq) return p
  }
  return -1
}

/**
 * Scan raw log bytes. Pure: never touches the file.
 * Returns { records: [{ seq, schema, event, offset }], lastSeq, validEnd,
 *           tornTail: null | { offset, bytes, reason },
 *           corruptions: [{ offset, reason, resumeAt, skippedBytes }] }
 * `validEnd` is the byte offset just past the last record accepted before
 * the first problem — the safe truncation point.
 */
export function scanLog(input, { onCorruption = 'stop' } = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  const out = { records: [], lastSeq: 0, validEnd: FILE_HEADER, tornTail: null, corruptions: [], headerRepaired: false }
  if (bytes.length < FILE_HEADER) {
    // Created but the header write never completed: an empty log.
    out.headerRepaired = bytes.length > 0
    out.validEnd = 0
    return out
  }
  for (let i = 0; i < 4; i++) if (bytes[i] !== MAGIC[i]) throw new Error('not an event log (bad magic)')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const format = view.getUint16(4, true)
  if (format !== LOG_FORMAT) throw new Error(`unsupported event log format ${format}`)

  let pos = FILE_HEADER
  let clean = true
  while (pos < bytes.length) {
    const r = recordAt(bytes, view, pos)
    let reason = r.ok ? null : r.reason
    if (r.ok && r.seq <= out.lastSeq) reason = `sequence ${r.seq} does not follow ${out.lastSeq}`
    if (!reason) {
      let event
      try { event = JSON.parse(decoder.decode(bytes.subarray(r.start + REC_HEADER, r.end))) } catch (err) { reason = `payload is not valid JSON: ${err.message}` }
      if (!reason) {
        out.records.push({ seq: r.seq, schema: r.schema, event, offset: pos })
        out.lastSeq = r.seq
        pos = r.end
        if (clean) out.validEnd = pos
        continue
      }
    }
    const next = resync(bytes, view, pos + 1, out.lastSeq)
    if (next === -1) {
      out.tornTail = { offset: pos, bytes: bytes.length - pos, reason }
      break
    }
    out.corruptions.push({ offset: pos, reason, resumeAt: next, skippedBytes: next - pos })
    clean = false
    if (onCorruption !== 'skip') break
    pos = next
  }
  return out
}

/** Read and validate a log file without modifying it. Missing file → empty. */
export function readLog(file, opts) {
  if (!fs.existsSync(file)) return scanLog(new Uint8Array(0), opts)
  return scanLog(fs.readFileSync(file), opts)
}

/**
 * Open (creating if needed) a log for appending, recovering as described in
 * the header. Returns an EventLog; `log.report` describes what recovery did.
 */
export function openEventLog(file, { onCorruption = 'stop', fsync = false, readOnly = false } = {}) {
  if (!['stop', 'truncate', 'skip'].includes(onCorruption)) throw new Error(`unknown onCorruption mode "${onCorruption}"`)
  const exists = fs.existsSync(file)
  // 'truncate' scans past the damage too, so it can report what it discards.
  const scanMode = onCorruption === 'truncate' ? 'skip' : onCorruption
  const scan = exists ? scanLog(fs.readFileSync(file), { onCorruption: scanMode }) : scanLog(new Uint8Array(0))
  const fileSize = exists ? fs.statSync(file).size : 0
  const report = {
    file,
    records: scan.records.length,
    lastSeq: scan.lastSeq,
    tornTail: scan.tornTail,
    corruptions: scan.corruptions,
    truncatedBytes: 0,
    droppedRecords: 0,
    rewritten: false,
    writable: !readOnly,
  }

  let records = scan.records
  if (!readOnly) {
    if (!exists || scan.validEnd === 0) {
      writeFileAtomic(file, fileHeader(), { fsync })
      report.truncatedBytes = fileSize
    } else if (scan.corruptions.length) {
      if (onCorruption === 'stop') {
        report.writable = false
      } else if (onCorruption === 'truncate') {
        fs.truncateSync(file, scan.validEnd)
        report.truncatedBytes = fileSize - scan.validEnd
        const kept = records.filter((r) => r.offset < scan.validEnd)
        report.droppedRecords = records.length - kept.length
        records = kept
      } else {
        // skip: rewrite the file from the surviving records
        const parts = [fileHeader(), ...records.map((r) => encodeRecord(r.seq, r.schema, r.event))]
        writeFileAtomic(file, Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength))), { fsync })
        report.rewritten = true
        report.truncatedBytes = scan.corruptions.reduce((s, c) => s + c.skippedBytes, 0) + (scan.tornTail?.bytes ?? 0)
      }
    } else if (scan.tornTail) {
      fs.truncateSync(file, scan.tornTail.offset)
      report.truncatedBytes = scan.tornTail.bytes
    }
  }
  report.records = records.length
  report.lastSeq = records.length ? records[records.length - 1].seq : 0
  return new EventLog(file, records, report, { fsync, readOnly })
}

export class EventLog {
  constructor(file, records, report, { fsync, readOnly }) {
    this.file = file
    this.report = report
    this.lastSeq = report.lastSeq
    this.count = records.length
    this.fsync = fsync
    this.readOnly = readOnly
    this.fd = null
    this._initial = records // handed to the store once, then released
  }

  /** Records recovered at open time. Ownership passes to the caller. */
  takeRecovered() {
    const r = this._initial ?? []
    this._initial = null
    return r
  }

  /** Append an event; returns its sequence number. */
  append(event, { schema = 1, sync = this.fsync } = {}) {
    if (this.readOnly) throw new Error('event log opened read-only')
    if (!this.report.writable) throw new Error('event log has mid-file corruption; reopen with onCorruption "truncate" or "skip" to repair before appending')
    const seq = this.lastSeq + 1
    const rec = encodeRecord(seq, schema, event)
    if (this.fd === null) this.fd = fs.openSync(this.file, 'a')
    let off = 0
    while (off < rec.length) off += fs.writeSync(this.fd, rec, off, rec.length - off)
    if (sync) fs.fsyncSync(this.fd)
    this.lastSeq = seq
    this.count++
    return seq
  }

  /** Make the next sequence number at least seq + 1 (used when a snapshot is ahead of the log). */
  advanceTo(seq) {
    if (seq > this.lastSeq) this.lastSeq = seq
  }

  sync() { if (this.fd !== null) fs.fsyncSync(this.fd) }

  /** Re-read the file and yield validated records with seq > fromSeq. */
  *entries({ fromSeq = 0 } = {}) {
    for (const r of readLog(this.file).records) if (r.seq > fromSeq) yield r
  }

  close() {
    if (this.fd !== null) { fs.closeSync(this.fd); this.fd = null }
  }
}
