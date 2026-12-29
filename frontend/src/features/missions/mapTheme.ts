// Every colour drawn on the map, for the code that needs literals: MapLibre paint properties, SVG
// attributes and the heatmap pixels cannot read the CSS variables in styles/tokens.css. All of them
// are picked to read on the dark basemap.

export const BASEMAP = {
  background: "#111214",
  landcover: "#141617",
  park: "#151a16",
  water: "#08090b",
  waterway: "#0d1014",
  road: "#2c2e33",
  building: "#212327",
  label: "#a1a1aa",
  labelHalo: "#000000"
} as const;

export const MISSION = {
  area: "#93c5fd",
  obstacle: "#f87171",
  overflyable: "#fbbf24",
  density: "#c4b5fd",
  selected: "#ffffff",
  handleFill: "#000000",
  handleCenter: "#ffffff",
  handleMidpoint: "#52525b",
  handleRotate: "#fbbf24",
  handleBlobStroke: "#000000"
} as const;

/** Blob colours by position, clear of the area blue, the obstacle red and the fly-over amber. */
export const BLOB_COLORS = ["#a78bfa", "#2dd4bf", "#f472b6", "#a3e635", "#22d3ee", "#e879f9", "#818cf8", "#4ade80", "#fb7185", "#38bdf8"] as const;

/** A drone's arrow and trail: identity comes from its label, so colour only marks the selected one. */
export const DRONE = { idle: "#a1a1aa", selected: "#ffffff" } as const;

/**
 * Skymule, a drone's identity colour (features/drones/droneColor.ts). It grows from the blue and violet
 * of the chat's light; the first four stay apart for the common kinds of colour blindness (checked by
 * computation), the rest for normal vision, so a drone's name is always beside its colour.
 */
export const SKYMULE = [
  "#3b82f6", // blue
  "#d0a2ff", // violet
  "#22c55e", // green
  "#ffe45c", // yellow
  "#f97316", // orange
  "#ec4899", // pink
  "#06b6d4" // cyan
] as const;

/** The 3D gizmo's world axes, in the usual north-red, east-green, up-blue. */
export const GIZMO = { north: "#f87171", east: "#4ade80", up: "#60a5fa", tip: "#ffffff" } as const;
