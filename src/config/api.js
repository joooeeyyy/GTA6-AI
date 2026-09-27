// MatrendBackEnd endpoint map. All paths are relative so requests go through
// the Vite dev proxy (see vite.config.js), which forwards to
// https://backendmatrend-production.up.railway.app and handles CORS — exactly
// like the MatrendAiMain web-app. In production, point your reverse proxy
// (Vercel rewrites, nginx, etc.) at the same backend target.
//
// These endpoints are served by the backend's gta6 node (Firestore collection
// `gta6` — see GTA6_NODE in src/firebase.js):
//
//   GET  /api/v1/gta6/map                  → shared map data
//   PUT  /api/v1/gta6/map                  → replace shared map data (admin)
//   GET  /api/v1/gta6/missions             → mission knowledge base (assistant context)
//   PUT  /api/v1/gta6/missions             → replace mission knowledge base (admin)
//   GET  /api/v1/gta6/progress/{userId}    → { found: { [itemId]: true }, updatedAt }
//   PUT  /api/v1/gta6/progress/{userId}    → body { found } → { ok: true }
//
// Community "Clips" feed — players share GTA 6 gameplay videos and comment:
//   GET    /api/v1/gta6/videos                       → { videos: [...], count, lastVideoId }
//   POST   /api/v1/gta6/videos                       → body { videoUrl, ... } → created video
//   GET    /api/v1/gta6/videos/{id}                  → a single clip
//   POST   /api/v1/gta6/videos/{id}/like|unlike|view → { ok: true }
//   GET    /api/v1/gta6/videos/{id}/comments         → { comments: [...], count }
//   POST   /api/v1/gta6/videos/{id}/comments         → body { text, ... } → created comment
//
// Clip file uploads (multipart/form-data, field `file`) — the backend stores them in
// Cloudflare R2 / Cloudinary and hands back a playable URL, so the browser never talks
// to a storage provider directly:
//   POST /api/v1/gta6/videos/upload            → { ok, publicId, videoUrl, provider }
//   POST /api/v1/gta6/videos/upload-and-share  → uploads + publishes → created clip
//
// Photos and videos attached to a map pin, each with a comment (multipart field
// `file`, stored alongside the clips in R2 / Cloudinary):
//   GET    /api/v1/gta6/pins/media-counts            → { counts: { markerId: n }, count }
//   GET    /api/v1/gta6/pins/{markerId}/media        → { media: [...], count }
//   POST   /api/v1/gta6/pins/{markerId}/media        → multipart → created media item
//   DELETE /api/v1/gta6/pins/{markerId}/media/{id}   → admin only → { ok: true }
//
// Map chat room — one shared room, polled with `after` rather than socketed:
//   GET    /api/v1/gta6/chat/messages       → ?after=<epochMs> → { messages: [...], count }
//   POST   /api/v1/gta6/chat/messages       → body { text, ... } → created message
//   DELETE /api/v1/gta6/chat/messages/{id}  → admin only → { ok: true }
//
// Site traffic — the pages report their own views, the dashboard reads the rollup:
//   POST /api/v1/gta6/visits         → body { page } → 204, public
//   GET  /api/v1/gta6/visits/daily   → ?days=30, admin only → { totalPageviews,
//                                      totalUniques, pageTotals, rows: [...] }
//
// userId is the email prefix (MatrendAiMain convention).
//
// Local serverless functions (NOT proxied to the backend; served by Vercel):
//   POST /api/chat                 → AI map guide (api/chat.js)
//   POST /api/generate-locations   → AI location generation for admin (api/generate-locations.js)

// Clip uploads are big multipart bodies, and pushing them through a proxy hop (the
// Vercel rewrite) means fighting its request-body limit. Set VITE_BACKEND_URL to the
// backend origin to post uploads straight there instead — the gta6 controllers reply
// with `Access-Control-Allow-Origin: *`, so the browser is happy. Left unset, uploads
// take the same relative path as every other call.
const BACKEND_URL = (import.meta.env?.VITE_BACKEND_URL || '').replace(/\/+$/, '')

export const API = {
  gta6: {
    map: '/api/v1/gta6/map',
    missions: '/api/v1/gta6/missions',
    progress: (userId) => `/api/v1/gta6/progress/${encodeURIComponent(userId)}`,
    videos: '/api/v1/gta6/videos',
    video: (id) => `/api/v1/gta6/videos/${encodeURIComponent(id)}`,
    videoLike: (id) => `/api/v1/gta6/videos/${encodeURIComponent(id)}/like`,
    videoUnlike: (id) => `/api/v1/gta6/videos/${encodeURIComponent(id)}/unlike`,
    videoView: (id) => `/api/v1/gta6/videos/${encodeURIComponent(id)}/view`,
    videoComments: (id) => `/api/v1/gta6/videos/${encodeURIComponent(id)}/comments`,
    videoUpload: `${BACKEND_URL}/api/v1/gta6/videos/upload`,
    videoUploadAndShare: `${BACKEND_URL}/api/v1/gta6/videos/upload-and-share`,
    // Thumbnails for clips that already exist. Proxied like the rest, since
    // these carry only JSON/multipart small enough for the hop.
    videoThumbnail: (id) => `/api/v1/gta6/videos/${encodeURIComponent(id)}/thumbnail`,
    videoThumbnailBackfill: '/api/v1/gta6/videos/thumbnails/backfill',
    // Discord community. See src/api/discord.js.
    discordChannels: '/api/v1/gta6/discord/channels',
    discordStatus: (userId) => `/api/v1/gta6/discord/status/${encodeURIComponent(userId)}`,
    discordConnect: (userId) => `/api/v1/gta6/discord/connect?userId=${encodeURIComponent(userId)}`,
    discordClick: '/api/v1/gta6/discord/click',
    discordMessages: '/api/v1/gta6/discord/messages',
    pinMediaCounts: '/api/v1/gta6/pins/media-counts',
    pinMedia: (markerId) => `/api/v1/gta6/pins/${encodeURIComponent(markerId)}/media`,
    // Attaching goes straight to the backend for the same reason clip uploads do:
    // multipart bodies and the proxy hop's size limit.
    pinMediaUpload: (markerId) =>
      `${BACKEND_URL}/api/v1/gta6/pins/${encodeURIComponent(markerId)}/media`,
    pinMediaItem: (markerId, mediaId) =>
      `/api/v1/gta6/pins/${encodeURIComponent(markerId)}/media/${encodeURIComponent(mediaId)}`,
    chatMessages: '/api/v1/gta6/chat/messages',
    chatMessage: (id) => `/api/v1/gta6/chat/messages/${encodeURIComponent(id)}`,
    visits: '/api/v1/gta6/visits',
    visitsDaily: '/api/v1/gta6/visits/daily',
  },
  ai: {
    chat: '/api/chat',
    generateLocations: '/api/generate-locations',
  },
}
