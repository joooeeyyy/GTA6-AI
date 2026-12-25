// Who may open the /admin dashboard. Matched against the signed-in local
// profile's email or username (email prefix). Local profiles are not real
// authentication — this gate only keeps the editor out of the casual path.
const ADMIN_EMAILS = ['jetim186@gmail.com']
const ADMIN_USERNAMES = ['jetim186']

/** True if the signed-in profile may open the admin editor. */
export function isAdmin(user) {
  const email = (user?.email || '').toLowerCase()
  if (!email) return false
  const username = email.split('@')[0]
  return ADMIN_EMAILS.includes(email) || ADMIN_USERNAMES.includes(username)
}
