import type { ActionAvailability, DroneStatus } from "./droneTypes";

export const DRONE_STATES = [
  "INIT",
  "READY",
  "ENABLE_OFFBOARD_REQUESTED",
  "WARMUP_OFFBOARD_HOLD_SETPOINTS",
  "REQUEST_OFFBOARD_ONLY",
  "OFFBOARD_HOLD",
  "DISABLE_OFFBOARD_REQUESTED",
  "TAKEOFF_REQUESTED",
  "WARMUP_SETPOINTS",
  "REQUEST_OFFBOARD",
  "REQUEST_ARM",
  "TAKEOFF",
  "HOVER",
  "LANDING",
  "DISARMED",
  "TAKEOFF_FAILED",
  "LAND_FAILED",
  "FAILSAFE_HOLD"
] as const;

export type DroneState = (typeof DRONE_STATES)[number];
export type DroneStateSeverity = "neutral" | "active" | "success" | "warning" | "danger" | "terminal";
export type DroneStateGroup = "startup" | "takeoff" | "flight" | "landing" | "failure" | "safety";
export type DroneStateEdgeKind = "automatic" | "command" | "failure" | "safety" | "recovery";

export interface DroneStateNode {
  id: DroneState;
  label: string;
  description: string;
  severity: DroneStateSeverity;
  group: DroneStateGroup;
}

export interface DroneStateEdge {
  from: DroneState;
  to: DroneState;
  kind: DroneStateEdgeKind;
  label?: string;
}

export interface PossibleNextItem {
  kind: "automatic" | "command" | "blocked" | "failure" | "safety" | "recovery";
  label: string;
  detail: string;
  stateIds?: DroneState[];
}

export const DRONE_STATE_NODES: DroneStateNode[] = [
  { id: "INIT", label: "Init", description: "Gateway is initializing drone state.", severity: "neutral", group: "startup" },
  { id: "READY", label: "Ready", description: "Drone is ready for operator command.", severity: "success", group: "startup" },
  {
    id: "ENABLE_OFFBOARD_REQUESTED",
    label: "Enable offboard requested",
    description: "Enable Offboard command is accepted and queued.",
    severity: "active",
    group: "startup"
  },
  {
    id: "WARMUP_OFFBOARD_HOLD_SETPOINTS",
    label: "Warmup offboard hold",
    description: "Gateway is streaming hold setpoints before requesting offboard.",
    severity: "active",
    group: "startup"
  },
  {
    id: "REQUEST_OFFBOARD_ONLY",
    label: "Request offboard only",
    description: "Gateway is requesting PX4 offboard mode without arming.",
    severity: "active",
    group: "startup"
  },
  {
    id: "OFFBOARD_HOLD",
    label: "Offboard hold",
    description: "Drone is disarmed and holding position in offboard mode.",
    severity: "success",
    group: "startup"
  },
  {
    id: "DISABLE_OFFBOARD_REQUESTED",
    label: "Disable offboard requested",
    description: "Gateway is requesting Position mode while maintaining the hold setpoint.",
    severity: "active",
    group: "startup"
  },
  {
    id: "TAKEOFF_REQUESTED",
    label: "Takeoff requested",
    description: "Takeoff command is accepted and queued.",
    severity: "active",
    group: "takeoff"
  },
  {
    id: "WARMUP_SETPOINTS",
    label: "Warmup setpoints",
    description: "Gateway is sending initial setpoints before offboard mode.",
    severity: "active",
    group: "takeoff"
  },
  {
    id: "REQUEST_OFFBOARD",
    label: "Request offboard",
    description: "Gateway is requesting PX4 offboard mode.",
    severity: "active",
    group: "takeoff"
  },
  { id: "REQUEST_ARM", label: "Request arm", description: "Gateway is requesting arm.", severity: "active", group: "takeoff" },
  { id: "TAKEOFF", label: "Takeoff", description: "Drone is climbing to target altitude.", severity: "active", group: "takeoff" },
  { id: "HOVER", label: "Hover", description: "Drone is holding position.", severity: "success", group: "flight" },
  { id: "LANDING", label: "Landing", description: "Drone is descending and waiting for disarm.", severity: "active", group: "landing" },
  { id: "DISARMED", label: "Disarmed", description: "Vehicle has disarmed after landing.", severity: "neutral", group: "landing" },
  {
    id: "TAKEOFF_FAILED",
    label: "Takeoff failed",
    description: "Takeoff did not complete and needs recovery.",
    severity: "warning",
    group: "failure"
  },
  { id: "LAND_FAILED", label: "Land failed", description: "Landing did not complete and needs recovery.", severity: "warning", group: "failure" },
  {
    id: "FAILSAFE_HOLD",
    label: "Failsafe hold",
    description: "Safety hold is active; commands may be restricted.",
    severity: "danger",
    group: "safety"
  }
];

export const DRONE_STATE_EDGES: DroneStateEdge[] = [
  { from: "INIT", to: "READY", kind: "automatic" },
  { from: "READY", to: "TAKEOFF_REQUESTED", kind: "command", label: "Takeoff" },
  { from: "READY", to: "ENABLE_OFFBOARD_REQUESTED", kind: "command", label: "Enable Offboard" },
  { from: "ENABLE_OFFBOARD_REQUESTED", to: "WARMUP_OFFBOARD_HOLD_SETPOINTS", kind: "automatic" },
  { from: "WARMUP_OFFBOARD_HOLD_SETPOINTS", to: "REQUEST_OFFBOARD_ONLY", kind: "automatic" },
  { from: "REQUEST_OFFBOARD_ONLY", to: "OFFBOARD_HOLD", kind: "automatic" },
  { from: "OFFBOARD_HOLD", to: "TAKEOFF_REQUESTED", kind: "command", label: "Takeoff" },
  { from: "OFFBOARD_HOLD", to: "DISABLE_OFFBOARD_REQUESTED", kind: "command", label: "Disable Offboard" },
  { from: "DISABLE_OFFBOARD_REQUESTED", to: "READY", kind: "automatic" },
  { from: "DISABLE_OFFBOARD_REQUESTED", to: "OFFBOARD_HOLD", kind: "recovery" },
  { from: "TAKEOFF_REQUESTED", to: "WARMUP_SETPOINTS", kind: "automatic" },
  { from: "WARMUP_SETPOINTS", to: "REQUEST_OFFBOARD", kind: "automatic" },
  { from: "REQUEST_OFFBOARD", to: "REQUEST_ARM", kind: "automatic" },
  { from: "REQUEST_ARM", to: "TAKEOFF", kind: "automatic" },
  { from: "TAKEOFF", to: "HOVER", kind: "automatic" },
  { from: "HOVER", to: "LANDING", kind: "command", label: "Land" },
  { from: "LANDING", to: "DISARMED", kind: "automatic" },
  { from: "DISARMED", to: "READY", kind: "recovery" },
  { from: "TAKEOFF_REQUESTED", to: "TAKEOFF_FAILED", kind: "failure" },
  { from: "WARMUP_SETPOINTS", to: "TAKEOFF_FAILED", kind: "failure" },
  { from: "REQUEST_OFFBOARD", to: "TAKEOFF_FAILED", kind: "failure" },
  { from: "REQUEST_ARM", to: "TAKEOFF_FAILED", kind: "failure" },
  { from: "TAKEOFF", to: "TAKEOFF_FAILED", kind: "failure" },
  { from: "LANDING", to: "LAND_FAILED", kind: "failure" },
  { from: "TAKEOFF", to: "FAILSAFE_HOLD", kind: "safety" },
  { from: "HOVER", to: "FAILSAFE_HOLD", kind: "safety" },
  { from: "LANDING", to: "FAILSAFE_HOLD", kind: "safety" },
  { from: "TAKEOFF_FAILED", to: "READY", kind: "recovery" },
  { from: "LAND_FAILED", to: "READY", kind: "recovery" },
  { from: "FAILSAFE_HOLD", to: "READY", kind: "recovery" }
];

const NODE_BY_ID = new Map(DRONE_STATE_NODES.map((node) => [node.id, node]));
const STATE_SET = new Set<string>(DRONE_STATES);

export const MAIN_FLOW_STATES: DroneState[] = [
  "INIT",
  "READY",
  "ENABLE_OFFBOARD_REQUESTED",
  "WARMUP_OFFBOARD_HOLD_SETPOINTS",
  "REQUEST_OFFBOARD_ONLY",
  "OFFBOARD_HOLD",
  "DISABLE_OFFBOARD_REQUESTED",
  "TAKEOFF_REQUESTED",
  "WARMUP_SETPOINTS",
  "REQUEST_OFFBOARD",
  "REQUEST_ARM",
  "TAKEOFF",
  "HOVER",
  "LANDING",
  "DISARMED"
];

export const FAILURE_STATES: DroneState[] = ["TAKEOFF_FAILED", "LAND_FAILED", "FAILSAFE_HOLD"];

export function isKnownDroneState(state: string | null | undefined): state is DroneState {
  return Boolean(state && STATE_SET.has(state));
}

export function getStateNode(state: string | null | undefined): DroneStateNode | null {
  return isKnownDroneState(state) ? NODE_BY_ID.get(state) ?? null : null;
}

export function getStateSeverity(state: string | null | undefined): DroneStateSeverity {
  return getStateNode(state)?.severity ?? "warning";
}

export function getAutomaticNextStates(state: string | null | undefined): DroneState[] {
  if (!isKnownDroneState(state)) return [];
  return DRONE_STATE_EDGES.filter((edge) => edge.from === state && (edge.kind === "automatic" || edge.kind === "recovery")).map((edge) => edge.to);
}

export function getCommandDestinationStates(state: string | null | undefined, availability: ActionAvailability): DroneState[] {
  const destinations: DroneState[] = [];
  if (state === "READY" && availability.canTakeoff) destinations.push("TAKEOFF_REQUESTED");
  if (state === "OFFBOARD_HOLD" && availability.canTakeoff) destinations.push("TAKEOFF_REQUESTED");
  if (availability.canEnableOffboard) destinations.push("ENABLE_OFFBOARD_REQUESTED");
  if (availability.canDisableOffboard) destinations.push("DISABLE_OFFBOARD_REQUESTED");
  if ((state === "HOVER" || availability.canLand) && availability.canLand) destinations.push("LANDING");
  if (availability.canEmergencyLand) destinations.push("LANDING");
  return Array.from(new Set(destinations));
}

export function getPossibleNextItems(status: DroneStatus | null, availability: ActionAvailability): PossibleNextItem[] {
  if (!status) {
    return [{ kind: "blocked", label: "No drone selected", detail: "Select a discovered drone before sending commands." }];
  }

  if (!isKnownDroneState(status.state)) {
    return [
      {
        kind: "safety",
        label: "Unknown state",
        detail: `Gateway reported ${status.state}. Risky commands stay limited until this state is recognized.`
      }
    ];
  }

  if (!status.connected) {
    return [
      { kind: "blocked", label: "Disconnected", detail: "Connect to telemetry before takeoff or land commands are available." }
    ];
  }

  switch (status.state) {
    case "INIT":
      return [{ kind: "automatic", label: "Initializing", detail: "Waiting for the gateway to report READY.", stateIds: ["READY"] }];
    case "READY":
      return [
        availability.canTakeoff
          ? { kind: "command", label: "Available command", detail: "Ready for takeoff. Takeoff is available.", stateIds: ["TAKEOFF_REQUESTED"] }
          : { kind: "blocked", label: "Takeoff blocked", detail: availability.takeoffReason ?? "Takeoff is not currently available." },
        availability.canEnableOffboard
          ? {
              kind: "command",
              label: "Available command",
              detail: "Enable Offboard can enter disarmed offboard hold.",
              stateIds: ["ENABLE_OFFBOARD_REQUESTED"]
            }
          : {
              kind: "blocked",
              label: "Enable Offboard blocked",
              detail: availability.enableOffboardReason ?? "Enable Offboard is not currently available."
            }
      ];
    case "ENABLE_OFFBOARD_REQUESTED":
      return [
        {
          kind: "automatic",
          label: "Expected transition",
          detail: "Enable Offboard queued. Next expected state: WARMUP_OFFBOARD_HOLD_SETPOINTS.",
          stateIds: ["WARMUP_OFFBOARD_HOLD_SETPOINTS"]
        }
      ];
    case "WARMUP_OFFBOARD_HOLD_SETPOINTS":
      return [
        {
          kind: "automatic",
          label: "Expected transition",
          detail: "Streaming hold setpoints. Next expected state: REQUEST_OFFBOARD_ONLY.",
          stateIds: ["REQUEST_OFFBOARD_ONLY"]
        }
      ];
    case "REQUEST_OFFBOARD_ONLY":
      return [
        {
          kind: "automatic",
          label: "Expected transition",
          detail: "Waiting for offboard confirmation. Next expected state: OFFBOARD_HOLD.",
          stateIds: ["OFFBOARD_HOLD"]
        }
      ];
    case "OFFBOARD_HOLD":
      return [
        availability.canTakeoff
          ? { kind: "command", label: "Available command", detail: "Takeoff is available from offboard hold.", stateIds: ["TAKEOFF_REQUESTED"] }
          : { kind: "blocked", label: "Takeoff blocked", detail: availability.takeoffReason ?? "Takeoff is not currently available." },
        availability.canDisableOffboard
          ? {
              kind: "command",
              label: "Available command",
              detail: "Disable Offboard can return the drone to READY.",
              stateIds: ["DISABLE_OFFBOARD_REQUESTED"]
            }
          : {
              kind: "blocked",
              label: "Disable Offboard blocked",
              detail: availability.disableOffboardReason ?? "Disable Offboard is not currently available."
            }
      ];
    case "DISABLE_OFFBOARD_REQUESTED":
      return [
        { kind: "automatic", label: "Expected transition", detail: "Waiting for PX4 to leave offboard. Next expected state: READY.", stateIds: ["READY"] },
        { kind: "recovery", label: "Fallback", detail: "If disable times out or is canceled, the gateway can return to OFFBOARD_HOLD.", stateIds: ["OFFBOARD_HOLD"] }
      ];
    case "TAKEOFF_REQUESTED":
      return [
        { kind: "automatic", label: "Expected transition", detail: "Takeoff queued. Next expected state: WARMUP_SETPOINTS.", stateIds: ["WARMUP_SETPOINTS"] },
        { kind: "failure", label: "Failure path", detail: "Takeoff may enter TAKEOFF_FAILED if the request times out.", stateIds: ["TAKEOFF_FAILED"] }
      ];
    case "WARMUP_SETPOINTS":
      return [
        { kind: "automatic", label: "Expected transition", detail: "Sending warmup setpoints. Next expected state: REQUEST_OFFBOARD.", stateIds: ["REQUEST_OFFBOARD"] },
        { kind: "failure", label: "Failure path", detail: "Takeoff may enter TAKEOFF_FAILED if setup does not complete.", stateIds: ["TAKEOFF_FAILED"] }
      ];
    case "REQUEST_OFFBOARD":
      return [
        { kind: "automatic", label: "Expected transition", detail: "Waiting for offboard confirmation. Next expected state: REQUEST_ARM.", stateIds: ["REQUEST_ARM"] },
        { kind: "failure", label: "Failure path", detail: "Takeoff may enter TAKEOFF_FAILED if offboard mode is not confirmed.", stateIds: ["TAKEOFF_FAILED"] }
      ];
    case "REQUEST_ARM":
      return [
        { kind: "automatic", label: "Expected transition", detail: "Arm request in progress. Next expected state: TAKEOFF.", stateIds: ["TAKEOFF"] },
        {
          kind: availability.canEmergencyLand ? "command" : "blocked",
          label: "Interruption path",
          detail: availability.canEmergencyLand
            ? "Emergency Land can interrupt active takeoff if needed."
            : "Landing interruption is not currently available."
        }
      ];
    case "TAKEOFF":
      return [
        { kind: "automatic", label: "Expected transition", detail: "Climbing to target altitude. Next expected state: HOVER.", stateIds: ["HOVER"] },
        { kind: "safety", label: "Safety path", detail: "Emergency Land remains available during active flight.", stateIds: ["LANDING", "FAILSAFE_HOLD"] }
      ];
    case "HOVER":
      return availability.canLand
        ? [{ kind: "command", label: "Available command", detail: "Stable hover. Land is available.", stateIds: ["LANDING"] }]
        : [{ kind: "blocked", label: "Land blocked", detail: availability.landReason ?? "Land is not currently available." }];
    case "LANDING":
      return [{ kind: "automatic", label: "Expected transition", detail: "Landing in progress. Waiting for disarm.", stateIds: ["DISARMED"] }];
    case "DISARMED":
      return [{ kind: "recovery", label: "Recovery transition", detail: "Vehicle is disarmed. Gateway should return to READY.", stateIds: ["READY"] }];
    case "TAKEOFF_FAILED":
      return [{ kind: "recovery", label: "Recovery required", detail: "Takeoff failed. Recovery should return to READY or a safe state.", stateIds: ["READY"] }];
    case "LAND_FAILED":
      return [{ kind: "recovery", label: "Recovery required", detail: "Landing failed. Recovery should return to READY or another safe state.", stateIds: ["READY"] }];
    case "FAILSAFE_HOLD":
      return [
        {
          kind: "safety",
          label: "Safety hold",
          detail: "Safety hold active. Operator commands may be restricted until recovery.",
          stateIds: ["READY"]
        }
      ];
  }
}
