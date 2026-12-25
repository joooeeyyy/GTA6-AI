// Slot and constraint extraction.
//
// Two input styles:
//   structured  "/route <from> -> <to> [--avoid highway,path] [--metric time]
//                [--algorithm bidirectional] [--budget 10m]"
//               "/nearest <category>", "/plan <a>; <b>; <c> [--budget 2km]",
//               "/info <name>", "/list <type>"
//   natural     "fastest way from the diner to the tower avoiding highways"
//               "collect relics within 10 minutes"
//
// Output is a plain object; nothing here touches the map or the router.

import { normalize } from './text.js'

const CLASS_WORDS = { highway: 'highway', highways: 'highway', freeway: 'highway', freeways: 'highway', expressway: 'highway', expressways: 'highway', arterial: 'arterial', arterials: 'arterial', path: 'path', paths: 'path', footpath: 'path', footpaths: 'path', 'local street': 'local', 'local streets': 'local' }

/** "10 min", "90s", "1.5 hours", "2km", "800 m" → { seconds } | { meters } */
export function parseQuantity(s) {
  const m = normalize(s).match(/(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m(?:eters?|etres?)?|hours?|hrs?|h|km|kilometers?|kilometres?|miles?|mi)\b/)
  if (!m) return null
  const v = parseFloat(m[1]), u = m[2]
  if (/^(s|secs?|seconds?)$/.test(u)) return { seconds: v }
  if (/^(mins?|minutes?)$/.test(u)) return { seconds: v * 60 }
  if (/^(h|hrs?|hours?)$/.test(u)) return { seconds: v * 3600 }
  if (/^(km|kilomet)/.test(u)) return { meters: v * 1000 }
  if (/^(mi|miles?)$/.test(u)) return { meters: v * 1609.344 }
  return { meters: v } // m, meters
}

export function extractConstraints(text) {
  const s = normalize(text)
  const c = { avoidClasses: [], metric: null, budget: {}, maxStops: null, preferReward: false }
  for (const m of s.matchAll(/\b(?:avoid(?:ing)?|no|without|skip(?:ping)?)\s+((?:local streets?|[a-z]+)(?:\s*(?:,|and|or)\s*(?:local streets?|[a-z]+))*)/g)) {
    for (const w of m[1].split(/\s*(?:,|and|or)\s*/)) if (CLASS_WORDS[w]) c.avoidClasses.push(CLASS_WORDS[w])
  }
  c.avoidClasses = [...new Set(c.avoidClasses)]
  if (/\b(fastest|quickest|least time|soonest)\b/.test(s)) c.metric = 'time'
  else if (/\b(shortest|least distance|fewest (meters|km))\b/.test(s)) c.metric = 'distance'
  const budget = s.match(/\b(?:within|in|under|less than|at most|max(?:imum)?|budget(?: of)?|no more than)\s+(\d+(?:\.\d+)?\s*[a-z]+)/)
  if (budget) {
    const q = parseQuantity(budget[1])
    if (q?.seconds) c.budget.maxTime = q.seconds
    if (q?.meters) c.budget.maxDistance = q.meters
  }
  const stops = s.match(/\b(?:at most|max(?:imum)?|up to)\s+(\d+)\s+(?:stops?|items?|collectibles?|places?)/)
  if (stops) c.maxStops = parseInt(stops[1], 10)
  if (/\b(most valuable|highest reward|best reward|max(?:imum)? reward|most reward)\b/.test(s)) c.preferReward = true
  return c
}

const HERE = /^(here|me|my (?:location|position)|current (?:location|position)|where i am)$/

/** Strip leading articles/fillers so "the old mill" matches "Old Mill". */
export function cleanPhrase(p) {
  return normalize(p).replace(/\b(please|now|asap|quickly)\b/g, ' ')
    .replace(/^\s*(the|a|an|to|at|towards?)\s+/g, '').replace(/[?.!,]+$/g, '').replace(/\s+/g, ' ').trim()
}

const TAIL = /\s+(?:avoid(?:ing)?|without|no|via|using|within|in under|under|by|fastest|quickest|shortest|with)\b.*$/

/** Origin/destination phrases from natural language. */
export function extractEndpoints(text) {
  const s = normalize(text).replace(TAIL, '')
  let m = s.match(/\bfrom\s+(.+?)\s+(?:to|towards|until)\s+(.+)$/)
  if (m) return { from: phrase(m[1]), to: phrase(m[2]) }
  m = s.match(/\b(?:to|towards|reach)\s+(.+?)\s+from\s+(.+)$/)
  if (m) return { from: phrase(m[2]), to: phrase(m[1]) }
  m = s.match(/\b(?:to|towards|reach|navigate|for)\s+(.+)$/) ?? s.match(/\b(?:get|go|drive|walk|take me)\s+(?:to\s+)?(.+)$/)
  if (m) return { from: { here: true }, to: phrase(m[1]) }
  return { from: { here: true }, to: null }
}

function phrase(p) {
  const t = cleanPhrase(p)
  if (HERE.test(t)) return { here: true }
  if (/^(there|it|that( one)?)$/.test(t)) return { anaphor: true }
  return { text: t }
}

/** Items of a multi-stop request: "the diner, the garage and then the tower". */
export function extractStops(text) {
  const s = normalize(text).replace(TAIL, '')
  const m = s.match(/\b(?:visit|through|via|stops?|tour of|collect(?:ing)?|gather(?:ing)?|plan(?: a)?(?: route| trip)?(?: to| through)?)\s+(.+)$/)
  if (!m) return []
  return m[1].split(/\s*(?:,|;|\band then\b|\bthen\b|\band\b|->)\s*/).map(cleanPhrase).filter(Boolean)
}

/** Category phrase after "nearest"/"closest"/"find a". */
export function extractCategory(text) {
  const s = normalize(text).replace(TAIL, '')
  const m = s.match(/\b(?:nearest|closest|find(?: me)?(?: an?| the)?|any|nearby)\s+([a-z ]+?)(?:\s+(?:near|to|from|around|nearby)\b.*)?$/)
  return m ? cleanPhrase(m[1]).replace(/\s+(station|stop)$/, (x) => x) : null
}

/** Structured slash command → { command, args, flags } or null. */
export function parseCommand(text) {
  const t = String(text).trim()
  if (!t.startsWith('/')) return null
  const [head, ...rest] = t.slice(1).split(/\s+/)
  const flags = {}
  const body = []
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith('--')) {
      const k = rest[i].slice(2)
      const v = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true
      flags[k] = v
    } else body.push(rest[i])
  }
  const args = body.join(' ')
  const command = head.toLowerCase()
  if (command === 'route') {
    const [from, to] = args.split(/\s*->\s*/)
    return { command, from: from ? phrase(from) : { here: true }, to: to ? phrase(to) : null, flags }
  }
  if (command === 'plan') return { command, stops: args.split(/\s*[;,]\s*/).map(cleanPhrase).filter(Boolean), flags }
  return { command, args: cleanPhrase(args), flags }
}

/** Flags of a slash command → the same constraint shape as extractConstraints. */
export function constraintsFromFlags(flags) {
  const c = { avoidClasses: [], metric: null, budget: {}, maxStops: null, preferReward: false, algorithm: null }
  if (flags.avoid) c.avoidClasses = String(flags.avoid).split(',').map((w) => CLASS_WORDS[w] ?? w)
  if (flags.metric) c.metric = flags.metric
  if (flags.algorithm) c.algorithm = flags.algorithm
  if (flags.budget) {
    const q = parseQuantity(String(flags.budget))
    if (q?.seconds) c.budget.maxTime = q.seconds
    if (q?.meters) c.budget.maxDistance = q.meters
  }
  if (flags.stops) c.maxStops = parseInt(flags.stops, 10)
  if (flags.reward) c.preferReward = true
  return c
}
