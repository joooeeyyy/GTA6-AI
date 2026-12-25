// Seeded pseudo-random number generator. Every source of randomness in the
// engine (city generation, simulation tie-breaking, heuristic restarts) goes
// through this, so identical seeds give identical results on any platform.
//
// Algorithm: sfc32 (Small Fast Chaotic, 128-bit state), seeded via splitmix32
// so that small or similar seeds still produce uncorrelated streams. Pure
// 32-bit integer arithmetic — no Math.random, no platform-dependent floats.

function splitmix32(a) {
  return () => {
    a = (a + 0x9e3779b9) | 0
    let t = a ^ (a >>> 16)
    t = Math.imul(t, 0x21f0aaad)
    t ^= t >>> 15
    t = Math.imul(t, 0x735a2d97)
    t ^= t >>> 15
    return t >>> 0
  }
}

// Strings hash to a 32-bit seed so callers can use readable seeds ("demo").
export function seedFrom(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value >>> 0
  const s = String(value)
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

export class Rng {
  constructor(seed = 1) {
    this.seed = seedFrom(seed)
    const sm = splitmix32(this.seed)
    this.a = sm(); this.b = sm(); this.c = sm(); this.d = sm()
    for (let i = 0; i < 12; i++) this.nextU32() // discard warm-up outputs
  }

  nextU32() {
    let { a, b, c, d } = this
    const t = (((a + b) | 0) + d) | 0
    d = (d + 1) | 0
    a = b ^ (b >>> 9)
    b = (c + (c << 3)) | 0
    c = (c << 21) | (c >>> 11)
    c = (c + t) | 0
    this.a = a; this.b = b; this.c = c; this.d = d
    return t >>> 0
  }

  /** Uniform float in [0, 1). */
  next() { return this.nextU32() / 4294967296 }
  /** Uniform integer in [0, n). */
  int(n) { return Math.floor(this.next() * n) }
  /** Uniform float in [lo, hi). */
  range(lo, hi) { return lo + (hi - lo) * this.next() }
  chance(p) { return this.next() < p }
  pick(arr) { return arr[this.int(arr.length)] }

  /** Fisher–Yates, in place. */
  shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.int(i + 1)
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t
    }
    return arr
  }

  /** Independent child stream, stable for a given (parent seed, label). */
  fork(label) { return new Rng(seedFrom(`${this.seed}:${label}`)) }

  /** Snapshot/restore support so simulations can checkpoint mid-run. */
  getState() { return [this.a, this.b, this.c, this.d] }
  setState([a, b, c, d]) { this.a = a | 0; this.b = b | 0; this.c = c | 0; this.d = d | 0 }
}
