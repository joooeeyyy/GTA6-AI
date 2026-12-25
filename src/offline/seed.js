// The data the app ships with, used until the user edits it locally.
import bundledLayers from '../data/layers.json'
import bundledMissions from '../data/missions.json'
import { readJson } from './storage.js'

// The bundled SVG at its native size, with the sample marker layers.
export const SEED_MAP = {
  mapImage: '/gtav-map.svg',
  mapWidth: 8837,
  mapHeight: 12432,
  tiles: null,
  layers: bundledLayers.layers || [],
}

export const SEED_MISSIONS = bundledMissions

/** Current map document (local edits win over the seed). */
export const currentMap = () => readJson('map.v1', null) || SEED_MAP
/** Current mission knowledge base (local edits win over the seed). */
export const currentMissions = () => readJson('missions.v1', null) || SEED_MISSIONS
