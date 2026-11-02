import type { ActionAvailability, DroneStatus, LocalizationStatus } from "./droneTypes";

export function formatHeartbeatAge(ageMs: number | null): string {
  if (ageMs === null || Number.isNaN(ageMs)) return "n/a";
  if (ageMs < 1000) return `${ageMs} ms`;
  return `${(ageMs / 1000).toFixed(1)} s`;
}

// The operator's name for what EKF2 fuses, i.e. which mullet-px4 profile is in effect
// (outdoor: GPS+compass, outdoor-vio: GPS+vision, indoor: vision only). `warn` flags a state
// to look at before flying: dead reckoning, no position source, or heading not aligned.
export function localizationMode(localization: LocalizationStatus | null | undefined): { label: string; warn: boolean } | null {
  if (!localization) return null;
  if (localization.dead_reckoning) return { label: "⚠ dead reckoning", warn: true };
  const vision = localization.ev_pos || localization.ev_vel;
  let label: string;
  if (localization.gnss_pos && vision) label = "Outdoor · GPS+vision";
  else if (localization.gnss_pos) label = localization.mag_hdg ? "Outdoor · GPS+compass" : "Outdoor · GPS";
  else if (vision) label = localization.mag_hdg ? "Vision+compass · no GPS" : "Indoor · vision only";
  else return { label: "No position source", warn: true };
  return localization.yaw_aligned ? { label, warn: false } : { label: `${label} · yaw not aligned`, warn: true };
}

// Whether a mission framework on the drone has a prepared, preflight-checked mission to fly
// (READY) or resume (PAUSED). The gateway refuses start_mission otherwise.
export function hasStartableMission(status: DroneStatus | null): boolean {
  return (status?.missions ?? []).some((mission) => mission.state === "READY" || mission.state === "PAUSED");
}

// The heartbeat's can_* flags are authoritative (mullet_core computes them from the same
// predicates that accept or reject the command); the UI only adds its own connection gate and,
// for start_mission, the gateway's mission interlock.
export function getActionAvailability(status: DroneStatus | null): ActionAvailability {
  const connected = Boolean(status?.connected);
  return {
    canTakeoff: connected && Boolean(status?.can_takeoff),
    canLand: connected && Boolean(status?.can_land),
    canReturnHome: connected && Boolean(status?.can_return_home),
    canStartMission: connected && Boolean(status?.can_start_mission) && hasStartableMission(status),
    canHold: connected && Boolean(status?.can_hold),
    canRecord: connected && Boolean(status?.recorder),
    recording: Boolean(status?.recorder?.recording),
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

function dms(degrees: number, positive: string, negative: string): string {
  const totalSeconds = Math.round(Math.abs(degrees) * 3600);
  const whole = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${whole}°${String(minutes).padStart(2, "0")}'${seconds}"${degrees < 0 ? negative : positive}`;
}

/**
 * A position in degrees, minutes and seconds, as a pilot reads it.
 *
 * @param lat - Latitude in degrees.
 * @param lon - Longitude in degrees.
 * @returns For example `44°38'12"N 10°57'03"E`.
 */
export function formatDms(lat: number, lon: number): string {
  return `${dms(lat, "N", "S")} ${dms(lon, "E", "W")}`;
}

/**
 * A time of day in UTC.
 *
 * @param date - The instant.
 * @returns For example `17:31:26Z`.
 */
export function formatUtcTime(date: Date): string {
  return `${date.toISOString().slice(11, 19)}Z`;
}
