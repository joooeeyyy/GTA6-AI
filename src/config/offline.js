// Offline mode. When true (the default) the app never talks to a remote
// service: data, accounts and uploads live in this browser (src/offline/), the
// map guide runs locally, and third-party embeds (YouTube, Twitch, TikTok,
// Kick, Discord) render as a local placeholder card holding the link instead
// of loading a remote iframe or thumbnail.
//
// Set VITE_OFFLINE_MODE=false to re-enable the third-party iframe embeds and
// outbound links. The cloud backend, the Vercel functions (api/, including the
// clip/channel thumbnail proxies) and the Railway rewrites have been removed,
// so remote thumbnails stay unavailable either way.
export const OFFLINE_MODE = import.meta.env?.VITE_OFFLINE_MODE !== 'false'
