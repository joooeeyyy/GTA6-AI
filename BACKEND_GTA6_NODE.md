# gta6 node — MatrendBackEnd contract

The gta6 map talks to the **MatrendBackEnd** (Railway: `backendmatrend-production.up.railway.app`)
exactly like the MatrendAiMain web-app: relative `/api/...` paths, proxied in
dev (`vite.config.js`) and via reverse-proxy rewrites in production. Auth is the
**same Firebase project** (`matrend-c45ab`), so gta6 users are Matrend users.
`userId` = the email prefix (e.g. `jetim186@gmail.com` → `jetim186`).

All gta6 data lives under **one dedicated Firestore node**, the `gta6` collection:

```
gta6 (collection)
  ├─ map (doc) ................ shared map data, server-managed
  │     { mapImage, mapWidth, mapHeight, layers: [ { id, label, color, items:[{id,name,x,y,note}] } ] }
  └─ progress (subcollection)
        └─ {userId} (doc) ..... { found: { "<itemId>": true, ... }, updatedAt }
```

## Endpoints the frontend calls

(defined in `src/config/api.js`)

| Method | Path | Returns / body |
|---|---|---|
| `GET` | `/api/v1/gta6/map` | `{ mapImage, mapWidth, mapHeight, layers }` — same shape as `src/data/layers.json` |
| `GET` | `/api/v1/gta6/progress/{userId}` | `{ found: { [itemId]: true }, updatedAt }` (use `404` or `{found:{}}` when none) |
| `PUT` | `/api/v1/gta6/progress/{userId}` | body `{ found: { [itemId]: true } }` → `{ ok: true }` |

## Graceful degradation

Until these endpoints exist, the app still works:
- **map** → falls back to the bundled `src/data/layers.json`.
- **progress** → falls back to `localStorage` (and stays cached there even when synced).

So the backend can be implemented incrementally; the frontend lights up automatically once each route responds.
