// Local intelligence public interface. Browser-safe: no Node imports here or
// in any module this file pulls in.

export { Assistant, formatDistance, formatTime } from './assistant.js'
export { KnowledgeBase, knowledgeFromCity, knowledgeFromAppData } from './knowledge.js'
export { classifyIntent, INTENTS, TRAINING_CORPUS } from './intent.js'
export { tokenize, terms, stem, normalize, editDistance, fuzzyScore, trigramSimilarity } from './text.js'
export { parseCommand, extractConstraints, extractEndpoints, extractStops, extractCategory, parseQuantity } from './parse.js'

import { routeBetweenPoints } from '../pathfinding/route.js'
import { planCollectibleRun } from '../optimization/index.js'

/**
 * Router adapter over the engine's road graph, for Assistant.
 * Points are snapped to roads; every number in a reply comes from here.
 */
export function graphRouter(graph, snapper, { maxSnapDistance = 300 } = {}) {
  return {
    route(from, to, { metric = 'time', avoidClasses = [], algorithm = 'astar' } = {}) {
      const constraints = avoidClasses.length ? { avoidClasses } : undefined
      return routeBetweenPoints(graph, snapper, from, to, { metric, algorithm, constraints, maxSnapDistance })
    },
    plan(start, items, { maxTime, maxDistance, rewardWeight = 120, avoidClasses = [], ordered = false } = {}) {
      const mandatory = items.filter((it) => it.mandatory).map((it) => it.id)
      // "A, then B, then C": keep the user's order as precedence constraints.
      const precedence = ordered ? items.slice(1).map((it, k) => [items[k].id, it.id]) : []
      const res = planCollectibleRun(graph, snapper, items, { start, maxTime, maxDistance, rewardWeight, mandatory, precedence, windows: true })
      if (avoidClasses.length) res.note = 'class avoidance is not applied to multi-stop plans'
      return res
    },
  }
}
