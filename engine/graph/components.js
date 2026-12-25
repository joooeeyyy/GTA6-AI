// Connectivity analysis. Weak components answer "is there any road between
// these areas"; strong components answer "can I actually drive there and back"
// once one-way streets are respected. Both are iterative (no recursion), so
// they handle million-node graphs without blowing the call stack.

/** Weakly connected components via union–find. Returns { count, label, sizes }. */
export function weakComponents(graph) {
  const n = graph.nodeCount
  const parent = new Int32Array(n)
  const rank = new Uint8Array(n)
  for (let i = 0; i < n; i++) parent[i] = i
  const find = (a) => {
    while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a] }
    return a
  }
  for (let e = 0; e < graph.edgeCount; e++) {
    if (graph.isClosed(e)) continue
    let a = find(graph.source[e]), b = find(graph.target[e])
    if (a === b) continue
    if (rank[a] < rank[b]) { const t = a; a = b; b = t }
    parent[b] = a
    if (rank[a] === rank[b]) rank[a]++
  }
  return relabel(n, (i) => find(i))
}

/**
 * Strongly connected components via iterative Tarjan. Closed edges are
 * treated as absent. Returns { count, label, sizes }.
 */
export function strongComponents(graph) {
  const n = graph.nodeCount
  const { offsets, target } = graph
  const index = new Int32Array(n).fill(-1)
  const low = new Int32Array(n)
  const onStack = new Uint8Array(n)
  const comp = new Int32Array(n).fill(-1)
  const stack = new Int32Array(n)
  const callNode = new Int32Array(n)
  const callEdge = new Int32Array(n)
  let sp = 0, counter = 0, count = 0

  for (let root = 0; root < n; root++) {
    if (index[root] !== -1) continue
    let depth = 0
    callNode[0] = root
    callEdge[0] = offsets[root]
    index[root] = low[root] = counter++
    stack[sp++] = root
    onStack[root] = 1
    while (depth >= 0) {
      const u = callNode[depth]
      let e = callEdge[depth]
      let descended = false
      for (; e < offsets[u + 1]; e++) {
        if (graph.isClosed(e)) continue
        const v = target[e]
        if (index[v] === -1) {
          callEdge[depth] = e + 1
          depth++
          callNode[depth] = v
          callEdge[depth] = offsets[v]
          index[v] = low[v] = counter++
          stack[sp++] = v
          onStack[v] = 1
          descended = true
          break
        } else if (onStack[v] && index[v] < low[u]) {
          low[u] = index[v]
        }
      }
      if (descended) continue
      if (low[u] === index[u]) {
        let w
        do { w = stack[--sp]; onStack[w] = 0; comp[w] = count } while (w !== u)
        count++
      }
      depth--
      if (depth >= 0) {
        const parent = callNode[depth]
        if (low[u] < low[parent]) low[parent] = low[u]
      }
    }
  }
  return relabel(n, (i) => comp[i])
}

// Renumber component ids to 0..k-1 ordered by decreasing size (ties by first
// node), so "component 0" is always the main network.
function relabel(n, rootOf) {
  const roots = new Int32Array(n)
  const sizeByRoot = new Map()
  for (let i = 0; i < n; i++) {
    const r = rootOf(i)
    roots[i] = r
    sizeByRoot.set(r, (sizeByRoot.get(r) ?? 0) + 1)
  }
  const firstSeen = new Map()
  for (let i = 0; i < n; i++) if (!firstSeen.has(roots[i])) firstSeen.set(roots[i], i)
  const order = [...sizeByRoot.keys()].sort((a, b) => sizeByRoot.get(b) - sizeByRoot.get(a) || firstSeen.get(a) - firstSeen.get(b))
  const id = new Map(order.map((r, k) => [r, k]))
  const label = new Int32Array(n)
  for (let i = 0; i < n; i++) label[i] = id.get(roots[i])
  return { count: order.length, label, sizes: order.map((r) => sizeByRoot.get(r)) }
}

/** Nodes reachable from `start` following open edges (BFS). */
export function reachableFrom(graph, start) {
  const seen = new Uint8Array(graph.nodeCount)
  const queue = new Int32Array(graph.nodeCount)
  let head = 0, tail = 0
  queue[tail++] = start
  seen[start] = 1
  while (head < tail) {
    const u = queue[head++]
    for (let e = graph.offsets[u]; e < graph.offsets[u + 1]; e++) {
      if (graph.isClosed(e)) continue
      const v = graph.target[e]
      if (!seen[v]) { seen[v] = 1; queue[tail++] = v }
    }
  }
  return seen
}
