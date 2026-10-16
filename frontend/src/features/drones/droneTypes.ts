export type Severity = "debug" | "info" | "warning" | "error";
// Which transition mullet_core is running while its state is TRANSITION.
export type ActiveAction = "takeoff" | "land" | "return_home" | null;
// Operator commands; each maps to one gateway route and one mullet_core action or service,
// except the two recording ones, which reach the drone's flight recorder.
export type DroneCommand = "takeoff" | "land" | "return_home" | "start_mission" | "hold" | "start_recording" | "stop_recording";

// A mission framework on one drone, from its MissionStatus. Only READY or PAUSED may start.
export type MissionState = "SELF_TEST" | "EMPTY" | "PREPARING" | "READY" | "RUNNING" | "PAUSED" | "DONE" | "FAULT";

export interface MissionFramework {
  framework: string;
  spec_schema: string;
  load_service_path: string;
  // mullet_interfaces/srv/ListMissions; empty when the framework keeps no library.
  list_service_path?: string;
  mission_id: string;
  state: MissionState | string;
  detail: string;
  progress: number;
  // One "<check>: ok" or "<check>: FAIL <reason>" per preflight check, in run order.
  preflight: string[];
  device: string;
  step_ms_p99: number;
}

// A spec a framework accepted earlier, from the drone's mission library.
export interface StoredMission {
  name: string;
  spec: Record<string, unknown>;
}

// The drone's flight recorder, from its status topic. Recording only observes: it may start in
// any flight state, and writes nothing until a mission streams commands.
export interface RecorderStatus {
  service_path: string;
  recording: boolean;
  // The run in progress, or the last one: its directory name and path on the drone.
  run: string;
  path: string;
  samples: number;
  missions: string[];
  seconds: number;
  // What the last start or stop did, e.g. what was saved or why nothing was.
  detail: string;
}

// Which sources PX4's EKF2 fuses, from mullet_core's /mullet/localization_status (1 Hz).
// Display only: the localization profile is switched on the drone (mullet-px4), never here.
export interface LocalizationStatus {
  gnss_pos: boolean;
  gnss_vel: boolean;
  ev_pos: boolean;
  ev_vel: boolean;
  ev_yaw: boolean;
  mag_hdg: boolean;
  baro_hgt: boolean;
  rng_hgt: boolean;
  yaw_aligned: boolean;
  dead_reckoning: boolean;
}

export interface DroneStatus {
  id: string;
  namespace: string;
  connected: boolean;
  state: string;
  previous_state: string | null;
  armed: boolean;
  offboard: boolean;
  local_position_valid: boolean;
  command_stream_active: boolean;
  active_action: ActiveAction;
  has_vehicle_status?: boolean;
  has_local_position?: boolean;
  has_land_detected?: boolean;
  action_paths?: Record<string, string>;
  can_takeoff: boolean;
  can_land: boolean;
  can_return_home: boolean;
  can_start_mission: boolean;
  can_hold: boolean;
  x: number | null;
  y: number | null;
  z: number | null;
  yaw: number | null;
  global_position_valid: boolean;
  lat: number | null;
  lon: number | null;
  alt: number | null;
  px4_nav_state: string | null;
  px4_arming_state: string | null;
  last_event: string | null;
  last_error: string | null;
  last_heartbeat_age_ms: number | null;
  missions?: MissionFramework[];
  // Absent or null when the drone runs no recorder, or it went quiet.
  recorder?: RecorderStatus | null;
  // Absent or null when the drone publishes no localization status, or it went quiet.
  localization?: LocalizationStatus | null;
}

export interface DroneEvent {
  id: string;
  drone_id: string;
  timestamp: string;
  severity: Severity;
  source: string;
  message: string;
}

export interface DroneRemoved {
  drone_id: string;
  reason: string;
}

export interface TakeoffRequest {
  altitude_m: number;
}

export interface ActionResponse {
  accepted: boolean;
  drone_id: string;
  action: string;
  message: string;
  goal_id: string | null;
}

export interface GatewayHealth {
  ok: boolean;
  version: string;
  timestamp: string;
}

export type GatewayMessage =
  | { type: "drone_status"; data: DroneStatus }
  | { type: "drone_event"; data: DroneEvent }
  | { type: "drone_removed"; data: DroneRemoved }
  | { type: "gateway_status"; data: GatewayHealth }
  | { type: "error"; data: { message: string } };

export interface ActionAvailability {
  canTakeoff: boolean;
  canLand: boolean;
  canReturnHome: boolean;
  canStartMission: boolean;
  canHold: boolean;
  // A recorder is up; `recording` picks which of start or stop the toggle sends.
  canRecord: boolean;
  recording: boolean;
  // Why every command is off (no drone selected, or not connected); undefined otherwise.
  blockedReason?: string;
}
