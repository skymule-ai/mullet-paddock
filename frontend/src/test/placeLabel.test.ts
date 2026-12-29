import { describe, expect, it } from "vitest";

import { placeLabel } from "../components/map/placeLabel";

const LABEL = { width: 200, height: 24 };
const covers = ({ dx, dy }: { dx: number; dy: number }, { x, y }: { x: number; y: number }) =>
  Math.abs(dx - x) < (LABEL.width + 26) / 2 && Math.abs(dy - y) < (LABEL.height + 26) / 2;

describe("placeLabel", () => {
  it("sits to the right of a drone on its own", () => {
    expect(placeLabel(LABEL, [])).toEqual({ dx: 115, dy: 0, side: 0, away: false });
  });

  it("goes to another side rather than cover a neighbour, near or a few pixels away", () => {
    for (const x of [5, 30, 60, 150]) {
      const neighbour = { x, y: 0 };
      const placement = placeLabel(LABEL, [neighbour]);
      expect(covers(placement, neighbour)).toBe(false);
      expect(placement.away).toBe(false);
    }
  });

  it("keeps its side while that is free, and leaves it when it is not", () => {
    expect(placeLabel(LABEL, [], 2).side).toBe(2);
    expect(placeLabel(LABEL, [{ x: 0, y: -30 }], 2).side).not.toBe(2);
  });

  it("finds a place in a crowd, however tight", () => {
    const crowd = [-60, 0, 60].flatMap((x) => [-30, 0, 30].map((y) => ({ x, y }))).filter(({ x, y }) => x !== 0 || y !== 0);
    const placement = placeLabel(LABEL, crowd);
    expect(crowd.some((other) => covers(placement, other))).toBe(false);
    expect(placement.away).toBe(true);
  });
});
