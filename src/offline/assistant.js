// Local map guide, replacing the former Anthropic-backed /api/chat.
//
// No language model is involved. Questions go to the engine's assistant
// (engine/intelligence): intent classification, fuzzy/BM25 lookup over the
// marker layers and mission notes, constraint parsing, and replies built only
// from computed results. Routing and multi-stop ordering run here in the
// browser on the app's road mask (src/lib/router.js, engine JPS) and the
// engine's journey optimizer.
//
// Distances are in map units: the map has no real-world calibration, so the
// guide never quotes metres or travel times it cannot compute.

import { Assistant, knowledgeFromAppData } from '../../engine/intelligence/index.js'
import { GraphBuilder } from '../../engine/graph/graph.js'
import { planJourney } from '../../engine/optimization/index.js'
import { loadRoadNetwork, planRoute } from '../lib/router.js'
import { currentMap, currentMissions } from './seed.js'

const formatUnits = (d) => (Number.isFinite(d) ? `${Math.round(d).toLocaleString()} map units` : 'unknown distance')

/**
 * Router over the app's road mask, in the shape engine/intelligence expects.
 * There is no speed model, so `time` is left undefined and the guide only
 * talks about distance.
 */
function appRouter() {
  return {
    supportsTime: false,
    formatDistance: formatUnits,
    route(from, to) {
      const r = planRoute(from.x, from.y, to.x, to.y)
      return r.found
        ? { found: true, distance: r.cost, time: undefined, algorithm: 'jps', geometry: r.points, stats: {} }
        : { found: false, reason: r.reason === 'network-unavailable' ? 'unreachable' : r.reason, algorithm: 'jps' }
    },
    // Multi-stop ordering: road distances between every pair of points (JPS),
    // then the engine optimizer on that complete graph — exact for ≤ 12 stops.
    plan(start, items, { maxDistance, rewardWeight = 0, ordered = false } = {}) {
      const pts = [start, ...items]
      const b = new GraphBuilder()
      for (const p of pts) b.addNode(p.x, p.y)
      for (let i = 0; i < pts.length; i++) for (let j = 0; j < pts.length; j++) {
        if (i === j) continue
        const r = planRoute(pts[i].x, pts[i].y, pts[j].x, pts[j].y)
        if (r.found) b.addEdge(i, j, { length: Math.max(r.cost, 1e-6), speed: 1, oneWay: true })
      }
      const graph = b.build()
      const stops = items.map((it, k) => ({ id: it.id, node: k + 1, reward: it.reward ?? 1, mandatory: Boolean(it.mandatory) }))
      return planJourney(graph, {
        start: 0, stops, legMetric: 'distance',
        precedence: ordered ? items.slice(1).map((it, k) => [items[k].id, it.id]) : [],
        weights: { time: 0, distance: 1, reward: rewardWeight ? rewardWeight * 50 : 0 },
        budget: { maxDistance: maxDistance ?? Infinity },
      })
    },
  }
}

function missionText(m) {
  const list = (v) => (Array.isArray(v) ? v.join(' ') : v ?? '')
  return [m.objective, list(m.tips), list(m.rewards), list(m.commonMistakes), m.difficulty].filter(Boolean).join(' ')
}

// Layer labels are plural ("Stunt Jumps"); a single marker is one of them.
function singular(label) {
  const w = String(label)
  if (/(ss|sh|ch|x)es$/i.test(w)) return w.slice(0, -2) // Businesses → Business
  if (/[^s]s$/i.test(w)) return w.slice(0, -1)          // Stunt Jumps → Stunt Jump
  return w
}

let cached = null
function assistantFor(layers, missions) {
  const key = JSON.stringify([layers.map((l) => [l.id, l.items?.length]), missions?.missions?.length])
  if (cached?.key === key) return cached.assistant
  const markers = layers.flatMap((l) => (l.items || []).map((it) => ({
    ...it, category: singular(l.label ?? l.id), collectible: l.id === 'collectibles', description: it.note,
  })))
  const kb = knowledgeFromAppData({
    markers,
    missions: (missions?.missions || []).map((m) => ({ ...m, description: missionText(m) })),
  })
  cached = { key, assistant: new Assistant({ kb, router: appRouter() }) }
  return cached.assistant
}

// Engine actions → the map directive App.jsx understands (marker ids).
function directiveFor(r) {
  const id = (e) => (e && e.id !== 'here' ? e.id : '')
  switch (r.action) {
    case 'route': return r.result?.found ? { route: [id(r.entities?.to)].filter(Boolean), focus: id(r.entities?.to), highlight: [] } : null
    case 'nearest': return { route: r.result ? [id(r.entity)] : [], focus: id(r.entity), highlight: (r.ranked || []).map((x) => x.id) }
    case 'plan': return r.result?.feasible ? { route: r.result.order, focus: '', highlight: r.result.order } : null
    case 'info': case 'recommend': return { route: [], focus: id(r.entity), highlight: [] }
    case 'list': return { route: [], focus: '', highlight: r.items || [] }
    default: return null
  }
}

/**
 * Answer a map/mission question locally.
 * @param {string} message the player's question
 * @param {{ currentLocation?: {x:number,y:number}|null, found?: string[] }} [context]
 * @returns {Promise<{ reply: string, map: { route: string[], focus: string, highlight: string[] }, source: 'engine', details: object }>}
 */
export async function askAssistant(message, context = {}) {
  const layers = currentMap().layers || []
  const assistant = assistantFor(layers, currentMissions())
  await loadRoadNetwork() // routing needs the road mask; failures surface as unreachable
  const loc = context.currentLocation
  const position = loc && Number.isFinite(loc.x) && Number.isFinite(loc.y) ? { x: loc.x, y: loc.y } : undefined
  const r = assistant.ask(message, { position, found: context.found || [] })
  const map = directiveFor(r) || { route: [], focus: '', highlight: [] }
  return { reply: r.reply, map, source: 'engine', details: { intent: r.intent, confidence: r.confidence, explanation: r.explanation } }
}
