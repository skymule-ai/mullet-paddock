import { describe, expect, it } from "vitest";

import { toLatLon, toLocal, type LatLon } from "../features/missions/geo";

const ANCHOR: LatLon = [44.63, 10.95];

describe("geo", () => {
  it("matches the drone's projection", () => {
    // Printed by the ergodic framework's ned_from_wgs84 around the same reference.
    const expected: [LatLon, [number, number]][] = [
      [[44.6312, 10.9523], [133.4365, 182.0017]],
      [[44.6281, 10.9467], [-211.2651, -261.1468]],
      [[44.64, 10.93], [1112.1433, -1582.3831]]
    ];
    for (const [point, northEast] of expected) {
      const local = toLocal(point, ANCHOR);
      expect(local[0]).toBeCloseTo(northEast[0], 3);
      expect(local[1]).toBeCloseTo(northEast[1], 3);
    }
  });

  it("round-trips through the inverse", () => {
    for (const northEast of [[0, 0], [150, -80], [-2000, 3000]] as [number, number][]) {
      const back = toLocal(toLatLon(northEast, ANCHOR), ANCHOR);
      expect(back[0]).toBeCloseTo(northEast[0], 6);
      expect(back[1]).toBeCloseTo(northEast[1], 6);
    }
  });
});
