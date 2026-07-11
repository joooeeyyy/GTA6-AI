# Route Lines & Location

Draw a route from the user's location on the map to any destination — either an
existing marker or an arbitrary dropped pin — with a live distance readout. The
line **follows roads** once the road network loads (endpoints snap to the nearest
road), falling back to a straight segment otherwise. Implemented in `src/App.jsx`
with routing in `src/lib/router.js`.

## What it does

- **Set your location** — a point on the map representing where you are.
- **Route line** — a dashed blue line from your location to a destination, following roads when available.
- **Destination** — either:
  - a **marker** you tap (missions, collectibles, etc.), or
  - an **arbitrary point** you drop anywhere on the map ("Drop destination").
- **Distance readout** — straight-line distance along the route.

The line and pins live *inside* the `react-zoom-pan-pinch` transform layer, so
they pan and zoom locked to the map image.

## How to use

1. Open the AI guide (bottom-right **🤖 Ask the guide**).
2. Tap **📍 Set location** → then tap the map. A blue location pin drops.
3. Set a destination one of two ways:
   - Tap any **marker** — the line connects to it, and its name shows in the readout.
   - Tap **📍 Drop destination** (bottom-left) → tap anywhere. A pink pin drops.
4. The dashed line and the distance appear. Tap **✕** on the readout to clear the route.

Re-run **Set location** / **Drop destination** anytime to move the endpoints.

## State (`src/App.jsx`)

| State | Meaning |
|-------|---------|
| `userLocation` | `{ x, y }` in native map-space pixels, or `null`. |
| `destination`  | `{ x, y, name, custom }` or `null`. `custom: true` = dropped pin. |
| `tapMode`      | `'location'`, `'destination'`, or `null` — what the next map tap sets. |

## How it works

### Coordinate model
Markers and pins are positioned as a percentage of the map's native size
(`item.x / mapSize.width`), so they align with the image at any zoom. A map tap
is converted back to native coords using the rendered box's bounding rect, whose
size already reflects the current zoom scale:

```js
const rect = e.currentTarget.getBoundingClientRect()
const x = Math.round(((e.clientX - rect.left) / rect.width) * mapSize.width)
const y = Math.round(((e.clientY - rect.top)  / rect.height) * mapSize.height)
```

### The line
An SVG overlay is sized to the native map (`viewBox="0 0 mapWidth mapHeight"`,
`preserveAspectRatio="none"`), so the raw `x`/`y` of both endpoints plot exactly
onto the pins. `vectorEffect="non-scaling-stroke"` keeps the line a constant
on-screen thickness regardless of zoom. Pins use `scale(1 / scale)` for the same
constant-size effect.

### Distance
`routeDistance` is the length of `manualPath` (summed segment lengths). When the
path follows roads this is the **road distance**; before the network loads it is
the straight-line distance between the two points.

## Calibrating real-world units

By default the distance is shown in **map units** (native pixels). The map has no
true geographic scale, so to show meters/km set the calibration constant at the
top of `src/App.jsx`:

```js
const METERS_PER_PIXEL = null // e.g. 0.85 to show meters/km instead of units
```

To find the value: measure a known in-game distance across the map in pixels and
divide the real length by it. When set, the readout auto-formats as `m` under
1 km and `km` above.

## Extending

- **Multi-stop routes** — ✅ done for AI routes (see `route follows roads` below).
- **Persist location** — save `userLocation` to `localStorage` or Firestore.
- **Follow roads** — ✅ done. The road network is extracted from the vector map
  (the `rgb(180,180,180)` road polygons in `public/gtav-map.svg`) into a binary
  mask, and A* routes over it.

## Route follows roads (AI directions)

The straight-line above is for a manually dropped destination. **AI-directed
routes follow the actual road network:**

- **Offline build:** `npm run build:roads` (`scripts/build-road-graph.mjs`)
  parses the vector map, rasterizes the road-colored polygons to a binary mask,
  dilates to bridge hairline gaps, and writes `public/roads.json` (bit-packed,
  ~115 KB) with the map-space transform. Re-run whenever the base map changes.
  Pass two `x,y x,y` args to render a verification overlay to `/tmp/route.png`.
- **Client:** `src/lib/router.js` loads the mask, snaps each waypoint to the
  nearest road, and runs A* (8-connected) between consecutive stops, simplifying
  with Ramer–Douglas–Peucker. A leg that can't be routed falls back to a straight
  segment so the path is never broken.
- **`src/App.jsx`:** `drawnPath` is the road-following polyline (falls back to the
  straight waypoint path until `roads.json` loads); the route line, distance
  readout, and auto-fit framing all use it.
