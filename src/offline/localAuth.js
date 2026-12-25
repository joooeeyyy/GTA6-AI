// Local profiles, replacing Firebase Authentication.
//
// Accounts live in this browser's localStorage: email + salted SHA-256 of the
// password. This is a convenience for keeping separate progress per person on
// a shared machine, NOT a security boundary — anyone with access to the
// browser profile can read or edit the stored data.
//
// The exported `auth` object mimics the small slice of the Firebase Auth API
// the app uses (`currentUser`, `currentUser.getIdToken()`), so existing call
// sites keep working.

import { readJson, writeJson } from './storage.js'

const ACCOUNTS = 'accounts.v1'
const SESSION = 'session.v1'

const listeners = new Set()

function toHex(buf) {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

async function hashPassword(password, salt) {
  const data = new TextEncoder().encode(`${salt}:${password}`)
  if (globalThis.crypto?.subtle) return toHex(await crypto.subtle.digest('SHA-256', data))
  // crypto.subtle is only exposed on secure origins (https / localhost). On a
  // plain-http LAN address fall back to a non-cryptographic digest — the
  // profile system is not a security boundary either way.
  let h = 0x811c9dc5
  for (const b of data) { h ^= b; h = Math.imul(h, 0x01000193) }
  return `fnv-${(h >>> 0).toString(16)}`
}

function authError(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

function makeUser(email) {
  if (!email) return null
  return {
    uid: email,
    email,
    displayName: email.split('@')[0],
    photoURL: '',
    isLocal: true,
    // Clip/comment calls attach this as a bearer token; the local backend
    // only reads it to attribute the action.
    getIdToken: async () => `local:${email}`,
  }
}

export const auth = {
  currentUser: makeUser(readJson(SESSION, null)?.email),
}

function setSession(email) {
  writeJson(SESSION, email ? { email } : null)
  auth.currentUser = makeUser(email)
  for (const fn of listeners) fn(auth.currentUser)
}

/** Subscribe to sign-in changes. Fires once immediately, like Firebase. */
export function onAuthStateChanged(fn) {
  listeners.add(fn)
  queueMicrotask(() => listeners.has(fn) && fn(auth.currentUser))
  return () => listeners.delete(fn)
}

function normalizeEmail(email) {
  const e = String(email || '').trim().toLowerCase()
  if (!/^[^@\s]+@[^@\s]+$/.test(e)) throw authError('auth/invalid-email', 'Enter a valid email address.')
  return e
}

export async function register(email, password) {
  const e = normalizeEmail(email)
  if (String(password || '').length < 6) throw authError('auth/weak-password', 'Password should be at least 6 characters.')
  const accounts = readJson(ACCOUNTS, {})
  if (accounts[e]) throw authError('auth/email-already-in-use', 'An account with that email already exists on this device.')
  const salt = toHex(globalThis.crypto?.getRandomValues?.(new Uint8Array(16)) ?? new Uint8Array(16).map(() => Math.random() * 256))
  accounts[e] = { salt, hash: await hashPassword(password, salt), createdAt: Date.now() }
  writeJson(ACCOUNTS, accounts)
  setSession(e)
  return { user: auth.currentUser }
}

export async function login(email, password) {
  const e = normalizeEmail(email)
  const acct = readJson(ACCOUNTS, {})[e]
  if (!acct || acct.hash !== (await hashPassword(password, acct.salt))) {
    throw authError('auth/invalid-credential', 'Wrong email or password for a profile on this device.')
  }
  setSession(e)
  return { user: auth.currentUser }
}

export async function logout() {
  setSession(null)
}
