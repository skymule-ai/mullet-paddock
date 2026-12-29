import { LngLatBounds, type Map as MapLibreMap } from "maplibre-gl";

import type { DroneStatus } from "../../features/drones/droneTypes";
import { cardClearance } from "./cardClearance";

// One drone: zoom 17 keeps streets in view; closer, the view can be a blank patch. Several: a few
// metres apart they sit on top of each other at 17, and 19 parts them with some 100 m around.
const ONE_DRONE_ZOOM = 17;
const FLEET_ZOOM = 19;

export type PositionedDrone = DroneStatus & { lat: number; lon: number };

export function hasPosition(drone: DroneStatus): drone is PositionedDrone {
  return drone.global_position_valid && drone.lat !== null && drone.lon !== null;
}

/**
 * Frames every drone that has a position between the cards, with something of the place around them.
 * Without any it leaves the map as it is.
 */
export function fitFleet(map: MapLibreMap, drones: DroneStatus[], durationMs: number): void {
  const positioned = drones.filter(hasPosition);
  if (positioned.length === 0) return;
  const bounds = new LngLatBounds();
  for (const { lon, lat } of positioned) bounds.extend([lon, lat]);
  map.fitBounds(bounds, { padding: cardClearance(map), maxZoom: positioned.length > 1 ? FLEET_ZOOM : ONE_DRONE_ZOOM, duration: durationMs });
}
