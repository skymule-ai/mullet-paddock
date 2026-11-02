import { beforeEach, describe, expect, it } from "vitest";

import {
  addBlob,
  blobColor,
  beginDrag,
  blobHandles,
  insidePolygon,
  isSimple,
  moveBlobHandle,
  moveShapeHandle,
  newDraft,
  outline,
  fromDegrees,
  pickItem,
  rectFromCorners,
  removeBlob,
  removeVertex,
  setBlobWeight,
  toDegrees,
  shapeHandles,
  type Blob,
  type Polygon,
  type Rect
} from "../features/missions/ergodic/draft";
import { BLOB_COLORS } from "../features/missions/mapTheme";
import { useErgodicDraft } from "../features/missions/ergodic/draftStore";
import { densityGrid, inflationRadius, randomBlobs } from "../features/missions/ergodic/gmm";
import { draftWarnings, fromSpec, SCHEMA, toSpec } from "../features/missions/ergodic/spec";

const RECT: Rect = { kind: "rect", center: [0, 0], width: 20, length: 10, rotation: 0 };

function closeTo(actual: number[], expected: number[], digits = 6) {
  actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index], digits));
}

describe("draft edits", () => {
  it("grabbing an edge midpoint turns a rect into a polygon with a new vertex", () => {
    const midpoint = shapeHandles(RECT).find((handle) => handle.kind === "midpoint" && handle.index === 0)!;
    const { shape, handle } = beginDrag(RECT, midpoint);
    expect(shape.kind).toBe("polygon");
    expect((shape as Polygon).points).toHaveLength(5);
    expect(handle).toMatchObject({ kind: "vertex", index: 1 });
    const moved = moveShapeHandle(shape, handle, [9, 0]) as Polygon;
    expect(moved.points[1]).toEqual([9, 0]);
    // Two new midpoints flank the new vertex.
    expect(shapeHandles(moved).filter((h) => h.kind === "midpoint")).toHaveLength(5);
  });

  it("never removes a vertex below a triangle", () => {
    const triangle = removeVertex(RECT, 0) as Polygon;
    expect(triangle.points).toHaveLength(3);
    expect(removeVertex(triangle, 0)).toBe(triangle);
  });

  it("resizes a rotated rect about its opposite corner and rotates it about its centre", () => {
    const rotated: Rect = { ...RECT, rotation: Math.PI / 4 };
    const corners = outline(rotated);
    const resized = moveShapeHandle(rotated, { kind: "vertex", index: 0, position: corners[0] }, [corners[0][0] + 1, corners[0][1]]);
    closeTo(outline(resized)[2], corners[2]);
    expect(resized.rotation).toBe(rotated.rotation);
    const turned = moveShapeHandle(RECT, { kind: "rotate", index: 0, position: [0, 0] }, [0, 5]);
    expect(turned.rotation).toBeCloseTo(Math.PI / 2);
    expect(turned.center).toEqual(RECT.center);
  });

  it("keeps a rect obstacle's size apart from its height", () => {
    const obstacle = { ...rectFromCorners([0, 0], [20, 4]), height: 5 };
    expect(outline(obstacle)[0][0] - outline(obstacle)[2][0]).toBeCloseTo(20);
  });

  it("draws rects from two corners and detects crossing boundaries", () => {
    expect(rectFromCorners([0, 0], [4, -6])).toMatchObject({ center: [2, -3], length: 4, width: 6 });
    expect(isSimple(outline(RECT))).toBe(true);
    expect(isSimple([[0, 0], [10, 10], [10, 0], [0, 10]])).toBe(false);
    expect(insidePolygon([1, 1], outline(RECT))).toBe(true);
  });

  it("sets a blob's sigma and bearing from its handles", () => {
    const blob: Blob = { mean: [0, 0], altitude: 5, sigmaMajor: 1, sigmaMinor: 1, sigmaVertical: 1, bearing: 0, pitch: 0, roll: 0, weight: 1 };
    const major = moveBlobHandle(blob, blobHandles(blob)[1], [0, 6]);
    expect(major.sigmaMajor).toBeCloseTo(3);
    expect(major.bearing).toBeCloseTo(Math.PI / 2);
    expect(moveBlobHandle(major, blobHandles(major)[2], [-4, 0]).sigmaMinor).toBeCloseTo(2);
  });
});

describe("blob weights and colours", () => {
  const blob = (weight: number): Blob => ({ mean: [0, 0], altitude: 5, sigmaMajor: 1, sigmaMinor: 1, sigmaVertical: 1, bearing: 0, pitch: 0, roll: 0, weight });
  const sum = (blobs: Blob[]) => blobs.reduce((total, item) => total + item.weight, 0);

  it("gives every added blob an equal share and keeps the others' proportions", () => {
    let blobs = addBlob([], blob(7));
    expect(blobs.map((item) => item.weight)).toEqual([1]);
    blobs = addBlob(blobs, blob(0));
    blobs = addBlob(blobs, blob(0));
    blobs.forEach((item) => expect(item.weight).toBeCloseTo(1 / 3));
    const skewed = addBlob([blob(3), blob(1)], blob(0));
    expect(skewed.map((item) => item.weight)).toEqual([0.5, 1 / 6, 1 / 3].map((value) => expect.closeTo(value)));
    expect(sum(skewed)).toBeCloseTo(1);
  });

  it("renormalizes on removal and when one weight is set", () => {
    const blobs = [blob(0.5), blob(0.3), blob(0.2)];
    expect(removeBlob(blobs, 0).map((item) => item.weight)).toEqual([0.6, 0.4].map((value) => expect.closeTo(value)));
    const set = setBlobWeight(blobs, 0, 0.8);
    expect(set.map((item) => item.weight)).toEqual([0.8, 0.12, 0.08].map((value) => expect.closeTo(value)));
    expect(setBlobWeight(blobs, 0, 5)[0].weight).toBeCloseTo(0.98);
    expect(setBlobWeight([blob(0.2)], 0, 0.3)[0].weight).toBe(1);
  });

  it("colours blobs apart and cycles past the palette", () => {
    expect(new Set(BLOB_COLORS).size).toBe(BLOB_COLORS.length);
    expect(blobColor(0)).not.toBe(blobColor(1));
    expect(blobColor(BLOB_COLORS.length)).toBe(blobColor(0));
  });
});

describe("draft store", () => {
  beforeEach(() => useErgodicDraft.getState().reset(newDraft([44.63, 10.95])));

  it("makes one drag one undo step, and erasing undoable", () => {
    const store = useErgodicDraft.getState;
    store().edit({ ...store().draft, area: RECT });
    store().preview({ ...store().draft, area: { ...RECT, width: 30 } });
    store().preview({ ...store().draft, area: { ...RECT, width: 40 } });
    store().commit();
    expect(store().past).toHaveLength(2);
    store().undo();
    expect(store().draft.area).toBe(RECT);
    store().redo();
    expect((store().draft.area as Rect).width).toBe(40);
    store().clear();
    expect(store().draft.area).toBeNull();
    store().undo();
    expect((store().draft.area as Rect).width).toBe(40);
  });

  it("refuses edits while inspecting a stored mission", () => {
    const store = useErgodicDraft.getState;
    store().reset(newDraft([0, 0]), true);
    store().edit({ ...store().draft, area: RECT });
    expect(store().draft.area).toBeNull();
  });
});

describe("density and spec", () => {
  const draft = () => ({ ...newDraft([44.63, 10.95]), area: { ...RECT, width: 40, length: 40 } });

  it("mirrors the drone's inflation budget", () => {
    // deploy/grid.py: 0.45 + 0.15 + 0.5*sqrt(2)*0.15 + 0.2 + 1.5*0.1 + 1.5^2/6
    expect(inflationRadius(newDraft([0, 0]).settings.vehicle, "velocity")).toBeCloseTo(1.431, 3);
  });

  it("places random blobs in free space only", () => {
    let seed = 1;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const withObstacle = { ...draft(), obstacles: [{ kind: "circle" as const, center: [0, 0] as [number, number], radius: 8, height: 30 }] };
    const blobs = randomBlobs(withObstacle, { count: 8, sigmaMin: 1, sigmaMax: 3, altitudeMin: 2, altitudeMax: 10 }, random);
    expect(blobs).toHaveLength(8);
    expect(blobs.reduce((total, item) => total + item.weight, 0)).toBeCloseTo(1);
    const margin = inflationRadius(withObstacle.settings.vehicle, "velocity");
    for (const blob of blobs) {
      expect(Math.hypot(...blob.mean)).toBeGreaterThan(8 + margin);
      expect(Math.max(Math.abs(blob.mean[0]), Math.abs(blob.mean[1]))).toBeLessThan(20 - margin);
      expect(blob.sigmaMinor).toBeLessThanOrEqual(blob.sigmaMajor);
    }
    expect(() => randomBlobs({ ...withObstacle, obstacles: [{ ...withObstacle.obstacles[0], radius: 40 }] }, { count: 1, sigmaMin: 1, sigmaMax: 2, altitudeMin: 1, altitudeMax: 2 }, random)).toThrow(/free space/);
  });

  it("samples a density that integrates to about one", () => {
    const blobs: Blob[] = [{ mean: [0, 0], altitude: 5, sigmaMajor: 3, sigmaMinor: 1, sigmaVertical: 1, bearing: 0.4, pitch: 0, roll: 0, weight: 1 }];
    const grid = densityGrid(blobs, [-20, -20], [20, 20], 200);
    const cell = (40 / 200) ** 2;
    expect(grid.values.reduce((sum, value) => sum + value, 0) * cell).toBeCloseTo(1, 2);
    const two = densityGrid([...blobs, { ...blobs[0], mean: [15, 15] as [number, number] }], [-20, -20], [20, 20], 40);
    // Row 0 is the north edge: the north-east corner belongs to the second blob, the centre to the first.
    expect(two.dominant[0 * 40 + 39]).toBe(1);
    expect(two.dominant[20 * 40 + 20]).toBe(0);
  });

  it("samples a tilted blob's footprint: still about one, with its peak at the footprint's sigmas", () => {
    const tilted: Blob = { mean: [0, 0], altitude: 5, sigmaMajor: 3, sigmaMinor: 1, sigmaVertical: 1, bearing: 0, pitch: (40 * Math.PI) / 180, roll: 0, weight: 1 };
    const grid = densityGrid([tilted], [-20, -20], [20, 20], 200);

    expect(grid.values.reduce((sum, value) => sum + value, 0) * (40 / 200) ** 2).toBeCloseTo(1, 2);
    // 2.386335 m and 1 m across, from the drone's covariance (see ellipsoid.test.ts).
    expect(grid.peak).toBeCloseTo(1 / (2 * Math.PI * 2.386335 * 1), 2);
  });

  it("round-trips through the ergodic/3 spec", () => {
    const original = {
      ...draft(),
      obstacles: [
        { kind: "circle" as const, center: [5, 5] as [number, number], radius: 1.5, height: 4 },
        { ...RECT, center: [-10, 0] as [number, number], width: 4, length: 2, height: 20 }
      ],
      blobs: [{ mean: [8, -8] as [number, number], altitude: 6, sigmaMajor: 3, sigmaMinor: 1, sigmaVertical: 1, bearing: 0.5, pitch: 0.2, roll: -0.1, weight: 2 }]
    };
    const spec = toSpec(original);
    expect(spec.schema).toBe(SCHEMA);
    expect(Object.keys(spec).sort()).toEqual(
      ["area", "command_mode", "density", "duration_s", "max_altitude_m", "mission_id", "obstacles", "schema", "vehicle"].sort()
    );
    expect(spec.density[0].mean).toHaveLength(3);
    const back = fromSpec(JSON.parse(JSON.stringify(spec)));
    const shift = (point: [number, number]) => [point[0] - outline(original.area)[0][0], point[1] - outline(original.area)[0][1]];
    closeTo(outline(back.area!)[2], shift(outline(original.area)[2]) as number[], 2);
    closeTo(back.blobs[0].mean, shift(original.blobs[0].mean) as number[], 2);
    expect(back.blobs[0].bearing).toBeCloseTo(0.5, 3);
    expect(back.blobs[0].pitch).toBeCloseTo(0.2, 3);
    expect(back.blobs[0].roll).toBeCloseTo(-0.1, 3);
    expect(spec.density[0].pitch_deg).toBeCloseTo(11.46, 1);
    expect(back.blobs[0].weight).toBe(1);
    expect(back.obstacles.map((obstacle) => obstacle.kind)).toEqual(["circle", "polygon"]);
    expect(back.settings).toEqual(original.settings);
    expect(() => fromSpec({ schema: "ergodic/1" })).toThrow(/ergodic\/3/);
    const legacy = {
      ...spec,
      schema: "ergodic/2",
      density: spec.density.map((item) => ({
        mean: item.mean,
        sigma_major_m: item.sigma_major_m,
        sigma_minor_m: item.sigma_minor_m,
        sigma_vertical_m: item.sigma_vertical_m,
        bearing_deg: item.bearing_deg,
        weight: item.weight
      }))
    };
    expect(fromSpec(legacy).blobs[0].pitch).toBe(0);
  });

  it("warns about what the drone would refuse", () => {
    const empty = newDraft([0, 0]);
    expect(draftWarnings(empty)[0].message).toMatch(/environment/);
    const blocked = { ...draft(), blobs: [{ mean: [19.5, 0] as [number, number], altitude: 20, sigmaMajor: 1, sigmaMinor: 1, sigmaVertical: 1, bearing: 0, pitch: 0, roll: 0, weight: 1 }] };
    const messages = draftWarnings(blocked, [100, 100]).map((warning) => warning.message);
    expect(messages.some((message) => /margin/.test(message))).toBe(true);
    expect(messages.some((message) => /ceiling/.test(message))).toBe(true);
    expect(messages.some((message) => /drone is outside/.test(message))).toBe(true);
    const threeD = { ...blocked, settings: { ...blocked.settings, commandMode: "velocity_3d" as const }, obstacles: [{ ...RECT, height: 11 }] };
    expect(draftWarnings(threeD).some((warning) => /full height/.test(warning.message))).toBe(true);
    // 240 m x 290 m: 1600 x 1934 cells at 0.15 m; 480 x 580 x 26 voxels at 0.5 m under a 12 m ceiling.
    const huge = { ...draft(), area: { ...RECT, width: 240, length: 290 } };
    expect(draftWarnings(huge).some((warning) => /3\.1 M grid cells/.test(warning.message))).toBe(true);
    expect(draftWarnings({ ...huge, settings: { ...huge.settings, commandMode: "velocity_3d" as const } }).some((warning) => /7\.2 M grid voxels/.test(warning.message))).toBe(true);
  });
});

// The field-test scene the drone's framework compiles in its own tests and flies in HIL. The
// blobs sit 3 m apart in altitude (3.5, 6.5, 9.5 m) so the flight visibly climbs between them;
// the lowest keeps clear of the 3D ground margin (1.76 m at 1.5 m/s), the highest of the 12 m ceiling
// (skymule-ai/ergodic_mppi: tests/fixtures/paddock_3d_spec.json). A changed key,
// unit or angle convention here must change that copy too.
describe("the ergodic/3 field scene the drone reads", () => {
  it("writes the spec the framework's fixture holds", async () => {
    const draft = newDraft([44.63, 10.95]);
    draft.area = { kind: "rect", center: [0, 0], width: 24, length: 48, rotation: 0 };
    // [north, east, radius, height]: three full-height, three 4-5 m ones the drone clears by
    // climbing past top + margin (about 6-7 m) under the 12 m ceiling.
    const pillars: [number, number, number, number][] = [
      [-8, 2.5, 1.2, 4.5], [8, 2.5, 1.3, 12], [0, -6.5, 1.1, 4],
      [-16, 5, 1.4, 12], [16, 5, 1.2, 5], [4.5, -2, 1.15, 12]
    ];
    draft.obstacles = pillars.map(([north, east, radius, height]) => ({ kind: "circle", center: [north, east], radius, height }));
    const blob = (mean: [number, number], altitude: number, major: number, minor: number, bearingDeg: number, pitchDeg: number, rollDeg: number): Blob => ({
      mean, altitude, sigmaMajor: major, sigmaMinor: minor, sigmaVertical: 0.71,
      bearing: (bearingDeg * Math.PI) / 180, pitch: (pitchDeg * Math.PI) / 180, roll: (rollDeg * Math.PI) / 180, weight: 1 / 3
    });
    draft.blobs = [blob([0, 6], 6.5, 3.46, 1.41, 0, 0, 0), blob([-12, -4], 3.5, 2.95, 1.52, 19.33, 10, 0), blob([12, -4], 9.5, 2.95, 1.52, -19.33, 0, -10)];
    draft.settings = {
      ...draft.settings,
      missionId: "field-3d",
      commandMode: "trajectory_3d",
      durationS: 120,
      maxAltitudeM: 12,
      vehicle: { ...draft.settings.vehicle, max_speed_mps: 1.5, max_vertical_speed_mps: 0.5 }
    };
    await expect(`${JSON.stringify(toSpec(draft), null, 2)}\n`).toMatchFileSnapshot("./fixtures/paddock_3d_spec.json");
  });
});

describe("picking items on the map", () => {
  const blob = (mean: [number, number]) => ({ mean, altitude: 3, sigmaMajor: 4, sigmaMinor: 1, sigmaVertical: 1, bearing: 0, pitch: 0, roll: 0, weight: 0.5 });
  const base = newDraft([0, 0]);

  it("finds the obstacle under the point, drawn ones first", () => {
    const draft = {
      ...base,
      obstacles: [
        { kind: "circle" as const, center: [0, 0] as [number, number], radius: 2, height: 3 },
        { kind: "rect" as const, center: [0, 0] as [number, number], width: 10, length: 10, rotation: 0, height: 3, fromMap: true }
      ]
    };

    expect(pickItem(draft, "obstacle", [1, 0])).toEqual({ layer: "obstacle", index: 0 });
    expect(pickItem(draft, "obstacle", [4, 0])).toEqual({ layer: "obstacle", index: 1 });
    expect(pickItem(draft, "obstacle", [50, 0])).toBeNull();
  });

  it("finds a tilted blob by the footprint it draws, and offers it only the centre handle", () => {
    const tilted = { ...blob([0, 0]), sigmaVertical: 1, pitch: Math.PI / 2 };
    const draft = { ...base, blobs: [tilted] };

    // Fully pitched, the long axis stands upright: what spreads north is sigma vertical, 2 sigma = 2 m.
    expect(pickItem(draft, "blob", [1.5, 0])).toEqual({ layer: "blob", index: 0 });
    expect(pickItem(draft, "blob", [7.5, 0])).toBeNull();

    expect(blobHandles(tilted).map((handle) => handle.kind)).toEqual(["center"]);
    expect(blobHandles({ ...tilted, pitch: 0, roll: 0.1 }).map((handle) => handle.kind)).toEqual(["center"]);
    expect(blobHandles({ ...tilted, pitch: 0 }).map((handle) => handle.kind)).toEqual(["center", "major", "minor"]);
  });

  it("finds a blob within its 2-sigma ellipse, respecting the bearing", () => {
    const draft = { ...base, blobs: [blob([0, 0])] };

    // North is the long axis: 2 sigma is 8 m along it and 2 m across.
    expect(pickItem(draft, "blob", [7.5, 0])).toEqual({ layer: "blob", index: 0 });
    expect(pickItem(draft, "blob", [0, 3])).toBeNull();

    const turned = { ...base, blobs: [{ ...blob([0, 0]), bearing: Math.PI / 2 }] };
    expect(pickItem(turned, "blob", [0, 7.5])).toEqual({ layer: "blob", index: 0 });
    expect(pickItem(turned, "blob", [7.5, 0])).toBeNull();
  });

  it("prefers the blob the point sits deepest in", () => {
    const draft = { ...base, blobs: [blob([0, 0]), blob([2, 0])] };

    expect(pickItem(draft, "blob", [1.9, 0])).toEqual({ layer: "blob", index: 1 });
    expect(pickItem(draft, "blob", [0.1, 0])).toEqual({ layer: "blob", index: 0 });
  });

  it("picks nothing in a step without items", () => {
    expect(pickItem({ ...base, blobs: [blob([0, 0])] }, null, [0, 0])).toBeNull();
  });
});

describe("the spec keeps what the inspector sets", () => {
  it("round-trips typed angles and a corrected building height", () => {
    const draft = {
      ...newDraft([44.6, 10.9]),
      area: { kind: "rect" as const, center: [0, 0] as [number, number], width: 40, length: 40, rotation: 0 },
      obstacles: [{ kind: "polygon" as const, points: [[0, 0], [4, 0], [4, 4]] as [number, number][], height: 25.5, fromMap: true, heightOverride: true }],
      blobs: [{ mean: [5, 5] as [number, number], altitude: 6, sigmaMajor: 9, sigmaMinor: 2.5, sigmaVertical: 1.5, bearing: fromDegrees(100), pitch: fromDegrees(40), roll: fromDegrees(-30), weight: 1 }]
    };

    const spec = toSpec(draft);
    expect(spec.obstacles[0]).toEqual(expect.objectContaining({ height_m: 25.5 }));
    expect(spec.obstacles[0]).not.toHaveProperty("heightOverride");
    expect(spec.density[0]).toMatchObject({ bearing_deg: 100, pitch_deg: 40, roll_deg: 330 });

    const [blob] = fromSpec(JSON.parse(JSON.stringify(spec))).blobs;
    expect(toDegrees(blob.bearing)).toBeCloseTo(100);
    expect(toDegrees(blob.pitch)).toBeCloseTo(40);
    expect(toDegrees(blob.roll)).toBeCloseTo(-30);
  });
});
