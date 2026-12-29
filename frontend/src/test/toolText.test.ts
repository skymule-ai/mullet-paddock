import { describe, expect, it } from "vitest";

import { toolTitle } from "../features/chat/toolText";

describe("toolTitle", () => {
  it.each([
    ["list_drones", "{}", "Check the drones"],
    ["list_objects", "{}", "List the objects"],
    ["look", '{"drone": "uav_1"}', "Look · uav_1"],
    ["takeoff", '{"drones": ["uav_1", "uav_2"]}', "Take off · uav_1, uav_2"],
    ["goto", '{"drone": "uav_1", "target": "pickup-1"}', "Fly to pickup-1 · uav_1"],
    ["goto", '{"drone": "uav_1", "target": [3, 4.5]}', "Fly to east 3, north 4.5 · uav_1"],
    ["turn", '{"drone": "uav_1", "heading_deg": 90}', "Turn to 90° · uav_1"],
    ["land", '{"drones": ["uav_1"]}', "Land · uav_1"],
    ["return_and_land", '{"drones": ["uav_2"]}', "Return and land · uav_2"],
    ["hold", '{"drones": ["uav_3"]}', "Hold · uav_3"]
  ])("says %s %s in words", (name, args, title) => {
    expect(toolTitle(name, args)).toBe(title);
  });

  it.each([
    ["look", '{"drone": "uav_'],
    ["look", ""],
    ["look", "null"],
    ["look", "[1]"],
    ["takeoff", '{"drones": "uav_1"}'],
    ["takeoff", '{"drones": []}'],
    ["land", '{"drones": [1]}'],
    ["goto", '{"drone": "uav_1", "target": [3]}'],
    ["turn", '{"drone": "uav_1", "heading_deg": "east"}'],
    ["dance", '{"drone": "uav_1"}'],
    ["toString", "{}"]
  ])("falls back to the name for %s %s", (name, args) => {
    expect(toolTitle(name, args)).toBe(name);
  });
});
