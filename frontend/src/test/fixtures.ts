import type { DroneStatus, MissionFramework, RecorderStatus } from "../features/drones/droneTypes";

// An ergodic mission that passed its preflight and waits for start_mission.
export const readyMission: MissionFramework = {
  framework: "ergodic",
  spec_schema: "ergodic/3",
  load_service_path: "/uav_0/mission/ergodic/load",
  list_service_path: "/uav_0/mission/ergodic/list",
  mission_id: "field-a",
  state: "READY",
  detail: "'field-a' ready; start_mission flies it",
  progress: 0,
  preflight: ["spec: ok", "device: ok gpu p99 13.5 ms (deadline 16.0 ms)", "dry_run: ok (20 s)"],
  device: "gpu",
  step_ms_p99: 13.5
};

// A connected drone holding 2 m above PX4 SITL's default home, with mullet_core's HOLD flags
// and a READY mission.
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
  last_heartbeat_age_ms: 25,
  missions: [readyMission]
};

// The drone's flight recorder, up and not recording.
export const idleRecorder: RecorderStatus = {
  service_path: "/uav_0/recorder/record",
  recording: false,
  run: "",
  path: "",
  samples: 0,
  missions: [],
  seconds: 0,
  detail: "idle"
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
