// Marker taxonomy shared by the map, the add-marker dialog and the sidebar.

// Marker types offered in the add dialog → the layer each lands in (created on
// demand if it doesn't exist yet).
export const MARKER_TYPES = [
  { type: 'collectible', id: 'collectibles', label: 'Collectibles', color: '#22d3ee' },
  { type: 'car', id: 'cars', label: 'Cars', color: '#f59e0b' },
  { type: 'weapon', id: 'weapons', label: 'Weapons', color: '#ef4444', icon: '🔫' },
  { type: 'mission', id: 'missions', label: 'Missions', color: '#a855f7' },
]

export const MISSION_SUBTYPES = [
  { id: 'main', label: 'Main Story Mission', icon: '💀', desc: 'Core story progression missions' },
  { id: 'side', label: 'Side Quest', icon: '❓', desc: 'Optional encounters and stranger missions' },
  { id: 'hobby', label: 'Hobbies', icon: '🎯', desc: 'Activities, sports, and pass-times' },
]
