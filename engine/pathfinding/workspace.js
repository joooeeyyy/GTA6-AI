// Reusable per-graph search state.
//
// A route query on a million-node graph only touches a small fraction of the
// nodes, but allocating and clearing g/prev arrays is O(n) every time. Instead
// each slot carries a generation stamp: a value is valid only if its stamp
// equals the current generation, so starting a new search is O(1). Workspaces
// are cached per graph (WeakMap, so they die with the graph) and per slot, so
// bidirectional search can hold a forward and a backward one at once.

import { IndexedMinHeap } from './heap.js'

export class Workspace {
  constructor(n) {
    this.n = n
    this.gen = 0
    this.stamp = new Uint32Array(n)
    this.closedStamp = new Uint32Array(n)
    this.g = new Float64Array(n)
    this.prevEdge = new Int32Array(n)
    this.heap = new IndexedMinHeap(n)
  }

  begin() {
    this.gen++
    if (this.gen === 0xffffffff) {
      this.stamp.fill(0)
      this.closedStamp.fill(0)
      this.gen = 1
    }
    this.heap.clear()
  }

  getG(v) { return this.stamp[v] === this.gen ? this.g[v] : Infinity }
  setG(v, g, prevEdge) { this.stamp[v] = this.gen; this.g[v] = g; this.prevEdge[v] = prevEdge }
  isClosed(v) { return this.closedStamp[v] === this.gen }
  close(v) { this.closedStamp[v] = this.gen }
}

const cache = new WeakMap()

/** Workspace for `graph`; `slot` distinguishes concurrent searches on it. */
export function workspaceFor(graph, slot = 'f') {
  let slots = cache.get(graph)
  if (!slots) cache.set(graph, (slots = new Map()))
  let ws = slots.get(slot)
  if (!ws || ws.n !== graph.nodeCount) slots.set(slot, (ws = new Workspace(graph.nodeCount)))
  return ws
}
