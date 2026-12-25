// Dynamic region quadtree over axis-aligned boxes (points are zero-size boxes).
//
// Each item lives in the deepest node whose bounds fully contain it, so
// segments that straddle a split line stay at the parent instead of being
// duplicated. Supports insertion anywhere (the root grows to cover new items),
// removal by id, box and radius queries, and exact k-nearest-neighbour search
// by best-first traversal ordered on lower-bound distances.
//
// Distances for non-point items are supplied by the caller (`itemDist2`), so
// the same structure answers "nearest point of interest" and "nearest road
// segment".

import { pointBoxDist2 } from '../util/geometry.js'
import { BinaryHeap } from '../pathfinding/heap.js'

class QNode {
  constructor(minX, minY, maxX, maxY, depth, parent = null) {
    this.parent = parent
    this.minX = minX; this.minY = minY; this.maxX = maxX; this.maxY = maxY
    this.depth = depth
    this.items = []
    this.children = null
    this.count = 0 // items in this subtree
  }
  contains(it) {
    return it.minX >= this.minX && it.maxX <= this.maxX && it.minY >= this.minY && it.maxY <= this.maxY
  }
}

const pointDist2 = (x, y, it) => pointBoxDist2(x, y, it)

export class Quadtree {
  /**
   * @param bounds   initial { minX, minY, maxX, maxY } (grown on demand)
   * @param capacity items per node before it subdivides
   * @param maxDepth subdivision limit (guards against many identical points)
   * @param itemDist2 (x, y, item) => squared distance; default is box distance,
   *                  which is exact for points
   */
  constructor({ bounds = { minX: 0, minY: 0, maxX: 1, maxY: 1 }, capacity = 8, maxDepth = 24, itemDist2 = pointDist2 } = {}) {
    let { minX, minY, maxX, maxY } = bounds
    // Square root cell keeps quadrants square, which keeps depth predictable.
    const side = Math.max(maxX - minX, maxY - minY, 1e-9)
    this.root = new QNode(minX, minY, minX + side, minY + side, 0)
    this.capacity = capacity
    this.maxDepth = maxDepth
    this.itemDist2 = itemDist2
    this.byId = new Map() // id -> { item, node }
  }

  get size() { return this.byId.size }

  /** Insert a point. */
  insertPoint(id, x, y, data) {
    return this.insert({ id, minX: x, minY: y, maxX: x, maxY: y, x, y, data })
  }

  /** Insert an item with { id, minX, minY, maxX, maxY, ... }. */
  insert(item) {
    if (this.byId.has(item.id)) throw new Error(`duplicate quadtree id ${item.id}`)
    for (const k of ['minX', 'minY', 'maxX', 'maxY']) {
      if (!Number.isFinite(item[k])) throw new Error(`quadtree item ${item.id} has non-finite ${k}`)
    }
    while (!this.root.contains(item)) this._grow(item)
    this._insertAt(this.root, item)
    return item
  }

  remove(id) {
    const rec = this.byId.get(id)
    if (!rec) return false
    const list = rec.node.items
    list.splice(list.indexOf(rec.item), 1)
    this.byId.delete(id)
    // Decrement counts up the path and collapse emptied subtrees.
    for (let node = rec.node; node; node = node.parent) node.count--
    // Collapse from the bottom up; the topmost collapsible ancestor wins.
    for (let node = rec.node; node; node = node.parent) {
      if (node.children && node.count <= this.capacity) this._collapse(node)
    }
    return true
  }

  /** Move an item (remove + insert); used for moving obstacles and agents. */
  update(item) {
    this.remove(item.id)
    return this.insert(item)
  }

  get(id) { return this.byId.get(id)?.item }

  /** All items whose boxes intersect the query box. */
  queryBox(box, out = []) {
    const stack = [this.root]
    while (stack.length) {
      const node = stack.pop()
      if (node.maxX < box.minX || node.minX > box.maxX || node.maxY < box.minY || node.minY > box.maxY) continue
      for (const it of node.items) {
        if (it.minX <= box.maxX && it.maxX >= box.minX && it.minY <= box.maxY && it.maxY >= box.minY) out.push(it)
      }
      if (node.children) stack.push(...node.children)
    }
    return out
  }

  /** All items within distance r of (x, y), measured by itemDist2. */
  queryRadius(x, y, r) {
    const r2 = r * r
    return this.queryBox({ minX: x - r, minY: y - r, maxX: x + r, maxY: y + r })
      .filter((it) => this.itemDist2(x, y, it) <= r2)
  }

  /**
   * k nearest items to (x, y), sorted by distance. Exact: nodes and items share
   * one priority queue keyed by lower-bound distance, so an item is emitted only
   * once nothing unexplored can be closer.
   */
  nearest(x, y, k = 1, { maxDistance = Infinity, filter } = {}) {
    const max2 = maxDistance * maxDistance
    const out = []
    const heap = new BinaryHeap()
    heap.push({ node: this.root }, pointBoxDist2(x, y, this.root))
    while (heap.size && out.length < k) {
      const d2 = heap.peekPriority()
      if (d2 > max2) break
      const entry = heap.pop()
      if (entry.item) {
        out.push({ item: entry.item, distance: Math.sqrt(d2) })
        continue
      }
      const node = entry.node
      for (const it of node.items) {
        if (filter && !filter(it)) continue
        const di = this.itemDist2(x, y, it)
        if (di <= max2) heap.push({ item: it }, di)
      }
      if (node.children) for (const c of node.children) if (c.count) heap.push({ node: c }, pointBoxDist2(x, y, c))
    }
    return out
  }

  stats() {
    let nodes = 0, leaves = 0, maxDepth = 0
    const stack = [this.root]
    while (stack.length) {
      const n = stack.pop()
      nodes++
      if (n.depth > maxDepth) maxDepth = n.depth
      if (n.children) stack.push(...n.children)
      else leaves++
    }
    return { items: this.size, nodes, leaves, maxDepth }
  }

  // --- internals ---

  _insertAt(node, item) {
    for (;;) {
      node.count++
      if (node.children) {
        const child = node.children.find((c) => c.contains(item))
        if (child) { node = child; continue }
      }
      node.items.push(item)
      this.byId.set(item.id, { item, node })
      if (!node.children && node.items.length > this.capacity && node.depth < this.maxDepth) this._split(node)
      return
    }
  }

  _split(node) {
    const mx = (node.minX + node.maxX) / 2, my = (node.minY + node.maxY) / 2, d = node.depth + 1
    node.children = [
      new QNode(node.minX, node.minY, mx, my, d, node), new QNode(mx, node.minY, node.maxX, my, d, node),
      new QNode(node.minX, my, mx, node.maxY, d, node), new QNode(mx, my, node.maxX, node.maxY, d, node),
    ]
    const keep = []
    for (const it of node.items) {
      const child = node.children.find((c) => c.contains(it))
      if (child) {
        child.items.push(it)
        child.count++
        this.byId.get(it.id).node = child
      } else keep.push(it)
    }
    node.items = keep
    for (const c of node.children) {
      if (c.items.length > this.capacity && c.depth < this.maxDepth) this._split(c)
    }
  }

  _collapse(node) {
    const all = []
    const stack = [...node.children]
    while (stack.length) {
      const c = stack.pop()
      all.push(...c.items)
      if (c.children) stack.push(...c.children)
    }
    node.children = null
    node.items.push(...all)
    for (const it of all) this.byId.get(it.id).node = node
  }

  // Double the root toward the item until it fits. The old root becomes one
  // quadrant of the new root, so existing structure is kept intact.
  _grow(item) {
    const r = this.root
    const side = r.maxX - r.minX
    const left = item.minX < r.minX, up = item.minY < r.minY
    const minX = left ? r.minX - side : r.minX
    const minY = up ? r.minY - side : r.minY
    const nr = new QNode(minX, minY, minX + 2 * side, minY + 2 * side, 0)
    const mx = minX + side, my = minY + side
    nr.children = [
      new QNode(minX, minY, mx, my, 1, nr), new QNode(mx, minY, nr.maxX, my, 1, nr),
      new QNode(minX, my, mx, nr.maxY, 1, nr), new QNode(mx, my, nr.maxX, nr.maxY, 1, nr),
    ]
    // The old root keeps its exact bounds as one quadrant of the new root.
    const slot = (left ? 1 : 0) + (up ? 2 : 0)
    nr.children[slot] = r
    r.parent = nr
    nr.count = r.count
    this._shiftDepth(r, 1)
    this.root = nr
  }

  _shiftDepth(node, by) {
    const stack = [node]
    while (stack.length) {
      const n = stack.pop()
      n.depth += by
      if (n.children) stack.push(...n.children)
    }
  }
}
