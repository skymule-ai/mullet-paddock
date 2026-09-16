import { describe, expect, it } from "vitest";

import { heightAtPointer, metresForPixels, pickBlob, ringOpenness, type ScreenPoint } from "../components/missions/ergodic/useHeightHandles";

// A pitched view: each metre up moves the handle 4 px up and 1 px right, starting at (100, 300).
const project = (height: number): ScreenPoint => ({ x: 100 + height, y: 300 - 4 * height });

describe("height handles", () => {
  it("follows the pointer along the screen's vertical", () => {
    expect(heightAtPointer(5, project(12), project, 0.5, 100)).toBeCloseTo(12);
    // Off-axis pointer: only the component along the vertical counts.
    expect(heightAtPointer(5, { x: 120, y: project(8).y }, project, 0.5, 100)).toBeCloseTo(8.7, 1);
  });

  it("clamps, rounds, and ignores views with no vertical", () => {
    expect(heightAtPointer(5, project(-20), project, 0.5, 100)).toBe(0.5);
    expect(heightAtPointer(5, project(30), project, 0.5, 12)).toBe(12);
    expect(heightAtPointer(5, project(7.26), project, 0.5, 100)).toBe(7.3);
    expect(heightAtPointer(5, { x: 0, y: 0 }, () => ({ x: 10, y: 10 }), 0.5, 100)).toBe(5);
    expect(heightAtPointer(5, { x: 0, y: 0 }, () => null, 0.5, 100)).toBe(5);
  });

  it("sizes the gizmo in pixels by the fixed axis that looks longest", () => {
    // North 10 px per metre, east 4 px, up 2 px: 70 px is 7 m along north, the longest.
    const at = (point: [number, number, number]): ScreenPoint => ({ x: 200 + 4 * point[1] + point[2], y: 200 - 10 * point[0] - 2 * point[2] });
    expect(metresForPixels(70, at([0, 0, 0]), at, [0, 0, 0])).toBeCloseTo(7, 1);
    expect(metresForPixels(70, null, at, [0, 0, 0])).toBeNull();
    expect(metresForPixels(70, { x: 0, y: 0 }, () => null, [0, 0, 0])).toBeNull();
  });

  it("picks a blob by its dot, outline or inside, and nothing on the empty map", () => {
    const square = (cx: number, cy: number, half: number): ScreenPoint[] => [
      { x: cx - half, y: cy - half }, { x: cx + half, y: cy - half }, { x: cx + half, y: cy + half }, { x: cx - half, y: cy + half }, { x: cx - half, y: cy - half }
    ];
    const blobs = [
      { index: 0, center: { x: 100, y: 100 }, outline: square(100, 100, 40) },
      { index: 1, center: { x: 160, y: 100 }, outline: square(160, 100, 40) }
    ];
    expect(pickBlob(blobs, { x: 100, y: 100 })).toBe(0);
    expect(pickBlob(blobs, { x: 55, y: 70 })).toBe(0); // 5 px outside the outline
    expect(pickBlob(blobs, { x: 128, y: 100 })).toBe(0); // inside both: the nearer centre
    expect(pickBlob(blobs, { x: 135, y: 100 })).toBe(1);
    expect(pickBlob(blobs, { x: 300, y: 300 })).toBeNull();
  });

  it("measures how open a ring looks, to hide edge-on ones", () => {
    const ring = (squash: number): ScreenPoint[] =>
      Array.from({ length: 65 }, (_, i) => ({ x: 50 * Math.cos((2 * Math.PI * i) / 64), y: 50 * squash * Math.sin((2 * Math.PI * i) / 64) }));
    expect(ringOpenness(ring(1), 50)).toBeCloseTo(1, 2);
    expect(ringOpenness(ring(0.1), 50)).toBeCloseTo(0.1, 2);
  });
});
