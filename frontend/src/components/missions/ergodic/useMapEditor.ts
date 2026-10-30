// Pointer and keyboard interaction for the ergodic builder on the MapLibre map. Tools draw new
// items (click-drag for rectangles and circles, clicks for polygons, a click for a blob); the
// select tool drags handles. A drag previews on every move and commits once on release, so one
// drag is one undo step. Double-clicking a vertex removes it; double-clicking a centre deletes
// the item. ponytail: mouse only; add touch handlers when the builder is used on tablets.

import type { Point } from "geojson";
import type { Map as MapLibreMap, MapMouseEvent, MapSourceDataEvent } from "maplibre-gl";
import { useEffect } from "react";

import { useDroneStore } from "../../../features/drones/droneStore";
import { toLngLat, toLocal, type LatLon, type NorthEast } from "../../../features/missions/geo";
import {
  addBlob,
  beginDrag,
  distance,
  isSimple,
  moveBlobHandle,
  moveShapeHandle,
  pickItem,
  rectFromCorners,
  removeBlob,
  removeVertex,
  type AreaShape,
  type Blob,
  type Draft,
  type Handle,
  type HandleKind,
  type ItemRef,
  type Obstacle
} from "../../../features/missions/ergodic/draft";
import { withMapBuildings } from "../../../features/missions/ergodic/buildings";
import { defaultTool, useErgodicDraft, type Step } from "../../../features/missions/ergodic/draftStore";
import { addMissionLayers, HANDLE_LAYER, invalidateHeatmap, MISSION_SOURCE, readBuildingFootprints, removeMissionLayers, renderMission, type HandleTarget } from "./ergodicLayers";

const HIT_PX = 7;
// Field drawing uses the drones as GPS landmarks: a pointer this close to a drone takes the
// drone's own position, so a corner, a centre or a blob lands exactly where the drone stands.
const SNAP_PX = 14;
const CLOSE_PX = 12;
const DEFAULT_OBSTACLE_HEIGHT_M = 5;
// Ctrl + middle-drag orbit: degrees of bearing and pitch per pixel.
const ORBIT_DEGREES_PER_PX = 0.35;
const MIDDLE_BUTTON = 1;

interface Grab {
  target: HandleTarget;
  handle: Handle;
}

type Sketch = { kind: "rect" | "circle"; start: NorthEast } | null;

/**
 * Replaces the item a handle edits.
 *
 * @param draft - The mission.
 * @param target - Which item.
 * @param edit - Maps the item to its edited version.
 * @returns The edited mission.
 */
function editTarget(draft: Draft, target: HandleTarget, edit: (item: AreaShape | Obstacle | Blob) => AreaShape | Obstacle | Blob): Draft {
  switch (target.layer) {
    case "area":
      return draft.area ? { ...draft, area: edit(draft.area) as AreaShape } : draft;
    case "obstacle":
      return { ...draft, obstacles: draft.obstacles.map((item, index) => (index === target.index ? (edit(item) as Obstacle) : item)) };
    case "blob":
      return { ...draft, blobs: draft.blobs.map((item, index) => (index === target.index ? (edit(item) as Blob) : item)) };
  }
}

/**
 * Swaps the geometry of an area or obstacle, keeping an obstacle's height.
 *
 * @param item - The area or obstacle.
 * @param shape - Its new geometry.
 * @returns The item with that geometry.
 */
function withShape(item: AreaShape | Obstacle | Blob, shape: AreaShape): AreaShape | Obstacle {
  return "height" in item ? { ...shape, height: item.height } : shape;
}

function itemOf(draft: Draft, target: HandleTarget): AreaShape | Obstacle | Blob | null {
  switch (target.layer) {
    case "area":
      return draft.area;
    case "obstacle":
      return draft.obstacles[target.index] ?? null;
    case "blob":
      return draft.blobs[target.index] ?? null;
  }
}

/** The kind of item a step selects on the map. */
function selectableLayer(step: Step): ItemRef["layer"] | null {
  switch (step) {
    case "obstacles":
      return "obstacle";
    case "density":
      return "blob";
    case "environment":
    case "mission":
      return null;
  }
}

/**
 * The GPS position of the drone nearest to a screen point, if one is within {@link SNAP_PX}.
 *
 * @param map - The map, to project each drone the way its marker is placed.
 * @param point - Screen point, in pixels from the map's top left.
 * @returns The drone's `[lat, lon]`, or `null` when none is close enough.
 */
export function droneNear(map: Pick<MapLibreMap, "project">, point: { x: number; y: number }): LatLon | null {
  let nearest: LatLon | null = null;
  let best = SNAP_PX;
  for (const drone of Object.values(useDroneStore.getState().drones)) {
    if (!drone.global_position_valid || drone.lat === null || drone.lon === null) continue;
    const at = map.project([drone.lon, drone.lat]);
    const gap = Math.hypot(at.x - point.x, at.y - point.y);
    if (gap <= best) {
      best = gap;
      nearest = [drone.lat, drone.lon];
    }
  }
  return nearest;
}

/**
 * Wires the builder's drawing and editing to the map for as long as the component is mounted.
 *
 * @param map - The loaded map, or `null` while it loads.
 */
export function useMapEditor(map: MapLibreMap | null): void {
  useEffect(() => {
    if (!map) return;
    const store = useErgodicDraft;
    addMissionLayers(map);
    invalidateHeatmap();
    map.doubleClickZoom.disable();

    let grab: Grab | null = null;
    let sketch: Sketch = null;
    let polygon: NorthEast[] | null = null;
    let pointer: NorthEast | null = null;
    let orbit: { x: number; y: number } | null = null;
    let frame = 0;
    const canvas = map.getCanvasContainer();

    const local = (event: MapMouseEvent): NorthEast =>
      toLocal(droneNear(map, event.point) ?? [event.lngLat.lat, event.lngLat.lng], store.getState().draft.anchor);
    const render = () => {
      frame = 0;
      const { draft, step, tool, view, readOnly, selected } = store.getState();
      const outlinePoints = polygon && pointer ? [...polygon, pointer] : polygon;
      renderMission(map, draft, { step, tool, view, readOnly, selected, sketch: outlinePoints });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(render);
    };

    const handleAt = (event: MapMouseEvent): Grab | null => {
      const { x, y } = event.point;
      const [hit] = map.queryRenderedFeatures([[x - HIT_PX, y - HIT_PX], [x + HIT_PX, y + HIT_PX]], { layers: [HANDLE_LAYER] });
      if (!hit?.properties) return null;
      const { target, index, kind, handleIndex } = hit.properties as { target: HandleTarget["layer"]; index: number; kind: HandleKind; handleIndex: number };
      const coordinates = (hit.geometry as Point).coordinates;
      const position = toLocal([coordinates[1], coordinates[0]], store.getState().draft.anchor);
      return { target: target === "area" ? { layer: "area" } : { layer: target, index }, handle: { kind, index: handleIndex, position } };
    };

    // Every area change re-reads the basemap buildings it touches, inside the same undo step.
    const withBuildings = (draft: Draft): Draft => (store.getState().mapBuildings ? withMapBuildings(draft, readBuildingFootprints(map)) : draft);

    // A newly drawn item opens in the inspector, ready to be set exactly.
    const selectLast = (layer: ItemRef["layer"]) => {
      const { draft, select } = store.getState();
      select({ layer, index: (layer === "blob" ? draft.blobs : draft.obstacles).length - 1 });
    };

    const finishPolygon = () => {
      const state = store.getState();
      if (!polygon || polygon.length < 3 || !isSimple(polygon)) return;
      const shape = { kind: "polygon" as const, points: polygon };
      const isArea = state.step === "environment";
      if (isArea) state.edit(withBuildings({ ...state.draft, area: shape }));
      else state.edit({ ...state.draft, obstacles: [...state.draft.obstacles, { ...shape, height: DEFAULT_OBSTACLE_HEIGHT_M }] });
      polygon = null;
      state.setTool("select");
      if (!isArea) selectLast("obstacle");
    };

    const onMouseDown = (event: MapMouseEvent) => {
      const { draft, tool, step, readOnly, preview } = store.getState();
      if (readOnly || event.originalEvent.button !== 0) return;
      const point = local(event);
      if (tool === "select") {
        const hit = handleAt(event);
        if (!hit) return;
        const item = itemOf(draft, hit.target);
        if (!item) return;
        event.preventDefault();
        map.dragPan.disable();
        if (hit.target.layer !== "area") store.getState().select(hit.target);
        if ("mean" in item) {
          grab = hit;
          return;
        }
        // Grabbing an edge midpoint inserts a vertex there and drags that vertex.
        const started = beginDrag(item, hit.handle);
        grab = { target: hit.target, handle: started.handle };
        if (started.shape !== item) preview(editTarget(draft, hit.target, (old) => withShape(old, started.shape as AreaShape)));
        return;
      }
      if (tool === "rect" || (tool === "circle" && step === "obstacles")) {
        event.preventDefault();
        map.dragPan.disable();
        sketch = { kind: tool, start: point };
      }
    };

    const onMouseMove = (event: MapMouseEvent) => {
      const state = store.getState();
      const point = local(event);
      pointer = point;
      if (grab) {
        const { handle } = grab;
        state.preview(
          editTarget(state.draft, grab.target, (item) => ("mean" in item ? moveBlobHandle(item, handle, point) : moveShapeHandle(item, handle, point)))
        );
      } else if (sketch) {
        const shape = sketch.kind === "rect" ? rectFromCorners(sketch.start, point) : { kind: "circle" as const, center: sketch.start, radius: Math.max(0.25, distance(sketch.start, point)) };
        if (state.step === "environment" && shape.kind === "rect") {
          state.preview({ ...state.draft, area: shape });
        } else {
          // The sketched obstacle is the last one while the drag lasts; the first move appends it.
          const base = state.dragOrigin ?? state.draft;
          state.preview({ ...state.draft, obstacles: [...base.obstacles, { ...shape, height: DEFAULT_OBSTACLE_HEIGHT_M }] });
        }
      }
      if (polygon) schedule();
    };

    const onMouseUp = () => {
      if (!grab && !sketch) return;
      const state = store.getState();
      const drew = sketch !== null && state.dragOrigin !== null;
      const drewObstacle = drew && state.step !== "environment";
      const areaChanged = state.dragOrigin !== null && state.draft.area !== state.dragOrigin.area;
      if (areaChanged) state.preview(withBuildings(state.draft));
      grab = null;
      sketch = null;
      map.dragPan.enable();
      state.commit();
      if (drew) state.setTool("select");
      if (drewObstacle) selectLast("obstacle");
    };

    const onClick = (event: MapMouseEvent) => {
      const state = store.getState();
      // The 3D density step picks blobs where they float, in useHeightHandles.
      const pickedInOverlay = state.view === "3d" && state.step === "density";
      if (state.tool === "select" && !pickedInOverlay && !handleAt(event)) {
        // The raw position, not the drone-snapped one: a drone standing nearby must not change what was clicked.
        const at = toLocal([event.lngLat.lat, event.lngLat.lng], state.draft.anchor);
        state.select(pickItem(state.draft, selectableLayer(state.step), at));
      }
      if (state.readOnly) return;
      const point = local(event);
      if (state.tool === "polygon" && state.step !== "density") {
        const first = polygon?.[0];
        if (first && polygon!.length >= 3) {
          const firstPixel = map.project(event.lngLat).dist(map.project(toLngLat(first, state.draft.anchor)));
          if (firstPixel <= CLOSE_PX) return finishPolygon();
        }
        polygon = [...(polygon ?? []), point];
        schedule();
      } else if (state.tool === "blob" && state.step === "density") {
        const blob: Blob = { mean: point, altitude: Math.round(state.draft.settings.maxAltitudeM / 2), sigmaMajor: 3, sigmaMinor: 1.5, sigmaVertical: 1, bearing: 0, pitch: 0, roll: 0, weight: 1 };
        state.edit({ ...state.draft, blobs: addBlob(state.draft.blobs, blob) });
        state.setTool("select");
        selectLast("blob");
      }
    };

    const onDoubleClick = (event: MapMouseEvent) => {
      const state = store.getState();
      if (state.readOnly || state.tool !== "select") return;
      const hit = handleAt(event);
      if (!hit) return;
      event.preventDefault();
      const { draft } = state;
      const { target, handle } = hit;
      if (handle.kind === "center") {
        if (target.layer === "area") state.edit(withBuildings({ ...draft, area: null }));
        if (target.layer === "obstacle") state.edit({ ...draft, obstacles: draft.obstacles.filter((_, index) => index !== target.index) });
        if (target.layer === "blob") state.edit({ ...draft, blobs: removeBlob(draft.blobs, target.index) });
        state.setTool(defaultTool(state.step, store.getState().draft));
      } else if (handle.kind === "vertex" && target.layer !== "blob") {
        const next = editTarget(draft, target, (item) => ("mean" in item || item.kind === "circle" ? item : withShape(item, removeVertex(item, handle.index))));
        state.edit(target.layer === "area" ? withBuildings(next) : next);
      }
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement) return;
      const state = store.getState();
      if (event.key === "Escape") {
        if (polygon) {
          polygon = null;
          schedule();
        } else {
          state.select(null);
        }
      } else if (event.key === "Enter" && polygon) {
        finishPolygon();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) state.redo();
        else state.undo();
      }
    };

    // Ctrl + middle-drag orbits the 3D view: horizontal turns the bearing, vertical tilts the pitch.
    const onOrbitStart = (event: MouseEvent) => {
      if (event.button !== MIDDLE_BUTTON || !event.ctrlKey || store.getState().view !== "3d") return;
      event.preventDefault();
      orbit = { x: event.clientX, y: event.clientY };
    };
    const onOrbitMove = (event: MouseEvent) => {
      if (!orbit) return;
      const dx = event.clientX - orbit.x;
      const dy = event.clientY - orbit.y;
      orbit = { x: event.clientX, y: event.clientY };
      map.jumpTo({ bearing: map.getBearing() + dx * ORBIT_DEGREES_PER_PX, pitch: map.getPitch() - dy * ORBIT_DEGREES_PER_PX });
    };
    const onOrbitEnd = () => {
      orbit = null;
    };
    // The browser's middle-click autoscroll and paste would fight the orbit.
    const onAuxClick = (event: MouseEvent) => {
      if (event.button === MIDDLE_BUTTON) event.preventDefault();
    };

    // With terrain, MapLibre draws the ground layers into cached textures per terrain tile and, when
    // a mission tile reloads, releases only the terrain tiles whose ids match it. Across the two tile
    // pyramids some never match, so a moved obstacle left its old outline behind: release them all.
    const onSourceData = (event: MapSourceDataEvent) => {
      if (event.sourceId === MISSION_SOURCE && event.tile) map.terrain?.tileManager.releaseAllRTT();
    };

    // Switching tool or step abandons a half-drawn polygon.
    const unsubscribe = store.subscribe((state, previous) => {
      if (polygon && (state.tool !== previous.tool || state.step !== previous.step)) polygon = null;
      schedule();
    });
    map.on("mousedown", onMouseDown);
    map.on("mousemove", onMouseMove);
    map.on("mouseup", onMouseUp);
    map.on("click", onClick);
    map.on("dblclick", onDoubleClick);
    map.on("sourcedata", onSourceData);
    window.addEventListener("keydown", onKey);
    canvas.addEventListener("mousedown", onOrbitStart);
    canvas.addEventListener("auxclick", onAuxClick);
    window.addEventListener("mousemove", onOrbitMove);
    window.addEventListener("mouseup", onOrbitEnd);
    schedule();

    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
      map.off("mousedown", onMouseDown);
      map.off("mousemove", onMouseMove);
      map.off("mouseup", onMouseUp);
      map.off("click", onClick);
      map.off("dblclick", onDoubleClick);
      map.off("sourcedata", onSourceData);
      window.removeEventListener("keydown", onKey);
      canvas.removeEventListener("mousedown", onOrbitStart);
      canvas.removeEventListener("auxclick", onAuxClick);
      window.removeEventListener("mousemove", onOrbitMove);
      window.removeEventListener("mouseup", onOrbitEnd);
      map.dragPan.enable();
      map.doubleClickZoom.enable();
      removeMissionLayers(map);
    };
  }, [map]);
}
