// Draws an ergodic mission draft on the MapLibre map: environment and obstacles (clipped so their
// fills never stack), the density heatmap and ellipses, the editing handles, and in 3D the
// obstacle extrusions and the ceiling. Blob ellipsoids in 3D are an SVG overlay (see
// useHeightHandles), because MapLibre lines stay on the ground.

import type { Feature, FeatureCollection, Geometry } from "geojson";
import type { GeoJSONSource, ImageSource, Map as MapLibreMap } from "maplibre-gl";
import polygonClipping, { type MultiPolygon, type Polygon as ClipPolygon, type Ring } from "polygon-clipping";

import type { BuildingFootprint } from "../../../features/missions/ergodic/buildings";
import { toLngLat, type LatLon, type LngLat, type NorthEast } from "../../../features/missions/geo";
import {
  blobColor,
  blobHandles,
  outline,
  sameItem,
  shapeHandles,
  type Blob,
  type Draft,
  type Handle,
  type ItemRef
} from "../../../features/missions/ergodic/draft";
import type { Step, Tool, View } from "../../../features/missions/ergodic/draftStore";
import { footprint } from "../../../features/missions/ergodic/ellipsoid";
import { densityGrid, overflyable } from "../../../features/missions/ergodic/gmm";
import { MISSION } from "../../../features/missions/mapTheme";

export const MISSION_SOURCE = "mission";
export const HEATMAP_SOURCE = "mission-heatmap";
export const HANDLE_LAYER = "mission-handles";

const { area: AREA_COLOR, obstacle: OBSTACLE_COLOR, overflyable: OVERFLYABLE_COLOR, density: DENSITY_COLOR } = MISSION;
const HEATMAP_SIZE = 160;
const ELLIPSE_SEGMENTS = 48;
const EMPTY_IMAGE = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

/** What `renderMission` draws besides the draft itself. */
export interface MissionView {
  step: Step;
  tool: Tool;
  view: View;
  readOnly: boolean;
  /** Polygon vertices placed so far by the polygon tool, and the pointer. */
  sketch: NorthEast[] | null;
  selected: ItemRef | null;
}

/** Which draft item a handle edits. */
export type HandleTarget = { layer: "area" } | { layer: "obstacle"; index: number } | { layer: "blob"; index: number };

const byRole = (role: string) => ["==", ["get", "role"], role] as ["==", ["get", string], string];
const isSelected = ["boolean", ["get", "selected"], false] as ["boolean", ["get", string], boolean];

/**
 * Adds the mission sources and layers to a loaded map; safe to call again.
 *
 * @param map - A map whose style has loaded.
 */
export function addMissionLayers(map: MapLibreMap): void {
  if (map.getSource(MISSION_SOURCE)) return;
  map.addSource(MISSION_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addSource(HEATMAP_SOURCE, {
    type: "image",
    url: EMPTY_IMAGE,
    coordinates: [[0, 0.0001], [0.0001, 0.0001], [0.0001, 0], [0, 0]]
  });
  const source = MISSION_SOURCE;
  map.addLayer({ id: "mission-area-fill", type: "fill", source, filter: byRole("area-fill"), paint: { "fill-color": AREA_COLOR, "fill-opacity": 0.12 } });
  map.addLayer({ id: "mission-heatmap", type: "raster", source: HEATMAP_SOURCE, paint: { "raster-fade-duration": 0, "raster-resampling": "linear" } });
  map.addLayer({ id: "mission-obstacle-fill", type: "fill", source, filter: byRole("obstacle-fill"), paint: { "fill-color": OBSTACLE_COLOR, "fill-opacity": 0.18 } });
  map.addLayer({ id: "mission-area-line", type: "line", source, filter: byRole("area-line"), paint: { "line-color": AREA_COLOR, "line-width": 3 } });
  map.addLayer({ id: "mission-obstacle-line", type: "line", source, filter: byRole("obstacle-line"), paint: { "line-color": ["case", isSelected, MISSION.selected, OBSTACLE_COLOR], "line-width": ["case", isSelected, 5, 3] } });
  // The 1-sigma ring and both axes solid, the 2-sigma ring dashed, so size and orientation read at a glance.
  map.addLayer({
    id: "mission-blob-line",
    type: "line",
    source,
    filter: ["all", byRole("blob-line"), ["!=", ["get", "sigma"], 2]],
    paint: { "line-color": ["get", "color"], "line-width": ["case", isSelected, 4, 2] }
  });
  map.addLayer({
    id: "mission-blob-outer",
    type: "line",
    source,
    filter: ["all", byRole("blob-line"), ["==", ["get", "sigma"], 2]],
    paint: { "line-color": ["get", "color"], "line-width": ["case", isSelected, 2.4, 1.2], "line-dasharray": [2, 1.5] }
  });
  map.addLayer({
    id: "mission-extrusion",
    type: "fill-extrusion",
    source,
    filter: byRole("extrusion"),
    paint: {
      "fill-extrusion-color": ["get", "color"],
      "fill-extrusion-base": ["get", "base"],
      "fill-extrusion-height": ["get", "top"],
      "fill-extrusion-opacity": 0.55
    }
  });
  // The ceiling is a faint lid of its own, so it never hides the mission beneath it.
  map.addLayer({
    id: "mission-ceiling",
    type: "fill-extrusion",
    source,
    filter: byRole("ceiling"),
    paint: { "fill-extrusion-color": AREA_COLOR, "fill-extrusion-base": ["get", "base"], "fill-extrusion-height": ["get", "top"], "fill-extrusion-opacity": 0.12 }
  });
  map.addLayer({
    id: "mission-sketch-line",
    type: "line",
    source,
    filter: byRole("sketch"),
    paint: { "line-color": AREA_COLOR, "line-width": 2, "line-dasharray": [1.5, 1] }
  });
  map.addLayer({
    id: HANDLE_LAYER,
    type: "circle",
    source,
    filter: byRole("handle"),
    paint: {
      "circle-radius": ["match", ["get", "kind"], "midpoint", 4, "center", 6, 5.5],
      "circle-color": ["match", ["get", "kind"], "midpoint", MISSION.handleMidpoint, "center", MISSION.handleCenter, "rotate", MISSION.handleRotate, "vertex", MISSION.handleFill, ["coalesce", ["get", "color"], DENSITY_COLOR]],
      "circle-stroke-color": ["match", ["get", "target"], "obstacle", OBSTACLE_COLOR, "blob", MISSION.handleBlobStroke, AREA_COLOR],
      "circle-stroke-width": 2
    }
  });
}

/**
 * Removes everything {@link addMissionLayers} added.
 *
 * @param map - The map.
 */
export function removeMissionLayers(map: MapLibreMap): void {
  for (const id of [HANDLE_LAYER, "mission-sketch-line", "mission-ceiling", "mission-extrusion", "mission-blob-outer", "mission-blob-line", "mission-obstacle-line", "mission-area-line", "mission-obstacle-fill", "mission-heatmap", "mission-area-fill"]) {
    if (map.getLayer(id)) map.removeLayer(id);
  }
  for (const id of [MISSION_SOURCE, HEATMAP_SOURCE]) if (map.getSource(id)) map.removeSource(id);
}

function feature(role: string, geometry: Geometry, properties: Record<string, unknown> = {}): Feature {
  return { type: "Feature", properties: { role, ...properties }, geometry };
}

function ringLngLat(ring: NorthEast[], anchor: LatLon): LngLat[] {
  const points = ring.map((point) => toLngLat(point, anchor));
  return [...points, points[0]];
}

function ellipse(blob: Blob, sigmas: number): NorthEast[] {
  const { sigmaMajor, sigmaMinor, bearing } = footprint(blob);
  const [cos, sin] = [Math.cos(bearing), Math.sin(bearing)];
  return Array.from({ length: ELLIPSE_SEGMENTS }, (_, i) => {
    const angle = (2 * Math.PI * i) / ELLIPSE_SEGMENTS;
    const along = sigmas * sigmaMajor * Math.cos(angle);
    const across = sigmas * sigmaMinor * Math.sin(angle);
    return [blob.mean[0] + along * cos - across * sin, blob.mean[1] + along * sin + across * cos];
  });
}

const clipRing = (ring: NorthEast[]): ClipPolygon => [ring.map(([north, east]) => [east, north] as [number, number])];

function multiPolygonLngLat(shapes: MultiPolygon, anchor: LatLon): Geometry {
  return {
    type: "MultiPolygon",
    coordinates: shapes.map((polygon) => polygon.map((ring: Ring) => ring.map(([east, north]) => toLngLat([north, east], anchor))))
  };
}

/**
 * Fills that intersect rather than overlap: the environment with holes where obstacles are, and
 * obstacles clipped at the environment edge. Purely visual; the drone's grid does the avoiding.
 */
function clippedFills(draft: Draft): { area: Geometry | null; obstacles: Geometry | null } {
  if (!draft.area) return { area: null, obstacles: null };
  const area = clipRing(outline(draft.area));
  const obstacles = draft.obstacles.map((obstacle) => clipRing(outline(obstacle)));
  try {
    return {
      area: multiPolygonLngLat(obstacles.length ? polygonClipping.difference(area, ...obstacles) : [area], draft.anchor),
      obstacles: obstacles.length ? multiPolygonLngLat(polygonClipping.intersection(area, polygonClipping.union(obstacles[0], ...obstacles.slice(1))), draft.anchor) : null
    };
  } catch {
    // A degenerate shape mid-drag: fall back to unclipped fills for this frame.
    return {
      area: multiPolygonLngLat([area], draft.anchor),
      obstacles: obstacles.length ? multiPolygonLngLat(obstacles, draft.anchor) : null
    };
  }
}

function handleFeatures(handles: Handle[], target: HandleTarget, anchor: LatLon, color?: string): Feature[] {
  return handles.map((handle) =>
    feature("handle", { type: "Point", coordinates: toLngLat(handle.position, anchor) }, {
      ...(color ? { color } : {}),
      kind: handle.kind,
      handleIndex: handle.index,
      target: target.layer,
      index: "index" in target ? target.index : 0
    })
  );
}

let heatmapKey: { blobs: Blob[]; area: Draft["area"]; threeD: boolean } | null = null;

function renderHeatmap(map: MapLibreMap, draft: Draft, threeD: boolean): void {
  // The heatmap is the costly part: redraw it only when the density, the area or the view changed.
  if (heatmapKey && heatmapKey.blobs === draft.blobs && heatmapKey.area === draft.area && heatmapKey.threeD === threeD) return;
  heatmapKey = { blobs: draft.blobs, area: draft.area, threeD };
  const source = map.getSource<ImageSource>(HEATMAP_SOURCE);
  if (!source) return;
  // In 3D the ground carries only each ellipsoid's dashed projection (useHeightHandles).
  if (threeD || !draft.area || draft.blobs.length === 0) {
    source.updateImage({ url: EMPTY_IMAGE });
    return;
  }
  const ring = outline(draft.area);
  const pad = Math.max(...draft.blobs.map((blob) => 3 * footprint(blob).sigmaMajor));
  const min: NorthEast = [Math.min(...ring.map((p) => p[0]), ...draft.blobs.map((b) => b.mean[0] - pad)), Math.min(...ring.map((p) => p[1]), ...draft.blobs.map((b) => b.mean[1] - pad))];
  const max: NorthEast = [Math.max(...ring.map((p) => p[0]), ...draft.blobs.map((b) => b.mean[0] + pad)), Math.max(...ring.map((p) => p[1]), ...draft.blobs.map((b) => b.mean[1] + pad))];
  const grid = densityGrid(draft.blobs, min, max, HEATMAP_SIZE);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = HEATMAP_SIZE;
  const context = canvas.getContext("2d");
  if (!context || grid.peak <= 0) return;
  const image = context.createImageData(HEATMAP_SIZE, HEATMAP_SIZE);
  // Each sample takes the colour of the blob that dominates it, so the heatmap matches the rings.
  const rgb = draft.blobs.map((_, index) => [1, 3, 5].map((offset) => parseInt(blobColor(index).slice(offset, offset + 2), 16)));
  for (let i = 0; i < grid.values.length; i++) {
    const level = Math.sqrt(grid.values[i] / grid.peak); // sqrt keeps the tails visible
    image.data.set([...rgb[grid.dominant[i]], Math.round(170 * level)], i * 4);
  }
  context.putImageData(image, 0, 0);
  source.updateImage({
    url: canvas.toDataURL(),
    coordinates: [
      toLngLat([max[0], min[1]], draft.anchor),
      toLngLat([max[0], max[1]], draft.anchor),
      toLngLat([min[0], max[1]], draft.anchor),
      toLngLat([min[0], min[1]], draft.anchor)
    ]
  });
}

/**
 * Redraws the mission; call it from an animation frame.
 *
 * @param map - A map with {@link addMissionLayers} applied.
 * @param draft - The mission.
 * @param ui - Step, tool, view and the polygon being sketched.
 */
export function renderMission(map: MapLibreMap, draft: Draft, ui: MissionView): void {
  const { anchor } = draft;
  const features: Feature[] = [];
  const threeD = ui.view === "3d";
  const fills = clippedFills(draft);
  if (fills.area) features.push(feature("area-fill", fills.area));
  if (fills.obstacles) features.push(feature("obstacle-fill", fills.obstacles));
  if (draft.area) features.push(feature("area-line", { type: "LineString", coordinates: ringLngLat(outline(draft.area), anchor) }));

  draft.obstacles.forEach((obstacle, index) => {
    const ring = ringLngLat(outline(obstacle), anchor);
    const selected = sameItem(ui.selected, { layer: "obstacle", index });
    features.push(feature("obstacle-line", { type: "LineString", coordinates: ring }, { selected }));
    if (threeD) {
      const color = selected ? MISSION.selected : overflyable(obstacle, draft) ? OVERFLYABLE_COLOR : OBSTACLE_COLOR;
      features.push(feature("extrusion", { type: "Polygon", coordinates: [ring] }, { base: 0, top: obstacle.height, color }));
    }
  });
  draft.blobs.forEach((blob, index) => {
    const color = blobColor(index);
    const selected = sameItem(ui.selected, { layer: "blob", index });
    // Ground rings stay in 2D; in 3D the SVG overlay draws the ellipsoid at altitude.
    if (!threeD) {
      for (const sigma of [1, 2]) {
        features.push(feature("blob-line", { type: "LineString", coordinates: ringLngLat(ellipse(blob, sigma), anchor) }, { sigma, color, selected }));
      }
      const { sigmaMajor, sigmaMinor, bearing } = footprint(blob);
      const [cos, sin] = [Math.cos(bearing), Math.sin(bearing)];
      for (const [along, across] of [[2 * sigmaMajor, 0], [0, 2 * sigmaMinor]]) {
        const offset: NorthEast = [along * cos - across * sin, along * sin + across * cos];
        const ends = [-1, 1].map((sign) => toLngLat([blob.mean[0] + sign * offset[0], blob.mean[1] + sign * offset[1]], anchor));
        features.push(feature("blob-line", { type: "LineString", coordinates: ends }, { sigma: 0, color, selected }));
      }
    }
  });
  if (threeD && draft.area) {
    const ceiling = draft.settings.maxAltitudeM;
    features.push(feature("ceiling", { type: "Polygon", coordinates: [ringLngLat(outline(draft.area), anchor)] }, { base: ceiling, top: ceiling + 0.2 }));
  }

  if (ui.tool === "select" && !ui.readOnly) {
    if (ui.step === "environment" && draft.area) features.push(...handleFeatures(shapeHandles(draft.area), { layer: "area" }, anchor));
    if (ui.step === "obstacles") {
      draft.obstacles.forEach((obstacle, index) => {
        if (obstacle.fromMap) return;
        features.push(...handleFeatures(shapeHandles(obstacle), { layer: "obstacle", index }, anchor));
      });
    }
    if (ui.step === "density" && !threeD) draft.blobs.forEach((blob, index) => features.push(...handleFeatures(blobHandles(blob), { layer: "blob", index }, anchor, blobColor(index))));
  }
  if (ui.sketch && ui.sketch.length > 1) {
    features.push(feature("sketch", { type: "LineString", coordinates: ui.sketch.map((point) => toLngLat(point, anchor)) }));
  }
  if (ui.sketch) {
    features.push(...ui.sketch.slice(0, -1).map((point, index) => feature("handle", { type: "Point", coordinates: toLngLat(point, anchor) }, { kind: index === 0 ? "center" : "vertex", target: "area" })));
  }

  const collection: FeatureCollection = { type: "FeatureCollection", features };
  map.getSource<GeoJSONSource>(MISSION_SOURCE)?.setData(collection);
  renderHeatmap(map, draft, threeD);
}

/**
 * The basemap's building fragments in the loaded tiles (the current view), for import as obstacles.
 *
 * @param map - The map with the `vector` basemap source.
 * @returns One entry per tile fragment, with its polygons in `[lon, lat]`.
 */
export function readBuildingFootprints(map: MapLibreMap): BuildingFootprint[] {
  if (!map.getSource("vector")) return [];
  return map.querySourceFeatures("vector", { sourceLayer: "building" }).flatMap((building) => {
    const geometry = building.geometry;
    const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
    if (polygons.length === 0) return [];
    const properties = building.properties ?? {};
    const height = Number(properties.render_height ?? properties.height ?? 0);
    return [{ id: building.id, height: Number.isFinite(height) ? height : 0, polygons: polygons as LngLat[][][] }];
  });
}

/**
 * Forgets the cached heatmap so the next render redraws it (e.g. after the layers were re-added).
 */
export function invalidateHeatmap(): void {
  heatmapKey = null;
}
