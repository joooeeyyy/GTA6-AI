# AI routing — directions & how to update it from `/admin`

How the map guide draws **route lines** when a player asks for directions
(including "how do I do this mission"), and how you, the admin, change what it
can route to. Companion docs: [`AI_TRAINING.md`](./AI_TRAINING.md) (assistant
tuning), [`FEATURES.md`](./FEATURES.md), [`BACKEND_GTA6_NODE.md`](./BACKEND_GTA6_NODE.md).

---

## How a route gets drawn

The assistant does **not** draw lines from mission prose. It returns a
structured **map directive** alongside its text answer, and the frontend draws
it. Flow:

```
Player: "how do I beat the Marina Job?" (+ optional "You are here" pin)
        │
        ▼
src/components/AssistantChat.jsx  → POST /api/chat  { messages, currentLocation }
        │
        ▼
api/chat.js  (claude-opus-4-8, structured output) returns:
   {
     "answer": "1. Approach by water at night …",
     "map": {
       "route":     ["biz-001", "jmp-002"],   // ORDERED map-marker ids
       "focus":     "",                         // one id to center/zoom on
       "highlight": []                          // ids to emphasize
     }
   }
        │
        ▼
src/App.jsx  resolves ids → marker coords and draws:
   • a dashed line: [You-are-here] → stop 1 → stop 2 …
   • numbered waypoint badges
   • highlight / focus rings
   • flyToBounds/flyTo to frame it (map stays interactive for manual zoom)
```

Key rules (enforced in `api/chat.js`):

- **`route` is an ordered list of marker IDs** that already exist in the map
  data. The line connects them in order.
- The line **starts from the player's current location** when they've set one
  ("📍 Set my location"). That location is sent to the AI so it orders the
  route nearest-first.
- The AI may use **only IDs that exist** in the location data — if a place isn't
  a marker, it draws nothing and says so. It never invents coordinates.

So routing has two ingredients, and they come from two different places:

| Ingredient | Comes from | Trains the… |
|---|---|---|
| **Where the line goes** (geometry) | **Map markers** (layers/items with `x`/`y`) | route itself |
| **What to say** (objective, steps, mistakes) | **Mission knowledge base** (`missions.json` / gta6 node) | advice text |

A mission can only be **routed** if its key spots exist as **markers**.

---

## Updating it from the admin dashboard (`/admin`)

### A. Make a mission routable — add its locations as markers

1. Open `/admin`.
2. In **Layers**, click **+ Missions** (or any layer) to hold mission markers.
3. Add the mission's key spots as markers — two ways:
   - **Manually:** **+ Add marker**, name it (e.g. "Marina office — entry"),
     then click **📍** and click the map to place it.
   - **With AI:** in the **✨ Generate markers with AI** box pick `missions`,
     prompt e.g. *"the 3 key stops for the Marina Job: dock approach, office
     safe, getaway boat"*, generate, then reposition with **📍**.
4. **Save map to gta6 node.**

Those markers now have IDs the assistant can string into a `route`.

### B. Improve the spoken directions — edit the mission KB

1. In **Mission knowledge base (AI training)**, edit the JSON (objective, tips,
   `commonMistakes`). Reference the markers in your tips so advice and map agree
   (e.g. *"enter from the dock approach marker on the Missions layer"*).
2. **Save missions to gta6 node.**

See `AI_TRAINING.md` for what makes a good KB entry.

---

## ⚠️ The wiring gap you must know about

The admin dashboard saves to the **gta6 node** (Firestore). But the assistant
function reads the **bundled** files baked in at build time:

```js
// api/chat.js
import layers   from '../src/data/layers.json'   with { type: 'json' }
import missions from '../src/data/missions.json'  with { type: 'json' }
```

**Consequence:** edits made in `/admin` update the **map you see**, but they do
**not** reach the **AI** until one of these happens:

- **Option 1 (recommended): wire `api/chat.js` to the live gta6 node** — fetch
  the current map + missions per request (cached briefly), bundled files as
  fallback. Then admin edits train the assistant immediately, no redeploy.
  *Requires the backend gta6 endpoints to be deployed to serve live data.*
- **Option 2 (manual): keep the bundled JSON in sync** — mirror your admin
  changes into `src/data/layers.json` / `src/data/missions.json`, then rebuild
  and redeploy. The AI only sees what shipped in the build.

Until Option 1 is done, treat admin edits as training the **map**, and the
bundled JSON as training the **AI**.

---

## Quick recipe: a fully routable mission

1. `/admin` → add a **Missions** layer.
2. Add the mission's spots as markers (manual or ✨ AI), place them, **Save map**.
3. Add/extend the mission entry in the **Mission KB**, referencing those spots, **Save missions**.
4. Make the AI see them — Option 1 (live node) or Option 2 (sync bundled JSON + redeploy).
5. In the app: **📍 Set my location**, then ask *"how do I do <mission>?"* — the
   guide replies with steps **and** draws the route from your location through
   the mission markers.

---

## Files

| File | Role |
|---|---|
| `api/chat.js` | Returns `{ answer, map }`; defines the route/focus/highlight schema and the rules above. |
| `src/components/AssistantChat.jsx` | Sends `currentLocation`, applies the `map` directive. |
| `src/App.jsx` | Resolves IDs → coords; draws the route line, waypoints, rings; flies to fit. |
| `src/pages/AdminDashboard.jsx` | Add/place markers, AI-generate, edit the mission KB, save to the node. |
| `src/data/layers.json`, `src/data/missions.json` | Bundled fallback **and** what the AI currently reads (see the gap above). |
