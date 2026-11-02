// The target density: evaluation for the heatmap, random generation, and the safety margin the
// drone grows obstacles by, so the builder can place modes the drone will accept.

import type { NorthEast } from "../geo";
import { footprint } from "./ellipsoid";
import { clearance, is3d, normalizeWeights, outline, type Blob, type CommandMode, type Draft, type Obstacle, type VehicleLimits } from "./draft";

/** Planar grid cell of the drone's tuned profile (`configs/uav_profile.yaml`). */
export const PLANAR_RESOLUTION_M = 0.15;
/** Voxel size of the 3D modes (`VOXEL_RESOLUTION_M` in `deploy/mission.py`). */
export const VOXEL_RESOLUTION_M = 0.5;
/** Most grid cells the drone compiles (`MAX_GRID_CELLS` in `deploy/mission.py`). */
export const MAX_GRID_CELLS = 2_000_000;

/**
 * How many cells (planar) or voxels (3D) the drone will rasterize the area into.
 *
 * @param draft - The mission; it must have an area.
 * @returns The cell count the drone compares against {@link MAX_GRID_CELLS}.
 */
export function gridCells(draft: Draft): number {
  if (!draft.area) return 0;
  const ring = outline(draft.area);
  const { commandMode, maxAltitudeM } = draft.settings;
  const resolution = is3d(commandMode) ? VOXEL_RESOLUTION_M : PLANAR_RESOLUTION_M;
  const span = (axis: 0 | 1) => Math.ceil((Math.max(...ring.map((p) => p[axis])) - Math.min(...ring.map((p) => p[axis]))) / resolution);
  const layers = is3d(commandMode) ? Math.ceil(maxAltitudeM / resolution) + 2 : 1;
  return span(0) * span(1) * layers;
}

/**
 * The stopping-distance margin the drone grows every obstacle and boundary by. Mirrors
 * `inflation_radius` in the ergodic framework's `deploy/grid.py`; keep the two in step.
 *
 * @param vehicle - The spec's vehicle limits.
 * @param mode - Command mode; 3D modes use coarser voxels with a longer half-diagonal.
 * @returns Metres.
 */
export function inflationRadius(vehicle: VehicleLimits, mode: CommandMode): number {
  const dimension = is3d(mode) ? 3 : 2;
  const resolution = is3d(mode) ? VOXEL_RESOLUTION_M : PLANAR_RESOLUTION_M;
  const speed = vehicle.max_speed_mps;
  return (
    vehicle.radius_m +
    vehicle.clearance_m +
    0.5 * Math.sqrt(dimension) * resolution +
    vehicle.tracking_allowance_m +
    speed * vehicle.reaction_time_s +
    (speed * speed) / (2 * vehicle.brake_accel_mps2)
  );
}

/**
 * Whether an obstacle blocks the flight at `altitude`. Planar missions cannot climb, so every
 * obstacle blocks them.
 *
 * @param obstacle - The obstacle.
 * @param draft - The mission (mode and margin).
 * @param altitude - Metres above the EKF origin.
 * @returns True when the obstacle, grown by the margin, reaches that altitude.
 */
export function blocksAt(obstacle: Obstacle, draft: Draft, altitude: number): boolean {
  const { commandMode, vehicle } = draft.settings;
  return !is3d(commandMode) || altitude - inflationRadius(vehicle, commandMode) < obstacle.height;
}

/**
 * Whether a 3D mission can fly over an obstacle below its ceiling (the rule the voxel grid applies).
 *
 * @param obstacle - The obstacle.
 * @param draft - The mission.
 * @returns False for every obstacle of a planar mission.
 */
export function overflyable(obstacle: Obstacle, draft: Draft): boolean {
  const { commandMode, vehicle, maxAltitudeM } = draft.settings;
  const margin = inflationRadius(vehicle, commandMode);
  return is3d(commandMode) && obstacle.height + margin < maxAltitudeM - margin;
}

/**
 * The horizontal mixture density at a point, weights normalized.
 *
 * @param point - Query point.
 * @param blobs - Mixture components.
 * @returns Probability density per square metre.
 */
export function mixtureDensity(point: NorthEast, blobs: Blob[]): number {
  return componentDensities(point, blobs).reduce((sum, density) => sum + density, 0);
}

/**
 * Each blob's weighted horizontal density at a point, weights normalized.
 *
 * @param point - Query point.
 * @param blobs - Mixture components.
 * @param footprints - Each blob's {@link footprint}, for callers sampling many points.
 * @returns One density per blob; they sum to {@link mixtureDensity}.
 */
export function componentDensities(point: NorthEast, blobs: Blob[], footprints = blobs.map(footprint)): number[] {
  const total = blobs.reduce((sum, blob) => sum + blob.weight, 0);
  if (total <= 0) return blobs.map(() => 0);
  return blobs.map((blob, index) => {
    const { sigmaMajor, sigmaMinor, bearing } = footprints[index];
    const dn = point[0] - blob.mean[0];
    const de = point[1] - blob.mean[1];
    const along = dn * Math.cos(bearing) + de * Math.sin(bearing);
    const across = -dn * Math.sin(bearing) + de * Math.cos(bearing);
    const exponent = (along / sigmaMajor) ** 2 + (across / sigmaMinor) ** 2;
    return ((blob.weight / total) * Math.exp(-0.5 * exponent)) / (2 * Math.PI * sigmaMajor * sigmaMinor);
  });
}

export interface DensityGrid {
  /** Row-major, row 0 at the north edge (image order). */
  values: Float32Array;
  /** Per sample, the index of the blob contributing most, for colouring. */
  dominant: Uint8Array;
  size: number;
  /** South-west corner of the grid, metres. */
  min: NorthEast;
  /** North-east corner of the grid, metres. */
  max: NorthEast;
  peak: number;
}

/**
 * Samples the mixture density over a box, for the heatmap.
 *
 * @param blobs - Mixture components.
 * @param min - South-west corner.
 * @param max - North-east corner.
 * @param size - Samples per side.
 * @returns The sampled grid and its peak.
 */
export function densityGrid(blobs: Blob[], min: NorthEast, max: NorthEast, size = 160): DensityGrid {
  const values = new Float32Array(size * size);
  const dominant = new Uint8Array(size * size);
  // Once per grid: this runs on every drag frame, over every sample.
  const footprints = blobs.map(footprint);
  let peak = 0;
  for (let row = 0; row < size; row++) {
    const north = max[0] - ((row + 0.5) / size) * (max[0] - min[0]);
    for (let column = 0; column < size; column++) {
      const east = min[1] + ((column + 0.5) / size) * (max[1] - min[1]);
      const components = componentDensities([north, east], blobs, footprints);
      const value = components.reduce((sum, density) => sum + density, 0);
      values[row * size + column] = value;
      dominant[row * size + column] = components.indexOf(Math.max(...components));
      peak = Math.max(peak, value);
    }
  }
  return { values, dominant, size, min, max, peak };
}

export interface RandomBlobOptions {
  count: number;
  sigmaMin: number;
  sigmaMax: number;
  altitudeMin: number;
  altitudeMax: number;
}

const MAX_ATTEMPTS = 1000;

/**
 * Random mixture components the drone will accept: every mean inside the area and clear of the
 * safety margin of each obstacle that blocks its altitude.
 *
 * @param draft - The mission; it must have an area.
 * @param options - How many components, and the sigma and altitude ranges.
 * @param random - Uniform [0, 1) source, injectable for tests.
 * @returns The components.
 * @throws Error when there is no area or no free space for a mean.
 */
export function randomBlobs(draft: Draft, options: RandomBlobOptions, random: () => number = Math.random): Blob[] {
  const area = draft.area;
  if (!area) throw new Error("Draw the environment first");
  const { commandMode, vehicle, maxAltitudeM } = draft.settings;
  const margin = inflationRadius(vehicle, commandMode);
  const ring = outline(area);
  const [minNorth, maxNorth] = [Math.min(...ring.map((p) => p[0])), Math.max(...ring.map((p) => p[0]))];
  const [minEast, maxEast] = [Math.min(...ring.map((p) => p[1])), Math.max(...ring.map((p) => p[1]))];
  const between = (low: number, high: number) => low + random() * (high - low);
  const low = is3d(commandMode) ? Math.max(options.altitudeMin, margin) : options.altitudeMin;
  const high = is3d(commandMode) ? Math.min(options.altitudeMax, maxAltitudeM - margin) : options.altitudeMax;

  return normalizeWeights(Array.from({ length: options.count }, () => {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const mean: NorthEast = [between(minNorth, maxNorth), between(minEast, maxEast)];
      const altitude = between(low, Math.max(low, high));
      const free =
        clearance(mean, area) <= -margin &&
        draft.obstacles.every((obstacle) => !blocksAt(obstacle, draft, altitude) || clearance(mean, obstacle) > margin);
      if (!free) continue;
      const tenth = (value: number) => Math.round(value * 10) / 10;
      const sigmaMajor = tenth(between(options.sigmaMin, options.sigmaMax));
      return {
        mean,
        altitude: tenth(altitude),
        sigmaMajor,
        sigmaMinor: tenth(between(options.sigmaMin, sigmaMajor)),
        sigmaVertical: tenth(between(0.5, 2)),
        bearing: between(0, Math.PI),
        pitch: 0,
        roll: 0,
        weight: tenth(between(1, 3))
      };
    }
    throw new Error("No free space left for a density mode: enlarge the area or remove obstacles");
  }));
}
