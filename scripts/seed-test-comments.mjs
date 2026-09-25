// Posts comments to every clip from the test accounts made by
// create-test-users.mjs.
//
//   node scripts/seed-test-comments.mjs            # post
//   node scripts/seed-test-comments.mjs --dry-run  # print, post nothing
//
// These are your own seed clips (every one is posted by "anonymous") and the
// accounts are yours, so this is editorial seeding of your own content
// rather than engagement invented on someone else's work. It is still your
// words under aliases — worth remembering when reading the thread back as
// though it were evidence of an audience.
//
// Rerunnable in the sense that it will happily post again, so it prints a
// count first. Comments cannot be deleted through the public API; use the
// Firestore console if you need to undo it.
const BASE = process.env.GTSTAR_API || 'https://backendmatrend-production.up.railway.app/api/v1/gta6'
const dryRun = process.argv.includes('--dry-run')

// Kept general on purpose: nobody running this script has watched the
// footage, so a comment claiming a specific moment would be false.
const THREADS = {
  'c3f191ac-c9b3-4969-b5f8-c266aea89ccb': [
    ['kaz', 'the older ones still look better than they have any right to'],
    ['milo', 'genuinely forgot how far it has come'],
    ['raven', 'putting them side by side is the only way to see it properly'],
  ],
  'd7337ecb-e992-4964-b46e-b28d8baebce2': [
    ['sneaky', 'this one gets brought up every single time and fair enough'],
    ['pip', 'nah the argument is over, this is it'],
    ['kaz', 'watched it twice already'],
  ],
  '6b162f64-a6da-4e5d-803b-977cf412fe58': [
    ['milo', 'been following this channel a while, always solid'],
    ['raven', 'good shout adding it here'],
  ],
  '5ffd787b-75a1-4ea4-affd-e8af984cc607': [
    ['pip', 'VOD clips hit different when you catch them live first'],
    ['sneaky', 'adding mine tonight'],
  ],
  'd572e72c-ef4f-4cd4-809f-88fa76d7ff1b': [
    ['kaz', 'first one up, someone has to start it'],
    ['milo', 'right, posting mine after this'],
    ['pip', 'board is going to fill up fast'],
  ],
}

async function post(videoId, userId, text) {
  const res = await fetch(`${BASE}/videos/${videoId}/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, userId, username: userId, userProfileImageUrl: '' }),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

let posted = 0
let failed = 0

for (const [videoId, lines] of Object.entries(THREADS)) {
  console.log(`\n${videoId}`)
  for (const [userId, text] of lines) {
    if (dryRun) {
      console.log(`  [dry] ${userId}: ${text}`)
      posted += 1
      continue
    }
    try {
      await post(videoId, userId, text)
      console.log(`  ok    ${userId}: ${text}`)
      posted += 1
    } catch (error) {
      console.log(`  FAIL  ${userId}: ${error.message}`)
      failed += 1
    }
  }
}

console.log(`\n${dryRun ? '[dry-run] would post' : 'posted'} ${posted} comments${failed ? `, ${failed} failed` : ''}`)
