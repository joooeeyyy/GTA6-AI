# Training the AI map assistant

The assistant in the bottom-right of the map answers two things: **where** to find
something, and **how** to beat a mission a player is stuck on. This doc explains how
to make it give the best advice.

## You don't fine-tune — you steer

For a hosted model like Claude there is no model training step here. "Training" the
assistant means two levers, both of which you control without touching model weights:

1. **The system prompt** — the instructions in `api/chat.js` that tell the assistant
   *how* to behave (be specific, lead with the objective, avoid spoilers, etc.).
2. **The knowledge base** — the data injected into that prompt as authoritative
   context:
   - **Locations** → `src/data/layers.json` (and, at runtime, the gta6 node).
   - **Missions** → `src/data/missions.json` (and the gta6 node).

The assistant answers *from this context*. So improving its mission advice = adding
and refining mission entries, not retraining anything. This is retrieval-style
grounding: better data in → better, less hallucinated advice out.

## How a request flows

```
Player asks "how do I beat the Marina Job?"
        │
        ▼
src/components/AssistantChat.jsx  →  POST /api/chat
        │
        ▼
api/chat.js  builds the system prompt = instructions
             + LOCATION DATA (layers.json)
             + MISSION KNOWLEDGE BASE (missions.json)
        │
        ▼
Claude (claude-opus-4-8, adaptive thinking) answers grounded in that KB
```

## To improve mission advice

Edit the **Mission knowledge base** — either:

- **In the admin dashboard** (`/admin` → "Mission knowledge base") — edits save to the
  gta6 node so they go live without a redeploy, or
- **In `src/data/missions.json`** — the bundled fallback used when the backend is
  unreachable (and the seed the backend is populated from).

Each mission entry:

```json
{
  "id": "msn-marina-heist",
  "name": "The Marina Job",
  "type": "heist",
  "difficulty": "medium",
  "objective": "What the player must accomplish.",
  "tips": ["The 2–4 most useful, specific pieces of advice."],
  "rewards": "What they get.",
  "commonMistakes": "The mistake that gets players stuck — the assistant warns about it."
}
```

**What makes advice good** (the prompt is tuned for this, but the data has to back it up):

- Be **specific and concrete** — "approach by water at night, the dock guard patrols
  the land side" beats "be stealthy."
- Put the single most common failure in `commonMistakes` — the assistant leads players
  away from it.
- Reference map layers in tips when a tip points to a place ("toggle the Stunt Jumps
  layer") so the assistant can connect advice to the map.
- Keep tips short — the assistant renders them as a numbered list.

## To change the assistant's behavior

Edit `buildSystemPrompt()` in `api/chat.js`. It already instructs the assistant to:
lead with the objective, give a step-by-step plan, surface the common mistake, stay
encouraging, and avoid heavy story spoilers unless asked. Adjust the wording there to
re-tune tone, length, or spoiler policy.

> Note: `api/chat.js` runs as a Vercel serverless function and needs `ANTHROPIC_API_KEY`
> in the environment (never `VITE_`-prefixed — that would leak it to the browser).
> Locally, run it with `vercel dev` (plain `vite dev` doesn't execute the function).
