# GTstar landing → GTA6-AI

The landing page under `src/gtstar/` is ported from the GTstar repo
(`edemekong/outlaunch`, `web/app/`). GTstar is React Router 7 + React 19 +
Tailwind 4 + TypeScript, server-rendered on Cloudflare Workers, talking to
Firebase Functions. This app is React 18 + Tailwind 3 + JSX, a client-only SPA
on Vercel, talking to the MatrendBackEnd. This file records what that gap cost.

## Routing

`/` was the map. It is now the GTstar board; the map moved to `/map` and is
reached from **GTA maps** in the header and footer. `main.jsx` gained a real
router (`react-router-dom`) because sort lives in the path (`/this-week`,
`/all-time`) and filters in the query, exactly as in GTstar, so every view
stays linkable. `vercel.json` already rewrites non-`/api` paths to
`index.html`, so deep links work in production unchanged.

## Styling

`app.css` came across nearly verbatim as `styles/gtstar.css`. It needed almost
no conversion because **the GTstar components use no Tailwind utilities at
all** — all 163 class names are its own. Two edits were required:

- The Tailwind 4 `@import` was dropped; `index.css` already loads Tailwind 3.
- The four global selectors (`:root`, `*`, `html`, `body`) are scoped to
  `.gtstar-app`. GTstar is a light "paper" theme; the map is dark. Unscoped,
  each would wreck the other.

`index.css` pins `html, body, #root` to `position:fixed; overflow:hidden` so
the map cannot be panned away or rubber-banded. That is fatal for a scrolling
landing page, so `GtstarLayout` puts `.gtstar-scroll` on `<html>` while a
landing route is mounted and removes it on the way out.

## Data

GTstar's `/v1/gameplays` API exists only as source in that repo and has never
been deployed. Rather than ship a landing page with nothing behind it, the
ported components read this app's existing clips
(`GET /api/v1/gta6/videos`) through `data/clipsAdapter.js`:

| clip | gameplay |
|---|---|
| `videoId` | `id` |
| `title` / `caption` | `title` / `description` |
| `videoUrl` | `sourceUrl` |
| `likes` | `upvoteCount` |
| `views`, `commentsCount` | same |
| `createdAt` | `postedAt`, `createdAt` |
| `username`, `userProfileImageUrl`, `twitchUrl` | `creator` |

Three gameplay fields have no clip equivalent:

- `platform` is derived from the video host.
- `gameCategory` defaults to `gta` — every clip here is GTA footage.
- `contentCategory` defaults to `gameplay`; clips are genuinely uncategorised.

Ranking happens client-side in `services/gameplayApi.js` (clips only come back
newest-first), over a 60-item window cached for 30s.

## Deliberately not ported

These depend on GTstar's creator model and server, neither of which exists
here. They are omissions, not oversights:

- **Creator accounts** — OTP sign-in, `/creator/:username` profiles, the
  header profile sheet, follower counts, the creator dashboard.
- **The three-second watch gate.** In GTstar an upvote only counts after a
  server-timed watch. There is no such endpoint here, so upvotes map straight
  onto like/unlike and "have I upvoted this" is read from the same
  `gta6clips.liked.v1` localStorage key the map's clips rail uses — the two
  stay in sync, but nothing stops a determined reader clearing it.
- **Turnstile.** No sitekey is configured in this app, and a widget that can
  never issue a token would block every submission.
- **Livestreams.** Clips are uploads; `isLive` is always false, so the live
  rail and `?live=true` render empty.
- **The activity feed.** No equivalent API, so the panel hides rather than
  rendering an empty titled box.
- **Channel resolution.** GTstar asked its server for a channel's display name
  and avatar; here the handle is parsed from the URL — which is what the
  original fell back to when that call failed.
- **Swipe deck, subscribe controls, `/rules`, `/terms`, `/privacy`.**

## Verification status

`vite build` passes (1,977 modules) and the adapter was checked against live
clip data. **The pages have not been opened in a browser** — there was no
browser available in the session that wrote this. Layout, spacing and the dark
map / light landing boundary are unverified by eye.
