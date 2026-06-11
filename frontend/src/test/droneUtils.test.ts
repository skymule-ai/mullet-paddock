import { describe, expect, it } from "vitest";

import type { DroneStatus } from "../features/drones/droneTypes";
import { buildWebSocketUrl, formatHeartbeatAge, getActionAvailability, getStateTone } from "../features/drones/droneUtils";
import {
  DRONE_STATE_EDGES,
  DRONE_STATE_NODES,
  DRONE_STATES,
  getAutomaticNextStates,
  getCommandDestinationStates,
  getPossibleNextItems,
  getStateSeverity
} from "../features/drones/stateMachine";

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
    expect(getActionAvailability({ ...baseStatus, can_takeoff: false, can_enable_offboard: false })).toMatchObject({
      canTakeoff: false,
      canEnableOffboard: false
    });

    expect(getActionAvailability({ ...baseStatus, can_takeoff: null, can_enable_offboard: null })).toMatchObject({
      canTakeoff: true,
      canEnableOffboard: true
    });

    expect(getActionAvailability(baseStatus)).toMatchObject({
      canTakeoff: true,
      canEnableOffboard: true,
      canDisableOffboard: false,
      canLand: false,
      canEmergencyLand: false,
      canCancel: false
    });

    expect(getActionAvailability({ ...baseStatus, active_action: "takeoff", can_cancel_action: true })).toMatchObject({
      canTakeoff: false,
      canEnableOffboard: false,
      canDisableOffboard: false,
      canLand: false,
      canEmergencyLand: true,
      canCancel: true
    });

    expect(getActionAvailability({ ...baseStatus, state: "HOVER", armed: true, offboard: true })).toMatchObject({
      canTakeoff: false,
      canEnableOffboard: false,
      canDisableOffboard: false,
      canLand: true,
      canEmergencyLand: true
    });

    expect(getActionAvailability({ ...baseStatus, state: "OFFBOARD_HOLD", offboard: true })).toMatchObject({
      canTakeoff: true,
      canEnableOffboard: false,
      canDisableOffboard: true
    });
  });

  it("builds websocket URLs", () => {
    expect(buildWebSocketUrl("http://localhost:8000")).toBe("ws://localhost:8000/ws/drones");
    expect(buildWebSocketUrl("https://gateway.example", "/ws/drones/uav_0")).toBe("wss://gateway.example/ws/drones/uav_0");
  });

  it("defines complete state metadata", () => {
    expect(DRONE_STATE_NODES.map((node) => node.id).sort()).toEqual([...DRONE_STATES].sort());
    for (const edge of DRONE_STATE_EDGES) {
      expect(DRONE_STATES).toContain(edge.from);
      expect(DRONE_STATES).toContain(edge.to);
    }
    expect(getStateSeverity("READY")).toBe("success");
    expect(getStateSeverity("OFFBOARD_HOLD")).toBe("success");
    expect(getStateSeverity("DISABLE_OFFBOARD_REQUESTED")).toBe("active");
    expect(getStateSeverity("TAKEOFF")).toBe("active");
    expect(getStateSeverity("TAKEOFF_FAILED")).toBe("warning");
    expect(getStateSeverity("FAILSAFE_HOLD")).toBe("danger");
  });

  it("derives next states and possible-next messages", () => {
    expect(getAutomaticNextStates("REQUEST_OFFBOARD_ONLY")).toEqual(["OFFBOARD_HOLD"]);
    expect(getAutomaticNextStates("REQUEST_OFFBOARD")).toEqual(["REQUEST_ARM"]);
    expect(getCommandDestinationStates("READY", getActionAvailability(baseStatus))).toEqual(["TAKEOFF_REQUESTED", "ENABLE_OFFBOARD_REQUESTED"]);
    expect(getCommandDestinationStates("OFFBOARD_HOLD", getActionAvailability({ ...baseStatus, state: "OFFBOARD_HOLD", offboard: true }))).toEqual([
      "TAKEOFF_REQUESTED",
      "DISABLE_OFFBOARD_REQUESTED"
    ]);

    const readyItems = getPossibleNextItems(baseStatus, getActionAvailability(baseStatus));
    expect(readyItems[0]).toMatchObject({ kind: "command", stateIds: ["TAKEOFF_REQUESTED"] });
    expect(readyItems[1]).toMatchObject({ kind: "command", stateIds: ["ENABLE_OFFBOARD_REQUESTED"] });

    const offboardHold = { ...baseStatus, state: "OFFBOARD_HOLD", offboard: true };
    const offboardHoldItems = getPossibleNextItems(offboardHold, getActionAvailability(offboardHold));
    expect(offboardHoldItems[0]).toMatchObject({ kind: "command", stateIds: ["TAKEOFF_REQUESTED"] });

    const offboard = { ...baseStatus, state: "REQUEST_OFFBOARD", active_action: "takeoff" as const };
    const offboardItems = getPossibleNextItems(offboard, getActionAvailability(offboard));
    expect(offboardItems.map((item) => item.kind)).toEqual(["automatic", "failure"]);
  });
});
