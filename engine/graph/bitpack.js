// Compact encodings for binary spatial masks (road rasters, obstacle maps).
//
// packBits: 8 cells per byte, LSB-first — the format public/roads.json already
// uses, so the legacy client can read masks produced here.
// RLE: alternating run lengths (starting with a run of 0s) as LEB128 varints.
// Road masks are long runs of empty space, so RLE typically beats raw packing
// by a wide margin; the CLI reports both ratios.

export function packBits(cells) {
  const out = new Uint8Array(Math.ceil(cells.length / 8))
  for (let i = 0; i < cells.length; i++) if (cells[i]) out[i >> 3] |= 1 << (i & 7)
  return out
}

export function unpackBits(bytes, count) {
  if (bytes.length * 8 < count) throw new Error(`packed mask too short: ${bytes.length} bytes for ${count} cells`)
  const out = new Uint8Array(count)
  for (let i = 0; i < count; i++) out[i] = (bytes[i >> 3] >> (i & 7)) & 1
  return out
}

export function rleEncode(cells) {
  const out = []
  let current = 0, run = 0
  const flush = () => {
    let v = run
    do {
      let b = v & 0x7f
      v = Math.floor(v / 128)
      if (v) b |= 0x80
      out.push(b)
    } while (v)
  }
  for (let i = 0; i < cells.length; i++) {
    const bit = cells[i] ? 1 : 0
    if (bit === current) run++
    else { flush(); current = bit; run = 1 }
  }
  flush()
  return Uint8Array.from(out)
}

export function rleDecode(bytes, count) {
  const out = new Uint8Array(count)
  let i = 0, pos = 0, bit = 0
  while (i < bytes.length) {
    let run = 0, shift = 1, b
    do {
      if (i >= bytes.length) throw new Error('truncated RLE varint')
      b = bytes[i++]
      run += (b & 0x7f) * shift
      shift *= 128
    } while (b & 0x80)
    if (pos + run > count) throw new Error(`RLE overruns mask: ${pos + run} > ${count}`)
    if (bit) out.fill(1, pos, pos + run)
    pos += run
    bit ^= 1
  }
  if (pos !== count) throw new Error(`RLE decoded ${pos} cells, expected ${count}`)
  return out
}

// Base64 that works in both Node and browsers without Buffer polyfills.
export function toBase64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export function fromBase64(str) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(str, 'base64'))
  const bin = atob(str)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
