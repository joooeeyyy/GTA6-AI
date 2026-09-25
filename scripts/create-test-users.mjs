// Creates sign-in-able test accounts so comment threads can be exercised
// from more than one identity.
//
//   node scripts/create-test-users.mjs --password '<at least 6 chars>'
//   GTSTAR_TEST_PASSWORD=... node scripts/create-test-users.mjs
//   node scripts/create-test-users.mjs --list
//
// These are ordinary Firebase email/password accounts, created through the
// same public web SDK path the sign-up form uses — no Admin SDK, no service
// account. That is deliberate: it means these accounts are exactly what a
// real sign-up produces, so testing them tests the real flow.
//
// Emails are on mygtastar.com, a domain you own, so no real person's address
// is ever attached. userId is the part before the @ (the app-wide
// convention), which is what shows as the comment author.
//
// These are real accounts on the production Firebase project. Anything
// posted from them is posted by you under an alias — useful for checking how
// a thread looks with several voices, but it is still your words, not
// community activity. Delete them from the Firebase console when finished.
import { initializeApp } from 'firebase/app'
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut } from 'firebase/auth'

// Same public config the browser bundle ships. Not a secret.
const firebaseConfig = {
  apiKey: 'AIzaSyCzjxqO8IZSPseNk-zFuwj5zZeATxbZBhw',
  authDomain: 'matrend-c45ab.firebaseapp.com',
  projectId: 'matrend-c45ab',
}

const HANDLES = ['kaz', 'milo', 'sneaky', 'raven', 'pip']
const DOMAIN = 'mygtastar.com'

const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const value = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}

// No default. These are real accounts on the production Firebase project, so
// a working password must not sit in the repo — pass it at run time.
const password = value('password', process.env.GTSTAR_TEST_PASSWORD || '')
if (!password && !flag('list')) {
  console.error('Set a password:  node scripts/create-test-users.mjs --password "<at least 6 chars>"')
  console.error('            or:  GTSTAR_TEST_PASSWORD=... node scripts/create-test-users.mjs')
  process.exit(1)
}

const app = initializeApp(firebaseConfig)
const auth = getAuth(app)

if (flag('list')) {
  console.log('Test accounts (password is whatever you passed to --password):\n')
  HANDLES.forEach((h) => console.log(`  ${h}@${DOMAIN}   ->  shows as "${h}"`))
  process.exit(0)
}

console.log(`Creating ${HANDLES.length} test accounts on ${firebaseConfig.projectId}\n`)

for (const handle of HANDLES) {
  const email = `${handle}@${DOMAIN}`
  try {
    await createUserWithEmailAndPassword(auth, email, password)
    console.log(`  created   ${email}   -> comments show as "${handle}"`)
  } catch (error) {
    const code = String(error?.code || '')
    if (code.includes('email-already-in-use')) {
      // Already there from a previous run: confirm the password still works,
      // so the output is a usable list rather than a guess.
      try {
        await signInWithEmailAndPassword(auth, email, password)
        console.log(`  exists    ${email}   -> password OK`)
      } catch {
        console.log(`  exists    ${email}   -> DIFFERENT PASSWORD, reset it in the console`)
      }
    } else if (code.includes('weak-password')) {
      console.log(`  failed    ${email}   -> password must be at least 6 characters`)
    } else {
      console.log(`  failed    ${email}   -> ${code || error.message}`)
    }
  }
  // Creating a user signs you in as them; sign out before the next one.
  await signOut(auth).catch(() => undefined)
}

console.log('\nSign in at https://www.mygtastar.com via Sign up -> "I already have an account",')
console.log('using the password you passed in.')
console.log('Delete them in the Firebase console when you are done testing.')
process.exit(0)
