// Preload that makes every Node.js network primitive throw, for proving the
// engine runs offline:
//
//   node --import ./scripts/no-network.mjs --test "tests/*.test.mjs"
//
// Covers TCP/TLS sockets, DNS, http/https clients, fetch and WebSocket. Any
// attempted network use fails loudly instead of silently succeeding.

import net from 'node:net'
import tls from 'node:tls'
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'

const blocked = (what) => function () {
  throw new Error(`network access attempted (${what}); this process runs with networking disabled`)
}

net.Socket.prototype.connect = blocked('net.Socket.connect')
net.connect = net.createConnection = blocked('net.connect')
tls.connect = blocked('tls.connect')
dns.lookup = dns.resolve = blocked('dns')
dns.promises.lookup = dns.promises.resolve = blocked('dns.promises')
http.request = http.get = blocked('http.request')
https.request = https.get = blocked('https.request')
globalThis.fetch = blocked('fetch')
globalThis.WebSocket = class { constructor() { blocked('WebSocket')() } }
process.env.NETWORK_DISABLED = '1'
