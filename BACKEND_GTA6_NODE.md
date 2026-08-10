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
  ├─ progress (subcollection)
  │     └─ {userId} (doc) ..... { found: { "<itemId>": true, ... }, updatedAt }
  └─ feed (doc)
        └─ videos (subcollection) ... community clips
              └─ {videoId} (doc) ... { videoId, userId, username, userProfileImageUrl,
                                       videoUrl, thumbnailUrl, title, caption,
                                       likes, views, commentsCount, createdAt }
                    └─ comments (subcollection)
                          └─ {commentId} (doc) ... { commentId, videoId, userId, username,
                                                     userProfileImageUrl, text, createdAt }
```

## Endpoints the frontend calls

(defined in `src/config/api.js`)

| Method | Path | Returns / body |
|---|---|---|
| `GET` | `/api/v1/gta6/map` | `{ mapImage, mapWidth, mapHeight, layers }` — same shape as `src/data/layers.json` |
| `GET` | `/api/v1/gta6/progress/{userId}` | `{ found: { [itemId]: true }, updatedAt }` (use `404` or `{found:{}}` when none) |
| `PUT` | `/api/v1/gta6/progress/{userId}` | body `{ found: { [itemId]: true } }` → `{ ok: true }` |

### Clips feed (`src/api/clips.js`, backend `GTA6VideoController`)

| Method | Path | Returns / body |
|---|---|---|
| `GET` | `/api/v1/gta6/videos?limit&lastVideoId` | `{ videos: [...], count, lastVideoId }`, newest first |
| `GET` | `/api/v1/gta6/videos/{id}` | one clip doc |
| `POST` | `/api/v1/gta6/videos` | body `{ videoUrl, title, caption, userId, username, userProfileImageUrl }` → created clip (for pasted links) |
| `POST` | `/api/v1/gta6/videos/upload` | multipart `file` → `{ ok, publicId, videoUrl, provider, fileName, sizeBytes }` — stores the file only |
| `POST` | `/api/v1/gta6/videos/upload-and-share` | multipart `file` + optional `title`/`caption`/`userId`/`username`/`userProfileImageUrl`/`thumbnailUrl` → created clip |
| `POST` | `/api/v1/gta6/videos/{id}/like` \| `/unlike` \| `/view` | `{ ok: true }` |
| `GET` | `/api/v1/gta6/videos/{id}/comments?limit` | `{ comments: [...], count }` |
| `POST` | `/api/v1/gta6/videos/{id}/comments` | body `{ text, userId, username, userProfileImageUrl }` → created comment |
| `DELETE` | `/api/v1/gta6/videos/{id}`, `/videos/{id}/comments/{commentId}` | admin-only via `X-Gta6-Admin-Token` |

**Uploads.** Clip files go to the backend, which stores them in Cloudflare R2 or Cloudinary
(`video.storage.use-r2`) and returns a `.mp4` URL the feed plays in a plain `<video>` tag —
the browser never talks to a storage provider. Limit: **200MB** per clip
(`MAX_CLIP_BYTES`, mirrored in `src/api/clips.js`). Because a proxy hop can cap request
bodies well below that, set **`VITE_BACKEND_URL`** to the backend origin and uploads are
POSTed straight there instead of through the Vercel rewrite; everything else stays relative.

## Graceful degradation

Until these endpoints exist, the app still works:
- **map** → falls back to the bundled `src/data/layers.json`.
- **progress** → falls back to `localStorage` (and stays cached there even when synced).

So the backend can be implemented incrementally; the frontend lights up automatically once each route responds.
