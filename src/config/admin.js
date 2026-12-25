// Who may use the moderator controls (deleting chat messages, clips and pin
// media) and the /admin editor. Matched against the signed-in local profile's
// email or username (email prefix). Local profiles are not real
// authentication — this gate only keeps the controls out of the casual path.
//
// The allowlist is configuration, not code: set VITE_ADMIN_EMAILS to a
// comma-separated list in .env.local (git-ignored), e.g.
//
//   VITE_ADMIN_EMAILS=you@example.com,teammate@example.com
//
// Unset means nobody gets the moderator controls.
const ADMIN_EMAILS = String(import.meta.env?.VITE_ADMIN_EMAILS ?? '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean)
const ADMIN_USERNAMES = ADMIN_EMAILS.map((e) => e.split('@')[0])

/** True if the signed-in profile may use the admin and moderator controls. */
export function isAdmin(user) {
  const email = (user?.email || '').toLowerCase()
  if (!email) return false
  const username = email.split('@')[0]
  return ADMIN_EMAILS.includes(email) || ADMIN_USERNAMES.includes(username)
}
