// Side-effect import: must be the first import in src/main.jsx so every
// /api/... fetch made by any module is served locally.
import { installLocalBackend } from './localBackend.js'

installLocalBackend()
