// The gta6 admin secret (GTA6_ADMIN_TOKEN on the backend) that guards destructive
// writes, sent as the X-Gta6-Admin-Token header.
//
// It deliberately does NOT come from a VITE_ env var: those are inlined into the
// production bundle at build time, so the secret would ship to every visitor who
// opens devtools. Instead the admin pastes it once and it lives in this browser's
// localStorage — the only copy is on the machine that needs it.
//
// isAdmin() in src/config/admin.js decides who *sees* admin controls; this token is
// what actually authorises the request. The email allowlist is cosmetic — anyone can
// bypass the UI with curl — so the backend token is the real gate.
const KEY = 'gta6clips.adminToken.v1'

/** The stored admin token, or '' when none has been entered on this device. */
export function getAdminToken() {
  try {
    return localStorage.getItem(KEY) || ''
  } catch {
    return ''
  }
}

/** Persist the admin token for this device. Passing a blank value clears it. */
export function setAdminToken(token) {
  const value = (token || '').trim()
  try {
    if (value) localStorage.setItem(KEY, value)
    else localStorage.removeItem(KEY)
  } catch {
    /* private mode / storage disabled — the token just won't persist */
  }
}

/** Forget the stored token (e.g. after it's rejected). */
export function clearAdminToken() {
  setAdminToken('')
}
