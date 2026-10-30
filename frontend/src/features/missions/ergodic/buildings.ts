// Basemap buildings as obstacles. The vector tiles carry every building's footprint and height
// (OpenMapTiles `render_height`); the builder turns the ones touching the environment into
// obstacles, so the drone avoids them without the operator drawing each one.

import polygonClipping, { type MultiPolygon, type Polygon as ClipPolygon } from "polygon-clipping";

import { toLocal, type LngLat, type NorthEast } from "../geo";
import { centerOf, distance, outline, type Draft, type Obstacle } from "./draft";

/** Buildings without a usable height still block a low flight. */
export const MIN_BUILDING_HEIGHT_M = 3;

/** One building fragment as the map returns it; tiles split a building into several. */
export interface BuildingFootprint {
  /** Feature id when the tiles carry one; fragments of one building share it. */
  id?: string | number;
  /** Metres above the ground. */
  height: number;
  /** Polygons, each a list of `[lon, lat]` rings with the outer ring first. */
  polygons: LngLat[][][];
}

// ponytail: tile fragments carry no reliable ids, so a corrected building is recognised by its centre
// staying within this distance. A view that loads only part of it moves the centre and loses the
// correction; raise this, or key on a stable id, if operators report that.
const OVERRIDE_MATCH_M = 1;

const toClip = (ring: NorthEast[]): ClipPolygon => [ring.map(([north, east]) => [east, north] as [number, number])];

/**
 * Merges building fragments into obstacles that touch the environment.
 *
 * Fragments are unioned per building (per height when the tiles carry no ids, which merges
 * touching buildings of equal height: harmless for avoidance). Courtyards are filled in, which
 * is conservative.
 *
 * @param footprints - Building fragments read from the map.
 * @param draft - The mission; buildings are kept only where they touch its area.
 * @returns Obstacles tagged `fromMap`.
 */
export function buildingObstacles(footprints: BuildingFootprint[], draft: Draft): Obstacle[] {
  if (!draft.area) return [];
  const area = toClip(outline(draft.area));
  const groups = new Map<string, { height: number; polygons: ClipPolygon[] }>();
  for (const footprint of footprints) {
    const key = footprint.id !== undefined ? `id:${footprint.id}` : `height:${footprint.height}`;
    const group = groups.get(key) ?? { height: 0, polygons: [] };
    group.height = Math.max(group.height, footprint.height);
    for (const rings of footprint.polygons) {
      group.polygons.push(rings.map((ring) => ring.map(([lon, lat]) => {
        const [north, east] = toLocal([lat, lon], draft.anchor);
        return [east, north] as [number, number];
      })));
    }
    groups.set(key, group);
  }

  const obstacles: Obstacle[] = [];
  for (const { height, polygons } of groups.values()) {
    let merged: MultiPolygon;
    try {
      merged = polygonClipping.union(polygons[0], ...polygons.slice(1));
    } catch {
      continue; // a degenerate fragment; the drone would refuse nothing it cannot rasterize
    }
    for (const [outer] of merged) {
      const touches = polygonClipping.intersection(area, [outer]).length > 0;
      if (!touches) continue;
      const points = outer.slice(0, -1).map(([east, north]) => [north, east] as NorthEast);
      if (points.length >= 3) {
        obstacles.push({ kind: "polygon", points, height: Math.max(MIN_BUILDING_HEIGHT_M, Math.round(height * 10) / 10), fromMap: true });
      }
    }
  }
  return obstacles;
}

/**
 * Replaces the map-imported obstacles with the buildings touching the current area, keeping the
 * heights the operator corrected.
 *
 * @param draft - The mission.
 * @param footprints - Building fragments read from the map.
 * @returns The mission with drawn obstacles kept and map buildings refreshed.
 */
export function withMapBuildings(draft: Draft, footprints: BuildingFootprint[]): Draft {
  const drawn = draft.obstacles.filter((obstacle) => !obstacle.fromMap);
  const corrected = draft.obstacles.filter((obstacle) => obstacle.fromMap && obstacle.heightOverride);
  const buildings = buildingObstacles(footprints, draft).map((building) => {
    const match = corrected.find((obstacle) => distance(centerOf(obstacle), centerOf(building)) <= OVERRIDE_MATCH_M);
    return match ? { ...building, height: match.height, heightOverride: true } : building;
  });
  return { ...draft, obstacles: [...drawn, ...buildings] };
}

/**
 * Removes every map-imported obstacle.
 *
 * @param draft - The mission.
 * @returns The mission with only drawn obstacles.
 */
export function withoutMapBuildings(draft: Draft): Draft {
  return { ...draft, obstacles: draft.obstacles.filter((obstacle) => !obstacle.fromMap) };
}
