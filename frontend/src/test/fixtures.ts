import type { DroneStatus } from "../features/drones/droneTypes";

// A connected drone holding 2 m above PX4 SITL's default home, with mullet_core's HOLD flags.
export const baseStatus: DroneStatus = {
  id: "uav_0",
  namespace: "/uav_0",
  connected: true,
  state: "HOLD",
  previous_state: "TRANSITION",
  armed: true,
  offboard: true,
  local_position_valid: true,
  command_stream_active: false,
  active_action: null,
  can_takeoff: false,
  can_land: true,
  can_return_home: true,
  can_start_mission: true,
  can_hold: false,
  x: 0,
  y: 0,
  z: -2,
  yaw: 0,
  global_position_valid: true,
  lat: 47.397971,
  lon: 8.546164,
  alt: 490,
  px4_nav_state: "OFFBOARD",
  px4_arming_state: "ARMED",
  last_event: null,
  last_error: null,
  last_heartbeat_age_ms: 25
};

// The same drone on the ground in IDLE, ready for takeoff.
export const idleStatus: DroneStatus = {
  ...baseStatus,
  state: "IDLE",
  previous_state: null,
  armed: false,
  offboard: false,
  can_takeoff: true,
  can_land: false,
  can_return_home: false,
  can_start_mission: false,
  z: 0,
  px4_nav_state: "POSCTL",
  px4_arming_state: "DISARMED"
};
