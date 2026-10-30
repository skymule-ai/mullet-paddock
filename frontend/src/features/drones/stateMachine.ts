import type { ActionAvailability, ActiveAction, DroneCommand, DroneStatus } from "./droneTypes";
import { hasStartableMission } from "./droneUtils";

// Mirrors the DroneState enum in mullet-core (include/mullet_core/flight/types.hpp). The labels
// are produced by stateName() in mullet-core/src/flight/labels.cpp and arrive on
// DroneHeartbeat.state_label. Keep this list in sync with that switch: a label missing here
// renders as "Unknown state" in the operator view.
export const DRONE_STATES = ["IDLE", "TRANSITION", "HOLD", "MISSION"] as const;

export type DroneState = (typeof DRONE_STATES)[number];
export type DroneStateSeverity = "neutral" | "active" | "success";

export interface DroneStateNode {
  id: DroneState;
  label: string;
  description: string;
  severity: DroneStateSeverity;
}

export interface PossibleNextItem {
  kind: "command" | "automatic" | "blocked" | "warning";
  label: string;
  detail: string;
  /** Planning a mission is what would unblock this. */
  needsPlan?: boolean;
}

export const DRONE_STATE_NODES: DroneStateNode[] = [
  { id: "IDLE", label: "Idle", description: "On the ground, or not under supervisor control.", severity: "neutral" },
  { id: "TRANSITION", label: "Transition", description: "Taking off, landing, or returning home.", severity: "active" },
  { id: "HOLD", label: "Hold", description: "Airborne, holding position.", severity: "success" },
  { id: "MISSION", label: "Mission", description: "Following the mission's command stream.", severity: "active" }
];

export const ACTIVE_ACTION_LABELS: Record<NonNullable<ActiveAction>, string> = {
  takeoff: "Taking off",
  land: "Landing",
  return_home: "Returning home"
};

const NODE_BY_ID = new Map(DRONE_STATE_NODES.map((node) => [node.id, node]));
const STATE_SET = new Set<string>(DRONE_STATES);

export function isKnownDroneState(state: string | null | undefined): state is DroneState {
  return Boolean(state && STATE_SET.has(state));
}

export function getStateNode(state: string | null | undefined): DroneStateNode | null {
  return isKnownDroneState(state) ? NODE_BY_ID.get(state) ?? null : null;
}

function option(available: boolean, label: string, detail: string): PossibleNextItem {
  return available ? { kind: "command", label, detail } : { kind: "blocked", label: `${label} blocked`, detail };
}

/**
 * The command that moves a normal flight forward from this state, to draw the eye to it. Nothing is
 * recommended while the drone is busy, and Land stays a deliberate choice.
 *
 * @param status - The selected drone.
 * @param availability - What it accepts now.
 * @returns The command, or `null` when none stands out.
 */
export function recommendedCommand(status: DroneStatus | null, availability: ActionAvailability): DroneCommand | null {
  const state = status?.state;
  if (!isKnownDroneState(state)) return null;
  switch (state) {
    case "IDLE":
      return availability.canTakeoff ? "takeoff" : null;
    case "HOLD":
      return availability.canStartMission ? "start_mission" : null;
    case "TRANSITION":
    case "MISSION":
      return null;
  }
}

function startMissionOption(status: DroneStatus, availability: ActionAvailability): PossibleNextItem {
  if (availability.canStartMission) return option(true, "Start mission", "Follows the mission's command stream.");
  if (hasStartableMission(status)) return option(false, "Start mission", "The drone is not accepting a mission right now.");
  return { ...option(false, "Start mission", "No mission READY: deploy one in Plan."), needsPlan: true };
}

export function getPossibleNextItems(status: DroneStatus | null, availability: ActionAvailability): PossibleNextItem[] {
  if (!status) {
    return [{ kind: "blocked", label: "No drone selected", detail: "Select a discovered drone before sending commands." }];
  }
  if (!isKnownDroneState(status.state)) {
    return [
      {
        kind: "warning",
        label: "Unknown state",
        detail: `Gateway reported ${status.state}. stateMachine.ts is out of sync with mullet_core.`
      }
    ];
  }
  if (!status.connected) {
    return [{ kind: "blocked", label: "Disconnected", detail: "Connect to the drone before sending commands." }];
  }

  const land = option(availability.canLand, "Land", "Lands wherever the drone is, then disarms.");
  switch (status.state) {
    case "IDLE":
      return [
        option(availability.canTakeoff, "Takeoff", availability.canTakeoff ? "Climbs to 2 m, then holds." : "Needs PX4 telemetry and a disarmed vehicle."),
        ...(availability.canLand ? [land] : [])
      ];
    case "TRANSITION": {
      const action = status.active_action ? ACTIVE_ACTION_LABELS[status.active_action] : "Transition";
      const ends = status.active_action === "land" ? "Ends in IDLE once PX4 disarms." : "Ends in HOLD.";
      return [
        { kind: "automatic", label: action, detail: ends },
        ...(availability.canHold ? [option(true, "Hold", "Stops the return and holds in place.")] : []),
        ...(availability.canLand ? [land] : [])
      ];
    }
    case "HOLD":
      return [
        startMissionOption(status, availability),
        option(availability.canReturnHome, "Return home", "Flies back above the takeoff point, then holds."),
        land
      ];
    case "MISSION":
      return [
        ...(status.command_stream_active
          ? []
          : [{ kind: "warning" as const, label: "Command stream stale", detail: "Holding the last position until the mission streams again." }]),
        option(availability.canHold, "Hold", "Stops the mission and holds in place."),
        option(availability.canReturnHome, "Return home", "Flies back above the takeoff point, then holds."),
        land
      ];
  }
}
