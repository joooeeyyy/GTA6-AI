# Features

Everything built on top of the base map (the original Leaflet + `localStorage`
tracker). This document is the map of what was added, where it lives, and how it
runs. Companion docs: [`BACKEND_GTA6_NODE.md`](./BACKEND_GTA6_NODE.md) (backend
contract) and [`AI_TRAINING.md`](./AI_TRAINING.md) (assistant tuning).

---


## 1. Firebase + MatrendBackEnd integration

The app shares the **same Firebase project as MatrendAiMain** (`matrend-c45ab`)
and talks to the **MatrendBackEnd** on Railway exactly like the MatrendAiMain
web-app — relative `/api/...` paths, proxied in dev and rewritten in prod.

| File | Purpose |
|---|---|
| `src/firebase.js` | Firebase init (auth, Firestore, storage, analytics + `track()`), internal-traffic exclusion, and the `GTA6_NODE` constant. Ported from MatrendAiMain. |
| `src/contexts/AuthContext.jsx` | Email/password auth; `userId` = email prefix (app convention). |
| `src/config/api.js` | MatrendBackEnd endpoint map (`/api/v1/gta6/*`) + local AI function paths. |
| `src/api/gta6.js` | Client for the gta6 node: map load/save, missions load/save, per-user progress, all with bundled/`localStorage` fallback. |
| `vite.config.js` | Dev proxy: `/api` → `backendmatrend-production.up.railway.app`. |
| `vercel.json` | Prod rewrite: `/api/v1/*` → the Railway backend (local AI functions are served by Vercel). |

**The gta6 node** — all gta6 data lives under one Firestore collection so it
never mixes with the main app:

```
gta6 (collection)
  ├─ map (doc) ............ shared map data { mapImage, mapWidth, mapHeight, layers }
  ├─ missions (doc) ....... mission knowledge base { missions: [...] }
  └─ progress (doc)
       └─ users (subcollection)
             └─ {userId} (doc)  { found: { itemId: true }, updatedAt }
```

---

## 2. Accounts + cloud-synced progress

- **Sign in / register** with the shared Matrend account (`src/components/AuthBar.jsx`,
  shown in the control panel).
- On sign-in, this device's progress is **merged** with the cloud copy (union — nothing
  lost), then changes **debounce-sync** to `gta6/progress/users/{userId}`.
- Signed-out users still work fully on `localStorage`; signing in upgrades to cross-device sync.

Files: `src/App.jsx` (merge + sync effects), `src/components/AuthBar.jsx`, `src/api/gta6.js`.

---

## 3. Admin dashboard — `/admin`

Owner-only editor for the gta6 node (`src/pages/AdminDashboard.jsx`, gated by
`src/config/admin.js`). Routing is a dependency-free pathname check in `src/main.jsx`.

- **Map areas / layers**: add preset category layers (Weapons, Cars, Missions,
  Collectibles, Businesses) or custom ones; rename, recolor, delete.
- **Markers**: edit name/note/coordinates; click **📍** then the map to place a pin
  (coordinates are read straight off the Leaflet image).
- **Save map** → `PUT /api/v1/gta6/map`.
- **Mission knowledge base** editor (JSON) → `PUT /api/v1/gta6/missions`.

---

## 4. AI location generation (admin)

`api/generate-locations.js` — a Vercel serverless function using
`claude-opus-4-8` with **structured outputs** (JSON-schema-constrained) and
adaptive thinking.

In the dashboard: pick a category, type a prompt ("5 weapon stashes around the
downtown marina"), and it returns named, lore-flavored markers with notes and
in-bounds coordinates (clamped server-side). They drop into the selected layer
for review/repositioning before you save.

---

## 5. AI map guide — directions, routes, mission help

The chat assistant (`src/components/AssistantChat.jsx`) is backed by
`api/chat.js` (`claude-opus-4-8`, adaptive thinking, **structured output**).
It returns a prose `answer` plus a `map` directive the frontend draws.

- **Route lines**: the assistant returns an ordered `route` of item IDs; the map
  draws a dashed polyline through them with numbered waypoint badges.
- **"You are here"**: the player drops a current-location pin ("📍 Set my location"
  in the panel/chat). It persists in `localStorage`, is sent to the assistant so it
  orders the route nearest-first, and the route line **starts from the pin**.
- **Auto focus + zoom**: on a new directive the map animates (`flyToBounds`/`flyTo`)
  to frame the route/location and reveals the involved layers — while staying fully
  interactive for manual zoom/pan.
- **Mission help**: grounded in the editable mission knowledge base — gives a
  step-by-step plan (objective → tips → common mistake). See `AI_TRAINING.md`.

> "Training" the assistant = prompt + knowledge base (`src/data/missions.json` and
> the gta6 node), not fine-tuning. Edit missions to improve advice.

---

## 6. Backend endpoints (MatrendBackEnd)

Implemented in `GTA6Controller.java` (in the BackEndMatrend2 repo), matching the
app's Firestore/Spring conventions.

| Method | Path | Returns |
|---|---|---|
| GET | `/api/v1/gta6/map` | shared map data (404 → frontend uses bundled) |
| PUT | `/api/v1/gta6/map` | `{ ok: true }` |
| GET | `/api/v1/gta6/missions` | mission KB (404 → bundled) |
| PUT | `/api/v1/gta6/missions` | `{ ok: true }` |
| GET | `/api/v1/gta6/progress/{userId}` | `{ found, updatedAt }` (404 → `{}`) |
| PUT | `/api/v1/gta6/progress/{userId}` | `{ ok: true }` |

Writes are open by default (like the app's other admin endpoints); set
`GTA6_ADMIN_TOKEN` to require an `X-Gta6-Admin-Token` header. See
`BACKEND_GTA6_NODE.md`.

---

## Running locally

```bash
npm install
npm run dev      # map UI only (Vite) — http://localhost:3000
vercel dev       # also runs /api/chat + /api/generate-locations (needs ANTHROPIC_API_KEY)
```

- `npm run dev` serves the map and `/admin`, but the AI functions (`/api/chat`,
  `/api/generate-locations`) need the Vercel runtime — use `vercel dev` for those.
- The backend gta6 endpoints are reached via the dev proxy → Railway. Until the
  backend is **deployed** with `GTA6Controller`, the app falls back to bundled data.

## Environment variables

| Var | Where | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | Vercel (server) | AI chat + location generation. **Never** `VITE_`-prefixed. |
| `VITE_FIREBASE_MEASUREMENT_ID` | frontend (optional) | GA4 measurement ID override. |
| `VITE_BACKEND_URL` | frontend (optional) | Backend origin for clip **uploads**, so large multipart bodies skip the proxy hop and its size limit. Everything else stays relative. |
| `GTA6_ADMIN_TOKEN` | backend (optional) | Gate gta6 PUT writes and clip/comment deletes. |

## Status / TODO

- [x] Frontend: Firebase, cloud sync, admin dashboard, AI generation, AI guide with routes.
- [x] Backend: `GTA6Controller` implemented and compiles.
- [ ] **Deploy the backend** so the live Railway URL serves `/api/v1/gta6/*`.
- [ ] (Optional) Seed `gta6/map` + `gta6/missions` from the bundled JSON.
- [ ] Harden admin writes (verified Firebase ID tokens) before launch.
