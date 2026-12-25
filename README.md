# GTA 6 Interactive Map (Unofficial)

A fan-made, mobile-first interactive map and collectibles tracker, plus a
standalone spatial engine for routing, optimization and simulation. Everything
runs **offline** once dependencies are installed: no accounts service, no cloud
backend, no AI API, no API keys.

> Unofficial fan project. Not affiliated with or endorsed by Rockstar Games / Take-Two.

The repository has two parts:

| Part | What it is | Runs on |
|---|---|---|
| **Web app** (`src/`) | The interactive map, collectibles tracker, map guide, clips feed and admin editor | React + Vite + Tailwind, in the browser |
| **Engine** (`engine/`) | Road networks, pathfinding, spatial indexing, route optimization, simulation, persistence, a procedural city generator and a local assistant | Node.js standard library only — no third-party runtime packages |

The web app uses the engine directly for road routing and for the map guide.

## Quick start

Requires Node.js 22 or newer (developed on Node 24). The test scripts rely on
`node --test` glob patterns and the built-in `WebSocket`.

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # production build → dist/
npm run preview    # serve the production build
npm test           # engine test suite (node:test)
```

No `.env` file is needed. See [Configuration](#configuration) for the optional settings.

## Web app

### Pages

| Route | Page |
|---|---|
| `/map` | Interactive map: markers, layer toggles, search, collectibles progress, road routing, the map guide, chat room and pin media |
| `/`, `/this-week`, `/all-time` | Clips feed and rankings |
| `/play/:slug` | A single clip |
| `/how-it-works` | About page |
| `/admin` | Map and mission editor |

### How it runs offline

Every former cloud service has a local replacement:

| Previously | Now |
|---|---|
| Firebase Authentication | Local profiles stored in the browser (`src/offline/localAuth.js`) |
| Firestore, Firebase Storage, the Railway backend API | An in-browser backend answering the same `/api/...` routes (`src/offline/localBackend.js`) |
| Firebase Analytics | Local event counters |
| Anthropic-powered chat (`/api/chat`) | The engine's local assistant (`src/offline/assistant.js` → `engine/intelligence/`) |
| Vercel serverless functions (`api/`) | Removed |
| YouTube / Twitch / TikTok / Kick embeds and thumbnails | Local placeholder cards holding the link |
| Discord and featured-Twitch panels | Hidden |

Data lives in the browser that created it: JSON documents in `localStorage`
under the `gta6.local.` prefix, uploaded photos and videos in IndexedDB.
Clearing site data resets the app. Local profiles keep progress separate per
person on a shared device. They are **not** real security: anyone with access
to the browser can read them.

### Map data and routing

- **Markers** come from `src/data/layers.json`. Each layer has an `id`, `label`,
  `color` and `items`; each item has `x` / `y` in map pixels measured from the
  **top-left** of the map image:

  ```json
  {
    "id": "collectibles",
    "label": "Collectibles",
    "color": "#22d3ee",
    "items": [
      { "id": "col-001", "name": "Playing Card #1", "x": 1500, "y": 1700, "note": "Rooftop bar" }
    ]
  }
  ```

- **Missions** for the map guide come from `src/data/missions.json`.
- Edits made in `/admin` are saved locally and override the bundled files.
- **Road routing** uses `public/roads.json`, a bit-packed road mask built from
  the map by `npm run build:roads`. Routes are found with the engine's Jump
  Point Search. When no road connects two points, the app says so instead of
  drawing a straight line.

### Map guide

The guide in the bottom-right of `/map` uses no language model. It classifies
the request (route, nearest, multi-stop plan, info, list, recommendation), finds
places by fuzzy name search, computes the answer with the router and optimizer,
and builds its reply only from those computed results. Route, nearest and plan
requests start from your location, so set it on the map first. Examples:

- `route to playing card 2`
- `nearest stunt jump`
- `visit playing card 1, playing card 3 and then stunt jump 2`
- `list all stunt jumps`
- `/route Playing Card #1 -> Stunt Jump #2`

The map has no real-world scale, so distances are reported in map units and the
guide never quotes travel times.

### Configuration

All optional. Put overrides in `.env.local`, which git ignores.

| Variable | Default | Effect |
|---|---|---|
| `VITE_ADMIN_EMAILS` | *(empty)* | Comma-separated profile emails that get the moderator controls (deleting chat messages, clips and pin media). Empty means nobody. |
| `VITE_OFFLINE_MODE` | `true` | `false` re-enables third-party iframe embeds and outbound Discord/Twitch links. Remote thumbnails stay unavailable. |
| `VITE_DISCORD_INVITE` | built-in invite | Discord invite link, used only when offline mode is off. |
| `VITE_COMMUNITY_SIZE` | `10000` | Community size shown in the clips site copy. |

## Engine

`engine/` is plain ES modules with no dependencies beyond Node's standard
library, so it runs in Node, in the browser (bundled by Vite), and without the
web app.

| Module | Provides |
|---|---|
| `graph/` | Compressed sparse row road graph with distance and travel-time metrics, one-way roads and live closures; vector-to-network building with intersection detection and endpoint welding; validation; weak and strong connected components; binary serialization with CRC-32 checks; bit-packed and run-length encoded masks; SVG polygon parsing and rasterization |
| `pathfinding/` | A*, Dijkstra, bidirectional Dijkstra and bidirectional A*, D* Lite incremental replanning, Jump Point Search for uniform grids, custom indexed priority queues, movement constraints (avoided road classes, blocked roads and nodes, class weights, cost budgets), and a separately written reference Dijkstra used to check the others |
| `spatial/` | Dynamic quadtree (box, radius and k-nearest queries; insert, remove and move), a brute-force index for comparison, nearest-road snapping, and segment intersection by hash grid, quadtree or brute force |
| `optimization/` | Multi-stop planning with mandatory and optional stops, rewards, time windows, precedence, time and distance budgets and weighted objectives. Exact dynamic programming up to 12 stops; a documented heuristic above that, which reports `optimal: false` |
| `simulation/` | Deterministic event-driven simulator: agents, road closures, traffic, moving obstacles and destination changes, with incremental replanning, pause and resume, snapshots, replay and four scheduling policies |
| `persistence/` | Append-only event log with checksums, atomic writes, snapshots, crash recovery, schema migrations, integrity checks and a progress store |
| `generator/` | Seeded procedural cities: districts, a river with bridges, diagonal avenues, an elevated ring road, parks, terrain, points of interest, collectibles and missions, in five sizes and three complexity levels |
| `intelligence/` | The local assistant: tokenizer, fuzzy matching, BM25 search, a Naive Bayes intent classifier trained on a bundled example set, constraint extraction and grounded replies |

### Example

```js
import { generateCity, buildCityNetwork } from './engine/generator/index.js'
import { findPath, routeBetweenPoints } from './engine/pathfinding/index.js'
import { RoadSnapper } from './engine/spatial/snapper.js'
import { planCollectibleRun } from './engine/optimization/index.js'
import { Assistant, knowledgeFromCity, graphRouter } from './engine/intelligence/index.js'

// An original, seeded city: same seed → same city on every machine.
const city = generateCity({ seed: 42, preset: 'medium', complexity: 'complex' })
const { graph } = buildCityNetwork(city)

// Node-to-node shortest path. Failures are explicit ({ found: false, reason }).
const r = findPath(graph, 0, graph.nodeCount - 1, { algorithm: 'bidirectional', metric: 'time' })

// Point-to-point, snapped onto the nearest open road.
const snapper = new RoadSnapper(graph)
const [a, b] = city.pois
const leg = routeBetweenPoints(graph, snapper, a, b, { constraints: { avoidClasses: ['highway'] } })

// Reward-driven multi-stop run under a 10-minute budget.
const run = planCollectibleRun(graph, snapper, city.collectibles.slice(0, 10), { start: a, maxTime: 600 })

// Local assistant: answers come from computed results.
const assistant = new Assistant({ kb: knowledgeFromCity(city), router: graphRouter(graph, snapper) })
console.log(assistant.ask(`fastest way to ${b.name} avoiding highways`, { position: a }).reply)
```

## Testing and offline verification

| Command | What it checks |
|---|---|
| `npm test` | The engine suite: 93 tests across graph, pathfinding, spatial, optimization, simulation, persistence and intelligence |
| `npm run test:offline` | The same suite with Node networking disabled (`scripts/no-network.mjs` makes sockets, DNS, http(s), `fetch` and `WebSocket` throw) |
| `npm run verify:offline` | The built web app in headless Chrome or Edge with every host except localhost blocked. Visits each page, exercises the local backend and assistant, and fails on any external request or uncaught error. Run `npm run build` and `npm run preview -- --port 4173` first. |

The tests check optimized code against independent references: every
pathfinder against a reference Dijkstra (and that against Floyd–Warshall), JPS
against Dijkstra on the equivalent graph, the quadtree and snapper against
brute-force scans, the exact optimizer against full enumeration, and D* Lite
against full replanning in the simulator.

## Project layout

```
engine/       standalone engine (see above)
src/          web app
  offline/    local auth, in-browser backend, storage, map guide adapter
  lib/        road router and map helpers
  data/       bundled markers and missions
public/       map image, tiles, road mask, static assets
scripts/      build-road-graph, offline verification, network guard
tests/        node:test suites
```

## Status and known gaps

- Not built yet: a command-line interface for the engine, a reproducible
  benchmark suite, and detailed architecture and algorithm docs.
- The web app still displays the Grand Theft Auto V map (`public/gtav-map.svg`,
  `public/tiles/gtav/`), which cannot be redistributed. The engine's generator
  produces original cities, but the web app does not use them yet.
- [FEATURES.md](./FEATURES.md), [BACKEND_GTA6_NODE.md](./BACKEND_GTA6_NODE.md),
  [AI_TRAINING.md](./AI_TRAINING.md) and [AI_ROUTING.md](./AI_ROUTING.md)
  describe the former cloud and Claude-based setup and are out of date.
- `leaflet` is still listed in `package.json` but is no longer imported.
- The production bundle is about 580 kB before compression; it has not been
  code-split.

## Legal

Use original branding only — no "GTA" / "Grand Theft Auto" trademarks in the name, domain,
or logo. Don't host ripped assets beyond fair-use thumbnails. No leaked/datamined content.
Follow Rockstar's Fan Content policy. Never build online cheats/mod menus.

## License

The source code is released under the [MIT License](LICENSE), copyright (c) 2026 Joseph Okon Etim.
The Grand Theft Auto V map files in `public/` are **not** covered: they belong to Rockstar Games and are excluded from the license. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
