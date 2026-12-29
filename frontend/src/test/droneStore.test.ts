import { afterEach, describe, expect, it } from "vitest";

import { TRAIL_POINTS, useDroneStore } from "../features/drones/droneStore";
import type { DroneStatus } from "../features/drones/droneTypes";
import { baseStatus } from "./fixtures";

function ingest(drone: DroneStatus) {
  useDroneStore.getState().ingestMessage({ type: "drone_status", data: drone });
}

describe("drone store", () => {
  afterEach(() => {
    useDroneStore.setState({
      drones: {},
      trails: {},
      events: [],
      gateway: null,
      selectedDroneId: null,
      websocketConnected: false
    });
  });

  it("replaces initial discovery and clears missing selections", () => {
    useDroneStore.getState().setInitialDrones([baseStatus]);
    expect(useDroneStore.getState().selectedDroneId).toBe("uav_0");

    useDroneStore.getState().setInitialDrones([]);

    expect(useDroneStore.getState().drones).toEqual({});
    expect(useDroneStore.getState().selectedDroneId).toBeNull();
  });

  it("selects the first drone by itself, and none again once the operator has deselected it", () => {
    const { toggleDrone, setInitialDrones } = useDroneStore.getState();
    ingest(baseStatus);
    toggleDrone("uav_0");
    expect(useDroneStore.getState().selectedDroneId).toBeNull();

    ingest(baseStatus);
    ingest({ ...baseStatus, id: "uav_1" });
    setInitialDrones([baseStatus]);
    expect(useDroneStore.getState().selectedDroneId).toBeNull();

    toggleDrone("uav_1");
    expect(useDroneStore.getState().selectedDroneId).toBe("uav_1");
    toggleDrone("uav_0");
    expect(useDroneStore.getState().selectedDroneId).toBe("uav_0");
  });

  it("removes stale discoveries and their trails from websocket messages", () => {
    ingest(baseStatus);
    expect(useDroneStore.getState().selectedDroneId).toBe("uav_0");

    useDroneStore.getState().ingestMessage({
      type: "drone_removed",
      data: { drone_id: "uav_0", reason: "Heartbeat stale" }
    });

    expect(useDroneStore.getState().drones).toEqual({});
    expect(useDroneStore.getState().trails).toEqual({});
    expect(useDroneStore.getState().selectedDroneId).toBeNull();
  });

  it("keeps events oldest first and ignores one replayed on reconnect", () => {
    const event = { id: "e1", drone_id: "uav_0", timestamp: "2026-05-28T10:00:00.000Z", severity: "info" as const, source: "drone", message: "IDLE → HOLD" };
    const ingestEvent = (data: typeof event) => useDroneStore.getState().ingestMessage({ type: "drone_event", data });

    ingestEvent(event);
    ingestEvent({ ...event, id: "e2", message: "armed" });
    ingestEvent(event);

    expect(useDroneStore.getState().events.map((logged) => logged.id)).toEqual(["e1", "e2"]);
  });

  it("records a trail of distinct global positions only", () => {
    ingest(baseStatus);
    ingest(baseStatus);
    ingest({ ...baseStatus, lon: 8.6 });
    ingest({ ...baseStatus, lon: 8.7, global_position_valid: false });

    expect(useDroneStore.getState().trails.uav_0).toEqual([
      [8.546164, 47.397971],
      [8.6, 47.397971]
    ]);
  });

  it("caps each trail at the newest points", () => {
    for (let index = 0; index < TRAIL_POINTS + 10; index += 1) {
      ingest({ ...baseStatus, lon: index });
    }

    const trail = useDroneStore.getState().trails.uav_0;
    expect(trail).toHaveLength(TRAIL_POINTS);
    expect(trail[0]?.[0]).toBe(10);
    expect(trail[TRAIL_POINTS - 1]?.[0]).toBe(TRAIL_POINTS + 9);
  });
});
