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

/** Why a drone's position needs a look, or null when it is good: `bad` when it is not valid at all. */
export function positionProblem(drone: DroneStatus): { tone: "warn" | "bad"; text: string } | null {
  if (!drone.local_position_valid) return { tone: "bad", text: "Local position not valid" };
  const localization = localizationMode(drone.localization);
  if (localization?.warn) return { tone: "warn", text: localization.label };
  return drone.global_position_valid ? null : { tone: "warn", text: "No global position" };
}

/** A compass heading in whole degrees, 0 to 359, from a yaw in radians. */
export function headingDegrees(yaw: number | null): number | null {
  return yaw === null ? null : (Math.round((yaw * 180) / Math.PI) + 360) % 360;
}

/** One coordinate to about a metre, for example `47.39787° N`. */
export function formatDegrees(degrees: number | null, positive: string, negative: string): string {
  return degrees === null ? "n/a" : `${Math.abs(degrees).toFixed(5)}° ${degrees < 0 ? negative : positive}`;
}

// Whether a mission framework on the drone has a prepared, preflight-checked mission to fly
// (READY) or resume (PAUSED). The gateway refuses start_mission otherwise.
export function hasStartableMission(status: DroneStatus | null): boolean {
  return (status?.missions ?? []).some((mission) => mission.state === "READY" || mission.state === "PAUSED");
}

// The heartbeat's can_* flags are authoritative (mullet_core computes them from the same
// predicates that accept or reject the command); the UI only adds, for start_mission, the
// gateway's mission interlock.
export function getActionAvailability(status: DroneStatus | null): ActionAvailability {
  return {
    canTakeoff: Boolean(status?.can_takeoff),
    canLand: Boolean(status?.can_land),
    canReturnHome: Boolean(status?.can_return_home),
    canStartMission: Boolean(status?.can_start_mission) && hasStartableMission(status),
    canHold: Boolean(status?.can_hold),
    canRecord: Boolean(status?.recorder),
    recording: Boolean(status?.recorder?.recording),
    blockedReason: status ? undefined : "No drone selected"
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
  return formatUtcTime(date);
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
