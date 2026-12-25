// Vector → raster conversion at a configurable resolution.
//
// Generalizes the pipeline in scripts/build-road-graph.mjs: parse polygons out
// of an SVG, scan-convert them into a binary mask (even–odd rule, sampled at
// cell centres), optionally dilate to bridge hairline gaps. Also rasterizes
// line segments with a given width, which is how a generated vector city
// becomes a grid for grid-based search (JPS).

/**
 * Extract <polygon points="..."> elements. Attribute order is free; `fill` is
 * read from either the fill attribute or a style declaration.
 */
export function parseSvgPolygons(svg, { fill } = {}) {
  const vbMatch = svg.match(/viewBox\s*=\s*"([^"]+)"/)
  const viewBox = vbMatch ? vbMatch[1].trim().split(/[\s,]+/).map(Number) : null
  const polygons = []
  for (const m of svg.matchAll(/<polygon\b([^>]*)\/?>/g)) {
    const attrs = m[1]
    const pts = attrs.match(/\bpoints\s*=\s*"([^"]*)"/)
    if (!pts) continue
    const f = attrs.match(/\bfill\s*=\s*"([^"]*)"/)?.[1] ?? attrs.match(/fill\s*:\s*([^;"]+)/)?.[1]?.trim() ?? null
    if (fill && f !== fill) continue
    const nums = pts[1].trim().split(/[\s,]+/).map(Number)
    if (nums.length < 6 || nums.some((v) => !Number.isFinite(v))) continue
    const points = []
    for (let i = 0; i + 1 < nums.length; i += 2) points.push([nums[i], nums[i + 1]])
    polygons.push({ points, fill: f })
  }
  return { viewBox, polygons }
}

/**
 * Scan-convert polygons into a w×h mask. `toCell` maps a source point to
 * fractional cell coordinates; the default is identity.
 */
export function rasterizePolygons(polygons, w, h, { toCell = (p) => p, mask = new Uint8Array(w * h) } = {}) {
  for (const poly of polygons) {
    const pts = (poly.points ?? poly).map(toCell)
    if (pts.length < 3) continue
    let yMin = Infinity, yMax = -Infinity
    for (const p of pts) { if (p[1] < yMin) yMin = p[1]; if (p[1] > yMax) yMax = p[1] }
    const yTop = Math.max(0, Math.floor(yMin)), yBot = Math.min(h - 1, Math.ceil(yMax))
    const xs = []
    for (let y = yTop; y <= yBot; y++) {
      const yc = y + 0.5
      xs.length = 0
      for (let i = 0, n = pts.length; i < n; i++) {
        const a = pts[i], b = pts[(i + 1) % n]
        if ((a[1] <= yc && b[1] > yc) || (b[1] <= yc && a[1] > yc)) xs.push(a[0] + ((yc - a[1]) / (b[1] - a[1])) * (b[0] - a[0]))
      }
      xs.sort((p, q) => p - q)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        // Fill cells whose centres fall inside [xs[k], xs[k+1]).
        const xa = Math.max(0, Math.ceil(xs[k] - 0.5)), xb = Math.min(w - 1, Math.ceil(xs[k + 1] - 0.5) - 1)
        for (let x = xa; x <= xb; x++) mask[y * w + x] = 1
      }
    }
  }
  return mask
}

/** Mark every cell within `halfWidth` cells of each segment (capsule shape). */
export function rasterizeSegments(segments, w, h, { toCell = (p) => p, halfWidth = 0.5, mask = new Uint8Array(w * h), value = 1 } = {}) {
  const r2 = halfWidth * halfWidth
  for (const s of segments) {
    const [ax, ay] = toCell([s.ax, s.ay]), [bx, by] = toCell([s.bx, s.by])
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - halfWidth)), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + halfWidth))
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - halfWidth)), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + halfWidth))
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5
      let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0
      t = t < 0 ? 0 : t > 1 ? 1 : t
      const ex = px - (ax + t * dx), ey = py - (ay + t * dy)
      if (ex * ex + ey * ey <= r2) mask[y * w + x] = value
    }
  }
  return mask
}

/** Morphological dilation with a (2r+1)² square structuring element. */
export function dilate(mask, w, h, r = 1) {
  const out = new Uint8Array(mask.length)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!mask[y * w + x]) continue
    for (let dy = -r; dy <= r; dy++) {
      const ny = y + dy
      if (ny < 0 || ny >= h) continue
      for (let dx = -r; dx <= r; dx++) {
        const nx = x + dx
        if (nx >= 0 && nx < w) out[ny * w + nx] = 1
      }
    }
  }
  return out
}

/** Morphological erosion — the dual of dilate (used to remove speckle). */
export function erode(mask, w, h, r = 1) {
  const out = new Uint8Array(mask.length)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let keep = 1
    for (let dy = -r; dy <= r && keep; dy++) for (let dx = -r; dx <= r; dx++) {
      const nx = x + dx, ny = y + dy
      if (nx < 0 || nx >= w || ny < 0 || ny >= h || !mask[ny * w + nx]) { keep = 0; break }
    }
    out[y * w + x] = keep
  }
  return out
}
