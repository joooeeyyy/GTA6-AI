import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  Assistant, knowledgeFromCity, knowledgeFromAppData, graphRouter, classifyIntent, editDistance, fuzzyScore,
  tokenize, stem, parseQuantity, extractConstraints, extractEndpoints, extractStops, parseCommand, KnowledgeBase,
} from '../engine/intelligence/index.js'
import { generateCity, buildCityNetwork } from '../engine/generator/index.js'
import { RoadSnapper } from '../engine/spatial/snapper.js'
import { routeBetweenPoints } from '../engine/pathfinding/index.js'
import { close } from './helpers.mjs'

const city = generateCity({ seed: 'assist', preset: 'small', complexity: 'complex' })
const { graph } = buildCityNetwork(city)
const snapper = new RoadSnapper(graph)
const kb = knowledgeFromCity(city)
const router = graphRouter(graph, snapper)
const pos = { x: city.pois[0].x, y: city.pois[0].y }
const [A, B, C] = [city.pois[3], city.pois[9], city.pois[15]]
const fresh = () => new Assistant({ kb, router })

test('tokenizer, stemming and edit distance', () => {
  assert.deepEqual(tokenize('Café-Route 66, PLEASE!').map((t) => t.text), ['cafe', 'route', '66', 'please'])
  assert.equal(stem('highways'), 'highway')
  assert.equal(stem('collecting'), 'collect')
  assert.equal(editDistance('kitten', 'sitting'), 3)
  assert.equal(editDistance('abcd', 'abdc'), 1, 'transposition counts once')
  assert.equal(editDistance('a', 'abcdef', 2), 3, 'early exit reports > max')
  assert.ok(fuzzyScore('hospitl', 'Hospital') > 0.8)
  assert.ok(fuzzyScore('garage', 'Hospital') < 0.4)
})

test('quantities and constraints', () => {
  assert.deepEqual(parseQuantity('10 min'), { seconds: 600 })
  assert.deepEqual(parseQuantity('1.5 hours'), { seconds: 5400 })
  assert.deepEqual(parseQuantity('2km'), { meters: 2000 })
  assert.deepEqual(parseQuantity('800 m'), { meters: 800 })
  const c = extractConstraints('fastest route avoiding highways and paths within 5 minutes')
  assert.equal(c.metric, 'time')
  assert.deepEqual(c.avoidClasses.sort(), ['highway', 'path'])
  assert.equal(c.budget.maxTime, 300)
  assert.equal(extractConstraints('shortest way, no freeways').metric, 'distance')
  assert.deepEqual(extractConstraints('shortest way, no freeways').avoidClasses, ['highway'])
})

test('endpoint, stop and command parsing', () => {
  assert.deepEqual(extractEndpoints('route from the old mill to the north tower'), { from: { text: 'old mill' }, to: { text: 'north tower' } })
  assert.deepEqual(extractEndpoints('take me to the diner avoiding highways'), { from: { here: true }, to: { text: 'diner' } })
  assert.deepEqual(extractEndpoints('take me there').to, { anaphor: true })
  assert.deepEqual(extractStops('visit the diner, the garage and then the tower'), ['diner', 'garage', 'tower'])
  const cmd = parseCommand('/route Old Mill -> North Tower --avoid highway,path --metric distance')
  assert.deepEqual(cmd.from, { text: 'old mill' })
  assert.deepEqual(cmd.flags, { avoid: 'highway,path', metric: 'distance' })
  assert.equal(parseCommand('not a command'), null)
})

test('intent classification on held-out phrasings', () => {
  const cases = [
    ['how would I drive over to the depot', 'route'], ['closest fuel', 'nearest'], ['gather all film reels in 5 minutes', 'plan'],
    ['what does the survey mission pay', 'info'], ['list every garage', 'list'], ['got any suggestions for me', 'recommend'],
    ['what can you do', 'help'], ['directions from the market to the clinic', 'route'], ['is there a hospital nearby', 'nearest'],
  ]
  let right = 0
  for (const [text, want] of cases) if (classifyIntent(text).intent === want) right++
  assert.ok(right >= cases.length - 1, `${right}/${cases.length} correct`)
  assert.equal(classifyIntent('zzzz qqqq').intent, 'unknown')
})

test('knowledge search: exact, misspelled, topical; brute-force agreement on nearest', () => {
  const exact = kb.search(A.name)[0]
  assert.equal(exact.entry.id, A.id)
  const typo = kb.search(A.name.slice(0, -2) + 'xx'.slice(0, 1))[0]
  assert.equal(typo.entry.id, A.id)
  const topical = kb.search('hospital', { types: ['place'] })
  assert.ok(topical.length && topical.every((h) => h.entry.category === 'hospital'))
  const near = kb.nearest(pos, { types: ['collectible'], k: 5 })
  const brute = city.collectibles.map((c) => ({ id: c.id, d: Math.hypot(c.x - pos.x, c.y - pos.y) })).sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1)).slice(0, 5)
  assert.deepEqual(near.map((n) => n.entry.id), brute.map((b) => b.id))
  assert.throws(() => kb.add({ id: A.id, type: 'place', name: 'dup' }), /duplicate/)
})

test('route answers are the router\'s numbers, not invented ones', () => {
  const as = fresh()
  const r = as.ask(`fastest route from ${A.name} to ${B.name}`, { position: pos })
  assert.equal(r.intent, 'route')
  assert.ok(r.result.found)
  const direct = routeBetweenPoints(graph, snapper, A, B, { metric: 'time', maxSnapDistance: 300 })
  assert.ok(close(r.result.time, direct.time) && close(r.result.distance, direct.distance))
  assert.match(r.reply, new RegExp(A.name))
  assert.ok(r.explanation.some((e) => e.startsWith('router:')))
})

test('context: "there", follow-up constraints, and missing position', () => {
  const as = fresh()
  as.ask(`tell me about ${C.name}`, { position: pos })
  const there = as.ask('take me there', { position: pos })
  assert.equal(there.entities.to.id, C.id)
  const follow = as.ask('avoid highways instead', { position: pos })
  assert.equal(follow.action, 'route')
  assert.ok(follow.explanation.some((e) => e.includes('re-running the previous route')))
  if (follow.result.found) for (const e of follow.result.edges) assert.notEqual(graph.roadClass[e], 3)
  const noPos = fresh().ask(`take me to ${A.name}`, {})
  assert.equal(noPos.action, 'clarify')
  assert.match(noPos.reply, /position/)
})

test('unknown places produce a clarification, never a route', () => {
  const r = fresh().ask('route to the lunar spaceport', { position: pos })
  assert.equal(r.action, 'clarify')
  assert.equal(r.result, undefined)
})

test('nearest ranks by road distance among candidates', () => {
  const r = fresh().ask('nearest hospital', { position: pos })
  assert.equal(r.action, 'nearest')
  assert.equal(r.entity.category, 'hospital')
  for (let i = 1; i < r.ranked.length; i++) assert.ok(r.ranked[i - 1].time <= r.ranked[i].time)
})

test('plans: budgeted collectible run and ordered named stops', () => {
  const as = fresh()
  const run = as.ask('collect relics within 10 minutes', { position: pos })
  assert.equal(run.action, 'plan')
  if (run.result.feasible) {
    assert.ok(run.result.totals.time <= 600)
    for (const id of run.result.order) assert.equal(kb.get(id).kind, 'relic')
  }
  const ordered = as.ask(`visit ${A.name}, ${B.name} and then ${C.name}`, { position: pos })
  assert.deepEqual(ordered.result.order, [A.id, B.id, C.id])
  const free = as.ask(`visit ${A.name}, ${B.name} and ${C.name}`, { position: pos })
  assert.equal(free.result.order.length, 3)
  assert.ok(free.result.totals.time <= ordered.result.totals.time + 1e-9, 'free order is never worse')
  // Found items are excluded.
  const found = city.collectibles.filter((c) => c.kind === 'relic').map((c) => c.id)
  assert.match(as.ask('collect relics within 10 minutes', { position: pos, found }).reply, /no uncollected/i)
})

test('app-data knowledge base (map markers + missions)', () => {
  const k = knowledgeFromAppData({
    markers: [{ id: 'm1', name: 'Sunset Pier', category: 'landmark', x: 10, y: 20 }, { id: 'm2', name: 'Harbor Clinic', category: 'hospital', x: 50, y: 60 }],
    missions: [{ id: 'q1', title: 'Night Run', description: 'Deliver the parcel before dawn' }],
  })
  assert.equal(k.size, 3)
  assert.equal(k.search('sunset peir')[0].entry.id, 'm1')
  assert.equal(k.search('parcel delivery')[0].entry.id, 'q1')
  const as = new Assistant({ kb: k })
  assert.match(as.ask('route to sunset pier', { position: { x: 0, y: 0 } }).reply, /not available/)
  assert.match(as.ask('tell me about harbor clinic').reply, /Harbor Clinic is a hospital/)
})

test('list and plan match mixed-case categories (app layers use "Stunt Jump")', () => {
  const k = knowledgeFromAppData({
    markers: [
      { id: 'j1', name: 'Stunt Jump #1', category: 'Stunt Jump', x: 0, y: 0 },
      { id: 'j2', name: 'Stunt Jump #2', category: 'Stunt Jump', x: 5, y: 5 },
      { id: 'c1', name: 'Playing Card #1', category: 'Collectible', x: 9, y: 9 },
    ],
  })
  const r = new Assistant({ kb: k }).ask('list all stunt jumps')
  assert.deepEqual(r.items.sort(), ['j1', 'j2'])
  assert.match(r.reply, /2 matches/)
})

test('knowledge base validates entries', () => {
  const k = new KnowledgeBase()
  assert.throws(() => k.add({ id: 'x' }), /needs id, type and name/)
})
