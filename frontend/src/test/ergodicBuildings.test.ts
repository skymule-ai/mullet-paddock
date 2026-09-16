import { describe, expect, it } from "vitest";

import { buildingObstacles, MIN_BUILDING_HEIGHT_M, withMapBuildings, withoutMapBuildings, type BuildingFootprint } from "../features/missions/ergodic/buildings";
import { newDraft, outline, type Obstacle } from "../features/missions/ergodic/draft";
import { toLngLat, type LatLon, type NorthEast } from "../features/missions/geo";

const ANCHOR: LatLon = [47.398, 8.546];
const square = (north: number, east: number, size: number): NorthEast[] => [
  [north, east],
  [north + size, east],
  [north + size, east + size],
  [north, east + size]
];
const footprint = (ring: NorthEast[], height: number, id?: number): BuildingFootprint => ({
  id,
  height,
  polygons: [[[...ring, ring[0]].map((point) => toLngLat(point, ANCHOR))]]
});
const draft = () => ({ ...newDraft(ANCHOR), area: { kind: "rect" as const, center: [0, 0] as NorthEast, width: 40, length: 40, rotation: 0 } });

describe("map buildings as obstacles", () => {
  it("merges a building split across tiles and keeps only buildings touching the area", () => {
    const obstacles = buildingObstacles(
      [
        // One 10 m building cut in two by a tile edge at east = 5.
        footprint([[0, 0], [10, 0], [10, 5], [0, 5]], 12, 7),
        footprint([[0, 5], [10, 5], [10, 10], [0, 10]], 12, 7),
        // Straddles the area edge at north = 20: kept whole.
        footprint(square(15, -5, 10), 0, 8),
        // Far away: dropped.
        footprint(square(100, 100, 5), 20, 9)
      ],
      draft()
    );

    expect(obstacles).toHaveLength(2);
    const [merged, edge] = obstacles;
    const north = outline(merged).map((point) => point[0]);
    const east = outline(merged).map((point) => point[1]);
    expect(Math.min(...north)).toBeCloseTo(0, 3);
    expect(Math.max(...east)).toBeCloseTo(10, 3);
    expect(merged).toMatchObject({ height: 12, fromMap: true });
    expect(edge.height).toBe(MIN_BUILDING_HEIGHT_M);
    expect(Math.max(...outline(edge).map((point) => point[0]))).toBeCloseTo(25, 3);
  });

  it("refreshes only map buildings and leaves drawn obstacles alone", () => {
    const drawn: Obstacle = { kind: "circle", center: [-10, -10], radius: 2, height: 4 };
    const stale: Obstacle = { kind: "polygon", points: square(1, 1, 1), height: 9, fromMap: true };
    const refreshed = withMapBuildings({ ...draft(), obstacles: [drawn, stale] }, [footprint(square(-5, 5, 4), 6, 1)]);

    expect(refreshed.obstacles[0]).toBe(drawn);
    expect(refreshed.obstacles.slice(1)).toMatchObject([{ height: 6, fromMap: true }]);
    expect(withoutMapBuildings(refreshed).obstacles).toEqual([drawn]);
    expect(withMapBuildings({ ...refreshed, area: null }, []).obstacles).toEqual([drawn]);
  });
});
