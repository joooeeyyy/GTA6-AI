// Local route-planning assistant.
//
// Pipeline per message:
//   1. structured command (/route, /plan, …) or natural language
//   2. intent classification (intent.js) + slot/constraint extraction (parse.js)
//   3. entity resolution against the knowledge base (fuzzy + BM25), with
//      conversation memory for "there"/"it" and follow-ups like
//      "avoid highways instead"
//   4. computation through the injected router/planner — the assistant never
//      invents distances, times or orders
//   5. a templated reply built only from those computed values, plus an
//      `explanation` trace of every step
//
// The router interface (see graphRouter in index.js for the engine version):
//   route(from{x,y}, to{x,y}, { metric, avoidClasses, algorithm })
//     → { found, reason?, distance, time?, algorithm, stats }
//   plan?(start{x,y}, items[{ id, x, y, reward, mandatory }],
//         { maxTime, maxDistance, rewardWeight, ordered }) → planJourney result
//   formatDistance?(d) / formatTime?(t) — override units (e.g. map pixels)
//   supportsTime?: false when the router has no speed model (no time budgets)

import { classifyIntent } from './intent.js'
import { extractConstraints, extractEndpoints, extractStops, extractCategory, parseCommand, constraintsFromFlags } from './parse.js'
import { fuzzyScore, normalize } from './text.js'

const RESOLVE_THRESHOLD = 0.55

export function formatDistance(m) {
  if (!Number.isFinite(m)) return 'unknown distance'
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m)} m`
}

export function formatTime(s) {
  if (!Number.isFinite(s)) return 'unknown time'
  if (s < 60) return `${Math.round(s)} s`
  const m = Math.floor(s / 60), r = Math.round(s % 60)
  if (m >= 60) return `${Math.floor(m / 60)} h ${m % 60} min`
  return r ? `${m} min ${r} s` : `${m} min`
}

const REASONS = {
  unreachable: 'there is no open road connecting them (the network is split here, or roads are closed)',
  'no-road-nearby': 'one of the points is too far from any open road',
  'out-of-bounds': 'one of the points lies outside the map',
  'invalid-coordinate': 'one of the points has invalid coordinates',
  'exceeds-budget': 'every route exceeds the requested budget',
  infeasible: 'no ordering satisfies all the constraints',
}

export class Assistant {
  /**
   * @param kb      KnowledgeBase
   * @param router  see header
   * @param opts    { maxPlanCandidates }
   */
  constructor({ kb, router, maxPlanCandidates = 12 }) {
    if (!kb) throw new Error('Assistant needs a knowledge base')
    this.kb = kb
    this.router = router ?? null
    this.maxPlanCandidates = maxPlanCandidates
    this.memory = { lastEntity: null, lastRoute: null, history: [] }
  }

  fmtD(d) { return this.router?.formatDistance ? this.router.formatDistance(d) : formatDistance(d) }
  fmtT(t) { return this.router?.formatTime ? this.router.formatTime(t) : formatTime(t) }

  /**
   * @param text     user message
   * @param context  { position: {x,y}, found: Set|array of collected ids }
   */
  ask(text, context = {}) {
    const explanation = []
    const ctx = { ...context, found: new Set(context.found ?? []) }
    const cmd = parseCommand(text)
    let intent, constraints
    if (cmd) {
      const map = { route: 'route', nearest: 'nearest', plan: 'plan', info: 'info', list: 'list', recommend: 'recommend', help: 'help' }
      intent = { intent: map[cmd.command] ?? 'unknown', confidence: 1, source: 'command' }
      constraints = constraintsFromFlags(cmd.flags)
      explanation.push(`parsed structured command /${cmd.command}`)
    } else {
      intent = classifyIntent(text)
      constraints = extractConstraints(text)
      explanation.push(`intent "${intent.intent}" (${intent.source}, confidence ${intent.confidence.toFixed(2)})`)
    }
    const hasConstraint = constraints.avoidClasses.length || constraints.metric || Object.keys(constraints.budget).length
    if (hasConstraint) explanation.push(`constraints: ${describeConstraints(constraints)}`)

    // Follow-up on the previous route: "avoid highways instead", "and the fastest?"
    if (!cmd && this.memory.lastRoute && hasConstraint && ['route', 'unknown', 'help', 'info'].includes(intent.intent) &&
        !extractEndpoints(text).to) {
      explanation.push('no new destination: re-running the previous route with the new constraints')
      const prev = this.memory.lastRoute
      return this._finish(text, intent, this._route({ ...prev, constraints: mergeConstraints(prev.constraints, constraints) }, ctx, explanation), explanation)
    }

    let out
    switch (intent.intent) {
      case 'route': {
        const ends = cmd ? { from: cmd.from, to: cmd.to } : extractEndpoints(text)
        out = this._route({ ...ends, constraints }, ctx, explanation)
        break
      }
      case 'nearest': out = this._nearest(cmd ? cmd.args : extractCategory(text) ?? text, constraints, ctx, explanation); break
      case 'plan': out = this._plan(text, cmd, constraints, ctx, explanation); break
      case 'info': out = this._info(cmd ? cmd.args : text, ctx, explanation); break
      case 'list': out = this._list(cmd ? cmd.args : text, explanation); break
      case 'recommend': out = this._recommend(ctx, explanation); break
      case 'help': out = this._help(); break
      default: out = this._fallback(text, explanation)
    }
    return this._finish(text, intent, out, explanation)
  }

  _finish(text, intent, out, explanation) {
    const res = { intent: intent.intent, confidence: intent.confidence, source: intent.source, ...out, explanation }
    this.memory.history.push({ text, intent: intent.intent, action: out.action })
    if (this.memory.history.length > 20) this.memory.history.shift()
    return res
  }

  // ---------------------------------------------------- entity resolution --

  /** Phrase → entity, or { candidates } when nothing is confident enough. */
  resolve(phrase, { types, ctx, explanation } = {}) {
    if (!phrase) return null
    if (phrase.here) {
      if (!ctx?.position) return { error: 'I need your current position for that — set one on the map first.' }
      return { entity: { id: 'here', name: 'your position', type: 'position', ...ctx.position } }
    }
    if (phrase.entityId) {
      const e = this.kb.get(phrase.entityId)
      return e ? { entity: e } : { error: 'That place is no longer known.' }
    }
    if (phrase.anaphor) {
      if (!this.memory.lastEntity) return { error: 'I am not sure what "there" refers to — name the place.' }
      explanation?.push(`"there" → ${this.memory.lastEntity.name} (from conversation)`)
      return { entity: this.memory.lastEntity }
    }
    const hits = this.kb.search(phrase.text, { types, k: 4, near: ctx?.position, filter: (e) => e.x !== undefined })
    if (hits.length && hits[0].score >= RESOLVE_THRESHOLD) {
      explanation?.push(`"${phrase.text}" → ${hits[0].entry.name} (score ${hits[0].score.toFixed(2)})`)
      return { entity: hits[0].entry, alternatives: hits.slice(1).filter((h) => h.score > hits[0].score - 0.05).map((h) => h.entry) }
    }
    return { candidates: hits.map((h) => h.entry), error: `I couldn't find "${phrase.text}".` }
  }

  // --------------------------------------------------------------- route --

  _route({ from, to, constraints }, ctx, explanation) {
    if (!this.router) return { action: 'route', reply: 'Routing is not available in this context.' }
    if (!to) return { action: 'clarify', reply: 'Where do you want to go? Try "route from the diner to the tower".' }
    const a = this.resolve(from ?? { here: true }, { ctx, explanation })
    const b = this.resolve(to, { ctx, explanation })
    for (const r of [a, b]) {
      if (!r?.entity) {
        const did = r?.candidates?.length ? ` Did you mean ${r.candidates.slice(0, 3).map((e) => e.name).join(', ')}?` : ''
        return { action: 'clarify', reply: (r?.error ?? 'I could not resolve that place.') + did, candidates: r?.candidates }
      }
    }
    const A = a.entity, B = b.entity
    this.memory.lastEntity = B
    this.memory.lastRoute = { from: A.id === 'here' ? { here: true } : { entityId: A.id }, to: { entityId: B.id }, constraints }
    // Without a speed model (supportsTime: false) the only honest metric is distance.
    const metric = this.router.supportsTime === false ? 'distance' : constraints.metric ?? 'time'
    const result = this.router.route({ x: A.x, y: A.y }, { x: B.x, y: B.y }, {
      metric, avoidClasses: constraints.avoidClasses, algorithm: constraints.algorithm ?? undefined,
    })
    explanation.push(`router: ${result.algorithm ?? 'route'} on metric "${metric}"${result.stats?.expanded !== undefined ? `, ${result.stats.expanded} nodes expanded` : ''}`)
    if (!result.found) {
      return { action: 'route', entities: { from: A, to: B }, result, reply: `No route from ${A.name} to ${B.name}: ${REASONS[result.reason] ?? result.reason}.` }
    }
    const budget = constraints.budget
    const over = (budget.maxTime && result.time > budget.maxTime) || (budget.maxDistance && result.distance > budget.maxDistance)
    const parts = [`${this.fmtD(result.distance)}`]
    if (Number.isFinite(result.time)) parts.push(`about ${this.fmtT(result.time)}`)
    const how = [metric === 'time' ? 'fastest' : 'shortest', ...(constraints.avoidClasses.length ? [`avoiding ${constraints.avoidClasses.join(', ')}`] : [])].join(', ')
    let reply = `Route from ${A.name} to ${B.name}: ${parts.join(', ')} (${how}).`
    if (over) reply += ` That is over your budget of ${describeBudget(budget, this)} — no route satisfies it.`
    return { action: 'route', entities: { from: A, to: B }, result, reply }
  }

  // ------------------------------------------------------------- nearest --

  _nearest(categoryText, constraints, ctx, explanation) {
    if (!ctx.position) return { action: 'clarify', reply: 'I need your current position to find the nearest one.' }
    const cats = this.kb.categories()
    const wanted = normalize(categoryText ?? '').trim()
    let category = null, best = 0
    for (const c of cats) {
      const s = Math.max(fuzzyScore(wanted, c), wanted.split(' ').some((w) => fuzzyScore(w, c) > 0.85) ? 0.86 : 0)
      if (s > best) { best = s; category = c }
    }
    const collectible = /collect|item|pickup/.test(wanted)
    if (!collectible && (!category || best < 0.6)) {
      return { action: 'clarify', reply: `I don't know a category called "${categoryText}". Known: ${cats.slice(0, 12).join(', ')}.` }
    }
    explanation.push(collectible ? 'category: any collectible' : `category "${wanted}" → ${category}`)
    // Straight-line prefilter, then rank by actual road distance/time.
    const filter = collectible ? (e) => e.type === 'collectible' && !ctx.found.has(e.id) : undefined
    const pre = this.kb.nearest(ctx.position, { category: collectible ? undefined : category, filter, k: 6 })
    if (!pre.length) return { action: 'nearest', reply: `There are no ${category ?? 'collectibles'} left on this map.` }
    explanation.push(`prefiltered ${pre.length} candidates by straight-line distance, ranked by road ${constraints.metric ?? 'time'}`)
    if (!this.router) {
      const e = pre[0].entry
      this.memory.lastEntity = e
      return { action: 'nearest', entity: e, reply: `${e.name} is closest, ${this.fmtD(pre[0].distance)} away in a straight line (no road network loaded).` }
    }
    const metric = constraints.metric ?? 'time'
    const ranked = pre.map(({ entry }) => ({ entry, r: this.router.route(ctx.position, entry, { metric, avoidClasses: constraints.avoidClasses }) }))
      .filter((x) => x.r.found)
      .sort((p, q) => (metric === 'time' ? p.r.time - q.r.time : p.r.distance - q.r.distance))
    if (!ranked.length) return { action: 'nearest', reply: `I found ${category} locations, but none is reachable by road from here.` }
    const top = ranked[0]
    this.memory.lastEntity = top.entry
    const alt = ranked[1] ? ` Next closest: ${ranked[1].entry.name} (${this.fmtD(ranked[1].r.distance)}).` : ''
    return {
      action: 'nearest', entity: top.entry, result: top.r, ranked: ranked.map((x) => ({ id: x.entry.id, name: x.entry.name, distance: x.r.distance, time: x.r.time })),
      reply: `Nearest ${collectible ? 'collectible' : category}: ${top.entry.name}, ${this.fmtD(top.r.distance)} by road${Number.isFinite(top.r.time) ? `, about ${this.fmtT(top.r.time)}` : ''}.${alt}`,
    }
  }

  // ---------------------------------------------------------------- plan --

  _plan(text, cmd, constraints, ctx, explanation) {
    if (!this.router?.plan) return { action: 'plan', reply: 'Multi-stop planning is not available in this context.' }
    if (!ctx.position) return { action: 'clarify', reply: 'I need your current position to plan a run.' }
    const named = cmd ? cmd.stops : extractStops(text)
    const s = normalize(text)
    const kindWords = this.kb.categories().filter((c) => mentionsCategory(s, c))
    const wantsCollectibles = /\b(collectibles?|items|relics?|reels?|fragments?|everything|valuable)\b/.test(s)
    let items = [], mode
    if (!wantsCollectibles && named.length) {
      mode = 'named'
      for (const p of named) {
        const r = this.resolve({ text: p }, { ctx, explanation })
        if (!r?.entity) return { action: 'clarify', reply: `${r?.error ?? `Unknown stop "${p}".`}${r?.candidates?.length ? ` Did you mean ${r.candidates.slice(0, 3).map((e) => e.name).join(', ')}?` : ''}` }
        items.push({ id: r.entity.id, name: r.entity.name, x: r.entity.x, y: r.entity.y, reward: r.entity.reward ?? 0, mandatory: true })
      }
    } else {
      mode = 'collectibles'
      const kinds = kindWords.filter((k) => this.kb.entries.some((e) => e.type === 'collectible' && e.kind === k))
      const pool = this.kb.nearest(ctx.position, {
        types: ['collectible'], k: this.maxPlanCandidates,
        filter: (e) => !ctx.found.has(e.id) && (!kinds.length || kinds.includes(e.kind)),
      })
      explanation.push(`candidate pool: ${pool.length} nearest uncollected ${kinds.length ? kinds.join('/') : 'collectibles'} (capped at ${this.maxPlanCandidates})`)
      items = pool.map(({ entry }) => ({ id: entry.id, name: entry.name, x: entry.x, y: entry.y, reward: entry.reward ?? 1, mandatory: false, window: entry.window }))
      if (!items.length) return { action: 'plan', reply: 'There are no uncollected items matching that.' }
    }
    const budget = constraints.budget
    if (mode === 'collectibles' && !budget.maxTime && !budget.maxDistance && this.router.supportsTime !== false) {
      budget.maxTime = 600
      explanation.push('no budget given: assuming 10 minutes')
    }
    // "A, B and then C" fixes the order; a plain list lets the optimizer choose.
    const ordered = mode === 'named' && (Boolean(cmd?.flags?.ordered) || /\bthen\b|->/.test(s))
    if (ordered) explanation.push('"then" → keeping the stops in the order given')
    const plan = this.router.plan(ctx.position, items, {
      maxTime: budget.maxTime, maxDistance: budget.maxDistance, rewardWeight: constraints.preferReward ? 600 : mode === 'named' ? 0 : 120,
      avoidClasses: constraints.avoidClasses, ordered,
    })
    if (!plan.feasible) {
      return { action: 'plan', result: plan, reply: `I couldn't build a plan: ${REASONS[plan.reason] ?? plan.message ?? plan.reason}${plan.details ? ` (${plan.details.join(', ')})` : ''}.` }
    }
    explanation.push(`optimizer: ${plan.method}${plan.optimal ? ' (proven optimal for this model)' : ' (heuristic — not guaranteed optimal)'}`)
    const nameOf = new Map(items.map((it) => [it.id, it.name]))
    let max = plan.order
    if (constraints.maxStops && max.length > constraints.maxStops) max = max.slice(0, constraints.maxStops)
    if (!plan.order.length) return { action: 'plan', result: plan, reply: 'Within that budget nothing is worth the trip — try a larger budget.' }
    const t = plan.totals
    const rewardTxt = mode === 'collectibles' ? `, reward ${t.reward}` : ''
    this.memory.lastEntity = items.find((it) => it.id === plan.order[0]) ?? this.memory.lastEntity
    return {
      action: 'plan', result: plan, order: plan.order,
      reply: `Plan (${plan.order.length} stop${plan.order.length > 1 ? 's' : ''}, ${plan.optimal ? 'optimal' : 'heuristic'}): ${max.map((id) => nameOf.get(id)).join(' → ')}${max.length < plan.order.length ? ' …' : ''}. Total ${this.fmtD(t.distance)}${Number.isFinite(t.time) ? `, about ${this.fmtT(t.time)}` : ''}${rewardTxt}.`,
    }
  }

  // ---------------------------------------------------------- info/list --

  _info(text, ctx, explanation) {
    const q = normalize(text).replace(/\b(tell me about|describe|details?( about| on)?|info(rmation)?( on| about)?|what is|what's|where is|who gives|explain)\b/g, ' ').replace(/\b(the|a|an)\b/g, ' ').trim()
    const hits = this.kb.search(q || text, { k: 3 })
    if (!hits.length) return { action: 'info', reply: `I have nothing on "${q || text}".` }
    const e = hits[0].entry
    explanation.push(`best match ${e.name} (score ${hits[0].score.toFixed(2)}${hits[0].matchedTerms.length ? `, matched ${hits[0].matchedTerms.join(', ')}` : ''})`)
    this.memory.lastEntity = e.x !== undefined ? e : this.memory.lastEntity
    const bits = []
    if (e.type === 'mission') {
      bits.push(e.text ?? '')
      if (e.deadline) bits.push(`Time limit: ${this.fmtT(e.deadline)}.`)
      const giver = e.giver && this.kb.get(e.giver)
      if (giver) bits.push(`Starts at ${giver.name}${giver.district ? ` in ${giver.district}` : ''}.`)
    } else {
      bits.push(`${e.name} is a ${e.category ?? e.kind ?? e.type}${e.district ? ` in ${e.district}` : ''}.`)
      if (e.reward) bits.push(`Reward: ${e.reward}.`)
      if (e.text && e.type !== 'collectible') bits.push(e.text)
    }
    if (ctx.position && e.x !== undefined) bits.push(`It is ${this.fmtD(Math.hypot(e.x - ctx.position.x, e.y - ctx.position.y))} from you in a straight line.`)
    return { action: 'info', entity: e, reply: bits.filter(Boolean).join(' ') }
  }

  _list(text, explanation) {
    const s = normalize(text)
    let type = /mission/.test(s) ? 'mission' : /collectible|item/.test(s) ? 'collectible' : /district/.test(s) && !/\bin\b/.test(s) ? 'district' : null
    const category = this.kb.categories().find((c) => mentionsCategory(s, c))
    const inDistrict = s.match(/\bin (?:the )?([a-z ]+?)(?: district)?$/)?.[1]
    let district = null
    if (inDistrict) {
      const d = this.kb.search(inDistrict, { types: ['district'], k: 1 })[0]
      if (d && d.score >= RESOLVE_THRESHOLD) district = d.entry.name
    }
    if (/categor/.test(s)) return { action: 'list', reply: `Categories: ${this.kb.categories().join(', ')}.` }
    const items = this.kb.entries.filter((e) => (!type || e.type === type) && (!category || e.category === category || e.kind === category) &&
      (!district || e.district === district) && (type || category || district))
    explanation.push(`filter: ${[type && `type=${type}`, category && `category=${category}`, district && `district=${district}`].filter(Boolean).join(', ') || 'none'}`)
    if (!items.length) return { action: 'list', reply: 'Nothing matches that.' }
    const shown = items.slice(0, 10).map((e) => e.name)
    return { action: 'list', items: items.map((e) => e.id), reply: `${items.length} match${items.length > 1 ? 'es' : ''}: ${shown.join(', ')}${items.length > 10 ? ', …' : ''}.` }
  }

  // ------------------------------------------------------------ recommend --

  _recommend(ctx, explanation) {
    if (!ctx.position) return { action: 'clarify', reply: 'Set your position and I can suggest what is worth doing nearby.' }
    const pool = this.kb.nearest(ctx.position, { types: ['collectible', 'mission'], k: 8, filter: (e) => !ctx.found.has(e.id) })
    if (!pool.length) return { action: 'recommend', reply: 'You have done everything I know about.' }
    const scored = pool.map(({ entry, distance }) => {
      const r = this.router ? this.router.route(ctx.position, entry, { metric: 'time' }) : null
      const cost = r?.found ? (Number.isFinite(r.time) ? r.time : r.distance) : r ? Infinity : distance
      return { entry, r, value: (entry.reward ?? 1) / (1 + cost / 60) }
    }).filter((x) => x.value > 0).sort((a, b) => b.value - a.value)
    if (!scored.length) return { action: 'recommend', reply: 'Nothing nearby is reachable by road right now.' }
    explanation.push('scored 8 nearest open items by reward ÷ (1 + travel minutes)')
    const top = scored[0]
    this.memory.lastEntity = top.entry
    const how = top.r?.found ? ` — ${this.fmtD(top.r.distance)} away by road` : ''
    return { action: 'recommend', entity: top.entry, ranked: scored.map((x) => ({ id: x.entry.id, value: x.value })), reply: `Try ${top.entry.name} (reward ${top.entry.reward ?? '?'})${how}. It has the best reward for the travel time among nearby options.` }
  }

  _help() {
    return {
      action: 'help',
      reply: 'I can route ("fastest way from the diner to the tower avoiding highways"), find the nearest place ("nearest garage"), plan multi-stop runs ("collect relics within 10 minutes", "visit the market, the clinic and the depot"), describe places or missions, list things, and suggest what to do next. Commands: /route A -> B --avoid highway --metric distance, /plan A; B; C, /nearest hospital, /info name, /list missions. Everything is computed locally on the map data.',
    }
  }

  _fallback(text, explanation) {
    const hits = this.kb.search(text, { k: 3 })
    if (hits.length && hits[0].score >= 0.6) {
      explanation.push('intent unclear; treating as a lookup')
      return this._info(text, {}, explanation)
    }
    return { action: 'clarify', reply: 'I did not understand that. Type "help" to see what I can do.' }
  }
}

// Whether normalized text `s` mentions category `c`, by the category's first
// word ("stunt jumps" mentions "Stunt Jump"). Case-insensitive and regex-safe.
function mentionsCategory(s, c) {
  const w = normalize(c).split(/\s+/)[0]
  return w.length >= 3 && new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(s)
}

function describeConstraints(c) {
  const out = []
  if (c.metric) out.push(`metric=${c.metric}`)
  if (c.avoidClasses.length) out.push(`avoid=${c.avoidClasses.join('+')}`)
  if (c.budget.maxTime) out.push(`maxTime=${c.budget.maxTime}s`)
  if (c.budget.maxDistance) out.push(`maxDistance=${c.budget.maxDistance}m`)
  if (c.maxStops) out.push(`maxStops=${c.maxStops}`)
  if (c.preferReward) out.push('preferReward')
  return out.join(', ')
}

function describeBudget(b, a) {
  return [b.maxTime && a.fmtT(b.maxTime), b.maxDistance && a.fmtD(b.maxDistance)].filter(Boolean).join(' / ')
}

function mergeConstraints(prev, next) {
  return {
    ...prev, ...next,
    avoidClasses: next.avoidClasses.length ? next.avoidClasses : prev.avoidClasses,
    metric: next.metric ?? prev.metric,
    budget: Object.keys(next.budget).length ? next.budget : prev.budget,
  }
}
