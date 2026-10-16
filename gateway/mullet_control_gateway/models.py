from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal
from uuid import uuid4

from pydantic import BaseModel, Field


Severity = Literal["debug", "info", "warning", "error"]
GatewayMessageType = Literal["drone_status", "drone_event", "drone_removed", "gateway_status", "error"]
# Which transition mullet_core is running while its state is TRANSITION.
ActiveAction = Literal["takeoff", "land", "return_home"] | None


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class MissionFramework(BaseModel):
    """One mission framework on one drone, as its mullet_interfaces/MissionStatus reports it.

    `state` is SELF_TEST, EMPTY, PREPARING, READY, RUNNING, PAUSED, DONE or FAULT; only a READY
    or PAUSED framework may be started.
    """

    framework: str
    spec_schema: str
    load_service_path: str
    # mullet_interfaces/srv/ListMissions: the specs this framework accepted on the drone.
    list_service_path: str = ""
    mission_id: str = ""
    state: str
    detail: str = ""
    progress: float = 0.0
    preflight: list[str] = Field(default_factory=list)
    device: str = ""
    step_ms_p99: float = 0.0


class LocalizationStatus(BaseModel):
    """Which sources PX4's EKF2 fuses, from mullet_core's /mullet/localization_status (1 Hz).

    The operator's view of the localization profile (mullet-px4: outdoor, outdoor-vio, indoor).
    Display only: profiles are switched on the drone, never from here.
    """

    gnss_pos: bool = False
    gnss_vel: bool = False
    ev_pos: bool = False
    ev_vel: bool = False
    ev_yaw: bool = False
    mag_hdg: bool = False
    baro_hgt: bool = False
    rng_hgt: bool = False
    yaw_aligned: bool = False
    dead_reckoning: bool = False


class RecorderStatus(BaseModel):
    """The drone's flight recorder (ergodic_mppi's recorder service), from /mullet/recorder_status.

    Recording only observes: it never commands the drone, so it may start in any flight state.
    It keeps one row per mission command, so nothing is written until a mission streams.
    """

    # std_srvs/SetBool: true starts a run, false stops it and writes it.
    service_path: str
    recording: bool = False
    # The run in progress, or the last one: its directory name and path on the drone.
    run: str = ""
    path: str = ""
    samples: int = 0
    missions: list[str] = Field(default_factory=list)
    seconds: float = 0.0
    # What the last start or stop did, e.g. what was saved or why nothing was.
    detail: str = ""


class DroneStatus(BaseModel):
    id: str
    namespace: str
    connected: bool
    state: str
    previous_state: str | None = None
    armed: bool
    offboard: bool
    local_position_valid: bool
    command_stream_active: bool
    active_action: ActiveAction = None
    has_vehicle_status: bool = False
    has_local_position: bool = False
    has_land_detected: bool = False
    action_paths: dict[str, str] = Field(default_factory=dict)
    can_takeoff: bool = False
    can_land: bool = False
    can_return_home: bool = False
    can_start_mission: bool = False
    can_hold: bool = False
    x: float | None = None
    y: float | None = None
    z: float | None = None
    yaw: float | None = None
    global_position_valid: bool = False
    lat: float | None = None
    lon: float | None = None
    alt: float | None = None
    px4_nav_state: str | None = None
    px4_arming_state: str | None = None
    last_event: str | None = None
    last_error: str | None = None
    last_heartbeat_age_ms: int | None = None
    missions: list[MissionFramework] = Field(default_factory=list)
    recorder: RecorderStatus | None = None
    # None when the drone publishes no localization status, or it went quiet.
    localization: LocalizationStatus | None = None


class DroneEvent(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid4()))
    drone_id: str
    timestamp: str = Field(default_factory=utc_now_iso)
    severity: Severity
    source: str
    message: str


class DroneRemoved(BaseModel):
    drone_id: str
    reason: str


class TakeoffRequest(BaseModel):
    altitude_m: float = 2.0


class LoadMissionRequest(BaseModel):
    # The framework's own spec document (e.g. ergodic/2); the drone validates it.
    spec: dict[str, Any]


class StoredMission(BaseModel):
    """A spec a mission framework accepted earlier, kept in the drone's mission library."""

    name: str
    spec: dict[str, Any]


class ActionResponse(BaseModel):
    accepted: bool
    drone_id: str
    action: str
    message: str
    goal_id: str | None = None


class GatewayHealth(BaseModel):
    ok: bool
    version: str = "0.1.0"
    timestamp: str = Field(default_factory=utc_now_iso)


class GatewayError(BaseModel):
    message: str


class GatewayMessage(BaseModel):
    type: GatewayMessageType
    data: DroneStatus | DroneEvent | DroneRemoved | GatewayHealth | GatewayError | dict[str, Any]
