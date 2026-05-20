import { describe, expect, it } from "vitest";

import type { DroneStatus } from "../features/drones/droneTypes";
import { buildWebSocketUrl, formatHeartbeatAge, getActionAvailability, getStateTone } from "../features/drones/droneUtils";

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

describe("drone utilities", () => {
  it("maps state tones", () => {
    expect(getStateTone("READY")).toBe("stable");
    expect(getStateTone("TAKEOFF")).toBe("active");
    expect(getStateTone("REQUEST_ARM")).toBe("waiting");
    expect(getStateTone("FAILSAFE_HOLD")).toBe("error");
    expect(getStateTone("UNKNOWN")).toBe("inactive");
  });

  it("formats heartbeat age", () => {
    expect(formatHeartbeatAge(null)).toBe("n/a");
    expect(formatHeartbeatAge(250)).toBe("250 ms");
    expect(formatHeartbeatAge(1250)).toBe("1.3 s");
  });

  it("derives action availability", () => {
    expect(getActionAvailability(baseStatus)).toMatchObject({
      canTakeoff: true,
      canLand: true,
      canEmergencyLand: true,
      canCancel: false
    });

    expect(getActionAvailability({ ...baseStatus, active_action: "takeoff", can_cancel_action: true })).toMatchObject({
      canTakeoff: false,
      canLand: false,
      canCancel: true
    });
  });

  it("builds websocket URLs", () => {
    expect(buildWebSocketUrl("http://localhost:8000")).toBe("ws://localhost:8000/ws/drones");
    expect(buildWebSocketUrl("https://gateway.example", "/ws/drones/uav_0")).toBe("wss://gateway.example/ws/drones/uav_0");
  });
});

