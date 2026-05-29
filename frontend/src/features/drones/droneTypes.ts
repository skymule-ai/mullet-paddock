export type Severity = "debug" | "info" | "warning" | "error";
export type GatewayMode = "mock" | "ros2";
export type ActiveAction = "takeoff" | "land" | "enable_offboard" | "disable_offboard" | null;

export interface DroneSummary {
  id: string;
  namespace: string;
  connected: boolean;
  state: string;
  armed: boolean;
  offboard: boolean;
  last_heartbeat_age_ms: number | null;
}

export interface DroneStatus extends DroneSummary {
  previous_state: string | null;
  local_position_valid: boolean;
  command_stream_active: boolean;
  active_action: ActiveAction;
  active_goal_id: string | null;
  action_phase: string | null;
  action_feedback: string | null;
  action_started_at: string | null;
  can_cancel_action: boolean;
  takeoff_goal_active: boolean;
  land_goal_active: boolean;
  x: number | null;
  y: number | null;
  z: number | null;
  yaw: number | null;
  px4_nav_state: string | null;
  px4_arming_state: string | null;
  last_event: string | null;
  last_error: string | null;
}

export interface DroneEvent {
  id: string;
  drone_id: string;
  timestamp: string;
  severity: Severity;
  source: string;
  message: string;
}

export interface TakeoffRequest {
  altitude_m: number;
  timeout_s?: number | null;
}

export interface LandRequest {
  reason: string;
  emergency: boolean;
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
  mode: GatewayMode;
  version: string;
  timestamp: string;
}

export type GatewayMessage =
  | { type: "drone_status"; data: DroneStatus }
  | { type: "drone_event"; data: DroneEvent }
  | { type: "gateway_status"; data: GatewayHealth }
  | { type: "error"; data: { message: string } };

export interface ActionAvailability {
  canTakeoff: boolean;
  canEnableOffboard: boolean;
  canDisableOffboard: boolean;
  canLand: boolean;
  canEmergencyLand: boolean;
  canCancel: boolean;
  takeoffReason?: string;
  enableOffboardReason?: string;
  disableOffboardReason?: string;
  landReason?: string;
  emergencyLandReason?: string;
  cancelReason?: string;
}
