// Local collectible and mission progress — the offline replacement for the
// per-user Firestore progress document ({ found: { [itemId]: true } }).
//
// Progress is an event-sourced store (store.js), so every mark/unmark is in
// the log, a crash loses at most the in-flight event, and any past state can
// be reconstructed with store.replay({ untilSeq }).
//
// State (schema v2):
//   { profiles: { [profile]: { found: { [item]: seq }, missions: { [id]: seq } } } }
// Values are the sequence number of the event that set them — deterministic,
// unlike wall-clock timestamps, and still ordered.
//
// Schema history:
//   v1  events { type: 'found' | 'unfound', user, itemId }
//   v2  events { type: 'item.found' | 'item.lost', profile, item } plus
//       mission and profile events. v1 logs are upgraded on read.

import { openStore } from './store.js'

export const PROGRESS_SCHEMA = 2

export const progressMigrations = {
  events: {
    1: (ev) => ({
      type: ev.type === 'found' ? 'item.found' : ev.type === 'unfound' ? 'item.lost' : ev.type,
      profile: ev.user,
      item: ev.itemId,
    }),
  },
  state: {
    // v1 had no missions map.
    1: (s) => ({
      profiles: Object.fromEntries(Object.entries(s.profiles ?? {}).map(([k, p]) => [k, { found: p.found ?? {}, missions: {} }])),
    }),
  },
}

export const initialProgress = () => ({ profiles: {} })

const nonEmpty = (v, what) => {
  if (typeof v !== 'string' || v.length === 0 || v.length > 200) throw new Error(`progress event needs a non-empty ${what} string`)
}

/** Deterministic reducer. Validates fully before mutating. */
export function progressReducer(state, ev, { seq }) {
  if (!ev || typeof ev.type !== 'string') throw new Error('progress event needs a type')
  nonEmpty(ev.profile, 'profile')
  switch (ev.type) {
    case 'profile.create':
      state.profiles[ev.profile] ??= { found: {}, missions: {} }
      return state
    case 'profile.reset':
      state.profiles[ev.profile] = { found: {}, missions: {} }
      return state
    case 'item.found':
    case 'item.lost':
      nonEmpty(ev.item, 'item')
      break
    case 'mission.complete':
    case 'mission.reset':
      nonEmpty(ev.mission, 'mission')
      break
    default:
      throw new Error(`unknown progress event type "${ev.type}"`)
  }
  const p = state.profiles[ev.profile] ??= { found: {}, missions: {} }
  if (ev.type === 'item.found') p.found[ev.item] = seq
  else if (ev.type === 'item.lost') delete p.found[ev.item]
  else if (ev.type === 'mission.complete') p.missions[ev.mission] = seq
  else delete p.missions[ev.mission]
  return state
}

/** Open (or create) a progress store with convenience operations. */
export function openProgress(dir, opts = {}) {
  const store = openStore(dir, {
    reducer: progressReducer,
    initialState: initialProgress(),
    schemaVersion: PROGRESS_SCHEMA,
    migrations: progressMigrations,
    snapshotEvery: 500,
    ...opts,
  })
  const profileOf = (profile) => store.state.profiles[profile]

  return {
    store,
    get recoveryReport() { return store.recoveryReport },
    /** Idempotent: re-marking an item already found writes nothing. */
    markFound(profile, item) {
      if (profileOf(profile)?.found[item] !== undefined) return null
      return store.append({ type: 'item.found', profile, item })
    },
    unmarkFound(profile, item) {
      if (profileOf(profile)?.found[item] === undefined) return null
      return store.append({ type: 'item.lost', profile, item })
    },
    toggleFound(profile, item) {
      return profileOf(profile)?.found[item] !== undefined ? this.unmarkFound(profile, item) : this.markFound(profile, item)
    },
    completeMission(profile, mission) {
      if (profileOf(profile)?.missions[mission] !== undefined) return null
      return store.append({ type: 'mission.complete', profile, mission })
    },
    resetMission(profile, mission) {
      if (profileOf(profile)?.missions[mission] === undefined) return null
      return store.append({ type: 'mission.reset', profile, mission })
    },
    resetProfile(profile) { return store.append({ type: 'profile.reset', profile }) },
    isFound(profile, item) { return profileOf(profile)?.found[item] !== undefined },
    foundItems(profile) { return Object.keys(profileOf(profile)?.found ?? {}).sort() },
    completedMissions(profile) { return Object.keys(profileOf(profile)?.missions ?? {}).sort() },
    profiles() { return Object.keys(store.state.profiles).sort() },
    /** Counts against known catalogues (arrays of ids); unknown ids are ignored. */
    summary(profile, { items = [], missions = [] } = {}) {
      const p = profileOf(profile) ?? { found: {}, missions: {} }
      const found = items.filter((id) => p.found[id] !== undefined).length
      const done = missions.filter((id) => p.missions[id] !== undefined).length
      return {
        profile,
        itemsFound: found, itemsTotal: items.length, itemsPercent: items.length ? (100 * found) / items.length : 0,
        missionsCompleted: done, missionsTotal: missions.length,
      }
    },
    /**
     * Import the legacy cloud document shape { found: { [id]: true } } as
     * ordinary events, so migrated progress is replayable like any other.
     */
    importLegacy(profile, doc) {
      let n = 0
      for (const [item, v] of Object.entries(doc?.found ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
        if (v && this.markFound(profile, item) !== null) n++
      }
      return n
    },
    checkpoint() { return store.checkpoint() },
    close() { store.close() },
  }
}
