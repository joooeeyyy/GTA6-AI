// Brute-force spatial index with the same interface as Quadtree. It is the
// baseline the benchmarks compare against and an oracle for tests: every query
// is a full scan, so it is trivially correct and O(n) per query.

export class LinearIndex {
  constructor({ itemDist2 } = {}) {
    this.items = new Map()
    this.itemDist2 = itemDist2 ?? ((x, y, it) => {
      const dx = x < it.minX ? it.minX - x : x > it.maxX ? x - it.maxX : 0
      const dy = y < it.minY ? it.minY - y : y > it.maxY ? y - it.maxY : 0
      return dx * dx + dy * dy
    })
  }

  get size() { return this.items.size }

  insertPoint(id, x, y, data) {
    return this.insert({ id, minX: x, minY: y, maxX: x, maxY: y, x, y, data })
  }

  insert(item) {
    if (this.items.has(item.id)) throw new Error(`duplicate id ${item.id}`)
    this.items.set(item.id, item)
    return item
  }

  remove(id) { return this.items.delete(id) }
  update(item) { this.items.set(item.id, item); return item }
  get(id) { return this.items.get(id) }

  queryBox(box) {
    const out = []
    for (const it of this.items.values()) {
      if (it.minX <= box.maxX && it.maxX >= box.minX && it.minY <= box.maxY && it.maxY >= box.minY) out.push(it)
    }
    return out
  }

  queryRadius(x, y, r) {
    const r2 = r * r
    const out = []
    for (const it of this.items.values()) if (this.itemDist2(x, y, it) <= r2) out.push(it)
    return out
  }

  nearest(x, y, k = 1, { maxDistance = Infinity, filter } = {}) {
    const max2 = maxDistance * maxDistance
    const all = []
    for (const it of this.items.values()) {
      if (filter && !filter(it)) continue
      const d2 = this.itemDist2(x, y, it)
      if (d2 <= max2) all.push({ item: it, d2 })
    }
    all.sort((a, b) => a.d2 - b.d2)
    return all.slice(0, k).map(({ item, d2 }) => ({ item, distance: Math.sqrt(d2) }))
  }
}
