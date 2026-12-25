import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Fully offline: there is no dev proxy. Every /api/... request is answered in
// the browser by src/offline/localBackend.js, so neither `vite` nor
// `vite preview` needs a backend, credentials or network access.
//
// The standalone engine (engine/) lives inside the project root, so Vite can
// bundle it without extra server.fs configuration.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
  },
})
