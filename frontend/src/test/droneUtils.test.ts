import { describe, expect, it } from "vitest";

import { buildWebSocketUrl, formatHeartbeatAge, getActionAvailability, hasStartableMission } from "../features/drones/droneUtils";
import { DRONE_STATE_NODES, DRONE_STATES, getPossibleNextItems, getStateNode } from "../features/drones/stateMachine";
import { baseStatus, idleStatus, readyMission } from "./fixtures";

describe("drone utilities", () => {
  it("formats heartbeat age", () => {
    expect(formatHeartbeatAge(null)).toBe("n/a");
    expect(formatHeartbeatAge(250)).toBe("250 ms");
    expect(formatHeartbeatAge(1250)).toBe("1.3 s");
  });

  it("takes action availability from the heartbeat flags", () => {
    expect(getActionAvailability(baseStatus)).toEqual({
      canTakeoff: false,
      canLand: true,
      canReturnHome: true,
      canStartMission: true,
      canHold: false,
      canRecord: false,
      recording: false,
      blockedReason: undefined
    });
    expect(getActionAvailability(idleStatus)).toMatchObject({ canTakeoff: true, canLand: false });
  });

  it("starts a mission only when a framework has one READY or PAUSED", () => {
    const empty = { ...baseStatus, missions: [{ ...readyMission, state: "EMPTY" }] };
    expect(getActionAvailability(empty).canStartMission).toBe(false);
    expect(getActionAvailability({ ...baseStatus, missions: undefined }).canStartMission).toBe(false);
    expect(hasStartableMission({ ...baseStatus, missions: [{ ...readyMission, state: "PAUSED" }] })).toBe(true);
    expect(hasStartableMission({ ...baseStatus, missions: [{ ...readyMission, state: "FAULT" }] })).toBe(false);
  });

  it("gates every command on a selected, connected drone", () => {
    expect(getActionAvailability(null)).toMatchObject({ canLand: false, blockedReason: "No drone selected" });
    expect(getActionAvailability({ ...baseStatus, connected: false })).toMatchObject({
      canLand: false,
      canReturnHome: false,
      blockedReason: "Connect to the drone first"
    });
  });

  it("offers recording whenever a connected drone runs a recorder", () => {
    const recorder = { service_path: "/uav_0/recorder/record", recording: true, run: "r", path: "", samples: 0, missions: [], seconds: 0, detail: "" };
    expect(getActionAvailability(baseStatus)).toMatchObject({ canRecord: false, recording: false });
    expect(getActionAvailability({ ...idleStatus, recorder })).toMatchObject({ canRecord: true, recording: true });
    expect(getActionAvailability({ ...baseStatus, connected: false, recorder })).toMatchObject({ canRecord: false });
    expect(getActionAvailability({ ...baseStatus, recorder: null })).toMatchObject({ canRecord: false });
  });

  it("builds websocket URLs", () => {
    expect(buildWebSocketUrl("http://localhost:8000")).toBe("ws://localhost:8000/ws/drones");
    expect(buildWebSocketUrl("https://gateway.example", "/ws/drones/uav_0")).toBe("wss://gateway.example/ws/drones/uav_0");
  });

  it("lists the operator's options for each state", () => {
    const idle = getPossibleNextItems(idleStatus, getActionAvailability(idleStatus));
    expect(idle.map((item) => [item.kind, item.label])).toEqual([["command", "Takeoff"]]);

    const hold = getPossibleNextItems(baseStatus, getActionAvailability(baseStatus));
    expect(hold.map((item) => item.label)).toEqual(["Start mission", "Return home", "Land"]);

    const landing = { ...baseStatus, state: "TRANSITION", active_action: "land" as const, can_land: false };
    expect(getPossibleNextItems(landing, getActionAvailability(landing))).toEqual([
      { kind: "automatic", label: "Landing", detail: "Ends in IDLE once PX4 disarms." }
    ]);

    const staleMission = { ...baseStatus, state: "MISSION", can_hold: true, can_start_mission: false };
    const mission = getPossibleNextItems(staleMission, getActionAvailability(staleMission));
    expect(mission[0]).toMatchObject({ kind: "warning", label: "Command stream stale" });
    expect(mission.map((item) => item.label)).toContain("Hold");
  });

  it("recognizes every state label mullet_core publishes", () => {
    // Guards the contract with mullet-core's stateName() in src/flight/labels.cpp: every
    // published label must resolve to a node, or the operator view shows "Unknown state".
    expect(DRONE_STATE_NODES.map((node) => node.id)).toEqual([...DRONE_STATES]);
    for (const state of DRONE_STATES) {
      expect(getStateNode(state)).not.toBeNull();
      expect(getPossibleNextItems({ ...baseStatus, state }, getActionAvailability({ ...baseStatus, state }))).not.toHaveLength(0);
    }
    expect(getPossibleNextItems({ ...baseStatus, state: "HOVER" }, getActionAvailability(baseStatus))[0]?.label).toBe("Unknown state");
  });
});
