// 3D Gaussian ellipsoid: body axes, wireframe, and the move/rotate/stretch edits the overlay
// applies. Moving and rotating use the fixed north/east/up frame at the blob centre; stretching
// follows the blob's own axes, which the sigmas belong to. MapLibre cannot draw elevated lines,
// so these points are projected in useHeightHandles.

import type { Blob } from "./draft";

/** Metres north, east, up from the draft anchor. */
export type Vec3 = [number, number, number];
export type Axis = "major" | "minor" | "up";
/** The fixed frame the move arrows and rotation rings use. */
export type WorldAxis = "north" | "east" | "up";

export const WORLD_AXES: Record<WorldAxis, Vec3> = { north: [1, 0, 0], east: [0, 1, 0], up: [0, 0, 1] };
export type WireKind = "grid" | "equator" | "vertical" | "axis";

export interface Wire {
  kind: WireKind;
  /** Body axis this ellipse rotates around, or this line stretches. */
  axis?: Axis;
  points: Vec3[];
}

const SEGMENTS = 32;
const MERIDIANS = 8;
const PARALLELS = 5;
const MIN_SIGMA_M = 0.2;

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => {
  const length = Math.hypot(...a) || 1;
  return scale(a, 1 / length);
};

function mul(matrix: number[][], vector: Vec3): Vec3 {
  return [0, 1, 2].map((row) => matrix[row][0] * vector[0] + matrix[row][1] * vector[1] + matrix[row][2] * vector[2]) as Vec3;
}

function matMul(left: number[][], right: number[][]): number[][] {
  return [0, 1, 2].map((row) => [0, 1, 2].map((column) => left[row][0] * right[0][column] + left[row][1] * right[1][column] + left[row][2] * right[2][column]));
}

/**
 * R = R_yaw(bearing) · R_pitch · R_roll, mapping body (major, minor, up) into NEU.
 * Positive pitch lifts the major axis; positive roll lifts the minor axis.
 */
export function rotationMatrix(blob: Pick<Blob, "bearing" | "pitch" | "roll">): number[][] {
  const cy = Math.cos(blob.bearing);
  const sy = Math.sin(blob.bearing);
  const cp = Math.cos(blob.pitch);
  const sp = Math.sin(blob.pitch);
  const cr = Math.cos(blob.roll);
  const sr = Math.sin(blob.roll);
  const yaw = [
    [cy, -sy, 0],
    [sy, cy, 0],
    [0, 0, 1]
  ];
  const pitch = [
    [cp, 0, -sp],
    [0, 1, 0],
    [sp, 0, cp]
  ];
  const roll = [
    [1, 0, 0],
    [0, cr, -sr],
    [0, sr, cr]
  ];
  return matMul(yaw, matMul(pitch, roll));
}

/** Whether a blob's sigmas and bearing differ from the ellipse it shows on the ground. */
export function isTilted(blob: Pick<Blob, "pitch" | "roll">): boolean {
  return blob.pitch !== 0 || blob.roll !== 0;
}

/**
 * The blob's horizontal marginal: what a planar mission flies and the 2D map draws. Matches
 * `covariance[:2, :2]` of `compile_mission` in the ergodic framework's `deploy/mission.py`; keep
 * the two in step.
 *
 * @param blob - The Gaussian.
 * @returns The footprint's largest and smallest spread, in metres, and the bearing of the largest.
 */
export function footprint(blob: Blob): Pick<Blob, "sigmaMajor" | "sigmaMinor" | "bearing"> {
  // Not only a shortcut: eigenvectors would lose the bearing of a circle and swap minor > major.
  if (!isTilted(blob)) return { sigmaMajor: blob.sigmaMajor, sigmaMinor: blob.sigmaMinor, bearing: blob.bearing };
  const rotation = rotationMatrix(blob);
  const variances = [blob.sigmaMajor ** 2, blob.sigmaMinor ** 2, blob.sigmaVertical ** 2];
  const covariance = (row: number, column: number) => variances.reduce((sum, variance, axis) => sum + rotation[row][axis] * rotation[column][axis] * variance, 0);
  const [north, cross, east] = [covariance(0, 0), covariance(0, 1), covariance(1, 1)];
  const middle = (north + east) / 2;
  const radius = Math.hypot((north - east) / 2, cross);
  return { sigmaMajor: Math.sqrt(middle + radius), sigmaMinor: Math.sqrt(middle - radius), bearing: Math.atan2(2 * cross, north - east) / 2 };
}

export function eulerFromMatrix(matrix: number[][]): Pick<Blob, "bearing" | "pitch" | "roll"> {
  const pitch = Math.asin(Math.min(1, Math.max(-1, matrix[2][0])));
  const cosine = Math.cos(pitch);
  if (Math.abs(cosine) < 1e-6) {
    return { bearing: Math.atan2(-matrix[0][1], matrix[1][1]), pitch, roll: 0 };
  }
  return { bearing: Math.atan2(matrix[1][0], matrix[0][0]), pitch, roll: Math.atan2(matrix[2][1], matrix[2][2]) };
}

/**
 * Unit body axes of a blob in NEU.
 *
 * @param blob - The Gaussian.
 * @returns Major, minor and up.
 */
export function blobAxes(blob: Blob): Record<Axis, Vec3> {
  const matrix = rotationMatrix(blob);
  return { major: mul(matrix, [1, 0, 0]), minor: mul(matrix, [0, 1, 0]), up: mul(matrix, [0, 0, 1]) };
}

/** Centre of the ellipsoid, `[north, east, altitude]`. */
export function blobCenter(blob: Blob): Vec3 {
  return [blob.mean[0], blob.mean[1], blob.altitude];
}

function sigma(blob: Blob, axis: Axis): number {
  if (axis === "major") return blob.sigmaMajor;
  if (axis === "minor") return blob.sigmaMinor;
  return blob.sigmaVertical;
}

/**
 * The +1σ tip of one principal axis.
 *
 * @param blob - The Gaussian.
 * @param axis - Which axis.
 * @returns NEU metres.
 */
export function axisTip(blob: Blob, axis: Axis): Vec3 {
  return add(blobCenter(blob), scale(blobAxes(blob)[axis], sigma(blob, axis)));
}

/**
 * Circle of a rotation ring: centred on the blob, in the plane normal to `hinge`.
 *
 * @param blob - The Gaussian.
 * @param hinge - Unit axis the ring rotates around.
 * @param radius - Metres.
 * @returns Closed polyline in NEU metres.
 */
export function rotationRing(blob: Blob, hinge: Vec3, radius: number): Vec3[] {
  const [first, second] = planeBasis(hinge);
  const center = blobCenter(blob);
  const points = Array.from({ length: SEGMENTS }, (_, i) => {
    const angle = (2 * Math.PI * i) / SEGMENTS;
    return add(center, add(scale(first, radius * Math.cos(angle)), scale(second, radius * Math.sin(angle))));
  });
  return [...points, points[0]];
}

function ellipse(blob: Blob, first: Axis, second: Axis): Vec3[] {
  const center = blobCenter(blob);
  const axes = blobAxes(blob);
  const points = Array.from({ length: SEGMENTS }, (_, i) => {
    const angle = (2 * Math.PI * i) / SEGMENTS;
    return add(center, add(scale(axes[first], sigma(blob, first) * Math.cos(angle)), scale(axes[second], sigma(blob, second) * Math.sin(angle))));
  });
  return [...points, points[0]];
}

function surfacePoint(blob: Blob, theta: number, phi: number): Vec3 {
  const axes = blobAxes(blob);
  const offset = add(
    add(scale(axes.major, blob.sigmaMajor * Math.sin(theta) * Math.cos(phi)), scale(axes.minor, blob.sigmaMinor * Math.sin(theta) * Math.sin(phi))),
    scale(axes.up, blob.sigmaVertical * Math.cos(theta))
  );
  return add(blobCenter(blob), offset);
}

/**
 * Pale grid, three principal-plane 1σ ellipses, and three axes through the centre.
 *
 * @param blob - The Gaussian.
 * @returns Polylines to project onto the map.
 */
export function wireframe(blob: Blob): Wire[] {
  const center = blobCenter(blob);
  const axes = blobAxes(blob);
  const grid: Wire[] = [];
  for (let meridian = 0; meridian < MERIDIANS; meridian++) {
    const phi = (2 * Math.PI * meridian) / MERIDIANS;
    grid.push({ kind: "grid", points: Array.from({ length: SEGMENTS + 1 }, (_, i) => surfacePoint(blob, (Math.PI * i) / SEGMENTS, phi)) });
  }
  for (let parallel = 1; parallel <= PARALLELS; parallel++) {
    const theta = (Math.PI * parallel) / (PARALLELS + 1);
    const points = Array.from({ length: SEGMENTS }, (_, i) => surfacePoint(blob, theta, (2 * Math.PI * i) / SEGMENTS));
    grid.push({ kind: "grid", points: [...points, points[0]] });
  }
  return [
    ...grid,
    { kind: "equator", axis: "up", points: ellipse(blob, "major", "minor") },
    { kind: "vertical", axis: "minor", points: ellipse(blob, "major", "up") },
    { kind: "vertical", axis: "major", points: ellipse(blob, "minor", "up") },
    { kind: "axis", axis: "major", points: [add(center, scale(axes.major, -blob.sigmaMajor)), add(center, scale(axes.major, blob.sigmaMajor))] },
    { kind: "axis", axis: "minor", points: [add(center, scale(axes.minor, -blob.sigmaMinor)), add(center, scale(axes.minor, blob.sigmaMinor))] },
    { kind: "axis", axis: "up", points: [add(center, scale(axes.up, -blob.sigmaVertical)), add(center, scale(axes.up, blob.sigmaVertical))] }
  ];
}

function rodrigues(vector: Vec3, axis: Vec3, angle: number): Vec3 {
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return add(add(scale(vector, cosine), scale(cross(axis, vector), sine)), scale(axis, dot(axis, vector) * (1 - cosine)));
}

/**
 * Rotates the blob around an axis through its centre.
 *
 * @param blob - The Gaussian.
 * @param hinge - Unit axis in NEU, e.g. one of {@link WORLD_AXES}.
 * @param delta - Radians, right-handed in NEU.
 * @returns The blob with updated bearing/pitch/roll.
 */
export function rotateBlob(blob: Blob, hinge: Vec3, delta: number): Blob {
  const frame = blobAxes(blob);
  const major = rodrigues(frame.major, hinge, delta);
  const minor = rodrigues(frame.minor, hinge, delta);
  const up = rodrigues(frame.up, hinge, delta);
  return {
    ...blob,
    ...eulerFromMatrix([
      [major[0], minor[0], up[0]],
      [major[1], minor[1], up[1]],
      [major[2], minor[2], up[2]]
    ])
  };
}

/**
 * Sets one principal sigma from a dragged tip.
 *
 * @param blob - The Gaussian.
 * @param axis - Which sigma.
 * @param value - Metres; clamped to a minimum.
 * @returns The blob.
 */
export function stretchBlob(blob: Blob, axis: Axis, value: number): Blob {
  const sigmaValue = Math.max(MIN_SIGMA_M, value);
  if (axis === "major") return { ...blob, sigmaMajor: sigmaValue };
  if (axis === "minor") return { ...blob, sigmaMinor: sigmaValue };
  return { ...blob, sigmaVertical: sigmaValue };
}

/**
 * Slides the blob along a direction.
 *
 * @param blob - The Gaussian.
 * @param direction - Unit direction in NEU, e.g. one of {@link WORLD_AXES}.
 * @param metres - Signed displacement.
 * @returns The blob with updated mean and altitude.
 */
export function translateBlob(blob: Blob, direction: Vec3, metres: number): Blob {
  const [north, east, up] = scale(direction, metres);
  return { ...blob, mean: [blob.mean[0] + north, blob.mean[1] + east], altitude: blob.altitude + up };
}

/** A unit vector in the plane perpendicular to `axis`. */
export function planeBasis(axis: Vec3): [Vec3, Vec3] {
  const first = norm(cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  return [first, cross(axis, first)];
}

export interface Pixel {
  x: number;
  y: number;
}

/**
 * Angle of the pointer around `axis` at `origin`, from the plane's first basis vector.
 *
 * @param origin - Plane centre, NEU.
 * @param axis - Plane normal, unit.
 * @param pointer - Screen position.
 * @param project - NEU to pixels.
 * @returns Radians, or `null` when the plane is edge-on.
 */
export function angleAtPointer(origin: Vec3, axis: Vec3, pointer: Pixel, project: (point: Vec3) => Pixel | null): number | null {
  const [first, second] = planeBasis(axis);
  const center = project(origin);
  const along = project(add(origin, first));
  const across = project(add(origin, second));
  if (!center || !along || !across) return null;
  const e1 = { x: along.x - center.x, y: along.y - center.y };
  const e2 = { x: across.x - center.x, y: across.y - center.y };
  const det = e1.x * e2.y - e1.y * e2.x;
  if (Math.abs(det) < 1e-6) return null;
  const d = { x: pointer.x - center.x, y: pointer.y - center.y };
  return Math.atan2((e1.x * d.y - e1.y * d.x) / det, (d.x * e2.y - d.y * e2.x) / det);
}
