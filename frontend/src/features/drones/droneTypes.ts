export type Severity = "debug" | "info" | "warning" | "error";
export type GatewayMode = "mock" | "ros2";
export type ActiveAction = "takeoff" | "land" | "enable_offboard" | "disable_offboard" | "arm" | "disarm" | null;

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
  enable_offboard_goal_active?: boolean;
  disable_offboard_goal_active?: boolean;
  arm_goal_active?: boolean;
  disarm_goal_active?: boolean;
  runtime_mode?: string | null;
  has_vehicle_status?: boolean;
  has_local_position?: boolean;
  has_land_detected?: boolean;
  action_paths?: Record<string, string>;
  can_takeoff?: boolean | null;
  can_land?: boolean | null;
  can_enable_offboard?: boolean | null;
  can_disable_offboard?: boolean | null;
  can_arm?: boolean | null;
  can_disarm?: boolean | null;
  can_emergency_land?: boolean | null;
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

export interface DroneRemoved {
  drone_id: string;
  reason: string;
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
  | { type: "drone_removed"; data: DroneRemoved }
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
