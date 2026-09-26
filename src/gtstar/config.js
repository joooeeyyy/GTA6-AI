// Tunables for the GTstar landing.

// The community figure shown in the hero. It is a stated headline number, not
// a count derived from the backend — there is no public endpoint for unique
// visitors, and the clip feed only knows about people who have posted, which
// is a far smaller number than "gamers on the site".
//
// Kept here, in one place, so it can be corrected in one edit rather than
// hunted across three components. Override per-environment with
// VITE_COMMUNITY_SIZE.
//
// The stats beside it in the hero (gameplays, views) ARE real and computed
// from the feed, so they move on their own.
export const COMMUNITY_SIZE = Number(import.meta.env?.VITE_COMMUNITY_SIZE) || 10_000

/** "10K+" — the compact form used in copy. */
export const COMMUNITY_SIZE_LABEL = `${new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 0,
}).format(COMMUNITY_SIZE)}+`

// The board's reward, stated in one place so the rail, the board card and the
// clip page cannot drift into promising slightly different things. It is a
// commitment rather than a description of code, so it is worth being able to
// change every instance of it in one edit.
export const SPONSOR_NOTE = 'Top 10 get sponsored across GTstar socials — free'
