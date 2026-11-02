// Height handles and blob gizmos in the 3D view. A knob on top of every obstacle extrusion sets
// its height. Density blobs are ellipsoids with a dashed ground projection, a dashed drop line
// and a centre dot; a click (never a drag) on the dot, the outline or inside it selects one, and
// only the selected blob shows its gizmo: north/east/up arrows to move it and three rings to rotate it in that fixed frame, and
// white tips on its own axes to stretch each sigma. Clicking the empty map deselects. MapLibre
// layers can only draw on the ground, so the overlay is placed each frame with the same
// projection the extrusions use.

import type { Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import { useEffect } from "react";

import {
  blobColor,
  centerOf,
  MAX_SIGMA_M,
  MIN_BLOB_ALTITUDE_M,
  MIN_OBSTACLE_HEIGHT_M,
  MIN_SIGMA_M,
  type Blob,
  type Draft
} from "../../../features/missions/ergodic/draft";
import { useErgodicDraft } from "../../../features/missions/ergodic/draftStore";
import { GIZMO, MISSION } from "../../../features/missions/mapTheme";
import {
  angleAtPointer,
  axisTip,
  blobAxes,
  blobCenter,
  rotateBlob,
  rotationRing,
  stretchBlob,
  translateBlob,
  WORLD_AXES,
  wireframe,
  type Axis,
  type Vec3,
  type WorldAxis
} from "../../../features/missions/ergodic/ellipsoid";
import { overflyable } from "../../../features/missions/ergodic/gmm";
import { toLngLat, type LatLon, type LngLat, type NorthEast } from "../../../features/missions/geo";

export interface ScreenPoint {
  x: number;
  y: number;
}

type HeightTarget = { layer: "obstacle"; index: number };
type Drag =
  | { kind: "height"; target: HeightTarget }
  | { kind: "rotate"; index: number; hinge: Vec3; start: number }
  | { kind: "stretch"; index: number; axis: Axis }
  | { kind: "translate"; index: number; direction: Vec3; start: number };

const ARROW_HEAD_PX = 10;
// The gizmo keeps a constant on-screen size whatever the blob size or zoom.
const ARROW_PX = 70;
const RING_PX = 95;
const CENTER_DOT_PX = 5;
const PICK_DOT_PX = 10;
const PICK_OUTLINE_PX = 8;
// A stretch tip closer than this to an arrowhead is hidden: the arrowhead owns that spot.
const TIP_CLEARANCE_PX = 16;
// A ring seen this close to edge-on (its screen area over a face-on circle's) is hidden: it gives
// no angle to drag and lies across the arrows.
const MIN_RING_OPENNESS = 0.2;
const GIZMO_COLORS: Record<WorldAxis, string> = GIZMO;
const GIZMO_LABELS: Record<WorldAxis, string> = { north: "N", east: "E", up: "Up" };

const AXES: Axis[] = ["major", "minor", "up"];
const WORLD: WorldAxis[] = ["north", "east", "up"];
// Below this many squared pixels per metre the view is looking straight down and a vertical drag
// has no screen direction to follow.
const MIN_PIXELS_PER_METRE_SQUARED = 0.01;

/**
 * Projects a point above the ground to screen pixels, the way MapLibre draws extrusion tops.
 *
 * @param map - The map.
 * @param lngLat - Ground position, `[lon, lat]`.
 * @param height - Metres above the ground (the terrain, when it is on).
 * @returns Pixels in the map container, or `null` behind the camera.
 */
export function screenPointAt(map: MapLibreMap, lngLat: LngLat, height: number): ScreenPoint | null {
  // ponytail: MapLibre 6 exposes no projection of points above the ground; `_camera.transform` is
  // typed but internal. Recheck on a MapLibre upgrade (a knob off its extrusion top shows it).
  const transform = map._camera.transform;
  const elevation = (map.queryTerrainElevation(lngLat) ?? 0) + height;
  const x = (lngLat[0] + 180) / 360;
  const y = (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lngLat[1] * Math.PI) / 360))) / 360;
  const clip = multiply(transform.modelViewProjectionMatrix, [x * transform.worldSize, y * transform.worldSize, elevation, 1]);
  if (clip[3] <= 0) return null;
  const pixel = multiply(transform.clipSpaceToPixelsMatrix, clip);
  return { x: pixel[0] / pixel[3], y: pixel[1] / pixel[3] };
}

/** Column-major 4x4 matrix (gl-matrix layout) times a 4-vector. */
function multiply(matrix: ArrayLike<number>, vector: number[]): number[] {
  return [0, 1, 2, 3].map((row) => vector.reduce((sum, value, column) => sum + matrix[column * 4 + row] * value, 0));
}

function projectNeu(map: MapLibreMap, anchor: LatLon, point: Vec3): ScreenPoint | null {
  return screenPointAt(map, toLngLat([point[0], point[1]], anchor), point[2]);
}

const SVG_NS = "http://www.w3.org/2000/svg";

function svgElement<K extends keyof SVGElementTagNameMap>(svg: SVGSVGElement, tag: K, attributes: Record<string, string | number>, ...classes: string[]): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  element.classList.add(...classes);
  svg.append(element);
  return element;
}

/** Marks an element as a gizmo part the pointer can grab. */
function grabbable(element: SVGElement, kind: string, index: number, axis: string, label: string): void {
  element.dataset.kind = kind;
  element.dataset.blob = String(index);
  element.dataset.axis = axis;
  element.setAttribute("role", "button");
  element.setAttribute("aria-label", label);
}

function arrowHead(from: ScreenPoint, to: ScreenPoint): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  const leftX = to.x - ux * ARROW_HEAD_PX + uy * ARROW_HEAD_PX * 0.5;
  const leftY = to.y - uy * ARROW_HEAD_PX - ux * ARROW_HEAD_PX * 0.5;
  const rightX = to.x - ux * ARROW_HEAD_PX - uy * ARROW_HEAD_PX * 0.5;
  const rightY = to.y - uy * ARROW_HEAD_PX + ux * ARROW_HEAD_PX * 0.5;
  return `${leftX},${leftY} ${to.x},${to.y} ${rightX},${rightY}`;
}

/** Where a blob sits on screen, for picking it with a click. */
export interface BlobOnScreen {
  index: number;
  center: ScreenPoint;
  /** The projected 1σ equator, closed. */
  outline: ScreenPoint[];
}

function distanceToSegment(point: ScreenPoint, a: ScreenPoint, b: ScreenPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared > 0 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared)) : 0;
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

function insideOutline(point: ScreenPoint, outline: ScreenPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [a, b] = [outline[i], outline[j]];
    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * The blob a click lands on: its centre dot, its outline, or inside it; the nearest centre wins.
 *
 * @param blobs - Blobs as drawn on screen.
 * @param point - Click position in the map container.
 * @returns The blob index, or `null` for a click on the empty map.
 */
export function pickBlob(blobs: BlobOnScreen[], point: ScreenPoint): number | null {
  let picked: number | null = null;
  let nearest = Number.POSITIVE_INFINITY;
  for (const blob of blobs) {
    const distance = Math.hypot(point.x - blob.center.x, point.y - blob.center.y);
    const onOutline = blob.outline.some((vertex, i) => i > 0 && distanceToSegment(point, blob.outline[i - 1], vertex) <= PICK_OUTLINE_PX);
    if ((distance <= PICK_DOT_PX || onOutline || insideOutline(point, blob.outline)) && distance < nearest) {
      picked = blob.index;
      nearest = distance;
    }
  }
  return picked;
}

/**
 * How open a projected ring looks: its screen area over that of a face-on circle of `radius`.
 *
 * @param ring - The ring's screen points, closed.
 * @param radius - Its on-screen radius when face-on, in pixels.
 * @returns 1 face-on, near 0 edge-on.
 */
export function ringOpenness(ring: ScreenPoint[], radius: number): number {
  let twiceArea = 0;
  for (let i = 1; i < ring.length; i++) twiceArea += ring[i - 1].x * ring[i].y - ring[i].x * ring[i - 1].y;
  return Math.abs(twiceArea) / 2 / (Math.PI * radius * radius);
}

/**
 * Metres that span `pixels` on screen at a point, along whichever fixed axis looks longest there,
 * so no gizmo arm grows past its pixel size.
 *
 * @param pixels - Target on-screen length.
 * @param at - Screen position of the point.
 * @param project - NEU metres to pixels.
 * @param origin - The point, NEU metres.
 * @returns Metres, or `null` when the point is off screen.
 */
export function metresForPixels(pixels: number, at: ScreenPoint | null, project: (point: Vec3) => ScreenPoint | null, origin: Vec3): number | null {
  if (!at) return null;
  let perMetre = 0;
  for (const unit of Object.values(WORLD_AXES)) {
    const end = project([origin[0] + unit[0], origin[1] + unit[1], origin[2] + unit[2]]);
    if (end) perMetre = Math.max(perMetre, Math.hypot(end.x - at.x, end.y - at.y));
  }
  return perMetre > 0 ? pixels / perMetre : null;
}

function svgPath(map: MapLibreMap, anchor: LatLon, points: Vec3[]): string {
  const parts: string[] = [];
  let drawing = false;
  for (const point of points) {
    const screen = projectNeu(map, anchor, point);
    if (!screen) {
      drawing = false;
      continue;
    }
    parts.push(`${drawing ? "L" : "M"}${screen.x} ${screen.y}`);
    drawing = true;
  }
  return parts.join(" ");
}

/**
 * The height whose projected point is closest to the pointer, one Newton step from the current one.
 *
 * Called on every pointer move, the steps track the pointer; perspective makes the metres per
 * pixel change with height, so a single linear estimate from the drag start would drift.
 *
 * @param height - Current height in metres.
 * @param pointer - Pointer position in the map container.
 * @param project - Screen position of the handle at a given height.
 * @param min - Lowest allowed height.
 * @param max - Highest allowed height.
 * @returns The new height, rounded to 0.1 m and clamped.
 */
export function heightAtPointer(
  height: number,
  pointer: ScreenPoint,
  project: (height: number) => ScreenPoint | null,
  min: number,
  max: number
): number {
  const here = project(height);
  const above = project(height + 1);
  if (!here || !above) return height;
  const up = { x: above.x - here.x, y: above.y - here.y };
  const pixelsPerMetreSquared = up.x * up.x + up.y * up.y;
  if (pixelsPerMetreSquared < MIN_PIXELS_PER_METRE_SQUARED) return height;
  const next = height + ((pointer.x - here.x) * up.x + (pointer.y - here.y) * up.y) / pixelsPerMetreSquared;
  return Math.min(max, Math.max(min, Math.round(next * 10) / 10));
}

interface Knob {
  target: HeightTarget;
  ground: NorthEast;
  height: number;
  color: string;
}

function knobsFor(draft: Draft): Knob[] {
  const { step, view, readOnly } = useErgodicDraft.getState();
  if (view !== "3d" || readOnly || step !== "obstacles") return [];
  return draft.obstacles.flatMap((obstacle, index) =>
    obstacle.fromMap
      ? []
      : [
          {
            target: { layer: "obstacle" as const, index },
            ground: centerOf(obstacle),
            height: obstacle.height,
            color: overflyable(obstacle, draft) ? MISSION.overflyable : MISSION.obstacle
          }
        ]
  );
}

function withHeight(draft: Draft, target: HeightTarget, height: number): Draft {
  return { ...draft, obstacles: draft.obstacles.map((obstacle, index) => (index === target.index ? { ...obstacle, height } : obstacle)) };
}

function withBlob(draft: Draft, index: number, blob: Blob): Draft {
  return { ...draft, blobs: draft.blobs.map((item, itemIndex) => (itemIndex === index ? blob : item)) };
}

// Grabbing a knob or gizmo prevents the default, which also keeps the keyboard focus where it was.
// A number being typed must commit before the drag starts, or its blur would later undo the drag.
function commitFocusedField(): void {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

function wrapDelta(delta: number): number {
  if (delta > Math.PI) return delta - 2 * Math.PI;
  if (delta < -Math.PI) return delta + 2 * Math.PI;
  return delta;
}

function sigmaOf(blob: Blob, axis: Axis): number {
  if (axis === "major") return blob.sigmaMajor;
  if (axis === "minor") return blob.sigmaMinor;
  return blob.sigmaVertical;
}

/**
 * Shows and drives the obstacle height knobs and the blob ellipsoids and gizmos in the 3D view
 * for as long as the builder is mounted.
 *
 * @param map - The loaded map, or `null` while it loads.
 */
export function useHeightHandles(map: MapLibreMap | null): void {
  useEffect(() => {
    if (!map) return;
    const store = useErgodicDraft;
    const overlay = document.createElement("div");
    overlay.className = "height-handles";
    const svg = document.createElementNS(SVG_NS, "svg");
    overlay.append(svg);
    map.getContainer().append(overlay);
    const buttons: HTMLButtonElement[] = [];
    let dragging: Drag | null = null;
    let startBlob: Blob | undefined;
    // Only a click selects a blob, and only the selected blob shows handles: panning over a blob
    // or clicking near one never grabs it. Picking uses where each blob was last drawn.
    let onScreen: BlobOnScreen[] = [];

    const selectedBlob = (): number | null => {
      const { selected } = store.getState();
      return selected?.layer === "blob" ? selected.index : null;
    };
    const pointerIn = (event: MouseEvent): ScreenPoint => {
      const box = map.getContainer().getBoundingClientRect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    };
    const project = (point: Vec3): ScreenPoint | null => projectNeu(map, store.getState().draft.anchor, point);
    const along = (origin: Vec3, unit: Vec3) => (value: number) =>
      project([origin[0] + unit[0] * value, origin[1] + unit[1] * value, origin[2] + unit[2] * value]);

    const onSvgDown = (event: MouseEvent) => {
      const node = event.target as SVGElement;
      commitFocusedField();
      const { draft, readOnly } = store.getState();
      if (readOnly || event.button !== 0 || !node.dataset.kind) return;
      event.preventDefault();
      event.stopPropagation();
      const index = Number(node.dataset.blob);
      const blob = draft.blobs[index];
      if (!blob || index !== selectedBlob()) return;
      startBlob = blob;
      const origin = blobCenter(blob);
      if (node.dataset.kind === "rotate") {
        const hinge = WORLD_AXES[node.dataset.axis as WorldAxis];
        const angle = angleAtPointer(origin, hinge, pointerIn(event), project);
        if (angle != null) dragging = { kind: "rotate", index, hinge, start: angle };
      } else if (node.dataset.kind === "translate") {
        const direction = WORLD_AXES[node.dataset.axis as WorldAxis];
        const start = heightAtPointer(0, pointerIn(event), along(origin, direction), Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY);
        dragging = { kind: "translate", index, direction, start };
      } else if (node.dataset.kind === "stretch") {
        dragging = { kind: "stretch", index, axis: node.dataset.axis as Axis };
      }
    };
    svg.addEventListener("mousedown", onSvgDown);

    const drawBlob = (draft: Draft, blob: Blob, index: number, readOnly: boolean) => {
      const color = blobColor(index);
      const center = blobCenter(blob);
      const wires = wireframe(blob);
      // On the ground: the dashed projection of the 1σ equator and horizontal axes, and a dashed
      // drop line from the centre.
      for (const wire of wires) {
        if (wire.kind !== "equator" && !(wire.kind === "axis" && wire.axis !== "up")) continue;
        const d = svgPath(map, draft.anchor, wire.points.map(([north, east]): Vec3 => [north, east, 0]));
        if (d) svgElement(svg, "path", { d, stroke: color }, "ellipsoid-ground");
      }
      const centerPx = project(center);
      const groundPx = project([center[0], center[1], 0]);
      if (centerPx && groundPx) {
        svgElement(svg, "line", { x1: groundPx.x, y1: groundPx.y, x2: centerPx.x, y2: centerPx.y, stroke: color }, "ellipsoid-drop");
      }
      const isSelected = selectedBlob() === index;
      for (const wire of wires) {
        const d = svgPath(map, draft.anchor, wire.points);
        if (d) svgElement(svg, "path", { d, stroke: color }, `ellipsoid-${wire.kind}`);
        if (centerPx && wire.kind === "equator") {
          const outline = wire.points.map(project).filter((point): point is ScreenPoint => point !== null);
          onScreen.push({ index, center: centerPx, outline });
        }
      }
      if (!centerPx) return;
      svgElement(svg, "circle", { cx: centerPx.x, cy: centerPx.y, r: CENTER_DOT_PX + (isSelected ? 2 : 0), fill: color }, "ellipsoid-center");
      if (readOnly || !isSelected) return;

      // Stacking, bottom to top: rotation rings, arrow shafts, stretch tips, arrowheads. A tip that
      // lands on an arrowhead is hidden, so a grab there always moves and never stretches.
      const heads: { axis: WorldAxis; end: ScreenPoint }[] = [];
      const metresPerPixel = metresForPixels(1, centerPx, project, center);
      if (metresPerPixel) {
        for (const axis of WORLD) {
          const points = rotationRing(blob, WORLD_AXES[axis], RING_PX * metresPerPixel);
          const onScreenRing = points.map(project);
          if (onScreenRing.some((point) => point === null)) continue;
          if (ringOpenness(onScreenRing as ScreenPoint[], RING_PX) < MIN_RING_OPENNESS) continue;
          const d = svgPath(map, draft.anchor, points);
          svgElement(svg, "path", { d, stroke: GIZMO_COLORS[axis] }, "gizmo-ring");
          grabbable(svgElement(svg, "path", { d }, "gizmo-hit"), "rotate", index, axis, `Rotate blob ${index + 1} around ${axis}`);
        }
        for (const axis of WORLD) {
          const unit = WORLD_AXES[axis];
          const length = ARROW_PX * metresPerPixel;
          const end = project([center[0] + unit[0] * length, center[1] + unit[1] * length, center[2] + unit[2] * length]);
          // An axis pointing at the camera has no screen direction to drag along.
          if (!end || Math.hypot(end.x - centerPx.x, end.y - centerPx.y) < ARROW_HEAD_PX * 1.5) continue;
          const d = `M${centerPx.x} ${centerPx.y} L${end.x} ${end.y}`;
          svgElement(svg, "path", { d, stroke: GIZMO_COLORS[axis] }, "gizmo-arrow");
          grabbable(svgElement(svg, "path", { d }, "gizmo-hit"), "translate", index, axis, `Move blob ${index + 1} ${axis}`);
          heads.push({ axis, end });
        }
      }
      for (const axis of AXES) {
        const tip = project(axisTip(blob, axis));
        if (!tip || heads.some(({ end }) => Math.hypot(end.x - tip.x, end.y - tip.y) < TIP_CLEARANCE_PX)) continue;
        const circle = svgElement(svg, "circle", { cx: tip.x, cy: tip.y, r: 6, fill: GIZMO.tip, stroke: color }, "ellipsoid-tip");
        grabbable(circle, "stretch", index, axis, `Stretch blob ${index + 1} ${axis}`);
      }
      for (const { axis, end } of heads) {
        const gizmoColor = GIZMO_COLORS[axis];
        grabbable(svgElement(svg, "polygon", { points: arrowHead(centerPx, end), fill: gizmoColor }, "gizmo-arrow-head"), "translate", index, axis, `Move blob ${index + 1} ${axis}`);
        const scale = 12 / Math.hypot(end.x - centerPx.x, end.y - centerPx.y);
        const text = svgElement(svg, "text", { x: end.x + (end.x - centerPx.x) * scale, y: end.y + (end.y - centerPx.y) * scale, fill: gizmoColor }, "gizmo-label");
        text.textContent = GIZMO_LABELS[axis];
      }
      svgElement(svg, "text", { x: centerPx.x + 10, y: centerPx.y - 10 }, "gizmo-altitude").textContent = `${blob.altitude.toFixed(1)} m`;
    };

    const render = () => {
      const { draft, step, view, readOnly } = store.getState();
      // The ellipsoids stay on screen in every step, as the 2D rings do; only the Density step edits them.
      const blobsShown = view === "3d";
      const blobsEditable = blobsShown && step === "density" && !readOnly;
      const knobs = knobsFor(draft);
      while (buttons.length < knobs.length) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "height-handle";
        button.addEventListener("mousedown", (event) => {
          event.preventDefault();
          event.stopPropagation();
          commitFocusedField();
          const target = JSON.parse(button.dataset.target ?? "null") as HeightTarget | null;
          if (target) dragging = { kind: "height", target };
        });
        overlay.append(button);
        buttons.push(button);
      }
      svg.replaceChildren();
      onScreen = [];
      if (blobsShown) draft.blobs.forEach((blob, index) => drawBlob(draft, blob, index, !blobsEditable));
      buttons.forEach((button, index) => {
        const knob = knobs[index];
        const lngLat = knob && toLngLat(knob.ground, draft.anchor);
        const top = knob && screenPointAt(map, lngLat, knob.height);
        const base = knob && screenPointAt(map, lngLat, 0);
        button.hidden = !top;
        if (!knob || !top) return;
        button.dataset.target = JSON.stringify(knob.target);
        button.style.transform = `translate(${top.x}px, ${top.y}px)`;
        button.style.setProperty("--handle-color", knob.color);
        button.textContent = `${knob.height.toFixed(1)} m`;
        button.title = "Drag up or down to set the height";
        button.setAttribute("aria-label", `obstacle ${knob.target.index + 1} height`);
        if (base) svgElement(svg, "line", { x1: base.x, y1: base.y, x2: top.x, y2: top.y, stroke: knob.color }, "ellipsoid-drop");
      });
    };

    const onMove = (event: MouseEvent) => {
      if (!dragging) return;
      const { draft, preview } = store.getState();
      const pointer = pointerIn(event);
      if (dragging.kind === "height") {
        const target = dragging.target;
        const knob = knobsFor(draft).find((candidate) => candidate.target.index === target.index);
        if (!knob) return;
        const lngLat = toLngLat(knob.ground, draft.anchor);
        const height = heightAtPointer(knob.height, pointer, (candidate) => screenPointAt(map, lngLat, candidate), MIN_OBSTACLE_HEIGHT_M, Number.POSITIVE_INFINITY);
        if (height !== knob.height) preview(withHeight(draft, target, height));
        return;
      }
      const { index } = dragging;
      const blob = draft.blobs[index];
      if (!blob || !startBlob) return;
      if (dragging.kind === "rotate") {
        const angle = angleAtPointer(blobCenter(startBlob), dragging.hinge, pointer, project);
        if (angle != null) preview(withBlob(draft, index, rotateBlob(startBlob, dragging.hinge, wrapDelta(angle - dragging.start))));
        return;
      }
      if (dragging.kind === "translate") {
        const at = heightAtPointer(dragging.start, pointer, along(blobCenter(startBlob), dragging.direction), Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY);
        const moved = translateBlob(startBlob, dragging.direction, at - dragging.start);
        const altitude = Math.min(draft.settings.maxAltitudeM, Math.max(MIN_BLOB_ALTITUDE_M, moved.altitude));
        preview(withBlob(draft, index, { ...moved, altitude }));
        return;
      }
      const current = sigmaOf(blob, dragging.axis);
      const next = heightAtPointer(current, pointer, along(blobCenter(blob), blobAxes(blob)[dragging.axis]), MIN_SIGMA_M, MAX_SIGMA_M);
      if (next !== current) preview(withBlob(draft, index, stretchBlob(blob, dragging.axis, next)));
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = null;
      startBlob = undefined;
      store.getState().commit();
    };
    // MapLibre fires no click after a pan. In the 3D density step a click on a blob selects it and
    // anywhere else deselects. The tool is read at the press: the click that places a blob has
    // already switched to the select tool by now, and must keep that new blob selected.
    let toolAtPress = store.getState().tool;
    const onMapPress = () => {
      toolAtPress = store.getState().tool;
    };
    const onMapClick = (event: MapMouseEvent) => {
      const { step, view, select } = store.getState();
      if (view !== "3d" || step !== "density" || toolAtPress !== "select") return;
      const index = pickBlob(onScreen, event.point);
      select(index === null ? null : { layer: "blob", index });
    };

    map.on("render", render);
    map.on("mousedown", onMapPress);
    map.on("click", onMapClick);
    const unsubscribe = store.subscribe(() => {
      render();
      map.triggerRepaint();
    });
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    render();

    return () => {
      map.off("render", render);
      map.off("mousedown", onMapPress);
      map.off("click", onMapClick);
      unsubscribe();
      svg.removeEventListener("mousedown", onSvgDown);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      overlay.remove();
    };
  }, [map]);
}
