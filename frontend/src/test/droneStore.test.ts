import { afterEach, describe, expect, it } from "vitest";

import { useDroneStore } from "../features/drones/droneStore";
import type { DroneStatus } from "../features/drones/droneTypes";

const baseStatus: DroneStatus = {
  id: "uav_0",
  namespace: "/uav_0",
  connected: true,
  state: "READY",
  previous_state: null,
  armed: false,
  offboard: false,
  local_position_valid: true,
  command_stream_active: false,
  active_action: null,
  active_goal_id: null,
  action_phase: null,
  action_feedback: null,
  action_started_at: null,
  can_cancel_action: false,
  takeoff_goal_active: false,
  land_goal_active: false,
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  px4_nav_state: "MANUAL",
  px4_arming_state: "STANDBY",
  last_event: null,
  last_error: null,
  last_heartbeat_age_ms: 25
};

describe("drone store discovery", () => {
  afterEach(() => {
    useDroneStore.setState({
      drones: {},
      events: [],
      gateway: null,
      selectedDroneId: null,
      websocketConnected: false,
      lastUpdateAt: null,
      lastActionResponse: null,
      recentMessages: []
    });
  });

  it("replaces initial discovery and clears missing selections", () => {
    useDroneStore.getState().setInitialDrones([baseStatus]);
    expect(useDroneStore.getState().selectedDroneId).toBe("uav_0");

    useDroneStore.getState().setInitialDrones([]);

    expect(useDroneStore.getState().drones).toEqual({});
    expect(useDroneStore.getState().selectedDroneId).toBeNull();
  });

  it("removes stale discoveries from websocket messages", () => {
    useDroneStore.getState().ingestMessage({ type: "drone_status", data: baseStatus });
    expect(useDroneStore.getState().selectedDroneId).toBe("uav_0");

    useDroneStore.getState().ingestMessage({
      type: "drone_removed",
      data: { drone_id: "uav_0", reason: "Heartbeat stale" }
    });

    expect(useDroneStore.getState().drones).toEqual({});
    expect(useDroneStore.getState().selectedDroneId).toBeNull();
  });
});
