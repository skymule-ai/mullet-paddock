import type { ActionAvailability, DroneStatus } from "./droneTypes";
import { getStateSeverity, isKnownDroneState } from "./stateMachine";

export type StateTone = "stable" | "active" | "waiting" | "error" | "inactive";

const WAITING_TONE_STATES = new Set([
  "ENABLE_OFFBOARD_REQUESTED",
  "WARMUP_OFFBOARD_HOLD_SETPOINTS",
  "REQUEST_OFFBOARD_ONLY",
  "DISABLE_OFFBOARD_REQUESTED",
  "REQUEST_OFFBOARD",
  "REQUEST_ARM",
  "WARMUP_SETPOINTS",
  "TAKEOFF_REQUESTED"
]);

export function getStateTone(state: string): StateTone {
  if (!isKnownDroneState(state)) return "inactive";
  if (WAITING_TONE_STATES.has(state)) return "waiting";
  const severity = getStateSeverity(state);
  if (severity === "success") return "stable";
  if (severity === "active") return "active";
  if (severity === "warning" || severity === "danger" || severity === "terminal") return "error";
  if (state === "INIT" || state === "DISARMED") return "inactive";
  return "inactive";
}

export function formatHeartbeatAge(ageMs: number | null): string {
  if (ageMs === null || Number.isNaN(ageMs)) return "n/a";
  if (ageMs < 1000) return `${ageMs} ms`;
  return `${(ageMs / 1000).toFixed(1)} s`;
}

export function getActionAvailability(status: DroneStatus | null): ActionAvailability {
  if (!status) {
    return {
      canTakeoff: false,
      canEnableOffboard: false,
      canDisableOffboard: false,
      canLand: false,
      canEmergencyLand: false,
      canCancel: false,
      takeoffReason: "No drone selected",
      enableOffboardReason: "No drone selected",
      disableOffboardReason: "No drone selected",
      landReason: "No drone selected",
      emergencyLandReason: "No drone selected",
      cancelReason: "No active action"
    };
  }

  const landingActive = status.active_action === "land";
  const takeoffActive = status.active_action === "takeoff";
  const activeAction = status.active_action !== null;
  const connected = status.connected;
  const disarmedOffboardContext =
    status.state === "ENABLE_OFFBOARD_REQUESTED" ||
    status.state === "WARMUP_OFFBOARD_HOLD_SETPOINTS" ||
    status.state === "REQUEST_OFFBOARD_ONLY" ||
    status.state === "OFFBOARD_HOLD" ||
    status.state === "DISABLE_OFFBOARD_REQUESTED";
  const inFlightContext =
    !disarmedOffboardContext &&
    (status.state === "HOVER" ||
      status.state === "TAKEOFF" ||
      status.armed ||
      status.offboard ||
      status.command_stream_active);
  const emergencyContext =
    takeoffActive ||
    status.state === "TAKEOFF_REQUESTED" ||
    status.state === "WARMUP_SETPOINTS" ||
    status.state === "REQUEST_OFFBOARD" ||
    status.state === "REQUEST_ARM" ||
    inFlightContext;
  const canEnableOffboard =
    connected && !activeAction && status.state === "READY" && !status.armed && !status.offboard && status.local_position_valid;
  const canDisableOffboard =
    connected && !activeAction && status.state === "OFFBOARD_HOLD" && !status.armed && status.offboard;

  return {
    canTakeoff: status.can_takeoff ?? (connected && !activeAction && (status.state === "READY" || status.state === "OFFBOARD_HOLD")),
    canEnableOffboard: status.can_enable_offboard ?? canEnableOffboard,
    canDisableOffboard: status.can_disable_offboard ?? canDisableOffboard,
    canLand: status.can_land ?? (connected && !activeAction && inFlightContext),
    canEmergencyLand: status.can_emergency_land ?? (connected && !landingActive && status.active_action !== "disable_offboard" && emergencyContext),
    canCancel: status.can_cancel_action,
    takeoffReason: connected
      ? activeAction
        ? "Another action is already active"
        : status.state === "READY" || status.state === "OFFBOARD_HOLD"
          ? undefined
          : "Takeoff is only available from READY or OFFBOARD_HOLD"
      : "Connect before takeoff",
    enableOffboardReason: connected
      ? activeAction
        ? "Another action is already active"
        : status.state !== "READY"
          ? "Enable Offboard is only available from READY"
          : status.armed
            ? "Enable Offboard requires a disarmed drone"
            : status.offboard
              ? "Drone is already in offboard mode"
              : status.local_position_valid
                ? undefined
                : "Enable Offboard requires valid local position"
      : "Connect before enabling offboard",
    disableOffboardReason: connected
      ? activeAction
        ? "Another action is already active"
        : status.state !== "OFFBOARD_HOLD"
          ? "Disable Offboard is only available from OFFBOARD_HOLD"
          : status.armed
            ? "Disable Offboard requires a disarmed drone"
            : status.offboard
              ? undefined
              : "Drone is not in offboard mode"
      : "Connect before disabling offboard",
    landReason: connected
      ? activeAction
        ? "Land is blocked while another action is active"
        : inFlightContext
          ? undefined
          : "Land is available from active flight or hover"
      : "Connect before landing",
    emergencyLandReason: connected
      ? landingActive
        ? "Emergency Land is blocked while landing is already active"
        : status.active_action === "disable_offboard"
          ? "Emergency Land is blocked while disable offboard is active"
          : emergencyContext
          ? undefined
          : "Emergency Land is available in active takeoff or flight states"
      : "Connect before emergency landing",
    cancelReason: status.can_cancel_action ? undefined : "No active cancellable action"
  };
}

export function buildWebSocketUrl(gatewayUrl: string, path = "/ws/drones"): string {
  const url = new URL(gatewayUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = path;
  url.search = "";
  return url.toString();
}

export function compactTimestamp(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
