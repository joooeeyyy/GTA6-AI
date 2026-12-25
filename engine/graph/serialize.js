// Binary graph format (.spg). Little-endian, 8-byte aligned sections so the
// arrays can be viewed in place without copying on decode.
//
//   0   magic   "SPG1" (4 bytes)
//   4   version u16  (FORMAT_VERSION)
//   6   flags   u16  (bit 0: dynamic factors present)
//   8   nodes   u32
//   12  edges   u32
//   16  x f64[n] | y f64[n] | offsets i32[n+1] | target i32[m]
//       | length f64[m] | speed f64[m] | roadClass u8[m] | factor f64[m]?
//       (each section padded to a multiple of 8 bytes)
//   end crc32 u32 over every preceding byte
//
// Decoding verifies magic, version, declared sizes and the checksum before
// building a Graph, so a truncated or bit-flipped file fails loudly.

import { Graph } from './graph.js'
import { crc32 } from '../util/hash.js'

export const FORMAT_VERSION = 1
const MAGIC = [0x53, 0x50, 0x47, 0x31] // "SPG1"
const pad8 = (n) => (n + 7) & ~7

function layout(n, m, withFactor) {
  const sections = [
    ['x', Float64Array, n], ['y', Float64Array, n], ['offsets', Int32Array, n + 1],
    ['target', Int32Array, m], ['length', Float64Array, m], ['speed', Float64Array, m],
    ['roadClass', Uint8Array, m],
  ]
  if (withFactor) sections.push(['factor', Float64Array, m])
  let off = 16
  const placed = sections.map(([name, Type, count]) => {
    const s = { name, Type, count, offset: off }
    off = pad8(off + count * Type.BYTES_PER_ELEMENT)
    return s
  })
  return { placed, size: off + 4 }
}

export function encodeGraph(graph, { includeDynamic = true } = {}) {
  const n = graph.nodeCount, m = graph.edgeCount
  const withFactor = includeDynamic && graph.factor.some((f) => f !== 1)
  const { placed, size } = layout(n, m, withFactor)
  const buf = new ArrayBuffer(size)
  const bytes = new Uint8Array(buf)
  const view = new DataView(buf)
  bytes.set(MAGIC, 0)
  view.setUint16(4, FORMAT_VERSION, true)
  view.setUint16(6, withFactor ? 1 : 0, true)
  view.setUint32(8, n, true)
  view.setUint32(12, m, true)
  for (const s of placed) {
    const src = graph[s.name]
    bytes.set(new Uint8Array(src.buffer, src.byteOffset, s.count * s.Type.BYTES_PER_ELEMENT), s.offset)
  }
  view.setUint32(size - 4, crc32(bytes.subarray(0, size - 4)), true)
  return bytes
}

export function decodeGraph(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (bytes.length < 20) throw new Error(`graph file too short (${bytes.length} bytes)`)
  for (let i = 0; i < 4; i++) if (bytes[i] !== MAGIC[i]) throw new Error('not a graph file (bad magic)')
  // Copy into a fresh, aligned buffer: Node Buffers from readFile may start at
  // an unaligned offset, which typed-array views reject.
  const own = new Uint8Array(bytes.length)
  own.set(bytes)
  const view = new DataView(own.buffer)
  const version = view.getUint16(4, true)
  if (version !== FORMAT_VERSION) throw new Error(`unsupported graph format version ${version}`)
  const flags = view.getUint16(6, true)
  const n = view.getUint32(8, true), m = view.getUint32(12, true)
  const { placed, size } = layout(n, m, (flags & 1) === 1)
  if (own.length !== size) throw new Error(`graph file size ${own.length} does not match header (expected ${size})`)
  const stored = view.getUint32(size - 4, true)
  const actual = crc32(own.subarray(0, size - 4))
  if (stored !== actual) throw new Error(`graph checksum mismatch (stored ${stored.toString(16)}, computed ${actual.toString(16)})`)
  const arrays = {}
  for (const s of placed) arrays[s.name] = new s.Type(own.buffer, s.offset, s.count)
  return new Graph(arrays)
}

/** Human-readable form for small graphs and fixtures. */
export function graphToJSON(graph) {
  const edges = []
  for (let e = 0; e < graph.edgeCount; e++) {
    edges.push([graph.source[e], graph.target[e], graph.length[e], graph.speed[e], graph.roadClass[e], graph.factor[e] === Infinity ? 'closed' : graph.factor[e]])
  }
  return { format: 'spg-json', version: FORMAT_VERSION, nodes: Array.from(graph.x, (x, i) => [x, graph.y[i]]), edges }
}

export function graphFromJSON(json) {
  if (json?.format !== 'spg-json') throw new Error('not an spg-json graph')
  const n = json.nodes.length, m = json.edges.length
  const sorted = json.edges.map((e, i) => [...e, i]).sort((a, b) => a[0] - b[0] || a[6] - b[6])
  const offsets = new Int32Array(n + 1)
  for (const e of sorted) offsets[e[0] + 1]++
  for (let u = 0; u < n; u++) offsets[u + 1] += offsets[u]
  const target = new Int32Array(m), length = new Float64Array(m), speed = new Float64Array(m)
  const roadClass = new Uint8Array(m), factor = new Float64Array(m)
  sorted.forEach(([, v, len, spd, cls, f], i) => {
    target[i] = v; length[i] = len; speed[i] = spd; roadClass[i] = cls
    factor[i] = f === 'closed' ? Infinity : f
  })
  return new Graph({
    x: Float64Array.from(json.nodes, (p) => p[0]), y: Float64Array.from(json.nodes, (p) => p[1]),
    offsets, target, length, speed, roadClass, factor,
  })
}
