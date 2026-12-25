# Third-party notices and license scope

The MIT license in [`LICENSE`](LICENSE) covers the original source code in this
repository written by Joseph Okon Etim: `engine/`, `src/`, `tests/`, `scripts/`
and the project configuration files.

It does **not** cover the material listed below, which belongs to its
respective owners and is not offered under this repository's license.

## Excluded: Grand Theft Auto map content

| Path | What it is |
|---|---|
| `public/gtav-map.svg` | Vector map of the Grand Theft Auto V world |
| `public/tiles/gtav/` | Raster map tiles of the Grand Theft Auto V world |
| `public/roads.json` | Road mask traced from `public/gtav-map.svg` by `scripts/build-road-graph.mjs` |

Grand Theft Auto, the Grand Theft Auto V map and related names and imagery are
the property of Rockstar Games and Take-Two Interactive. This project is
unofficial, fan-made and not affiliated with or endorsed by them. These files
are included only so the map viewer can run locally; you may not redistribute
them under the MIT license. A redistributable build should replace them with
original data. The engine's procedural city generator (`engine/generator/`)
produces such data and does not depend on these files.

"Grand Theft Auto", "GTA" and "Rockstar Games" are trademarks of their
owners. The MIT license grants no trademark rights.

## Dependencies

These npm packages are installed from the registry, not committed here, and
remain under their own licenses:

| Package | License |
|---|---|
| react, react-dom, react-router-dom | MIT |
| react-icons | MIT (bundled icon sets keep their own licenses; see below) |
| react-zoom-pan-pinch | MIT |
| leaflet | BSD-2-Clause |
| lucide-react | ISC |
| vite, @vitejs/plugin-react, tailwindcss, postcss, autoprefixer (development) | MIT |

### Icons

- Font Awesome Free icons, used through `react-icons/fa6`, are licensed under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) by Fonticons, Inc.
  (https://fontawesome.com).
- Simple Icons brand glyphs, used through `react-icons/si`, are released under
  CC0 1.0. The brands they depict remain trademarks of their owners.
- Lucide icons (lucide-react) are ISC-licensed.
