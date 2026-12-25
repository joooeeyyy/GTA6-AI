// Crash-safe file replacement.
//
// writeFileAtomic writes to a sibling temp file, fsyncs it, then renames it
// over the target. rename() within one directory is atomic on POSIX and on
// NTFS (Node uses MoveFileEx with REPLACE_EXISTING), so a reader — or a
// process restarting after a crash — sees either the complete old file or the
// complete new one, never a mix. The directory is fsynced afterwards so the
// rename itself is durable; Windows cannot open directories for fsync, which
// is tolerated (NTFS journals the metadata change).
//
// A crash between write and rename leaves a stray "*.tmp" file. It is never
// read as data; removeStaleTemps deletes leftovers when a store is opened.

import fs from 'node:fs'
import path from 'node:path'

export const TEMP_SUFFIX = '.tmp'
let counter = 0

export function fsyncDir(dir) {
  let fd
  try {
    fd = fs.openSync(dir, 'r')
    fs.fsyncSync(fd)
    return true
  } catch {
    return false // EISDIR/EPERM on Windows: directory handles can't be synced
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd) } catch { /* already closed */ }
  }
}

export function writeFileAtomic(file, data, { fsync = true } = {}) {
  const tmp = `${file}.${process.pid}.${counter++}${TEMP_SUFFIX}`
  const fd = fs.openSync(tmp, 'w')
  try {
    const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : data
    let off = 0
    while (off < bytes.length) off += fs.writeSync(fd, bytes, off, bytes.length - off)
    if (fsync) fs.fsyncSync(fd)
  } catch (err) {
    fs.closeSync(fd)
    try { fs.unlinkSync(tmp) } catch { /* best effort */ }
    throw err
  }
  fs.closeSync(fd)
  renameWithRetry(tmp, file)
  if (fsync) fsyncDir(path.dirname(file))
}

// On Windows a rename onto a file another handle has open fails transiently
// with EPERM/EBUSY (antivirus, indexers). Retry briefly before giving up.
function renameWithRetry(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(from, to)
      return
    } catch (err) {
      if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) {
        try { fs.unlinkSync(from) } catch { /* best effort */ }
        throw err
      }
      const until = Date.now() + 10 * (attempt + 1)
      while (Date.now() < until) { /* short spin; sync API has no sleep */ }
    }
  }
}

/** Delete leftover temp files from interrupted atomic writes. Returns their names. */
export function removeStaleTemps(dir) {
  const removed = []
  if (!fs.existsSync(dir)) return removed
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(TEMP_SUFFIX)) continue
    try { fs.unlinkSync(path.join(dir, name)); removed.push(name) } catch { /* in use; leave it */ }
  }
  return removed.sort()
}
