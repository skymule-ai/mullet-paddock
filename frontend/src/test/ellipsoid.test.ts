import { describe, expect, it } from "vitest";

import type { Blob } from "../features/missions/ergodic/draft";
import {
  angleAtPointer,
  axisTip,
  blobAxes,
  eulerFromMatrix,
  footprint,
  rotateBlob,
  rotationMatrix,
  rotationRing,
  stretchBlob,
  translateBlob,
  WORLD_AXES,
  wireframe
} from "../features/missions/ergodic/ellipsoid";

const blob = (override: Partial<Blob> = {}): Blob => ({
  mean: [0, 0],
  altitude: 6,
  sigmaMajor: 4,
  sigmaMinor: 2,
  sigmaVertical: 1,
  bearing: 0,
  pitch: 0,
  roll: 0,
  weight: 1,
  ...override
});

const close = (actual: number[], expected: number[], digits = 6) => {
  actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index], digits));
};

describe("ellipsoid", () => {
  it("keeps major along north when untilted", () => {
    const axes = blobAxes(blob());
    close(axes.major, [1, 0, 0]);
    close(axes.minor, [0, 1, 0]);
    close(axes.up, [0, 0, 1]);
  });

  it("yaws the major axis clockwise from north", () => {
    close(blobAxes(blob({ bearing: Math.PI / 2 })).major, [0, 1, 0]);
  });

  it("lifts the major axis with positive pitch", () => {
    const axes = blobAxes(blob({ pitch: Math.PI / 6 }));
    expect(axes.major[2]).toBeCloseTo(0.5);
    expect(axes.major[0]).toBeCloseTo(Math.sqrt(3) / 2);
  });

  it("round-trips Euler angles through the rotation matrix", () => {
    const original = blob({ bearing: 0.4, pitch: -0.3, roll: 0.2 });
    const back = eulerFromMatrix(rotationMatrix(original));
    expect(back.bearing).toBeCloseTo(original.bearing);
    expect(back.pitch).toBeCloseTo(original.pitch);
    expect(back.roll).toBeCloseTo(original.roll);
  });

  it("rotates around fixed up by a quarter turn", () => {
    const turned = rotateBlob(blob(), WORLD_AXES.up, Math.PI / 2);
    expect(turned.bearing).toBeCloseTo(Math.PI / 2);
    close(blobAxes(turned).major, [0, 1, 0]);
  });

  it("rotates around fixed east and leaves east fixed", () => {
    const tilted = rotateBlob(blob(), WORLD_AXES.east, Math.PI / 6);
    close(blobAxes(tilted).minor, [0, 1, 0]);
    expect(tilted.pitch).toBeCloseTo(-Math.PI / 6);
  });

  it("rotates a turned blob around the fixed frame, not its own axes", () => {
    // Major points east; a quarter turn around fixed north stands it straight down, which a
    // spin around the blob's own major axis would never do.
    const turned = rotateBlob(blob({ bearing: Math.PI / 2 }), WORLD_AXES.north, Math.PI / 2);
    close(blobAxes(turned).major, [0, 0, 1]);
  });

  it("stretches one sigma from a tip", () => {
    expect(stretchBlob(blob(), "major", 8).sigmaMajor).toBe(8);
    expect(stretchBlob(blob(), "up", 0).sigmaVertical).toBe(0.2);
    close(axisTip(blob(), "up"), [0, 0, 7]);
  });

  it("translates along the fixed axes whatever the blob's orientation", () => {
    const tilted = blob({ bearing: 0.7, pitch: 0.4, roll: -0.3 });
    const north = translateBlob(tilted, WORLD_AXES.north, 3);
    close(north.mean, [3, 0]);
    expect(north.altitude).toBe(6);
    close(translateBlob(tilted, WORLD_AXES.east, 2).mean, [0, 2]);
    const up = translateBlob(tilted, WORLD_AXES.up, -1);
    expect(up.altitude).toBe(5);
    close(up.mean, [0, 0]);
  });

  it("draws a rotation ring around the centre, normal to its hinge", () => {
    const ring = rotationRing(blob(), WORLD_AXES.up, 10);
    close(ring[0], ring[ring.length - 1]);
    for (const point of ring) {
      expect(point[2]).toBeCloseTo(6);
      expect(Math.hypot(point[0], point[1])).toBeCloseTo(10);
    }
  });

  it("builds a grid, three principal ellipses and three axes", () => {
    const wires = wireframe(blob());
    expect(wires.filter((wire) => wire.kind === "grid").length).toBe(13);
    expect(wires.filter((wire) => wire.kind === "equator")).toHaveLength(1);
    expect(wires.filter((wire) => wire.kind === "vertical")).toHaveLength(2);
    expect(wires.filter((wire) => wire.kind === "axis")).toHaveLength(3);
  });

  it("reads the pointer angle in a plane", () => {
    const project = (point: [number, number, number]) => ({ x: 100 + point[0] * 10, y: 100 - point[1] * 10 });
    const north = angleAtPointer([0, 0, 0], [0, 0, 1], project([1, 0, 0]), project);
    const east = angleAtPointer([0, 0, 0], [0, 0, 1], project([0, 1, 0]), project);
    expect(north).not.toBeNull();
    expect(east).not.toBeNull();
    let delta = east! - north!;
    if (delta > Math.PI) delta -= 2 * Math.PI;
    if (delta < -Math.PI) delta += 2 * Math.PI;
    expect(delta).toBeCloseTo(Math.PI / 2);
  });
});

describe("footprint", () => {
  // From _covariance() in the ergodic framework's deploy/mission.py, its top-left 2x2 reduced with
  // np.linalg.eigh: sigma major, minor, vertical, bearing, pitch, roll (degrees) => major, minor, bearing.
  const FROM_THE_DRONE: [number, number, number, number, number, number, number, number, number][] = [
    [3, 1, 1, 0, 40, 0, 2.386335, 1, 0],
    [3, 1.5, 1, 30, 20, 0, 2.83975, 1.5, 30],
    [3, 1.5, 1, 30, 0, 25, 3, 1.423637, 30],
    [4, 2, 3, 65, 35, -20, 3.687668, 2.119113, 59.161563],
    [3, 3, 6, 0, 90, 0, 6, 3, 0]
  ];
  const radians = (degrees: number) => (degrees * Math.PI) / 180;

  it.each(FROM_THE_DRONE)("matches the drone for sigmas %d %d %d, bearing %d, pitch %d, roll %d", (sigmaMajor, sigmaMinor, sigmaVertical, bearing, pitch, roll, major, minor, along) => {
    const result = footprint(blob({ sigmaMajor, sigmaMinor, sigmaVertical, bearing: radians(bearing), pitch: radians(pitch), roll: radians(roll) }));
    expect(result.sigmaMajor).toBeCloseTo(major, 5);
    expect(result.sigmaMinor).toBeCloseTo(minor, 5);
    expect(result.bearing).toBeCloseTo(radians(along), 5);
  });

  it("leaves an untilted blob exactly as typed, even a circle or a minor above its major", () => {
    for (const [sigmaMajor, sigmaMinor] of [[3, 1.5], [2, 2], [1, 4]]) {
      expect(footprint(blob({ sigmaMajor, sigmaMinor, bearing: 0.7, pitch: 0, roll: 0 }))).toEqual({ sigmaMajor, sigmaMinor, bearing: 0.7 });
    }
  });
});
