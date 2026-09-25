// Gameplay vocabulary, ported from the GTstar repo (web/app/domain/gameplay.ts).
// TypeScript unions become plain arrays here — the components only ever need the
// runtime lists (to render filter chips and validate a query param), and the
// types themselves carried no behaviour.

/** @typedef {"youtube"|"twitch"|"tiktok"|"kick"|"facebook"} SocialPlatform */
/** @typedef {typeof gameCategories[number]} GameCategory */
/** @typedef {typeof gameplayCategories[number]} GameplayCategory */

export const gameCategories = [
  'fortnite',
  'call-of-duty',
  'minecraft',
  'roblox',
  'gta',
  'valorant',
  'league-of-legends',
  'apex-legends',
  'sports',
  'fighting',
  'racing',
  'strategy',
  'other',
]

export const gameplayCategories = [
  'gameplay',
  'highlights',
  'funny-moments',
  'walkthrough',
  'tutorial',
  'speedrun',
  'esports',
  'review',
  'challenge',
  'reaction',
  'news',
  'stream',
  'other',
]

/** Turns a category slug into the label shown on a chip: `funny-moments` → `Funny Moments`. */
export function categoryLabel(slug) {
  return slug
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}
