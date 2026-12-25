// Endpoint map. Every path is relative and same-origin, and every one of them
// is answered in the browser by the local backend (src/offline/localBackend.js),
// which wraps window.fetch. Nothing here reaches a server; the routes keep the
// shape of the former MatrendBackEnd REST API so the client modules in
// src/api/ did not have to change.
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
// Clip file uploads (multipart/form-data, field `file`) — stored in IndexedDB:
//   POST /api/v1/gta6/videos/upload            → { ok, publicId, videoUrl, provider }
//   POST /api/v1/gta6/videos/upload-and-share  → uploads + publishes → created clip
//
// Photos and videos attached to a map pin, each with a comment (multipart field
// `file`, stored alongside the clips in IndexedDB):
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
// Formerly Vercel serverless functions (api/*.js, no longer used at runtime):
//   POST /api/chat                 → local map guide (src/offline/assistant.js)
//   POST /api/generate-locations   → disabled offline (needed a remote model)

// Uploads used to be able to target a separate backend origin
// (VITE_BACKEND_URL). Offline there is only the local backend, so they stay
// same-origin like everything else.
const BACKEND_URL = ''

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
