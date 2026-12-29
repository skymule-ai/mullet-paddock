import { describe, expect, it } from "vitest";

import { type LabelBox, placeLabels, type Placement } from "../components/map/placeLabels";

const dot = (id: string, x: number, y = 0): LabelBox => ({ id, x, y, width: 24, height: 24 });

type Rect = { x: number; y: number; width: number; height: number };

const touching = (a: Rect, b: Rect) => Math.abs(a.x - b.x) < (a.width + b.width) / 2 && Math.abs(a.y - b.y) < (a.height + b.height) / 2;

/** Every box, placed, against every arrow and every other box. */
function overlaps(boxes: LabelBox[], placed: Map<string, Placement>): number {
  const rects = boxes.map((box) => ({ ...box, x: box.x + placed.get(box.id)!.dx, y: box.y + placed.get(box.id)!.dy }));
  const arrows = boxes.map(({ x, y }) => ({ x, y, width: 26, height: 26 }));
  return rects.reduce((count, rect, i) => count + [...arrows, ...rects.slice(i + 1)].filter((other) => touching(rect, other)).length, 0);
}

describe("placeLabels", () => {
  it("keeps two drones 5px apart off each other's arrow and box", () => {
    const boxes = [dot("uav_1", 0), dot("uav_2", 5)];
    expect(overlaps(boxes, placeLabels(boxes))).toBe(0);
  });

  it("moves an open label away from a neighbour", () => {
    const boxes = [{ ...dot("uav_1", 0), width: 200 }, dot("uav_2", 60)];
    const placed = placeLabels(boxes);
    expect(placed.get("uav_1")!.dx).toBeLessThan(0);
    expect(overlaps(boxes, placed)).toBe(0);
  });

  it("places every box of a crowd, however little room there is", () => {
    const boxes = Array.from({ length: 6 }, (_, i) => ({ ...dot(`uav_${i}`, i), width: 200 }));
    expect(placeLabels(boxes).size).toBe(6);
  });

  it("keeps the previous side while it is free, and comes back close on it", () => {
    const previous = new Map([["uav_1", { dx: -111, dy: 0, side: 1, away: true }]]);
    expect(placeLabels([dot("uav_1", 0)], previous).get("uav_1")).toEqual({ dx: -27, dy: 0, side: 1, away: false });
  });
});
