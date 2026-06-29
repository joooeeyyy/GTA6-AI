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
// userId is the email prefix (MatrendAiMain convention).
//
// Local serverless functions (NOT proxied to the backend; served by Vercel):
//   POST /api/chat                 → AI map guide (api/chat.js)
//   POST /api/generate-locations   → AI location generation for admin (api/generate-locations.js)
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
  },
  ai: {
    chat: '/api/chat',
    generateLocations: '/api/generate-locations',
  },
}
