// Deterministic procedural city generator.
//
// Produces an original virtual city as *vector data* — the same kind of input a
// digitized real map would give — so the full pipeline (intersection
// detection, splitting, welding, validation) is exercised rather than
// bypassed:
//
//   lattice      jittered block grid of street corners
//   districts    Voronoi regions over seeded centres; type controls street
//                density, one-way share and road classes
//   terrain      value-noise elevation, used for grid terrain costs
//   river        meandering band across the map; streets crossing it are
//                dropped except at bridges, so the network can split into
//                components if bridges are sparse
//   avenues      long diagonal arterials that cross streets *between* corners —
//                only intersection detection connects them to the grid
//   highway      elevated ring (level 1) that crosses streets without
//                intersecting them, joined to the grid by ramps at interchanges
//   parks        obstacle polygons; streets inside become footpaths
//   pois, collectibles, missions — gameplay data for the optimizer/assistant
//
// Every random choice comes from a forked Rng, so (seed, options) → identical
// city on every run and platform.

import { Rng } from '../util/rng.js'
import { ROAD_CLASS } from '../graph/graph.js'
import { pointInPolygon } from '../util/geometry.js'
import { placeName, poiName, streetName, POI_CATEGORIES } from './names.js'

export const GENERATOR_VERSION = 1

export const PRESETS = {
  tiny: { cols: 8, rows: 8 },
  small: { cols: 20, rows: 20 },
  medium: { cols: 40, rows: 40 },
  large: { cols: 100, rows: 100 },
  xlarge: { cols: 320, rows: 320 },
}

export const COMPLEXITY = {
  simple: { jitter: 0, removal: 0, oneWay: 0, avenues: 0, river: false, highway: false, parks: 0 },
  moderate: { jitter: 0.12, removal: 0.06, oneWay: 0.15, avenues: 2, river: true, highway: false, parks: 2 },
  complex: { jitter: 0.2, removal: 0.12, oneWay: 0.3, avenues: 3, river: true, highway: true, parks: 4 },
}

const DISTRICT_TYPES = {
  downtown: { removal: 0.3, oneWay: 2, weight: 1 },
  residential: { removal: 1, oneWay: 0.5, weight: 3 },
  industrial: { removal: 1.5, oneWay: 0.3, weight: 1 },
  suburb: { removal: 2.5, oneWay: 0.1, weight: 2 },
}

/**
 * @param {object} opts
 *   seed        number|string
 *   preset      'tiny'|'small'|'medium'|'large'|'xlarge' (or give cols/rows)
 *   complexity  'simple'|'moderate'|'complex'
 *   blockSize   metres between corners (default 120)
 *   collectibles, pois, missions  counts (defaults scale with size)
 */
export function generateCity(opts = {}) {
  const preset = opts.preset ?? 'small'
  const base = PRESETS[preset]
  if (!base && !(opts.cols && opts.rows)) throw new Error(`unknown preset "${preset}" (expected ${Object.keys(PRESETS).join(', ')})`)
  const cols = opts.cols ?? base.cols, rows = opts.rows ?? base.rows
  if (!(cols >= 2 && rows >= 2)) throw new Error('city needs at least 2×2 corners')
  const complexity = opts.complexity ?? 'moderate'
  const cx = COMPLEXITY[complexity]
  if (!cx) throw new Error(`unknown complexity "${complexity}"`)
  const seed = opts.seed ?? 1
  const blockSize = opts.blockSize ?? 120
  const root = new Rng(seed)
  const width = (cols - 1) * blockSize, height = (rows - 1) * blockSize

  // --- lattice -------------------------------------------------------------
  const rLat = root.fork('lattice')
  const px = new Float64Array(cols * rows), py = new Float64Array(cols * rows)
  const at = (i, j) => j * cols + i
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const edge = i === 0 || j === 0 || i === cols - 1 || j === rows - 1
    const jx = edge ? 0 : rLat.range(-1, 1) * cx.jitter * blockSize
    const jy = edge ? 0 : rLat.range(-1, 1) * cx.jitter * blockSize
    px[at(i, j)] = round2(i * blockSize + jx)
    py[at(i, j)] = round2(j * blockSize + jy)
  }

  // --- districts -----------------------------------------------------------
  const rDist = root.fork('districts')
  const nDistricts = Math.max(2, Math.round(Math.sqrt(cols * rows) / 4))
  const typeBag = []
  for (const [t, d] of Object.entries(DISTRICT_TYPES)) for (let k = 0; k < d.weight; k++) typeBag.push(t)
  const districts = []
  for (let k = 0; k < nDistricts; k++) {
    districts.push({
      id: k, name: placeName(rDist), type: k === 0 ? 'downtown' : rDist.pick(typeBag),
      x: round2(rDist.range(0.1, 0.9) * width), y: round2(rDist.range(0.1, 0.9) * height),
    })
  }
  const districtAt = (x, y) => {
    let best = 0, bd = Infinity
    for (const d of districts) {
      const dd = (d.x - x) ** 2 + (d.y - y) ** 2
      if (dd < bd) { bd = dd; best = d.id }
    }
    return best
  }
  const cornerDistrict = new Int32Array(cols * rows)
  for (let k = 0; k < cornerDistrict.length; k++) cornerDistrict[k] = districtAt(px[k], py[k])

  // --- terrain (value noise elevation, metres) -----------------------------
  const rTer = root.fork('terrain')
  const terrainCell = blockSize / 4
  const tw = Math.max(2, Math.ceil(width / terrainCell) + 1), th = Math.max(2, Math.ceil(height / terrainCell) + 1)
  const elevation = valueNoise(tw, th, rTer, [[8, 40], [3, 12], [1.5, 4]])

  // --- river ----------------------------------------------------------------
  const rRiv = root.fork('river')
  let river = null
  if (cx.river && rows >= 6) {
    const halfWidth = blockSize * 0.3
    const pts = []
    let y = height * rRiv.range(0.35, 0.65)
    const steps = Math.max(4, cols)
    for (let s = 0; s <= steps; s++) {
      pts.push([round2((s / steps) * width), round2(y)])
      y = clamp(y + rRiv.range(-0.6, 0.6) * blockSize, height * 0.2, height * 0.8)
    }
    river = { centerline: pts, halfWidth, polygon: bufferPolyline(pts, halfWidth) }
  }
  const crossesRiver = (ax, ay, bx, by) => {
    if (!river) return false
    const p = river.polygon
    return pointInPolygon(ax, ay, p) || pointInPolygon(bx, by, p) || pointInPolygon((ax + bx) / 2, (ay + by) / 2, p)
  }

  // --- parks ----------------------------------------------------------------
  const rPark = root.fork('parks')
  const parks = []
  for (let k = 0; k < cx.parks && cols > 6 && rows > 6; k++) {
    const pw = 1 + rPark.int(3), ph = 1 + rPark.int(3)
    const i0 = 1 + rPark.int(cols - pw - 2), j0 = 1 + rPark.int(rows - ph - 2)
    const x0 = i0 * blockSize + blockSize * 0.1, y0 = j0 * blockSize + blockSize * 0.1
    const x1 = (i0 + pw) * blockSize - blockSize * 0.1, y1 = (j0 + ph) * blockSize - blockSize * 0.1
    parks.push({ id: k, name: poiName(rPark, 'park'), polygon: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] })
  }
  const inPark = (x, y) => parks.some((p) => pointInPolygon(x, y, p.polygon))

  // --- streets ----------------------------------------------------------------
  const rSt = root.fork('streets')
  const segments = []
  const streetNames = { rows: [], cols: [] }
  for (let j = 0; j < rows; j++) streetNames.rows.push(streetName(rSt))
  for (let i = 0; i < cols; i++) streetNames.cols.push(streetName(rSt))
  const arterialEvery = 5
  let bridges = 0, droppedForRiver = 0
  const bridgeEvery = Math.max(3, Math.round(cols / 4))
  const emitStreet = (a, b, horizontal, lineIdx, posIdx) => {
    const ax = px[a], ay = py[a], bx = px[b], by = py[b]
    const isArterial = lineIdx % arterialEvery === 0
    const dType = DISTRICT_TYPES[districts[cornerDistrict[a]].type]
    if (crossesRiver(ax, ay, bx, by)) {
      // Bridges on arterials and at a regular spacing; everything else stops at the bank.
      if (!(isArterial || posIdx % bridgeEvery === 0)) { droppedForRiver++; return }
      bridges++
    } else if (!isArterial && rSt.chance(cx.removal * dType.removal)) return
    let roadClass = isArterial ? ROAD_CLASS.arterial : (lineIdx % 2 === 0 ? ROAD_CLASS.collector : ROAD_CLASS.local)
    if (inPark((ax + bx) / 2, (ay + by) / 2)) roadClass = ROAD_CLASS.path
    let oneWay = false, flip = false
    if (!isArterial && roadClass !== ROAD_CLASS.path && rSt.chance(cx.oneWay * dType.oneWay)) {
      oneWay = true
      flip = lineIdx % 2 === 1 // alternate directions on parallel streets, like a real grid
    }
    const seg = flip ? { ax: bx, ay: by, bx: ax, by: ay } : { ax, ay, bx, by }
    segments.push({ ...seg, roadClass, oneWay, name: horizontal ? streetNames.rows[lineIdx] : streetNames.cols[lineIdx] })
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i + 1 < cols; i++) emitStreet(at(i, j), at(i + 1, j), true, j, i)
  for (let i = 0; i < cols; i++) for (let j = 0; j + 1 < rows; j++) emitStreet(at(i, j), at(i, j + 1), false, i, j)

  // --- diagonal avenues (cross streets mid-block → need intersection detection)
  const rAve = root.fork('avenues')
  for (let k = 0; k < cx.avenues && cols >= 6; k++) {
    const fromLeft = rAve.chance(0.5)
    const ax = fromLeft ? 0 : width, ay = round2(rAve.range(0.05, 0.45) * height)
    const bx = fromLeft ? width : 0, by = round2(rAve.range(0.55, 0.95) * height)
    // Split at the river so the avenue gets a bridge piece but no inland gap.
    segments.push({ ax, ay, bx, by, roadClass: ROAD_CLASS.arterial, oneWay: false, name: `${placeName(rAve)} Avenue` })
  }

  // --- elevated ring highway with ramps ---------------------------------------
  let highway = null
  if (cx.highway && cols >= 10 && rows >= 10) {
    const inset = 2
    const ring = []
    const step = Math.max(3, Math.round(Math.min(cols, rows) / 6))
    const pushRing = (i, j) => ring.push([round2((i + 0.5) * blockSize), round2((j + 0.5) * blockSize)])
    for (let i = inset; i < cols - inset - 1; i += step) pushRing(i, inset)
    for (let j = inset; j < rows - inset - 1; j += step) pushRing(cols - inset - 1, j)
    for (let i = cols - inset - 1; i > inset; i -= step) pushRing(i, rows - inset - 1)
    for (let j = rows - inset - 1; j > inset; j -= step) pushRing(inset, j)
    const hwName = `${placeName(root.fork('hwname'))} Expressway`
    for (let k = 0; k < ring.length; k++) {
      const [ax, ay] = ring[k], [bx, by] = ring[(k + 1) % ring.length]
      segments.push({ ax, ay, bx, by, roadClass: ROAD_CLASS.highway, oneWay: false, level: 1, name: hwName })
      // Ramp to the nearest street corner (level 1 so it doesn't cut streets).
      const ci = clamp(Math.round(ax / blockSize - 0.5), 0, cols - 1), cj = clamp(Math.round(ay / blockSize - 0.5), 0, rows - 1)
      const c = at(ci, cj)
      segments.push({ ax, ay, bx: px[c], by: py[c], roadClass: ROAD_CLASS.collector, oneWay: false, level: 1, name: `${hwName} ramp` })
    }
    highway = { name: hwName, ring }
  }

  // --- points of interest ------------------------------------------------------
  const rPoi = root.fork('pois')
  const nPois = opts.pois ?? Math.max(6, Math.round(cols * rows / 12))
  const pois = []
  for (let k = 0; k < nPois; k++) {
    const category = k < POI_CATEGORIES.length ? POI_CATEGORIES[k] : rPoi.pick(POI_CATEGORIES)
    const p = blockPoint(rPoi, cols, rows, blockSize, river, parks, category === 'park')
    pois.push({ id: `poi-${k}`, name: poiName(rPoi, category), category, x: p[0], y: p[1], district: districts[districtAt(p[0], p[1])].name })
  }

  // --- collectibles --------------------------------------------------------------
  const rCol = root.fork('collectibles')
  const nCol = opts.collectibles ?? Math.max(5, Math.round(cols * rows / 20))
  const KINDS = [['signal fragment', 1, 3], ['film reel', 2, 6], ['relic', 5, 10]]
  const collectibles = []
  for (let k = 0; k < nCol; k++) {
    const [kind, lo, hi] = rCol.pick(KINDS)
    const p = blockPoint(rCol, cols, rows, blockSize, river, parks, false)
    const timed = rCol.chance(0.2)
    const open = Math.round(rCol.range(0, 1800))
    collectibles.push({
      id: `col-${k}`, kind, reward: lo + rCol.int(hi - lo + 1), x: p[0], y: p[1],
      district: districts[districtAt(p[0], p[1])].name,
      ...(timed ? { window: [open, open + 600 + Math.round(rCol.range(0, 1200))] } : {}),
    })
  }

  // --- missions ---------------------------------------------------------------------
  const rMis = root.fork('missions')
  const nMis = opts.missions ?? Math.min(24, Math.max(4, Math.round(pois.length / 3)))
  const missions = []
  const MISSION_TYPES = ['delivery', 'pickup', 'survey', 'escort']
  for (let k = 0; k < nMis && pois.length >= 3; k++) {
    const type = rMis.pick(MISSION_TYPES)
    const giver = rMis.pick(pois)
    const stops = []
    const nStops = type === 'survey' ? 3 : type === 'escort' ? 2 : 1
    while (stops.length < nStops) {
      const p = rMis.pick(pois)
      if (p !== giver && !stops.includes(p.id)) stops.push(p.id)
    }
    const reward = 50 * (1 + rMis.int(10))
    const timed = rMis.chance(0.35)
    const stopNames = stops.map((id) => pois.find((p) => p.id === id).name)
    missions.push({
      id: `mission-${k}`, name: `${missionVerb(type)} ${placeName(rMis)}`, type, giver: giver.id, stops, reward,
      ...(timed ? { deadline: 300 + rMis.int(1500) } : {}),
      description: describeMission(type, giver.name, stopNames, reward),
    })
  }

  return {
    meta: { generator: 'spatial-city', version: GENERATOR_VERSION, seed, preset, complexity, cols, rows, blockSize, width, height, bridges, droppedForRiver },
    segments, districts, parks, river, highway, pois, collectibles, missions,
    terrain: { w: tw, h: th, cellSize: terrainCell, elevation },
  }
}

function missionVerb(type) {
  return { delivery: 'Deliver to', pickup: 'Collect from', survey: 'Survey', escort: 'Escort through' }[type]
}

function describeMission(type, giver, stops, reward) {
  const list = stops.join(', then ')
  switch (type) {
    case 'delivery': return `Pick up a package at ${giver} and deliver it to ${list}. Pays ${reward}.`
    case 'pickup': return `Collect a parcel from ${list} and bring it back to ${giver}. Pays ${reward}.`
    case 'survey': return `Starting from ${giver}, photograph ${list}. Pays ${reward}.`
    default: return `Escort a client from ${giver} via ${list}. Pays ${reward}.`
  }
}

// A point inside a random block, near (but not on) its edge, outside water.
function blockPoint(rng, cols, rows, blockSize, river, parks, allowPark) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const i = rng.int(cols - 1), j = rng.int(rows - 1)
    const x = round2((i + rng.range(0.15, 0.85)) * blockSize)
    const y = round2((j + (rng.chance(0.5) ? rng.range(0.1, 0.25) : rng.range(0.75, 0.9))) * blockSize)
    if (river && pointInPolygon(x, y, river.polygon)) continue
    if (!allowPark && parks.some((p) => pointInPolygon(x, y, p.polygon))) continue
    return [x, y]
  }
  return [round2(blockSize / 2), round2(blockSize / 2)]
}

// Multi-octave value noise: [period in cells, amplitude] per octave.
function valueNoise(w, h, rng, octaves) {
  const out = new Float32Array(w * h)
  for (const [period, amp] of octaves) {
    const gw = Math.ceil(w / period) + 2, gh = Math.ceil(h / period) + 2
    const lattice = new Float32Array(gw * gh)
    for (let k = 0; k < lattice.length; k++) lattice[k] = rng.next()
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const fx = x / period, fy = y / period
      const x0 = Math.floor(fx), y0 = Math.floor(fy)
      const tx = smooth(fx - x0), ty = smooth(fy - y0)
      const a = lattice[y0 * gw + x0], b = lattice[y0 * gw + x0 + 1]
      const c = lattice[(y0 + 1) * gw + x0], d = lattice[(y0 + 1) * gw + x0 + 1]
      out[y * w + x] += amp * ((a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty)
    }
  }
  return out
}

const smooth = (t) => t * t * (3 - 2 * t)
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)
const round2 = (v) => Math.round(v * 100) / 100

// Polygon around a polyline: offset both sides by `r` and join them.
function bufferPolyline(pts, r) {
  const left = [], right = []
  for (let k = 0; k < pts.length; k++) {
    const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)]
    const dx = b[0] - a[0], dy = b[1] - a[1]
    const len = Math.hypot(dx, dy) || 1
    const nx = -dy / len, ny = dx / len
    left.push([round2(pts[k][0] + nx * r), round2(pts[k][1] + ny * r)])
    right.push([round2(pts[k][0] - nx * r), round2(pts[k][1] - ny * r)])
  }
  return [...left, ...right.reverse()]
}
