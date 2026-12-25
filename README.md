# GTA 6 Interactive Map (Unofficial)

A fan-made, mobile-first interactive map + collectibles tracker built with
**React + Vite + Tailwind + Leaflet**. Markers, layer toggles, search, and
progress that saves on-device — a starter you can fill with real data on launch day.

> Unofficial fan project. Not affiliated with or endorsed by Rockstar Games / Take-Two.

## Features

This repo has grown well past the base tracker — Firebase accounts + cloud-synced
progress, an admin dashboard, AI location generation, and an AI guide that draws
routes on the map. See **[FEATURES.md](./FEATURES.md)** for the full rundown, plus
[BACKEND_GTA6_NODE.md](./BACKEND_GTA6_NODE.md) (backend contract),
[AI_TRAINING.md](./AI_TRAINING.md) (tuning the assistant), and
[AI_ROUTING.md](./AI_ROUTING.md) (how route lines work + updating from `/admin`).

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # production build → dist/
```

## How it works

- The game map is **one big image**, not geographic — so Leaflet uses `L.CRS.Simple`
  (pixel coordinates, no map projection).
- The placeholder map lives at `public/map.svg` (`6000 × 6000`). **Replace it** with the
  real tiled game map on launch day and update `mapWidth` / `mapHeight` in the data file.
- All markers come from **`src/data/layers.json`** — one entry per layer, each item has
  `x` / `y` pixel coordinates (measured from the **top-left** of the map image).
- Found/collected state is stored in **`localStorage`** (key `gta6map.found.v1`) — no
  login needed.

## Add real locations

Edit `src/data/layers.json`:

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

`x`/`y` are pixels from the top-left of `public/map.svg`. To find coordinates, you can
temporarily log `map.mouseEventToLatLng` clicks (remember Leaflet's y is flipped:
`y = mapHeight - lat`).

## Next steps (from the MVP spec)

- Swap the placeholder SVG for the real, tiled map image (use `gdal2tiles`).
- Add marker clustering once you have hundreds of markers (`leaflet.markercluster`).
- Deploy to Vercel / Cloudflare Pages.
- Add AdSense + SEO meta/sitemap/OG tags (title/description already targeting launch keywords).
- Optional later: accounts + cloud-synced progress, route planner, profit calculators.

## Legal

Use original branding only — no "GTA" / "Grand Theft Auto" trademarks in the name, domain,
or logo. Don't host ripped assets beyond fair-use thumbnails. No leaked/datamined content.
Follow Rockstar's Fan Content policy. Never build online cheats/mod menus.

## License

The source code is released under the [MIT License](LICENSE), copyright (c) 2026 Joseph Okon Etim.
The Grand Theft Auto V map files in `public/` are **not** covered: they belong to Rockstar Games and are excluded from the license. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
