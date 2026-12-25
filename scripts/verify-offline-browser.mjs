// Offline verification for the built web app. No dependencies: drives an
// installed Chrome/Edge over the DevTools protocol with Node's built-in
// WebSocket and fetch.
//
//   npm run build && npx vite preview --port 4173 &
//   node scripts/verify-offline-browser.mjs [http://localhost:4173]
//
// The browser is started with every hostname except localhost resolving to
// NOTFOUND, so external network access is impossible. The script visits each
// route, exercises the in-browser local backend (map data, progress, clips,
// chat room, assistant), and fails if the page attempted any non-local
// request or threw an uncaught exception.

import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BASE = process.argv[2] ?? 'http://localhost:4173'
const PORT = 9400 + Math.floor(Math.random() * 500)
const CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]
const browserPath = process.env.CHROME_PATH ?? CANDIDATES.find((p) => existsSync(p))
if (!browserPath) { console.error('No Chrome/Edge found; set CHROME_PATH.'); process.exit(2) }

const profile = mkdtempSync(join(tmpdir(), 'offline-verify-'))
const browser = spawn(browserPath, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
  '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
  '--disable-component-update', '--disable-sync', '--disable-features=Translate,OptimizationHints,MediaRouter',
  'about:blank',
], { stdio: 'ignore' })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let wsUrl
for (let i = 0; i < 100 && !wsUrl; i++) {
  try { wsUrl = (await (await fetch(`http://localhost:${PORT}/json/list`)).json()).find((t) => t.type === 'page')?.webSocketDebuggerUrl } catch { await sleep(200) }
}
if (!wsUrl) { browser.kill(); console.error('Could not attach to the browser.'); process.exit(2) }

const ws = new WebSocket(wsUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let id = 0
const pending = new Map()
const requests = [], failures = [], exceptions = [], consoleErrors = []
ws.addEventListener('message', (m) => {
  const msg = JSON.parse(m.data)
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return }
  if (msg.method === 'Network.requestWillBeSent') requests.push({ url: msg.params.request.url, page: currentPage })
  if (msg.method === 'Network.loadingFailed') failures.push({ ...msg.params, page: currentPage })
  if (msg.method === 'Runtime.exceptionThrown') exceptions.push({ page: currentPage, text: msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text })
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') consoleErrors.push({ page: currentPage, text: msg.params.args.map((a) => a.value ?? a.description).join(' ') })
})
const send = (method, params = {}) => new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })) })
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'evaluation failed')
  return r.result?.result?.value
}

let currentPage = ''
await send('Network.enable')
await send('Runtime.enable')

const pages = ['/', '/this-week', '/all-time', '/how-it-works', '/play/some-clip', '/map', '/admin']
for (const p of pages) {
  currentPage = p
  await send('Page.navigate', { url: BASE + p })
  await sleep(3500)
}

// Exercise the local backend from inside the map page (same fetch path the UI uses).
currentPage = '/map (backend calls)'
await send('Page.navigate', { url: BASE + '/map' })
await sleep(3000)
const checks = await evaluate(`(async () => {
  const j = async (url, init) => { const r = await fetch(url, init); return { status: r.status, body: await r.json().catch(() => null) } }
  const post = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const put = (body) => ({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const out = {}
  out.map = await j('/api/v1/gta6/map')
  out.missions = await j('/api/v1/gta6/missions')
  out.saveProgress = await j('/api/v1/gta6/progress/tester', put({ found: { 'col-001': true } }))
  out.readProgress = await j('/api/v1/gta6/progress/tester')
  out.videos = await j('/api/v1/gta6/videos')
  out.chatPost = await j('/api/v1/gta6/chat/messages', post({ text: 'hello offline', userId: 'tester', username: 'tester' }))
  out.chatRead = await j('/api/v1/gta6/chat/messages')
  out.assistant = await j('/api/chat', post({ messages: [{ role: 'user', content: 'where are the stunt jumps?' }] }))
  out.assistantRoute = await j('/api/chat', post({ messages: [{ role: 'user', content: 'route to playing card 2' }], currentLocation: { x: 1500, y: 1700 } }))
  return out
})()`)
await sleep(1000)
ws.close()
browser.kill()
await sleep(500)
try { rmSync(profile, { recursive: true, force: true }) } catch {}

const isLocal = (u) => /^(data|blob|about|chrome|devtools):/.test(u) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u)
const external = requests.filter((r) => !isLocal(r.url))
const localFailures = failures.filter((f) => !f.canceled && requests.some((r) => r.url && isLocal(r.url)))

console.log(`pages visited: ${pages.length}, requests: ${requests.length} (${requests.length - external.length} local, ${external.length} external)`)
for (const r of external) console.log(`  EXTERNAL ${r.page}: ${r.url}`)
for (const e of exceptions) console.log(`  EXCEPTION ${e.page}: ${e.text.split('\n')[0]}`)
for (const e of consoleErrors) console.log(`  console.error ${e.page}: ${String(e.text).slice(0, 160)}`)
const summary = Object.fromEntries(Object.entries(checks).map(([k, v]) => [k, v.status]))
console.log('local backend:', JSON.stringify(summary))
console.log('progress round-trip:', JSON.stringify(checks.readProgress.body))
console.log('assistant (stunt jumps):', JSON.stringify(checks.assistant.body?.reply ?? checks.assistant.body).slice(0, 300))
console.log('assistant (route):', JSON.stringify(checks.assistantRoute.body?.reply ?? checks.assistantRoute.body).slice(0, 300))
const badStatus = Object.entries(summary).filter(([, s]) => s >= 400)
const ok = external.length === 0 && exceptions.length === 0 && badStatus.length === 0
console.log(ok ? 'OFFLINE CHECK PASSED' : 'OFFLINE CHECK FAILED')
process.exit(ok ? 0 : 1)
