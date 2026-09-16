// Local metric frame for drawing. The builder keeps every shape in metres north and east of an
// anchor point, so rotations, radii and sigmas are plain numbers; it converts to WGS84 only to
// render and to write the spec. The projection mirrors PX4's MapProjection (azimuthal
// equidistant), exactly what the drone uses to place the spec in its own local NED frame
// (`ned_from_wgs84` in the ergodic framework), so drawn geometry survives the round trip.

/** WGS84 degrees in spec order, `[lat, lon]`. */
export type LatLon = [lat: number, lon: number];
/** Metres from the anchor, `[north, east]` (PX4 NED x and y). */
export type NorthEast = [north: number, east: number];
/** MapLibre/GeoJSON order, `[lon, lat]`. */
export type LngLat = [lon: number, lat: number];

/** PX4's CONSTANTS_RADIUS_OF_EARTH. */
export const EARTH_RADIUS_M = 6371000;

const RAD = Math.PI / 180;

/**
 * Projects a WGS84 point into metres around an anchor.
 *
 * @param point - Point to project, `[lat, lon]` degrees.
 * @param anchor - Projection origin, `[lat, lon]` degrees.
 * @returns `[north, east]` metres.
 */
export function toLocal(point: LatLon, anchor: LatLon): NorthEast {
  const lat = point[0] * RAD;
  const lon = point[1] * RAD;
  const refLat = anchor[0] * RAD;
  const refLon = anchor[1] * RAD;
  const cosDLon = Math.cos(lon - refLon);
  const arg = Math.min(1, Math.max(-1, Math.sin(refLat) * Math.sin(lat) + Math.cos(refLat) * Math.cos(lat) * cosDLon));
  const c = Math.acos(arg);
  const k = c > 0 ? c / Math.sin(c) : 1;
  return [
    EARTH_RADIUS_M * k * (Math.cos(refLat) * Math.sin(lat) - Math.sin(refLat) * Math.cos(lat) * cosDLon),
    EARTH_RADIUS_M * k * Math.cos(lat) * Math.sin(lon - refLon)
  ];
}

/**
 * Inverse of {@link toLocal} (PX4's MapProjection::reproject).
 *
 * @param point - `[north, east]` metres from the anchor.
 * @param anchor - Projection origin, `[lat, lon]` degrees.
 * @returns `[lat, lon]` degrees.
 */
export function toLatLon(point: NorthEast, anchor: LatLon): LatLon {
  const x = point[0] / EARTH_RADIUS_M;
  const y = point[1] / EARTH_RADIUS_M;
  const c = Math.hypot(x, y);
  if (c === 0) return [anchor[0], anchor[1]];
  const refLat = anchor[0] * RAD;
  const sinC = Math.sin(c);
  const cosC = Math.cos(c);
  const lat = Math.asin(cosC * Math.sin(refLat) + (x * sinC * Math.cos(refLat)) / c);
  const lon = anchor[1] * RAD + Math.atan2(y * sinC, c * Math.cos(refLat) * cosC - x * Math.sin(refLat) * sinC);
  return [lat / RAD, lon / RAD];
}

/**
 * Local metres to MapLibre's `[lon, lat]`.
 *
 * @param point - `[north, east]` metres from the anchor.
 * @param anchor - Projection origin, `[lat, lon]` degrees.
 * @returns `[lon, lat]` degrees.
 */
export function toLngLat(point: NorthEast, anchor: LatLon): LngLat {
  const [lat, lon] = toLatLon(point, anchor);
  return [lon, lat];
}
