from __future__ import annotations

import asyncio
import math
from collections.abc import Callable
from typing import Any

from ..audit_log import AuditLog
from ..models import ActionResponse, DroneEvent, DroneStatus, MissionFramework, TakeoffRequest
from .base import DroneAdapter, StatusCallback

# Mock drones fly around PX4 SITL's default home, so mock and SITL fleets show up in the same
# place on the map.
HOME_LAT_DEG = 47.397971
HOME_LON_DEG = 8.546164
HOME_ALT_M = 488.0
EARTH_RADIUS_M = 6371000.0
DRONE_COUNT = 3
DRONE_SPACING_M = 5.0  # Spawn offset east between drones.
STEP_S = 0.1  # Simulation tick; mullet_core's heartbeat is 10 Hz too.
CLIMB_MPS = 1.5
DESCEND_MPS = 1.0
RETURN_HOME_MPS = 2.0  # mullet_core's return_home_speed_mps default.
MISSION_MPS = 1.5
MISSION_TURN_RADPS = 0.15  # A slow ~10 m circle, enough to draw a trail.
MOCK_PREFLIGHT_S = 0.5  # Stands in for the drone's compile, deadline gate and dry run.
MOCK_FRAMEWORK = "ergodic"
MOCK_SPEC_SCHEMA = "ergodic/1"

# Advances one drone by one tick; returns True when the motion is complete.
Step = Callable[[DroneStatus], bool]


def local_to_global(origin_east_m: float, x: float, y: float, z: float) -> tuple[float, float, float]:
    """PX4 local NED -> WGS84 with the same equirectangular projection as mullet_core's
    localToGlobal(), around a drone spawned `origin_east_m` east of home."""
    lat = HOME_LAT_DEG + math.degrees(x / EARTH_RADIUS_M)
    lon = HOME_LON_DEG + math.degrees(
        (y + origin_east_m) / (EARTH_RADIUS_M * math.cos(math.radians(HOME_LAT_DEG)))
    )
    return lat, lon, HOME_ALT_M - z


class MockDroneAdapter(DroneAdapter):
    """Scripted fleet that publishes what mullet_core's heartbeat would: the same four states,
    the same can_* rules, and moving positions so the map has something to draw."""

    def __init__(self) -> None:
        self._origin_east_m = {f"uav_{index}": index * DRONE_SPACING_M for index in range(DRONE_COUNT)}
        # One mock framework per drone, advertised the way a real one's MissionStatus would be.
        self._missions = {
            drone_id: MissionFramework(
                framework=MOCK_FRAMEWORK,
                spec_schema=MOCK_SPEC_SCHEMA,
                load_service_path=f"/{drone_id}/mission/{MOCK_FRAMEWORK}/load",
                state="EMPTY",
            )
            for drone_id in self._origin_east_m
        }
        self._status = {drone_id: self._new_status(drone_id) for drone_id in self._origin_east_m}
        self._audit_log = AuditLog()
        self._callbacks: list[StatusCallback] = []
        self._tasks: dict[str, asyncio.Task] = {}
        self._preflights: set[asyncio.Task] = set()
        self._lock = asyncio.Lock()

    async def list_drones(self) -> list[DroneStatus]:
        return list(self._status.values())

    async def get_status(self, drone_id: str) -> DroneStatus:
        return self._require_status(drone_id)

    async def connect(self, drone_id: str) -> ActionResponse:
        async with self._lock:
            status = self._require_status(drone_id)
            status.connected = True
            await self._emit_event(drone_id, "info", "mock_adapter", "Connected to mock drone telemetry")
            await self._publish_status(drone_id)
        return self._accept(drone_id, "connect", "Mock drone connected for gateway monitoring")

    async def disconnect(self, drone_id: str) -> ActionResponse:
        # Monitoring only: like a real drone, the mock keeps doing whatever it was doing.
        async with self._lock:
            status = self._require_status(drone_id)
            status.connected = False
            await self._emit_event(drone_id, "info", "mock_adapter", "Disconnected mock drone telemetry")
            await self._publish_status(drone_id)
        return self._accept(drone_id, "disconnect", "Mock drone disconnected from gateway monitoring")

    async def takeoff(self, drone_id: str, request: TakeoffRequest) -> ActionResponse:
        async with self._lock:
            status = self._require_status(drone_id)
            if rejection := self._rejection(status, "takeoff", status.can_takeoff, "state is not IDLE"):
                return rejection
            altitude_m = request.altitude_m
            self._enter(status, "TRANSITION", "takeoff")
            status.armed = status.offboard = True
            status.px4_nav_state, status.px4_arming_state = "OFFBOARD", "ARMED"

            def climb(drone: DroneStatus) -> bool:
                drone.z = max(-altitude_m, (drone.z or 0.0) - CLIMB_MPS * STEP_S)
                return drone.z <= -altitude_m

            await self._start(drone_id, climb, self._hold, f"Takeoff requested to {altitude_m:.1f} m")
        return self._accept(drone_id, "takeoff", "Takeoff accepted")

    async def land(self, drone_id: str) -> ActionResponse:
        async with self._lock:
            status = self._require_status(drone_id)
            reason = "already landing" if status.active_action == "land" else "vehicle is not armed"
            if rejection := self._rejection(status, "land", status.can_land, reason):
                return rejection
            self._enter(status, "TRANSITION", "land")
            status.offboard = False
            status.command_stream_active = False
            status.px4_nav_state = "AUTO_LAND"

            def descend(drone: DroneStatus) -> bool:
                drone.z = min(0.0, (drone.z or 0.0) + DESCEND_MPS * STEP_S)
                return drone.z >= 0.0

            await self._start(drone_id, descend, self._landed, "Land requested")
        return self._accept(drone_id, "land", "Land accepted")

    async def return_home(self, drone_id: str) -> ActionResponse:
        async with self._lock:
            status = self._require_status(drone_id)
            if rejection := self._rejection(
                status, "return_home", status.can_return_home, "state is not HOLD or MISSION"
            ):
                return rejection
            self._enter(status, "TRANSITION", "return_home")
            status.command_stream_active = False

            def fly_home(drone: DroneStatus) -> bool:
                x, y = drone.x or 0.0, drone.y or 0.0
                distance_m = math.hypot(x, y)
                step_m = RETURN_HOME_MPS * STEP_S
                if distance_m <= step_m:
                    drone.x = drone.y = 0.0
                    return True
                drone.yaw = math.atan2(-y, -x)
                drone.x = x - x / distance_m * step_m
                drone.y = y - y / distance_m * step_m
                return False

            await self._start(drone_id, fly_home, self._hold, "Return home requested")
        return self._accept(drone_id, "return_home", "Return home accepted")

    async def start_mission(self, drone_id: str) -> ActionResponse:
        async with self._lock:
            status = self._require_status(drone_id)
            if rejection := self._rejection(status, "start_mission", status.can_start_mission, "state is not HOLD"):
                return rejection
            self._enter(status, "MISSION")
            status.command_stream_active = True

            def circle(drone: DroneStatus) -> bool:
                heading = math.remainder((drone.yaw or 0.0) + MISSION_TURN_RADPS * STEP_S, math.tau)
                drone.yaw = heading
                drone.x = (drone.x or 0.0) + MISSION_MPS * math.cos(heading) * STEP_S
                drone.y = (drone.y or 0.0) + MISSION_MPS * math.sin(heading) * STEP_S
                return False

            await self._start(drone_id, circle, None, "Mission started")
        return self._accept(drone_id, "start_mission", "Mission started")

    async def hold(self, drone_id: str) -> ActionResponse:
        async with self._lock:
            status = self._require_status(drone_id)
            if rejection := self._rejection(
                status, "hold", status.can_hold, "nothing to stop: not in MISSION or return home"
            ):
                return rejection
            self._cancel_task(drone_id)
            self._hold(status)
            await self._emit_event(drone_id, "info", "operator", "Hold requested")
            await self._publish_status(drone_id)
        return self._accept(drone_id, "hold", "Holding position")

    async def load_mission(self, drone_id: str, framework: str, spec: dict[str, Any]) -> ActionResponse:
        async with self._lock:
            status = self._require_status(drone_id)
            mission = self._missions[drone_id]
            if framework != mission.framework:
                return self._reject(drone_id, "load_mission", f"{drone_id} advertises no {framework} mission framework")
            if spec.get("schema") != mission.spec_schema:
                return self._reject(drone_id, "load_mission", f"spec.schema must be '{mission.spec_schema}'")
            if status.state == "MISSION":
                return self._reject(drone_id, "load_mission", "the drone is in MISSION; hold it before loading")
            if mission.state == "PREPARING":
                return self._reject(drone_id, "load_mission", "a preflight is already running")
            mission.mission_id = str(spec.get("mission_id", "mock"))
            mission.state, mission.detail, mission.progress = "PREPARING", "mock preflight", 0.0
            mission.preflight, mission.device = ["spec: ok"], ""
            await self._emit_event(drone_id, "info", "operator", f"Mission '{mission.mission_id}' loaded")
            await self._publish_status(drone_id)
        task = asyncio.create_task(self._finish_preflight(drone_id))
        self._preflights.add(task)
        task.add_done_callback(self._preflights.discard)
        return self._accept(drone_id, "load_mission", f"mission '{mission.mission_id}' accepted; preflight running")

    async def _finish_preflight(self, drone_id: str) -> None:
        await asyncio.sleep(MOCK_PREFLIGHT_S)
        async with self._lock:
            mission = self._missions[drone_id]
            if mission.state != "PREPARING":
                return
            mission.preflight += ["device: ok mock p99 1.0 ms", "dry_run: ok (mock)"]
            mission.state, mission.detail, mission.device = "READY", "mock mission ready", "mock"
            await self._publish_status(drone_id)

    async def get_events(self, drone_id: str) -> list[DroneEvent]:
        self._require_status(drone_id)
        return self._audit_log.list_for_drone(drone_id)

    def subscribe_status(self, callback: StatusCallback) -> None:
        self._callbacks.append(callback)

    def _new_status(self, drone_id: str) -> DroneStatus:
        status = DroneStatus(
            id=drone_id,
            namespace=f"/{drone_id}",
            connected=False,
            state="IDLE",
            armed=False,
            offboard=False,
            local_position_valid=True,
            command_stream_active=False,
            has_vehicle_status=True,
            has_local_position=True,
            has_land_detected=True,
            global_position_valid=True,
            x=0.0,
            y=0.0,
            z=0.0,
            yaw=0.0,
            px4_nav_state="POSCTL",
            px4_arming_state="DISARMED",
            last_heartbeat_age_ms=100,
            missions=[self._missions[drone_id]],
        )
        self._apply_derived(status)
        return status

    def _apply_derived(self, status: DroneStatus) -> None:
        """Fills lat/lon/alt and the can_* flags with mullet_core's rules, as its heartbeat would."""
        status.lat, status.lon, status.alt = local_to_global(
            self._origin_east_m[status.id], status.x or 0.0, status.y or 0.0, status.z or 0.0
        )
        taking_off = status.active_action == "takeoff"
        status.can_takeoff = status.state == "IDLE" and not status.armed
        status.can_land = status.active_action != "land" and (status.armed or taking_off)
        status.can_return_home = status.state in {"HOLD", "MISSION"} and status.offboard
        status.can_start_mission = status.state == "HOLD" and status.offboard
        status.can_hold = status.state == "MISSION" or status.active_action == "return_home"
        # The framework follows the FSM the way the drone node does: MISSION flies a prepared
        # mission, and leaving MISSION pauses it.
        mission = self._missions[status.id]
        if status.state == "MISSION" and mission.state in {"READY", "PAUSED"}:
            mission.state, mission.detail = "RUNNING", f"flying '{mission.mission_id}'"
        elif status.state != "MISSION" and mission.state == "RUNNING":
            mission.state, mission.detail = "PAUSED", "left MISSION; start_mission resumes"

    @staticmethod
    def _enter(status: DroneStatus, state: str, action: str | None = None) -> None:
        if status.state != state:
            status.previous_state = status.state
            status.state = state
        status.active_action = action  # type: ignore[assignment]

    def _hold(self, status: DroneStatus) -> None:
        self._enter(status, "HOLD")
        status.command_stream_active = False

    def _landed(self, status: DroneStatus) -> None:
        self._enter(status, "IDLE")
        status.armed = status.offboard = False
        status.z = 0.0
        status.px4_nav_state, status.px4_arming_state = "POSCTL", "DISARMED"

    def _rejection(self, status: DroneStatus, action: str, allowed: bool, reason: str) -> ActionResponse | None:
        if not status.connected:
            return self._reject(status.id, action, "Drone must be connected first")
        if not allowed:
            return self._reject(status.id, action, reason)
        return None

    async def _start(
        self, drone_id: str, step: Step, done: Callable[[DroneStatus], None] | None, event: str
    ) -> None:
        """Replaces the drone's running motion with `step`, calling `done` when it completes."""
        self._cancel_task(drone_id)
        await self._emit_event(drone_id, "info", "operator", event)
        await self._publish_status(drone_id)
        self._tasks[drone_id] = asyncio.create_task(self._run(drone_id, step, done))

    async def _run(self, drone_id: str, step: Step, done: Callable[[DroneStatus], None] | None) -> None:
        try:
            while True:
                await asyncio.sleep(STEP_S)
                async with self._lock:
                    status = self._status[drone_id]
                    finished = step(status)
                    if finished and done is not None:
                        done(status)
                    await self._publish_status(drone_id)
                    if finished:
                        if self._tasks.get(drone_id) is asyncio.current_task():
                            del self._tasks[drone_id]
                        return
        except asyncio.CancelledError:
            return

    def _cancel_task(self, drone_id: str) -> None:
        task = self._tasks.pop(drone_id, None)
        if task is not None and not task.done():
            task.cancel()

    def _require_status(self, drone_id: str) -> DroneStatus:
        try:
            return self._status[drone_id]
        except KeyError as exc:
            raise KeyError(f"Unknown drone: {drone_id}") from exc

    @staticmethod
    def _accept(drone_id: str, action: str, message: str) -> ActionResponse:
        return ActionResponse(accepted=True, drone_id=drone_id, action=action, message=message)

    @staticmethod
    def _reject(drone_id: str, action: str, message: str) -> ActionResponse:
        return ActionResponse(accepted=False, drone_id=drone_id, action=action, message=message)

    async def _publish_status(self, drone_id: str) -> None:
        status = self._status[drone_id]
        self._apply_derived(status)
        await self._publish(status)

    async def _emit_event(self, drone_id: str, severity: str, source: str, message: str) -> None:
        status = self._require_status(drone_id)
        event = DroneEvent(drone_id=drone_id, severity=severity, source=source, message=message)  # type: ignore[arg-type]
        status.last_event = message
        if severity == "error":
            status.last_error = message
        self._audit_log.add(event)
        await self._publish(event)

    async def _publish(self, payload: DroneStatus | DroneEvent) -> None:
        for callback in list(self._callbacks):
            await callback(payload)
