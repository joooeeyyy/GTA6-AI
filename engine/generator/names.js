// Original place names from seeded syllable combination. Nothing here is drawn
// from any game, map or real city; the syllable tables are invented.

const ONSET = ['b', 'br', 'c', 'cr', 'd', 'dr', 'f', 'g', 'h', 'k', 'l', 'm', 'n', 'p', 'qu', 'r', 's', 'st', 't', 'tr', 'v', 'w', 'th', 'sh']
const NUCLEUS = ['a', 'e', 'i', 'o', 'u', 'ae', 'ia', 'ou', 'ei', 'ar', 'el', 'or']
const CODA = ['', '', 'n', 'r', 'l', 's', 'th', 'm', 'x', 'nd', 'rk', 'ld']
const PLACE_SUFFIX = ['ton', 'field', 'mere', 'wick', 'dale', 'haven', 'ridge', 'brook', 'gate', 'stead', 'more', 'port']

export function word(rng, syllables = 2) {
  let s = ''
  for (let i = 0; i < syllables; i++) s += rng.pick(ONSET) + rng.pick(NUCLEUS) + (i === syllables - 1 ? rng.pick(CODA) : '')
  return s[0].toUpperCase() + s.slice(1)
}

export function placeName(rng) {
  return rng.chance(0.5) ? word(rng, 1) + rng.pick(PLACE_SUFFIX) : word(rng, 2)
}

const CATEGORY_SUFFIX = {
  garage: ['Garage', 'Motors', 'Auto Works', 'Body Shop'],
  shop: ['Market', 'Goods', 'Supply', 'Emporium'],
  restaurant: ['Diner', 'Kitchen', 'Grill', 'Noodle Bar', 'Bakery'],
  hospital: ['General Hospital', 'Medical Center', 'Clinic'],
  police: ['Police Station', 'Precinct'],
  fuel: ['Fuel', 'Gas & Go', 'Service Station'],
  landmark: ['Tower', 'Monument', 'Observatory', 'Old Mill', 'Clock Hall'],
  safehouse: ['Safehouse', 'Hideout', 'Loft'],
  viewpoint: ['Lookout', 'Overlook', 'Point'],
  warehouse: ['Warehouse', 'Depot', 'Freight Yard'],
  park: ['Gardens', 'Commons', 'Green'],
}

export const POI_CATEGORIES = Object.keys(CATEGORY_SUFFIX)

export function poiName(rng, category) {
  return `${placeName(rng)} ${rng.pick(CATEGORY_SUFFIX[category] ?? ['Place'])}`
}

export function streetName(rng) {
  return `${word(rng, rng.chance(0.6) ? 1 : 2)} ${rng.pick(['Street', 'Avenue', 'Road', 'Lane', 'Boulevard', 'Way'])}`
}
