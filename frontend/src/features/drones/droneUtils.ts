import type { ActionAvailability, DroneStatus } from "./droneTypes";

const STABLE_STATES = new Set(["READY", "HOVER", "DISARMED"]);
const ACTIVE_STATES = new Set(["TAKEOFF", "LANDING"]);
const WAITING_STATES = new Set(["REQUEST_OFFBOARD", "REQUEST_ARM", "WARMUP_SETPOINTS", "TAKEOFF_REQUESTED"]);
const ERROR_STATES = new Set(["FAILSAFE_HOLD", "TAKEOFF_FAILED", "LAND_FAILED"]);

export type StateTone = "stable" | "active" | "waiting" | "error" | "inactive";

export function getStateTone(state: string): StateTone {
  if (STABLE_STATES.has(state)) return "stable";
  if (ACTIVE_STATES.has(state)) return "active";
  if (WAITING_STATES.has(state)) return "waiting";
  if (ERROR_STATES.has(state)) return "error";
  return "inactive";
}

export function formatHeartbeatAge(ageMs: number | null): string {
  if (ageMs === null || Number.isNaN(ageMs)) return "n/a";
  if (ageMs < 1000) return `${ageMs} ms`;
  return `${(ageMs / 1000).toFixed(1)} s`;
}

export function getActionAvailability(status: DroneStatus | null): ActionAvailability {
  if (!status) {
    return { canTakeoff: false, canLand: false, canEmergencyLand: false, canCancel: false };
  }

  const landingActive = status.active_action === "land";
  const takeoffActive = status.active_action === "takeoff";
  return {
    canTakeoff: status.connected && !takeoffActive && !landingActive,
    canLand: status.connected && !landingActive && !takeoffActive,
    canEmergencyLand: true,
    canCancel: status.can_cancel_action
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

