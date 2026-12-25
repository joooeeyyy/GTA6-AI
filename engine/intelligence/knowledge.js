// Local knowledge base over places, missions and collectibles.
//
// Retrieval combines two signals:
//   - BM25 over an inverted index of each entry's text (name, category,
//     district, description) — finds entries by what they are about;
//   - fuzzy name similarity (text.js) — finds entries by (mis)spelled name.
// Final relevance = max(normalized BM25, name similarity), and each hit
// reports which signal and terms produced it, so answers can be explained.

import { terms, fuzzyScore } from './text.js'

export class KnowledgeBase {
  constructor() {
    this.entries = []
    this.byId = new Map()
    this.postings = new Map() // term → Map(docIndex → tf)
    this.docLen = []
    this.totalLen = 0
  }

  get size() { return this.entries.length }

  /**
   * Add an entry: { id, type: 'place'|'mission'|'collectible'|'district'|...,
   * name, x?, y?, text?, ...data }.
   */
  add(entry) {
    if (!entry?.id || !entry.type || !entry.name) throw new Error('knowledge entry needs id, type and name')
    if (this.byId.has(entry.id)) throw new Error(`duplicate knowledge entry ${entry.id}`)
    const doc = this.entries.length
    this.entries.push(entry)
    this.byId.set(entry.id, entry)
    const text = [entry.name, entry.name, entry.type, entry.category, entry.kind, entry.district, entry.text].filter(Boolean).join(' ')
    const ts = terms(text)
    this.docLen.push(ts.length)
    this.totalLen += ts.length
    const tf = new Map()
    for (const t of ts) tf.set(t, (tf.get(t) ?? 0) + 1)
    for (const [t, c] of tf) {
      let p = this.postings.get(t)
      if (!p) this.postings.set(t, (p = new Map()))
      p.set(doc, c)
    }
    return entry
  }

  get(id) { return this.byId.get(id) }

  /** BM25 scores (k1 = 1.2, b = 0.75) for the query's terms. */
  _bm25(qTerms, filter) {
    const N = this.entries.length
    const avg = this.totalLen / (N || 1)
    const scores = new Map()
    const matched = new Map()
    for (const t of new Set(qTerms)) {
      const p = this.postings.get(t)
      if (!p) continue
      const idf = Math.log(1 + (N - p.size + 0.5) / (p.size + 0.5))
      for (const [doc, tf] of p) {
        if (filter && !filter(this.entries[doc])) continue
        const s = idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * this.docLen[doc] / avg))
        scores.set(doc, (scores.get(doc) ?? 0) + s)
        if (!matched.has(doc)) matched.set(doc, [])
        matched.get(doc).push(t)
      }
    }
    return { scores, matched }
  }

  /**
   * Ranked search. Options: types (array), k, minScore, near {x,y} (mild
   * distance tie-break), filter(entry).
   * Returns [{ entry, score, nameScore, textScore, matchedTerms }].
   */
  search(query, { types, k = 5, minScore = 0.25, near, filter } = {}) {
    const typeSet = types ? new Set(types) : null
    const pass = (e) => (!typeSet || typeSet.has(e.type)) && (!filter || filter(e))
    const q = terms(query)
    const { scores, matched } = this._bm25(q, pass)
    let maxBm = 0
    for (const s of scores.values()) if (s > maxBm) maxBm = s
    const out = []
    this.entries.forEach((e, doc) => {
      if (!pass(e)) return
      const nameScore = fuzzyScore(query, e.name)
      const textScore = maxBm ? (scores.get(doc) ?? 0) / maxBm : 0
      // Name matches dominate; topical matches are scaled so a strong name hit wins ties.
      let score = Math.max(nameScore, textScore * 0.85)
      if (near && e.x !== undefined) score -= Math.min(0.05, Math.hypot(e.x - near.x, e.y - near.y) / 1e6)
      if (score >= minScore) out.push({ entry: e, score, nameScore, textScore, matchedTerms: matched.get(doc) ?? [] })
    })
    out.sort((a, b) => b.score - a.score || (a.entry.id < b.entry.id ? -1 : 1))
    return out.slice(0, k)
  }

  /** Entries of a type/category, nearest first. */
  nearest(point, { types, category, k = 5, filter } = {}) {
    const typeSet = types ? new Set(types) : null
    return this.entries
      .filter((e) => e.x !== undefined && (!typeSet || typeSet.has(e.type)) && (!category || e.category === category || e.kind === category) && (!filter || filter(e)))
      .map((e) => ({ entry: e, distance: Math.hypot(e.x - point.x, e.y - point.y) }))
      .sort((a, b) => a.distance - b.distance || (a.entry.id < b.entry.id ? -1 : 1))
      .slice(0, k)
  }

  categories() {
    const set = new Set()
    for (const e of this.entries) { if (e.category) set.add(e.category); if (e.kind) set.add(e.kind) }
    return [...set].sort()
  }
}

/** Knowledge base from a generated city (engine/generator). */
export function knowledgeFromCity(city) {
  const kb = new KnowledgeBase()
  const poiById = new Map(city.pois.map((p) => [p.id, p]))
  for (const p of city.pois) kb.add({ id: p.id, type: 'place', name: p.name, category: p.category, district: p.district, x: p.x, y: p.y })
  for (const d of city.districts) kb.add({ id: `district-${d.id}`, type: 'district', name: d.name, category: d.type, x: d.x, y: d.y, text: `${d.type} district` })
  for (const c of city.collectibles) {
    kb.add({ id: c.id, type: 'collectible', name: `${c.kind} ${c.id.split('-')[1]}`, kind: c.kind, district: c.district, x: c.x, y: c.y, reward: c.reward, window: c.window, text: `collectible ${c.kind} reward ${c.reward}` })
  }
  for (const m of city.missions) {
    const giver = poiById.get(m.giver)
    kb.add({
      id: m.id, type: 'mission', name: m.name, category: m.type, x: giver?.x, y: giver?.y, reward: m.reward,
      giver: m.giver, stops: m.stops, deadline: m.deadline, text: m.description,
    })
  }
  return kb
}

/**
 * Knowledge base from the web app's data: markers ({ id, name, category,
 * x, y, description? }) and missions ({ id, name/title, description, ... }).
 */
export function knowledgeFromAppData({ markers = [], missions = [] } = {}) {
  const kb = new KnowledgeBase()
  const seen = new Set()
  for (const m of markers) {
    const id = String(m.id ?? `${m.category}-${m.x}-${m.y}`)
    if (seen.has(id) || !m.name) continue
    seen.add(id)
    kb.add({ id, type: m.collectible ? 'collectible' : 'place', name: m.name, category: m.category, x: m.x, y: m.y, reward: m.reward, text: m.description })
  }
  for (const m of missions) {
    const id = String(m.id ?? m.name ?? m.title)
    if (seen.has(id)) continue
    seen.add(id)
    kb.add({ id, type: 'mission', name: m.name ?? m.title ?? id, category: m.type ?? m.category, x: m.x, y: m.y, reward: m.reward, text: [m.description, m.summary, m.notes].filter(Boolean).join(' ') })
  }
  return kb
}
