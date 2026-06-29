// Who may open the /admin dashboard. Matched against the Firebase user's email
// or username (email prefix) — same convention as MatrendAiMain's analytics
// exclusion list. Add teammates' emails here as needed.
const ADMIN_EMAILS = ['jetim186@gmail.com']
const ADMIN_USERNAMES = ['jetim186']

/** True if the signed-in Firebase user is allowed to administer the gta6 node. */
export function isAdmin(user) {
  const email = (user?.email || '').toLowerCase()
  if (!email) return false
  const username = email.split('@')[0]
  return ADMIN_EMAILS.includes(email) || ADMIN_USERNAMES.includes(username)
}
