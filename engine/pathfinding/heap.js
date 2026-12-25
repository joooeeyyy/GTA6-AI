// Priority queues used across the engine.
//
// BinaryHeap      — generic values with numeric priorities. Lazy deletion is up
//                   to the caller. Used by the quadtree kNN and the optimizer.
// IndexedMinHeap  — integer ids 0..capacity-1 with decrease/increase-key and
//                   removal in O(log n), and an optional secondary key compared
//                   lexicographically (D* Lite needs [k1, k2] keys). Positions
//                   live in an Int32Array, so no per-entry allocation.
//
// Ties are broken by insertion sequence in BinaryHeap so that searches expand
// nodes in a deterministic order on every platform.

export class BinaryHeap {
  constructor() {
    this.vals = []
    this.pri = []
    this.seq = []
    this.counter = 0
  }

  get size() { return this.vals.length }

  push(value, priority) {
    this.vals.push(value)
    this.pri.push(priority)
    this.seq.push(this.counter++)
    this._up(this.vals.length - 1)
  }

  peek() { return this.vals[0] }
  peekPriority() { return this.pri[0] }

  pop() {
    const top = this.vals[0]
    const lv = this.vals.pop(), lp = this.pri.pop(), ls = this.seq.pop()
    if (this.vals.length) {
      this.vals[0] = lv; this.pri[0] = lp; this.seq[0] = ls
      this._down(0)
    }
    return top
  }

  _less(a, b) {
    return this.pri[a] < this.pri[b] || (this.pri[a] === this.pri[b] && this.seq[a] < this.seq[b])
  }

  _swap(a, b) {
    const { vals, pri, seq } = this
    let t = vals[a]; vals[a] = vals[b]; vals[b] = t
    t = pri[a]; pri[a] = pri[b]; pri[b] = t
    t = seq[a]; seq[a] = seq[b]; seq[b] = t
  }

  _up(i) {
    while (i > 0) {
      const p = (i - 1) >> 1
      if (!this._less(i, p)) break
      this._swap(i, p)
      i = p
    }
  }

  _down(i) {
    const n = this.vals.length
    for (;;) {
      const l = 2 * i + 1, r = l + 1
      let s = i
      if (l < n && this._less(l, s)) s = l
      if (r < n && this._less(r, s)) s = r
      if (s === i) return
      this._swap(i, s)
      i = s
    }
  }

  /** Verify the heap property; used by tests. */
  checkInvariant() {
    for (let i = 1; i < this.vals.length; i++) if (this._less(i, (i - 1) >> 1)) return false
    return true
  }
}

export class IndexedMinHeap {
  constructor(capacity) {
    this.ids = new Int32Array(capacity)
    this.pos = new Int32Array(capacity).fill(-1)
    this.k1 = new Float64Array(capacity)
    this.k2 = new Float64Array(capacity)
    this.n = 0
  }

  get size() { return this.n }
  has(id) { return this.pos[id] !== -1 }
  key1(id) { return this.k1[id] }
  key2(id) { return this.k2[id] }

  /** Insert, or move an existing id to the new key (either direction). */
  set(id, p1, p2 = 0) {
    const at = this.pos[id]
    if (at === -1) {
      this.k1[id] = p1; this.k2[id] = p2
      this.ids[this.n] = id
      this.pos[id] = this.n
      this._up(this.n++)
      return
    }
    const worse = p1 > this.k1[id] || (p1 === this.k1[id] && p2 > this.k2[id])
    this.k1[id] = p1; this.k2[id] = p2
    if (worse) this._down(at)
    else this._up(at)
  }

  peek() { return this.n ? this.ids[0] : -1 }
  peekKey1() { return this.n ? this.k1[this.ids[0]] : Infinity }
  peekKey2() { return this.n ? this.k2[this.ids[0]] : Infinity }

  pop() {
    if (!this.n) return -1
    const top = this.ids[0]
    this._removeAt(0)
    return top
  }

  remove(id) {
    const at = this.pos[id]
    if (at === -1) return false
    this._removeAt(at)
    return true
  }

  clear() {
    for (let i = 0; i < this.n; i++) this.pos[this.ids[i]] = -1
    this.n = 0
  }

  _removeAt(at) {
    const id = this.ids[at]
    this.pos[id] = -1
    this.n--
    if (at === this.n) return
    const last = this.ids[this.n]
    this.ids[at] = last
    this.pos[last] = at
    this._down(at)
    this._up(this.pos[last])
  }

  _less(a, b) {
    const k1 = this.k1
    return k1[a] < k1[b] || (k1[a] === k1[b] && this.k2[a] < this.k2[b])
  }

  _up(i) {
    const { ids, pos } = this
    const id = ids[i]
    while (i > 0) {
      const p = (i - 1) >> 1
      if (!this._less(id, ids[p])) break
      ids[i] = ids[p]; pos[ids[i]] = i
      i = p
    }
    ids[i] = id; pos[id] = i
  }

  _down(i) {
    const { ids, pos } = this
    const id = ids[i]
    for (;;) {
      const l = 2 * i + 1, r = l + 1
      let s = -1
      if (l < this.n && this._less(ids[l], id)) s = l
      if (r < this.n && this._less(ids[r], s === -1 ? id : ids[l])) s = r
      if (s === -1) break
      ids[i] = ids[s]; pos[ids[i]] = i
      i = s
    }
    ids[i] = id; pos[id] = i
  }

  checkInvariant() {
    for (let i = 0; i < this.n; i++) {
      if (this.pos[this.ids[i]] !== i) return false
      if (i > 0 && this._less(this.ids[i], this.ids[(i - 1) >> 1])) return false
    }
    return true
  }
}
