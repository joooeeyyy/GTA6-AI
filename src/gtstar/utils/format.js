// Number formatting, ported from outlaunch/web/app/utils/format.ts.

export function formatNumber(value) {
  return new Intl.NumberFormat('en-US').format(value || 0)
}

export function formatCompactNumber(value) {
  const safe = value || 0
  return new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: safe >= 1_000_000 ? 2 : 1,
  }).format(safe)
}

/** "3 hours ago". Ported from the helper inlined in GTstar's gameplay-feed. */
export function relativeTime(timestamp) {
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1_000))
  if (seconds < 60) return 'just now'
  const units = [
    [60, 'minute'],
    [60, 'hour'],
    [24, 'day'],
    [7, 'week'],
    [4.345, 'month'],
    [12, 'year'],
  ]
  let value = seconds
  let unit = 'second'
  for (const [divisor, name] of units) {
    if (value < divisor) break
    value = Math.floor(value / divisor)
    unit = name
  }
  return `${value} ${unit}${value === 1 ? '' : 's'} ago`
}
