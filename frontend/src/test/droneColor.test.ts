import { describe, expect, it } from "vitest";

import { droneColor } from "../features/drones/droneColor";
import { SKYMULE } from "../features/missions/mapTheme";

describe("droneColor", () => {
  it("follows the number that ends the id, wrapping around the palette", () => {
    expect(droneColor("uav_1")).toBe(SKYMULE[0]);
    expect(droneColor("uav_2")).toBe(SKYMULE[1]);
    expect(droneColor("uav_0")).toBe(SKYMULE[SKYMULE.length - 1]);
    expect(droneColor("uav_8")).toBe(SKYMULE[0]);
  });

  it("takes the first colour for an id without a number", () => {
    expect(droneColor("scout")).toBe(SKYMULE[0]);
  });
});
