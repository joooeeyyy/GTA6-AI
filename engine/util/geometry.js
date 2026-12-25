// Planar geometry primitives. Coordinates are plain numbers in the map's own
// units (meters for synthetic cities, pixels for imported raster maps).

export const EPS = 1e-9

export function dist(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay)
}

/**
 * Closest point on segment AB to P. Returns { x, y, t, d2 } where t ∈ [0,1]
 * is the position along AB and d2 the squared distance from P.
 */
export function projectToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay
  const len2 = dx * dx + dy * dy
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0
  if (t < 0) t = 0
  else if (t > 1) t = 1
  const x = ax + t * dx, y = ay + t * dy
  const ex = px - x, ey = py - y
  return { x, y, t, d2: ex * ex + ey * ey }
}

export function pointSegmentDist2(px, py, ax, ay, bx, by) {
  return projectToSegment(px, py, ax, ay, bx, by).d2
}

/**
 * Intersection of segments AB and CD.
 * Returns null if they don't meet, otherwise { x, y, t, u } with t along AB
 * and u along CD. Collinear overlaps return null: road segments that overlap
 * lengthwise are a data error the network validator reports separately.
 */
export function segmentIntersection(ax, ay, bx, by, cx, cy, dx, dy) {
  const rx = bx - ax, ry = by - ay
  const sx = dx - cx, sy = dy - cy
  const denom = rx * sy - ry * sx
  if (Math.abs(denom) < EPS) return null
  const qx = cx - ax, qy = cy - ay
  const t = (qx * sy - qy * sx) / denom
  const u = (qx * ry - qy * rx) / denom
  if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) return null
  return { x: ax + t * rx, y: ay + t * ry, t, u }
}

export function bboxOfSegment(ax, ay, bx, by) {
  return {
    minX: Math.min(ax, bx), minY: Math.min(ay, by),
    maxX: Math.max(ax, bx), maxY: Math.max(ay, by),
  }
}

export function bboxIntersects(a, b) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY
}

/** Squared distance from a point to an axis-aligned box (0 if inside). */
export function pointBoxDist2(px, py, b) {
  const dx = px < b.minX ? b.minX - px : px > b.maxX ? px - b.maxX : 0
  const dy = py < b.minY ? b.minY - py : py > b.maxY ? py - b.maxY : 0
  return dx * dx + dy * dy
}

/** Even–odd point-in-polygon test. `poly` is [[x,y], ...]. */
export function pointInPolygon(px, py, poly) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j]
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
