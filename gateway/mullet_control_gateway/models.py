from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal
from uuid import uuid4

from pydantic import BaseModel, Field


Severity = Literal["debug", "info", "warning", "error"]
GatewayMessageType = Literal["drone_status", "drone_event", "gateway_status", "error"]
ActiveAction = Literal["takeoff", "land", "enable_offboard", "disable_offboard"] | None


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class DroneSummary(BaseModel):
    id: str
    namespace: str
    connected: bool
    state: str
    armed: bool
    offboard: bool
    last_heartbeat_age_ms: int | None = None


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
    active_goal_id: str | None = None
    action_phase: str | None = None
    action_feedback: str | None = None
    action_started_at: str | None = None
    can_cancel_action: bool = False
    takeoff_goal_active: bool = False
    land_goal_active: bool = False
    x: float | None = None
    y: float | None = None
    z: float | None = None
    yaw: float | None = None
    px4_nav_state: str | None = None
    px4_arming_state: str | None = None
    last_event: str | None = None
    last_error: str | None = None
    last_heartbeat_age_ms: int | None = None


class DroneEvent(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid4()))
    drone_id: str
    timestamp: str = Field(default_factory=utc_now_iso)
    severity: Severity
    source: str
    message: str


class TakeoffRequest(BaseModel):
    altitude_m: float = 2.0
    timeout_s: float | None = None


class LandRequest(BaseModel):
    reason: str = "operator_request"
    emergency: bool = False


class ActionResponse(BaseModel):
    accepted: bool
    drone_id: str
    action: str
    message: str
    goal_id: str | None = None


class GatewayHealth(BaseModel):
    ok: bool
    mode: Literal["mock", "ros2"]
    version: str = "0.1.0"
    timestamp: str = Field(default_factory=utc_now_iso)


class GatewayError(BaseModel):
    message: str


class GatewayMessage(BaseModel):
    type: GatewayMessageType
    data: DroneStatus | DroneEvent | GatewayHealth | GatewayError | dict[str, Any]
