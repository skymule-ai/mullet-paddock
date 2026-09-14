import type { ActionAvailability, DroneStatus } from "./droneTypes";

export function formatHeartbeatAge(ageMs: number | null): string {
  if (ageMs === null || Number.isNaN(ageMs)) return "n/a";
  if (ageMs < 1000) return `${ageMs} ms`;
  return `${(ageMs / 1000).toFixed(1)} s`;
}

// The heartbeat's can_* flags are authoritative (mullet_core computes them from the same
// predicates that accept or reject the command); the UI only adds its own connection gate.
export function getActionAvailability(status: DroneStatus | null): ActionAvailability {
  const connected = Boolean(status?.connected);
  return {
    canTakeoff: connected && Boolean(status?.can_takeoff),
    canLand: connected && Boolean(status?.can_land),
    canReturnHome: connected && Boolean(status?.can_return_home),
    canStartMission: connected && Boolean(status?.can_start_mission),
    canHold: connected && Boolean(status?.can_hold),
    blockedReason: !status ? "No drone selected" : connected ? undefined : "Connect to the drone first"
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
