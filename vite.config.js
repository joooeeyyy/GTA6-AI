import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// All app requests use relative `/api/...` paths so they go through this dev
// proxy, which forwards to the MatrendBackEnd on Railway and handles CORS —
// exactly like the MatrendAiMain web-app. In production builds, point your
// reverse proxy (Vercel rewrites, nginx, etc.) at the same backend target.
//
// NOTE: `/api/chat` is the local Anthropic serverless function. On Vercel that
// route is served by api/chat.js and never reaches the proxy. In `vite dev`,
// the proxy would forward /api/chat to the backend (which has no such route),
// so run the chat function via `vercel dev` if you need it locally.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: 'https://backendmatrend-production.up.railway.app',
        changeOrigin: true,
        secure: true,
      },
    },
  },
})
