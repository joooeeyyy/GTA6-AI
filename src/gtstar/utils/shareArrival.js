// Did this visitor arrive from a shared link, rather than from the board?
//
// Two signals, because either alone misses cases:
//
//   1. The share URL carries ?s=1 (ShareButton adds it), definitive when the
//      link was used as given.
//   2. Otherwise a cold load with no same-origin referrer, which catches a
//      URL copied out of the address bar, where the marker is absent but the
//      arrival is still external.
//
// Used to decide what a newcomer sees: a share arrival gets neither the
// opening montage nor the go-viral dialog, because they came to watch one
// specific clip. The pitch is embedded on that clip's page instead.
//
// Lived in ShareArrivalPrompt.jsx while that dialog existed. It is a plain
// predicate, not a component, so it belongs here now the dialog is gone.
export function isShareArrival(searchParams) {
  if (typeof window === 'undefined') return false

  // A shared link always points at a clip. This guard matters more than it
  // looks: the referrer check below is true for any direct visit — a typed
  // URL, a bookmark, a fresh tab — so without it the board itself counted as
  // a share arrival for most first-time visitors.
  if (!window.location.pathname.startsWith('/play/')) return false

  if (searchParams?.get('s') === '1') return true
  try {
    const referrer = document.referrer
    // No referrer at all is the common case for a link opened from a chat app.
    if (!referrer) return true
    return new URL(referrer).origin !== window.location.origin
  } catch {
    return true
  }
}
