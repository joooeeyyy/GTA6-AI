import Anthropic from '@anthropic-ai/sdk'
import bundledLayers from '../src/data/layers.json' with { type: 'json' }
import bundledMissions from '../src/data/missions.json' with { type: 'json' }

// Reads ANTHROPIC_API_KEY from the environment (set it in Vercel / .env — never
// expose it to the browser, i.e. do NOT prefix it with VITE_).
const client = new Anthropic()

// Documented default. This is a premium model; for a high-traffic game chatbot
// you may prefer 'claude-haiku-4-5' (cheapest) or 'claude-sonnet-4-6'. That's
// your call — swap the string here.
const MODEL = 'claude-opus-4-8'

// Live gta6 node (same backend the frontend + /admin talk to). Fetching the
// current map + missions per request means edits made in /admin train the
// assistant immediately — no redeploy. The bundled JSON is a per-source
// fallback so a partial backend outage still serves the rest live.
const BACKEND_BASE = process.env.GTA6_BACKEND_URL || 'https://backendmatrend-production.up.railway.app'
const LIVE_TTL_MS = 60_000 // brief cache to bound latency/cost across warm invocations

let liveCache = { at: 0, mapDoc: null, missionsDoc: null }

async function fetchJson(path) {
  const res = await fetch(`${BACKEND_BASE}${path}`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

// Resolve the location data + mission KB the assistant reasons over, preferring
// live gta6-node data and falling back to the bundled JSON per source.
async function loadContext() {
  const now = Date.now()
  if (liveCache.mapDoc && now - liveCache.at < LIVE_TTL_MS) {
    return { layers: liveCache.mapDoc, missions: liveCache.missionsDoc }
  }

  let mapDoc = null
  let missionsDoc = null
  try {
    const map = await fetchJson('/api/v1/gta6/map')
    if (map && Array.isArray(map.layers)) mapDoc = map
  } catch (err) {
    console.warn('[chat] live map fetch failed, using bundled:', err.message)
  }
  try {
    const m = await fetchJson('/api/v1/gta6/missions')
    if (m && Array.isArray(m.missions)) missionsDoc = m
  } catch (err) {
    console.warn('[chat] live missions fetch failed, using bundled:', err.message)
  }

  const resolved = {
    layers: mapDoc || bundledLayers,
    missions: missionsDoc || bundledMissions,
  }
  liveCache = { at: now, mapDoc: resolved.layers, missionsDoc: resolved.missions }
  return resolved
}

// Structured output: prose answer + map directives the frontend draws.
// `route` is an ordered list of item ids forming a path; `focus` is one id to
// center/zoom on; `highlight` emphasizes ids. Empty values mean "no map action".
const SCHEMA = {
  type: 'object',
  properties: {
    answer: { type: 'string', description: 'The conversational reply shown in the chat.' },
    map: {
      type: 'object',
      properties: {
        route: {
          type: 'array',
          items: { type: 'string' },
          description: 'Ordered item ids the player should travel through. Drawn as a route line that starts from the player\'s current location when set.',
        },
        focus: { type: 'string', description: 'A single item id to center and zoom the map on. Empty string for none.' },
        highlight: {
          type: 'array',
          items: { type: 'string' },
          description: 'Item ids to visually emphasize (no ordering implied).',
        },
      },
      required: ['route', 'focus', 'highlight'],
      additionalProperties: false,
    },
  },
  required: ['answer', 'map'],
  additionalProperties: false,
}

function buildSystemPrompt({ currentLocation, layers, missions } = {}) {
  const hasLoc = currentLocation && Number.isFinite(currentLocation.x) && Number.isFinite(currentLocation.y)
  return [
    'You are the in-game guide assistant for an UNOFFICIAL, fan-made GTA 6 interactive map.',
    'Players ask two kinds of things: (1) WHERE to find a location/collectible/car/weapon, and (2) HOW to accomplish a mission they are stuck on.',
    '',
    '## Location questions',
    'Answer from the LOCATION DATA below. Each item has a layer, a name, a note, and x/y map coordinates.',
    '- When the answer IS in the data: name the item, its layer, and the note, and tell the player to open that layer on the map to see the exact pin.',
    "- When the answer is NOT in the data: say you don't have that location in the map yet (pre-launch fan project with placeholder data). You may give general GTA-style guidance, but make clear it is NOT from the map data and may be wrong.",
    "- Never invent exact coordinates or street names that aren't in the data.",
    '',
    '## Mission help (your job is to give the BEST possible advice to players who are stuck)',
    'Use the MISSION KNOWLEDGE BASE below as your authoritative source. Each mission has an objective, tips, rewards, and common mistakes.',
    '- When the mission IS in the knowledge base: give a clear, step-by-step plan. Lead with the objective, then the 2–4 most useful tips, then call out the common mistake so they avoid it. Reference relevant map layers when a tip points to a place ("toggle the Stunt Jumps layer to see them").',
    '- When the mission is NOT in the knowledge base: say it is not in the guide yet, then give general, well-known mission strategy (approach quietly, save ammo, scout escape routes) — and make clear it is general advice, not from the guide.',
    '- Be encouraging and specific. The player is stuck and wants to win — give them a concrete plan, not vague hints.',
    '- Avoid heavy story spoilers unless the player explicitly asks for them.',
    '',
    'Keep answers short, friendly, and skimmable — use a tight numbered list for mission steps.',
    '',
    '## Drawing on the map (the `map` field of your response)',
    'You can make the map draw a route and highlight places. Put the prose in `answer` and the directives in `map`.',
    '- `map.route`: an ORDERED list of item ids from LOCATION DATA. The app draws a line connecting them in order. When directing a mission or giving directions to a place, set this so the player sees the path on the map.',
    hasLoc
      ? `- The player\'s current location on the map is x=${Math.round(currentLocation.x)}, y=${Math.round(currentLocation.y)}. The route LINE is drawn starting from there, so order the route by what to reach first (usually nearest first). Do NOT put the current location in the list — only target item ids.`
      : '- The player has NOT set a current location. Still provide the route item ids in sensible order; the line connects them. You may gently suggest they tap "Set my location" for directions from where they are.',
    '- `map.focus`: a single item id to center and zoom the map on (use when pointing at one place). Empty string if not needed.',
    '- `map.highlight`: item ids to emphasize without implying an order.',
    '- Use ONLY ids that appear in LOCATION DATA. If a place is not in the data, leave the map directives empty and say so in `answer`. Never invent ids.',
    '- If the question is not about places (e.g. general chat), return empty route, empty focus, empty highlight.',
    '',
    'LOCATION DATA (JSON):',
    JSON.stringify(layers),
    '',
    'MISSION KNOWLEDGE BASE (JSON):',
    JSON.stringify(missions),
  ].join('\n')
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    return res.status(500).json({ error: 'Server is missing ANTHROPIC_API_KEY.' })
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body
    const incoming = Array.isArray(body?.messages) ? body.messages : []
    const currentLocation =
      body?.currentLocation &&
      Number.isFinite(body.currentLocation.x) &&
      Number.isFinite(body.currentLocation.y)
        ? { x: body.currentLocation.x, y: body.currentLocation.y }
        : null

    // Sanitize + cap history to keep latency and cost bounded.
    const messages = incoming
      .filter(
        (m) =>
          m &&
          (m.role === 'user' || m.role === 'assistant') &&
          typeof m.content === 'string' &&
          m.content.trim().length > 0,
      )
      .slice(-12)
      .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }))

    // The chat UI seeds the thread with an assistant greeting, so the first
    // message the client sends is an assistant turn. Anthropic requires the
    // conversation to start with a user turn — drop any leading assistant
    // messages so a first "hey" works instead of erroring.
    while (messages.length && messages[0].role !== 'user') messages.shift()

    if (messages.length === 0 || messages[0].role !== 'user') {
      return res.status(400).json({ error: 'Conversation must start with a user message.' })
    }

    const { layers, missions } = await loadContext()

    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 1024,
      thinking: { type: 'adaptive' },
      output_config: {
        effort: 'low', // latency-sensitive lookup → low effort
        format: { type: 'json_schema', schema: SCHEMA },
      },
      system: buildSystemPrompt({ currentLocation, layers, missions }),
      messages,
    })

    const text = response.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim()

    let parsed = {}
    try {
      parsed = JSON.parse(text)
    } catch {
      // Structured output should always be valid JSON; fall back to raw text.
      return res.status(200).json({ answer: text || "Sorry, I couldn't find an answer for that.", map: null })
    }

    // Normalize the map directive (defensive — ids resolved on the client).
    const m = parsed.map || {}
    const map = {
      route: Array.isArray(m.route) ? m.route.filter((s) => typeof s === 'string') : [],
      focus: typeof m.focus === 'string' ? m.focus : '',
      highlight: Array.isArray(m.highlight) ? m.highlight.filter((s) => typeof s === 'string') : [],
    }

    return res.status(200).json({
      answer: parsed.answer || "Sorry, I couldn't find an answer for that.",
      map,
    })
  } catch (err) {
    if (err instanceof Anthropic.APIError) {
      return res.status(err.status || 500).json({ error: `AI error: ${err.message}` })
    }
    return res.status(500).json({ error: 'Unexpected server error.' })
  }
}
