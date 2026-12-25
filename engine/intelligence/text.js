// Text primitives: normalization, tokenization, light stemming, and fuzzy
// string similarity. Pure functions, no dependencies — runs in Node and the
// browser.

export const STOPWORDS = new Set(('a an the of to from in on at by for with and or is are was be me my i you your it its ' +
  'this that these those please can could would will should do does show tell give find get go take what where which ' +
  'how there here some any all about into than then also just want need like').split(' '))

export function normalize(text) {
  return String(text ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/** Word and number tokens with character offsets. */
export function tokenize(text) {
  const s = normalize(text)
  const out = []
  for (const m of s.matchAll(/[a-z0-9]+(?:[.'][a-z0-9]+)*/g)) out.push({ text: m[0], start: m.index, end: m.index + m[0].length })
  return out
}

/** Conservative suffix stripping — enough to match "highways"/"highway", "collecting"/"collect". */
export function stem(w) {
  if (w.length <= 3 || /^\d/.test(w)) return w
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y'
  if (w.endsWith('ing') && w.length > 5) return w.slice(0, -3)
  if (w.endsWith('ed') && w.length > 4) return w.slice(0, -2)
  if (w.endsWith('es') && /(sh|ch|x|ss)es$/.test(w)) return w.slice(0, -2)
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1)
  return w
}

/** Content terms: stemmed, stopwords removed. */
export function terms(text) {
  return tokenize(text).map((t) => t.text).filter((w) => !STOPWORDS.has(w)).map(stem)
}

/**
 * Optimal string alignment distance (Damerau–Levenshtein with adjacent
 * transpositions), with an early exit once every cell in a row exceeds `max`.
 */
export function editDistance(a, b, max = Infinity) {
  if (a === b) return 0
  const n = a.length, m = b.length
  if (Math.abs(n - m) > max) return max + 1
  let prev2 = null, prev = Array.from({ length: m + 1 }, (_, j) => j)
  for (let i = 1; i <= n; i++) {
    const cur = new Array(m + 1)
    cur[0] = i
    let rowMin = cur[0]
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1)
      cur[j] = v
      if (v < rowMin) rowMin = v
    }
    if (rowMin > max) return max + 1
    prev2 = prev
    prev = cur
  }
  return prev[m]
}

function trigrams(s) {
  const p = `  ${s} `
  const set = new Set()
  for (let i = 0; i + 3 <= p.length; i++) set.add(p.slice(i, i + 3))
  return set
}

/** Jaccard similarity of character trigrams, in [0, 1]. */
export function trigramSimilarity(a, b) {
  const A = trigrams(normalize(a)), B = trigrams(normalize(b))
  let inter = 0
  for (const t of A) if (B.has(t)) inter++
  return inter / (A.size + B.size - inter || 1)
}

/**
 * Similarity of a query phrase to a name in [0, 1]: exact/prefix matches win,
 * then per-word typo-tolerant matching, then trigram overlap as a floor.
 */
export function fuzzyScore(query, name) {
  const q = normalize(query).trim(), n = normalize(name).trim()
  if (!q || !n) return 0
  if (q === n) return 1
  if (n.startsWith(q) && q.length >= 3) return 0.9 + 0.1 * (q.length / n.length)
  const qw = q.split(/\s+/), nw = n.split(/\s+/)
  let matched = 0
  for (const w of qw) {
    let best = 0
    for (const x of nw) {
      if (w === x) { best = 1; break }
      const tol = w.length <= 4 ? 1 : 2
      const d = editDistance(w, x, tol)
      if (d <= tol) best = Math.max(best, 1 - d / Math.max(w.length, x.length))
      else if (x.startsWith(w) && w.length >= 3) best = Math.max(best, 0.8)
    }
    matched += best
  }
  const wordScore = matched / qw.length * (0.85 + 0.15 * Math.min(1, qw.length / nw.length))
  return Math.max(wordScore * 0.95, trigramSimilarity(q, n) * 0.8)
}
