// The ergodic mission being drawn, and every edit the map tools make to it. All geometry is in
// metres north/east of `Draft.anchor` (see ../geo.ts); every function here is pure, so the undo
// history can hold plain snapshots.

import type { LatLon, NorthEast } from "../geo";
import { BLOB_COLORS } from "../mapTheme";
import { footprint, isTilted } from "./ellipsoid";

// `trajectory` modes send the planned position with velocity feedforward, so PX4 corrects the
// tracking error; the velocity and acceleration modes leave it uncorrected.
export const COMMAND_MODES = ["trajectory", "velocity", "acceleration", "trajectory_3d", "velocity_3d", "acceleration_3d"] as const;
export type CommandMode = (typeof COMMAND_MODES)[number];

/** A rectangle; `rotation` is the bearing of its length axis, radians clockwise from north. */
export interface Rect {
  kind: "rect";
  center: NorthEast;
  width: number;
  length: number;
  rotation: number;
}

export interface Circle {
  kind: "circle";
  center: NorthEast;
  radius: number;
}

export interface Polygon {
  kind: "polygon";
  points: NorthEast[];
}

export type Shape = Rect | Circle | Polygon;
/** The area is a geofence polygon, so it is never a circle. */
export type AreaShape = Rect | Polygon;
/**
 * An obstacle footprint and its height above the EKF origin, in metres. `fromMap` marks a
 * building imported from the basemap, which the builder replaces whenever the area changes;
 * `heightOverride` marks one whose height the operator corrected, which that refresh keeps.
 */
export type Obstacle = Shape & { height: number; fromMap?: boolean; heightOverride?: boolean };

/** One Gaussian of the target density. */
export interface Blob {
  mean: NorthEast;
  /** Metres above the EKF origin. */
  altitude: number;
  sigmaMajor: number;
  sigmaMinor: number;
  sigmaVertical: number;
  /** Bearing of the major axis, radians clockwise from north. */
  bearing: number;
  /** Tilt of the major axis toward up, radians. */
  pitch: number;
  /** Tilt of the minor axis toward up, radians. */
  roll: number;
  /** Share of the mixture; the builder keeps the weights of all blobs summing to 1. */
  weight: number;
}

/** The spec's `vehicle` block, keyed as the drone reads it. */
export interface VehicleLimits {
  radius_m: number;
  clearance_m: number;
  tracking_allowance_m: number;
  max_speed_mps: number;
  max_accel_mps2: number;
  brake_accel_mps2: number;
  reaction_time_s: number;
  /** Vertical speed limit of the 3D modes; keep it within mullet_core's max_vz_ned_mps. */
  max_vertical_speed_mps: number;
}

export interface MissionSettings {
  missionId: string;
  commandMode: CommandMode;
  durationS: number;
  maxAltitudeM: number;
  vehicle: VehicleLimits;
}

export interface Draft {
  anchor: LatLon;
  area: AreaShape | null;
  obstacles: Obstacle[];
  blobs: Blob[];
  settings: MissionSettings;
}

/** What a map handle grabs; `index` is the vertex, edge or item it belongs to. */
export type HandleKind = "vertex" | "midpoint" | "center" | "rotate" | "radius" | "major" | "minor";

export interface Handle {
  kind: HandleKind;
  index: number;
  position: NorthEast;
}

/** An obstacle or Gaussian of the draft, by its position in the list. */
export interface ItemRef {
  layer: "obstacle" | "blob";
  index: number;
}

const CIRCLE_SEGMENTS = 64;
export const MIN_SIZE_M = 0.5;
export const MIN_SIGMA_M = 0.2;
export const MAX_SIGMA_M = 200;
export const MIN_OBSTACLE_HEIGHT_M = 0.1;
export const MIN_BLOB_ALTITUDE_M = 0.1;
// A blob is grabbed within its dashed 2-sigma ring.
const PICK_SIGMAS = 2;

// --- Vectors ---------------------------------------------------------------------------------

const add = (a: NorthEast, b: NorthEast): NorthEast => [a[0] + b[0], a[1] + b[1]];
const sub = (a: NorthEast, b: NorthEast): NorthEast => [a[0] - b[0], a[1] - b[1]];
const scale = (a: NorthEast, k: number): NorthEast => [a[0] * k, a[1] * k];
const dot = (a: NorthEast, b: NorthEast): number => a[0] * b[0] + a[1] * b[1];
/** Unit vector along a bearing, and the one 90 degrees clockwise from it. */
const axes = (bearing: number): [NorthEast, NorthEast] => [
  [Math.cos(bearing), Math.sin(bearing)],
  [-Math.sin(bearing), Math.cos(bearing)]
];

/**
 * Euclidean distance between two local points.
 *
 * @param a - First point.
 * @param b - Second point.
 * @returns Metres.
 */
export function distance(a: NorthEast, b: NorthEast): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

// --- Defaults --------------------------------------------------------------------------------

/**
 * An empty mission around an anchor, with the vehicle limits of the framework's README example.
 *
 * @param anchor - Local frame origin, `[lat, lon]`.
 * @param now - Clock used to name the mission.
 * @returns The draft.
 */
export function newDraft(anchor: LatLon, now: Date = new Date()): Draft {
  const stamp = now.toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
  return {
    anchor,
    area: null,
    obstacles: [],
    blobs: [],
    settings: {
      missionId: `mission-${stamp}`,
      commandMode: "trajectory",
      durationS: 300,
      maxAltitudeM: 12,
      vehicle: {
        radius_m: 0.45,
        clearance_m: 0.15,
        tracking_allowance_m: 0.2,
        max_speed_mps: 1.5,
        max_accel_mps2: 3.0,
        brake_accel_mps2: 3.0,
        reaction_time_s: 0.1,
        max_vertical_speed_mps: 0.5
      }
    }
  };
}

/**
 * Whether a command mode flies in 3D (voxel grid, z commanded).
 *
 * @param mode - The spec's command mode.
 * @returns True for the `_3d` modes.
 */
export function is3d(mode: CommandMode): boolean {
  return mode.endsWith("_3d");
}

/**
 * Radians to degrees, for the fields an operator reads.
 *
 * @param radians - An angle.
 * @returns Degrees.
 */
export function toDegrees(radians: number): number {
  return (radians * 180) / Math.PI;
}

/**
 * Degrees to radians, as the draft stores angles.
 *
 * @param degrees - An angle.
 * @returns Radians.
 */
export function fromDegrees(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Whether two references name the same item.
 *
 * @param a - A reference, or `null`.
 * @param b - The reference to compare with.
 * @returns True for the same layer and position.
 */
export function sameItem(a: ItemRef | null, b: ItemRef): boolean {
  return a?.layer === b.layer && a.index === b.index;
}

// --- Geometry --------------------------------------------------------------------------------

/**
 * The closed outline of a shape, without repeating the first point.
 *
 * @param shape - Any shape.
 * @returns Corners (rect), vertices (polygon) or a 64-gon (circle).
 */
export function outline(shape: Shape): NorthEast[] {
  switch (shape.kind) {
    case "rect": {
      const [u, v] = axes(shape.rotation);
      const h = scale(u, shape.length / 2);
      const w = scale(v, shape.width / 2);
      // Clockwise from the far-left corner, so corner i and i + 2 are opposite.
      return [sub(add(shape.center, h), w), add(add(shape.center, h), w), add(sub(shape.center, h), w), sub(sub(shape.center, h), w)];
    }
    case "polygon":
      return shape.points;
    case "circle":
      return Array.from({ length: CIRCLE_SEGMENTS }, (_, i) => {
        const angle = (2 * Math.PI * i) / CIRCLE_SEGMENTS;
        return [shape.center[0] + shape.radius * Math.cos(angle), shape.center[1] + shape.radius * Math.sin(angle)];
      });
  }
}

/**
 * The point a shape is moved and deleted by.
 *
 * @param shape - Any shape.
 * @returns Centre for rects and circles, vertex average for polygons.
 */
export function centerOf(shape: Shape): NorthEast {
  if (shape.kind !== "polygon") return shape.center;
  const sum = shape.points.reduce((total, point) => add(total, point), [0, 0] as NorthEast);
  return scale(sum, 1 / shape.points.length);
}

/**
 * Even-odd point-in-polygon test, the same rule the drone rasterizes with.
 *
 * @param point - Query point.
 * @param ring - Closed polygon.
 * @returns Whether the point is inside.
 */
export function insidePolygon(point: NorthEast, ring: NorthEast[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xa, ya] = ring[i];
    const [xb, yb] = ring[j];
    if (ya > point[1] !== yb > point[1] && point[0] < xa + ((point[1] - ya) * (xb - xa)) / (yb - ya)) inside = !inside;
  }
  return inside;
}

/**
 * Distance from a point to a segment.
 *
 * @param point - Query point.
 * @param a - Segment start.
 * @param b - Segment end.
 * @returns Metres.
 */
export function distanceToSegment(point: NorthEast, a: NorthEast, b: NorthEast): number {
  const ab = sub(b, a);
  const length = dot(ab, ab);
  const t = length === 0 ? 0 : Math.min(1, Math.max(0, dot(sub(point, a), ab) / length));
  return distance(point, add(a, scale(ab, t)));
}

/**
 * Signed clearance from a point to a shape's boundary.
 *
 * @param point - Query point.
 * @param shape - Any shape.
 * @returns Metres outside the shape; negative inside.
 */
export function clearance(point: NorthEast, shape: Shape): number {
  if (shape.kind === "circle") return distance(point, shape.center) - shape.radius;
  const ring = outline(shape);
  const edge = Math.min(...ring.map((a, i) => distanceToSegment(point, a, ring[(i + 1) % ring.length])));
  return insidePolygon(point, ring) ? -edge : edge;
}

/**
 * Whether no two non-adjacent edges of a closed polygon cross; the drone refuses an area that does.
 *
 * @param ring - Closed polygon.
 * @returns True for a simple polygon.
 */
export function isSimple(ring: NorthEast[]): boolean {
  const turn = (o: NorthEast, a: NorthEast, b: NorthEast) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const [p, q, r, t] = [ring[i], ring[(i + 1) % n], ring[j], ring[(j + 1) % n]];
      if (turn(p, q, r) * turn(p, q, t) < 0 && turn(r, t, p) * turn(r, t, q) < 0) return false;
    }
  }
  return true;
}

/**
 * The item a click on the map lands on, among those the step edits.
 *
 * @param draft - The mission.
 * @param layer - `obstacle` or `blob`; the environment and mission steps pass `null`.
 * @param point - Where the click landed.
 * @returns The first obstacle containing the point (drawn ones list before buildings), or the blob
 *   whose 2-sigma ellipse holds it most tightly; `null` when none does.
 */
export function pickItem(draft: Draft, layer: ItemRef["layer"] | null, point: NorthEast): ItemRef | null {
  if (layer === "obstacle") {
    const index = draft.obstacles.findIndex((obstacle) => clearance(point, obstacle) <= 0);
    return index >= 0 ? { layer, index } : null;
  }
  if (layer === "blob") {
    let picked: ItemRef | null = null;
    let tightest = PICK_SIGMAS;
    draft.blobs.forEach((blob, index) => {
      const { sigmaMajor, sigmaMinor, bearing } = footprint(blob);
      const [u, v] = axes(bearing);
      const offset = sub(point, blob.mean);
      const sigmas = Math.hypot(dot(offset, u) / sigmaMajor, dot(offset, v) / sigmaMinor);
      if (sigmas <= tightest) {
        tightest = sigmas;
        picked = { layer, index };
      }
    });
    return picked;
  }
  return null;
}

// --- Handles ---------------------------------------------------------------------------------

/**
 * The draggable handles of a shape.
 *
 * @param shape - Any shape.
 * @returns Vertices, edge midpoints and the centre; rects add a rotation knob, circles a radius handle.
 */
export function shapeHandles(shape: Shape): Handle[] {
  const center: Handle = { kind: "center", index: 0, position: centerOf(shape) };
  if (shape.kind === "circle") {
    return [center, { kind: "radius", index: 0, position: [shape.center[0], shape.center[1] + shape.radius] }];
  }
  const ring = outline(shape);
  const handles: Handle[] = ring.flatMap((point, index) => [
    { kind: "vertex" as const, index, position: point },
    { kind: "midpoint" as const, index, position: scale(add(point, ring[(index + 1) % ring.length]), 0.5) }
  ]);
  handles.push(center);
  if (shape.kind === "rect") {
    const [u] = axes(shape.rotation);
    handles.push({ kind: "rotate", index: 0, position: add(shape.center, scale(u, shape.length / 2 + Math.max(2, shape.length * 0.25))) });
  }
  return handles;
}

/**
 * The handles of a density blob, on its 2-sigma ellipse.
 *
 * @param blob - The blob.
 * @returns Centre, major-axis and minor-axis handles.
 */
export function blobHandles(blob: Blob): Handle[] {
  const center: Handle = { kind: "center", index: 0, position: blob.mean };
  // A tilted blob's sigmas no longer match its ring: the inspector and the 3D gizmo edit those.
  if (isTilted(blob)) return [center];
  const [u, v] = axes(blob.bearing);
  return [
    center,
    { kind: "major", index: 0, position: add(blob.mean, scale(u, 2 * blob.sigmaMajor)) },
    { kind: "minor", index: 0, position: add(blob.mean, scale(v, 2 * blob.sigmaMinor)) }
  ];
}

// --- Shape edits -----------------------------------------------------------------------------

/**
 * Turns a rect into the polygon of its corners, which every vertex-level edit works on.
 *
 * @param shape - Any area or obstacle footprint that has vertices.
 * @returns A polygon.
 */
export function toPolygon(shape: Rect | Polygon): Polygon {
  return { kind: "polygon", points: outline(shape) };
}

/**
 * Prepares a drag: grabbing an edge midpoint inserts a vertex there and hands back that vertex.
 *
 * @param shape - The shape being grabbed.
 * @param handle - The handle grabbed.
 * @returns The shape to drag and the handle that now follows the pointer.
 */
export function beginDrag<S extends Shape>(shape: S, handle: Handle): { shape: S | Polygon; handle: Handle } {
  if (handle.kind !== "midpoint" || shape.kind === "circle") return { shape, handle };
  const points = [...outline(shape)];
  points.splice(handle.index + 1, 0, handle.position);
  return { shape: { kind: "polygon", points }, handle: { kind: "vertex", index: handle.index + 1, position: handle.position } };
}

/**
 * Moves one handle of a shape to a new position.
 *
 * @param shape - The shape (after {@link beginDrag}).
 * @param handle - The handle being dragged.
 * @param to - Pointer position.
 * @returns The edited shape; rect corners resize it with the opposite corner fixed.
 */
export function moveShapeHandle<S extends Shape>(shape: S, handle: Handle, to: NorthEast): S {
  if (handle.kind === "center") {
    const delta = sub(to, centerOf(shape));
    if (shape.kind === "polygon") return { ...shape, points: shape.points.map((point) => add(point, delta)) };
    return { ...shape, center: add(shape.center, delta) };
  }
  if (shape.kind === "circle") {
    return handle.kind === "radius" ? { ...shape, radius: Math.max(MIN_SIZE_M / 2, distance(shape.center, to)) } : shape;
  }
  if (shape.kind === "polygon") {
    if (handle.kind !== "vertex") return shape;
    return { ...shape, points: shape.points.map((point, index) => (index === handle.index ? to : point)) };
  }
  if (handle.kind === "rotate") {
    return { ...shape, rotation: Math.atan2(to[1] - shape.center[1], to[0] - shape.center[0]) };
  }
  if (handle.kind !== "vertex") return shape;
  const opposite = outline(shape)[(handle.index + 2) % 4];
  const [u, v] = axes(shape.rotation);
  const diagonal = sub(to, opposite);
  return {
    ...shape,
    center: scale(add(to, opposite), 0.5),
    length: Math.max(MIN_SIZE_M, Math.abs(dot(diagonal, u))),
    width: Math.max(MIN_SIZE_M, Math.abs(dot(diagonal, v)))
  };
}

/**
 * Removes a vertex, keeping at least a triangle.
 *
 * @param shape - A rect or polygon.
 * @param index - Vertex index in {@link outline} order.
 * @returns The shape without that vertex, or unchanged at three vertices.
 */
export function removeVertex(shape: Rect | Polygon, index: number): Rect | Polygon {
  const points = outline(shape);
  if (points.length <= 3) return shape;
  return { kind: "polygon", points: points.filter((_, i) => i !== index) };
}

/**
 * An axis-aligned rect spanning two dragged corners.
 *
 * @param a - Where the drag started.
 * @param b - Where the pointer is.
 * @returns The rect.
 */
export function rectFromCorners(a: NorthEast, b: NorthEast): Rect {
  return {
    kind: "rect",
    center: scale(add(a, b), 0.5),
    length: Math.max(MIN_SIZE_M, Math.abs(b[0] - a[0])),
    width: Math.max(MIN_SIZE_M, Math.abs(b[1] - a[1])),
    rotation: 0
  };
}

// --- Blob edits ------------------------------------------------------------------------------

const MIN_WEIGHT = 0.01;

/**
 * The colour of the blob at a position in the list.
 *
 * @param index - Blob index.
 * @returns A CSS colour, cycling through {@link BLOB_COLORS}.
 */
export function blobColor(index: number): string {
  return BLOB_COLORS[index % BLOB_COLORS.length];
}

/**
 * Scales the weights to sum to 1, keeping their proportions (equal shares when none is positive).
 *
 * @param blobs - The blobs.
 * @returns The blobs with normalized weights.
 */
export function normalizeWeights(blobs: Blob[]): Blob[] {
  const total = blobs.reduce((sum, blob) => sum + Math.max(0, blob.weight), 0);
  return blobs.map((blob) => ({ ...blob, weight: total > 0 ? Math.max(0, blob.weight) / total : 1 / blobs.length }));
}

/**
 * Adds a blob with an equal share, 1/n, shrinking the others in proportion.
 *
 * @param blobs - The existing blobs.
 * @param blob - The new blob; its own weight is ignored.
 * @returns All blobs, weights summing to 1.
 */
export function addBlob(blobs: Blob[], blob: Blob): Blob[] {
  const share = 1 / (blobs.length + 1);
  return [...normalizeWeights(blobs).map((other) => ({ ...other, weight: other.weight * (1 - share) })), { ...blob, weight: share }];
}

/**
 * Removes a blob and renormalizes the rest.
 *
 * @param blobs - The blobs.
 * @param index - The blob to remove.
 * @returns The remaining blobs, weights summing to 1.
 */
export function removeBlob(blobs: Blob[], index: number): Blob[] {
  return normalizeWeights(blobs.filter((_, i) => i !== index));
}

/**
 * Sets one blob's share of the mixture; the others split the rest in their current proportions.
 *
 * @param blobs - The blobs.
 * @param index - The blob whose weight is set.
 * @param weight - Its share, clamped so every blob keeps a little weight.
 * @returns The blobs, weights summing to 1.
 */
export function setBlobWeight(blobs: Blob[], index: number, weight: number): Blob[] {
  if (blobs.length === 1) return [{ ...blobs[0], weight: 1 }];
  const share = Math.min(1 - MIN_WEIGHT * (blobs.length - 1), Math.max(MIN_WEIGHT, weight));
  const rest = blobs.reduce((sum, blob, i) => (i === index ? sum : sum + blob.weight), 0);
  return blobs.map((blob, i) => {
    if (i === index) return { ...blob, weight: share };
    const scaled = rest > 0 ? (blob.weight / rest) * (1 - share) : (1 - share) / (blobs.length - 1);
    return { ...blob, weight: scaled };
  });
}

/**
 * Moves one handle of a blob: the centre moves it, the axis handles set sigma and bearing.
 *
 * @param blob - The blob.
 * @param handle - A handle from {@link blobHandles}.
 * @param to - Pointer position.
 * @returns The edited blob.
 */
export function moveBlobHandle(blob: Blob, handle: Handle, to: NorthEast): Blob {
  const offset = sub(to, blob.mean);
  switch (handle.kind) {
    case "center":
      return { ...blob, mean: to };
    case "major":
      return { ...blob, sigmaMajor: Math.max(MIN_SIGMA_M, Math.hypot(...offset) / 2), bearing: Math.atan2(offset[1], offset[0]) };
    case "minor":
      return { ...blob, sigmaMinor: Math.max(MIN_SIGMA_M, Math.abs(dot(offset, axes(blob.bearing)[1])) / 2) };
    default:
      return blob;
  }
}
