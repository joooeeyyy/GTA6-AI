// Intent classification: a multinomial Naive Bayes model trained at load time
// on the small labelled corpus below, combined with high-precision rules.
// Fully local and deterministic; the corpus is part of the source, so the
// model is inspectable and reproducible. This is a classical classifier, not
// a language model — it maps an utterance to one of a fixed set of intents.

import { terms } from './text.js'

export const INTENTS = ['route', 'nearest', 'plan', 'info', 'list', 'recommend', 'help']

const CORPUS = {
  route: [
    'route from the diner to the garage', 'how do i get to the hospital', 'directions to the police station',
    'take me to the tower', 'navigate to the warehouse', 'drive from the market to the depot',
    'fastest way to the clinic', 'shortest path from the station to the lookout', 'get me to the safehouse avoiding highways',
    'how far is the observatory from here', 'go to the bakery', 'path between the grill and the motors',
    'take me there', 'how long to drive to the freight yard', 'way to the old mill',
  ],
  nearest: [
    'nearest garage', 'closest hospital', 'where is the nearest fuel station', 'find a restaurant near me',
    'closest collectible', 'nearest police station to me', 'any gas station nearby', 'what is the closest shop',
    'nearest safehouse please', 'find the closest viewpoint',
  ],
  plan: [
    'plan a route to collect relics', 'collect as many collectibles as possible in 10 minutes',
    'best tour of all the film reels', 'visit the diner the garage and the hospital', 'optimize my collectible run',
    'plan a trip through the market then the tower', 'which collectibles can i get in 5 minutes',
    'gather the highest reward items within 2 km', 'make a multi stop route', 'collect everything nearby',
    'route through the clinic and the depot and back', 'plan the most valuable run',
  ],
  info: [
    'tell me about the deliver mission', 'what is the survey mission', 'describe the tower', 'info on the market',
    'what does the escort mission pay', 'who gives the pickup mission', 'details about mission 3',
    'what is at the old mill', 'explain the collect mission', 'where is the observatory',
  ],
  list: [
    'list all missions', 'show me every hospital', 'what collectibles are there', 'list relics',
    'show missions in the downtown district', 'which places are in the district', 'all garages',
    'how many film reels are there', 'list the categories', 'show all places',
  ],
  recommend: [
    'what should i do next', 'recommend something', 'any suggestions', 'what is a good mission for me',
    'which collectible should i get next', 'suggest a mission nearby', 'what is worth doing', 'i am bored what now',
  ],
  help: ['help', 'what can you do', 'how do i use this', 'commands', 'how does this work', 'hello', 'hi'],
}

class NaiveBayes {
  constructor(corpus) {
    this.vocab = new Set()
    this.counts = {}
    this.totals = {}
    this.priors = {}
    let docs = 0
    for (const [label, examples] of Object.entries(corpus)) {
      this.counts[label] = new Map()
      this.totals[label] = 0
      this.priors[label] = examples.length
      docs += examples.length
      for (const ex of examples) for (const t of terms(ex)) {
        this.vocab.add(t)
        this.counts[label].set(t, (this.counts[label].get(t) ?? 0) + 1)
        this.totals[label]++
      }
    }
    for (const l in this.priors) this.priors[l] = Math.log(this.priors[l] / docs)
  }

  /** Posterior probabilities (Laplace smoothing; unknown words ignored). */
  predict(text) {
    const ts = terms(text).filter((t) => this.vocab.has(t))
    const V = this.vocab.size
    const logp = {}
    for (const l in this.counts) {
      let s = this.priors[l]
      for (const t of ts) s += Math.log(((this.counts[l].get(t) ?? 0) + 1) / (this.totals[l] + V))
      logp[l] = s
    }
    const max = Math.max(...Object.values(logp))
    let z = 0
    for (const l in logp) z += Math.exp(logp[l] - max)
    const probs = {}
    for (const l in logp) probs[l] = Math.exp(logp[l] - max) / z
    return { probs, known: ts.length }
  }
}

const model = new NaiveBayes(CORPUS)

// Rules fire on unambiguous phrasing and override the statistical model.
const RULES = [
  [/^\s*(help|\?|commands?)\s*$/i, 'help'],
  [/\b(nearest|closest)\b|\bnear(by| me)\b/i, 'nearest'],
  [/\b(collect|gather|tour|plan|optimi[sz]e|visit)\b.*\b(and|then|all|every|as many|run|collectibles?|relics?|reels?|fragments?)\b/i, 'plan'],
  [/\bfrom\b.+\bto\b|\b(route|directions?|navigate|take me|drive|get me|how (do i|to) get)\b/i, 'route'],
  [/^\s*(list|show( me)? (all|every)|how many)\b/i, 'list'],
  [/\b(recommend|suggest|what should i|what now|worth doing)\b/i, 'recommend'],
  [/\b(tell me about|describe|details|info( on| about)?|what is|what's|who gives)\b/i, 'info'],
]

/** Returns { intent, confidence, source: 'rule'|'model', probs }. */
export function classifyIntent(text) {
  const { probs, known } = model.predict(text)
  for (const [re, intent] of RULES) {
    if (re.test(text)) return { intent, confidence: Math.max(0.9, probs[intent]), source: 'rule', probs }
  }
  let best = 'help', bp = 0
  for (const [l, p] of Object.entries(probs)) if (p > bp) { bp = p; best = l }
  if (!known) return { intent: 'unknown', confidence: 0, source: 'model', probs }
  return { intent: best, confidence: bp, source: 'model', probs }
}

export const TRAINING_CORPUS = CORPUS
