import Anthropic from '@anthropic-ai/sdk'

// Admin-only AI helper: turn a natural-language prompt ("5 weapon stashes around
// the marina") into structured map items the admin can review, fine-tune by
// clicking the map, and save to the gta6 node. Reads ANTHROPIC_API_KEY from the
// environment (never expose it to the browser — do NOT prefix with VITE_).
const client = new Anthropic()
const MODEL = 'claude-opus-4-8'

// Structured-output schema. Note: structured outputs don't support numeric
// min/max — we instruct bounds in the prompt and clamp server-side.
const SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Short, original item name (no Rockstar trademarks).' },
          note: { type: 'string', description: 'One-line hint about where it is or how to get it.' },
          x: { type: 'integer', description: 'Pixel X on the map image (0..mapWidth).' },
          y: { type: 'integer', description: 'Pixel Y on the map image (0..mapHeight).' },
        },
        required: ['name', 'note', 'x', 'y'],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
}

const CATEGORY_GUIDE = {
  weapons: 'weapon spawns / stashes (e.g. a pistol behind a bar, an SMG in a stash house)',
  cars: 'notable vehicles or vehicle spawns (e.g. a sports car in a marina lot)',
  missions: 'mission start points or objective markers',
  collectibles: 'collectible pickups (e.g. cards, figurines, hidden packages)',
  businesses: 'ownable businesses or income properties',
}

function buildSystemPrompt({ category, mapWidth, mapHeight }) {
  const guide = CATEGORY_GUIDE[category] || 'points of interest'
  return [
    'You generate placeholder map markers for an UNOFFICIAL, fan-made GTA 6 interactive map (pre-launch).',
    `You are adding "${category}" markers: ${guide}.`,
    '',
    'RULES:',
    '- Invent original, lore-flavored names and notes. Do NOT use real Rockstar trademarks or real datamined/leaked locations.',
    `- The map image is ${mapWidth}px wide by ${mapHeight}px tall. Every x must be 0..${mapWidth} and every y must be 0..${mapHeight}.`,
    '- (0,0) is the TOP-LEFT of the image. If the user names an area (e.g. "north", "downtown", "the marina"), place the markers in a plausible cluster for that area within the bounds. Otherwise spread them out.',
    '- Keep notes to one short sentence. These are placeholders the editor will refine.',
    '- Return ONLY the requested number of items if the user gives a count; otherwise return 3–6.',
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
    const category = String(body?.category || 'collectibles').slice(0, 40)
    const prompt = String(body?.prompt || '').trim().slice(0, 2000)
    const mapWidth = Number.isFinite(body?.mapWidth) ? Math.round(body.mapWidth) : 6000
    const mapHeight = Number.isFinite(body?.mapHeight) ? Math.round(body.mapHeight) : 6000

    if (!prompt) {
      return res.status(400).json({ error: 'A prompt describing what to generate is required.' })
    }

    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 2048,
      thinking: { type: 'adaptive' },
      output_config: {
        effort: 'medium',
        format: { type: 'json_schema', schema: SCHEMA },
      },
      system: buildSystemPrompt({ category, mapWidth, mapHeight }),
      messages: [{ role: 'user', content: prompt }],
    })

    const text = response.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim()

    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      return res.status(502).json({ error: 'AI returned malformed data — try again.' })
    }

    // Clamp coordinates to the map bounds and drop anything malformed.
    const clamp = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)))
    const items = (Array.isArray(parsed?.items) ? parsed.items : [])
      .filter((i) => i && typeof i.name === 'string')
      .slice(0, 25)
      .map((i) => ({
        name: i.name.slice(0, 120),
        note: typeof i.note === 'string' ? i.note.slice(0, 240) : '',
        x: clamp(i.x, mapWidth),
        y: clamp(i.y, mapHeight),
      }))

    return res.status(200).json({ items })
  } catch (err) {
    if (err instanceof Anthropic.APIError) {
      return res.status(err.status || 500).json({ error: `AI error: ${err.message}` })
    }
    return res.status(500).json({ error: 'Unexpected server error.' })
  }
}
