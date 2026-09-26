// Announcements shown in the notification tray.
//
// These are GTstar speaking to the reader — product news, not activity. They
// are deliberately kept apart from the Firestore `notifications` collection,
// which holds real per-user events, and each carries `kind: 'announcement'`
// so the UI can label the source. A message from the platform dressed up as
// something another person did would be the fake-engagement problem again,
// just wearing a different hat.
//
// Editing copy here changes it everywhere the tray renders, on both layouts.
import { SPONSOR_NOTE } from '../config.js'

export const ANNOUNCEMENTS = [
  {
    id: 'announce-social-ads',
    kind: 'announcement',
    tone: 'reward',
    icon: 'social',
    title: 'Free ads on our socials',
    body: `Collect upvotes and climb the weekly board. ${SPONSOR_NOTE} — we run your clip on TikTok and Facebook at no cost.`,
    actionLabel: 'See the board',
    to: '/this-week',
  },
  {
    id: 'announce-discord',
    kind: 'announcement',
    tone: 'community',
    icon: 'discord',
    title: 'Join the GTstar Discord',
    body: 'Find people to play with, get your clips watched before they hit the board, and hear about drops first.',
    actionLabel: 'Open Discord',
    // Resolved at render from config/community.js, so a rotated invite does
    // not have to be changed in two files.
    external: 'discord',
  },
]
