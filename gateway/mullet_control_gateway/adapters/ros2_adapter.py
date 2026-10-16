from __future__ import annotations

import asyncio
import json
import logging
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from ..audit_log import AuditLog
from ..models import (
    ActionResponse,
    DroneEvent,
    DroneRemoved,
    DroneStatus,
    LocalizationStatus,
    MissionFramework,
    RecorderStatus,
    StoredMission,
    TakeoffRequest,
)
from ..settings import Settings
from .base import DroneAdapter, DroneServiceUnavailable, StatusCallback

STALE_AFTER_S = 1.0
# MissionStatus arrives at 2 Hz; a framework silent for this long is gone.
MISSION_STALE_AFTER_S = 2.0
BROADCAST_PERIOD_S = 0.2
ROS_SHUTDOWN_JOIN_TIMEOUT_S = 1.0
COMMAND_TIMEOUT_S = 3.0
# Loading validates and rasterizes the whole spec on the drone before it answers.
LOAD_TIMEOUT_S = 15.0
# The recorder publishes its status at 1 Hz; silent for this long, it is gone.
RECORDER_STALE_AFTER_S = 3.0
# mullet_core publishes LocalizationStatus at 1 Hz; silent for this long, it is gone.
LOCALIZATION_STALE_AFTER_S = 3.0
# Stopping a recording writes the log on the drone before it answers.
RECORDING_TIMEOUT_S = 10.0
# The DroneHeartbeat schema this gateway reads. mullet_core bumps it on any .msg change, and
# fields read through getattr() would otherwise go silently empty.
EXPECTED_SCHEMA_VERSION = 3

logger = logging.getLogger(__name__)


@dataclass
class DroneRegistryEntry:
    status: DroneStatus
    first_seen_at: float
    last_seen_at: float
    previous_seen_at: float | None = None
    last_status_broadcast_at: float = 0.0


class Ros2DroneAdapter(DroneAdapter):
    """ROS 2 adapter boundary.

    ROS imports are intentionally lazy, so the unit tests run on machines without
    ROS 2, rclpy, or mullet_interfaces installed.
    """

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._callbacks: list[StatusCallback] = []
        self._audit_log = AuditLog()
        self._registry: dict[str, DroneRegistryEntry] = {}
        self._clients: dict[str, Any] = {}
        self._schema_warned: set[str] = set()
        self._rclpy = None
        self._node = None
        self._heartbeat_subscription = None
        self._mission_subscription = None
        # drone_id -> framework -> (latest MissionStatus, monotonic time it arrived)
        self._missions: dict[str, dict[str, tuple[MissionFramework, float]]] = {}
        # drone_id -> (latest recorder status, monotonic time it arrived)
        self._recorders: dict[str, tuple[RecorderStatus, float]] = {}
        self._recorder_subscription = None
        # drone_id -> (latest localization status, monotonic time it arrived)
        self._localizations: dict[str, tuple[LocalizationStatus, float]] = {}
        self._localization_subscription = None
        self._executor = None
        self._spin_thread: threading.Thread | None = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._loop_thread_id: int | None = None
        self._stale_task: asyncio.Task | None = None

    def setup_ros(self) -> None:
        if self._executor is not None:
            return
        self._ensure_async_runtime()
        if self._loop is None or self._loop_thread_id != threading.get_ident():
            raise RuntimeError("ROS setup must run from the gateway asyncio loop")

        # Lazy import keeps the unit tests independent from ROS installations.
        import rclpy  # type: ignore[import-not-found]
        from rclpy.executors import SingleThreadedExecutor  # type: ignore[import-not-found]
        from rclpy.qos import DurabilityPolicy, QoSProfile, ReliabilityPolicy  # type: ignore[import-not-found]
        import mullet_interfaces.msg  # type: ignore[import-not-found]
        from mullet_interfaces.msg import DroneHeartbeat, MissionStatus  # type: ignore[import-not-found]
        from std_msgs.msg import String  # type: ignore[import-not-found]

        self._rclpy = rclpy
        if not rclpy.ok():
            rclpy.init(args=None)
        self._node = rclpy.create_node("mullet_paddock_heartbeat_adapter")
        qos_profile = QoSProfile(
            depth=5,
            reliability=ReliabilityPolicy.RELIABLE,
            durability=DurabilityPolicy.VOLATILE,
        )
        self._heartbeat_subscription = self._node.create_subscription(
            DroneHeartbeat,
            "/mullet/heartbeat",
            self._on_heartbeat,
            qos_profile,
        )
        self._mission_subscription = self._node.create_subscription(
            MissionStatus,
            "/mullet/mission_status",
            self._on_mission_status,
            QoSProfile(depth=10, reliability=ReliabilityPolicy.RELIABLE, durability=DurabilityPolicy.VOLATILE),
        )
        # ponytail: JSON in a std_msgs/String, so the recorder ships without a mullet_interfaces
        # release; move it to a typed RecorderStatus.msg there once the fields settle.
        self._recorder_subscription = self._node.create_subscription(
            String,
            "/mullet/recorder_status",
            self._on_recorder_status,
            QoSProfile(depth=10, reliability=ReliabilityPolicy.RELIABLE, durability=DurabilityPolicy.VOLATILE),
        )
        # An older vendored mullet_interfaces has no LocalizationStatus: run without the badge.
        localization_msg = getattr(mullet_interfaces.msg, "LocalizationStatus", None)
        if localization_msg is None:
            logger.warning("mullet_interfaces has no LocalizationStatus; update gateway/vendor/mullet_interfaces")
        else:
            self._localization_subscription = self._node.create_subscription(
                localization_msg,
                "/mullet/localization_status",
                self._on_localization_status,
                QoSProfile(depth=5, reliability=ReliabilityPolicy.RELIABLE, durability=DurabilityPolicy.VOLATILE),
            )
        self._executor = SingleThreadedExecutor()
        self._executor.add_node(self._node)
        self._spin_thread = threading.Thread(target=self._executor.spin, daemon=True)
        self._spin_thread.start()

    def shutdown_ros(self) -> None:
        stale_task = self._stale_task
        if stale_task is not None and not stale_task.done():
            stale_task.cancel()
        self._stale_task = None

        executor = self._executor
        node = self._node
        spin_thread = self._spin_thread
        rclpy = self._rclpy

        if executor is not None:
            executor_shutdown = getattr(executor, "shutdown", None)
            if executor_shutdown is not None:
                executor_shutdown()

        if spin_thread is not None and spin_thread is not threading.current_thread():
            spin_thread.join(timeout=ROS_SHUTDOWN_JOIN_TIMEOUT_S)

        if executor is not None and node is not None:
            remove_node = getattr(executor, "remove_node", None)
            if remove_node is not None:
                remove_node(node)

        self._heartbeat_subscription = None
        self._mission_subscription = None
        self._recorder_subscription = None
        self._localization_subscription = None
        self._clients.clear()  # Destroyed with the node.

        if node is not None:
            destroy_node = getattr(node, "destroy_node", None)
            if destroy_node is not None:
                destroy_node()

        if rclpy is not None and rclpy.ok():
            rclpy.shutdown()

        self._executor = None
        self._node = None
        self._spin_thread = None
        self._rclpy = None
        self._loop = None
        self._loop_thread_id = None

    async def list_drones(self) -> list[DroneStatus]:
        self._ensure_async_runtime()
        self._remove_stale_drones()
        return [entry.status for entry in self._registry.values()]

    async def get_status(self, drone_id: str) -> DroneStatus:
        self._ensure_async_runtime()
        self._remove_stale_drones()
        return self._require_status(drone_id)

    async def connect(self, drone_id: str) -> ActionResponse:
        self._ensure_async_runtime()
        status = self._require_status(drone_id)
        status.last_event = "ROS 2 monitoring requested"
        return ActionResponse(
            accepted=True,
            drone_id=drone_id,
            action="connect",
            message="ROS 2 monitoring requested",
        )

    async def disconnect(self, drone_id: str) -> ActionResponse:
        self._ensure_async_runtime()
        status = self._require_status(drone_id)
        status.connected = False
        return ActionResponse(
            accepted=True,
            drone_id=drone_id,
            action="disconnect",
            message="ROS 2 monitoring stopped",
        )

    async def takeoff(self, drone_id: str, request: TakeoffRequest) -> ActionResponse:
        return await self._send_goal(
            drone_id, "takeoff", "Takeoff", altitude_m=float(request.altitude_m), yaw_rad=0.0, use_current_yaw=True
        )

    async def land(self, drone_id: str) -> ActionResponse:
        return await self._send_goal(drone_id, "land", "Land")

    async def return_home(self, drone_id: str) -> ActionResponse:
        return await self._send_goal(drone_id, "return_home", "ReturnHome")

    async def start_mission(self, drone_id: str) -> ActionResponse:
        return await self._call_trigger(drone_id, "start_mission")

    async def hold(self, drone_id: str) -> ActionResponse:
        return await self._call_trigger(drone_id, "hold")

    async def load_mission(self, drone_id: str, framework: str, spec: dict[str, Any]) -> ActionResponse:
        """Calls the framework's advertised LoadMission service with the spec as JSON."""
        command = "load_mission"
        self._ensure_async_runtime()
        self._require_status(drone_id)
        if self._node is None:
            return self._reject(drone_id, command, "ROS 2 is not running in this gateway")
        mission = next((m for m in self._frameworks(drone_id) if m.framework == framework), None)
        if mission is None:
            return self._reject(drone_id, command, f"{drone_id} advertises no {framework} mission framework")
        from mullet_interfaces.srv import LoadMission  # type: ignore[import-not-found]

        path = mission.load_service_path
        client = self._client(path, lambda: self._node.create_client(LoadMission, path))
        if not client.service_is_ready():
            return self._reject(drone_id, command, f"{path} is not available")
        try:
            response = await self._await_ros(
                client.call_async(LoadMission.Request(spec_json=json.dumps(spec))), LOAD_TIMEOUT_S
            )
        except asyncio.TimeoutError:
            return self._reject(drone_id, command, f"{path} did not answer within {LOAD_TIMEOUT_S:.0f} s")
        if not response.accepted:
            return self._reject(drone_id, command, str(response.reason))
        return ActionResponse(
            accepted=True,
            drone_id=drone_id,
            action=command,
            message=f"mission '{response.mission_id}' accepted; preflight running",
        )

    async def list_stored_missions(self, drone_id: str, framework: str) -> list[StoredMission]:
        """Calls the framework's advertised ListMissions service; the drone is the library."""
        self._ensure_async_runtime()
        self._require_status(drone_id)
        if self._node is None:
            raise DroneServiceUnavailable("ROS 2 is not running in this gateway")
        mission = next((m for m in self._frameworks(drone_id) if m.framework == framework), None)
        if mission is None or not mission.list_service_path:
            raise DroneServiceUnavailable(f"{drone_id} advertises no {framework} mission library")
        from mullet_interfaces.srv import ListMissions  # type: ignore[import-not-found]

        path = mission.list_service_path
        client = self._client(path, lambda: self._node.create_client(ListMissions, path))
        if not client.service_is_ready():
            raise DroneServiceUnavailable(f"{path} is not available")
        try:
            response = await self._await_ros(client.call_async(ListMissions.Request()))
        except asyncio.TimeoutError as exc:
            raise DroneServiceUnavailable(f"{path} did not answer within {COMMAND_TIMEOUT_S:.0f} s") from exc
        return _stored_missions(response.names, response.specs_json)

    async def set_recording(self, drone_id: str, record: bool) -> ActionResponse:
        """Calls the recorder's advertised std_srvs/SetBool; its message says what it did."""
        command = "start_recording" if record else "stop_recording"
        self._ensure_async_runtime()
        self._require_status(drone_id)
        recorder = self._recorder(drone_id)
        if recorder is None:
            return self._reject(drone_id, command, f"{drone_id} runs no flight recorder")
        if self._node is None:
            return self._reject(drone_id, command, "ROS 2 is not running in this gateway")
        from std_srvs.srv import SetBool  # type: ignore[import-not-found]

        path = recorder.service_path
        client = self._client(path, lambda: self._node.create_client(SetBool, path))
        if not client.service_is_ready():
            return self._reject(drone_id, command, f"{path} is not available")
        try:
            response = await self._await_ros(client.call_async(SetBool.Request(data=record)), RECORDING_TIMEOUT_S)
        except asyncio.TimeoutError:
            return self._reject(drone_id, command, f"{path} did not answer within {RECORDING_TIMEOUT_S:.0f} s")
        return ActionResponse(
            accepted=bool(response.success), drone_id=drone_id, action=command, message=str(response.message)
        )

    async def get_events(self, drone_id: str) -> list[DroneEvent]:
        self._ensure_async_runtime()
        self._require_status(drone_id)
        return self._audit_log.list_for_drone(drone_id)

    def subscribe_status(self, callback: StatusCallback) -> None:
        self._callbacks.append(callback)

    async def _send_goal(self, drone_id: str, command: str, type_name: str, **goal_fields: Any) -> ActionResponse:
        """Sends a mullet_interfaces action goal and returns once mullet_core accepts or rejects
        it; progress after that arrives through the heartbeat."""
        path = self._command_path(drone_id, command)
        if isinstance(path, ActionResponse):
            return path
        from rclpy.action import ActionClient  # type: ignore[import-not-found]
        from mullet_interfaces import action as mullet_actions  # type: ignore[import-not-found]

        action_type = getattr(mullet_actions, type_name)
        client = self._client(path, lambda: ActionClient(self._node, action_type, path))
        if not client.server_is_ready():
            return self._reject(drone_id, command, f"{path} is not available")
        try:
            goal_handle = await self._await_ros(client.send_goal_async(action_type.Goal(**goal_fields)))
        except asyncio.TimeoutError:
            return self._reject(drone_id, command, f"{path} did not answer within {COMMAND_TIMEOUT_S:.0f} s")
        if not goal_handle.accepted:
            return self._reject(drone_id, command, f"mullet_core rejected {command}; its log has the reason")
        return ActionResponse(
            accepted=True,
            drone_id=drone_id,
            action=command,
            message=f"{command} accepted",
            goal_id=bytes(goal_handle.goal_id.uuid).hex(),
        )

    async def _call_trigger(self, drone_id: str, command: str) -> ActionResponse:
        """Calls one of mullet_core's std_srvs/Trigger services; its message is the reject reason."""
        path = self._command_path(drone_id, command)
        if isinstance(path, ActionResponse):
            return path
        from std_srvs.srv import Trigger  # type: ignore[import-not-found]

        client = self._client(path, lambda: self._node.create_client(Trigger, path))
        if not client.service_is_ready():
            return self._reject(drone_id, command, f"{path} is not available")
        try:
            response = await self._await_ros(client.call_async(Trigger.Request()))
        except asyncio.TimeoutError:
            return self._reject(drone_id, command, f"{path} did not answer within {COMMAND_TIMEOUT_S:.0f} s")
        return ActionResponse(
            accepted=bool(response.success), drone_id=drone_id, action=command, message=str(response.message)
        )

    def _command_path(self, drone_id: str, command: str) -> str | ActionResponse:
        """The drone's advertised path for `command`, or the rejection to return instead."""
        self._ensure_async_runtime()
        status = self._require_status(drone_id)
        if self._node is None:
            return self._reject(drone_id, command, "ROS 2 is not running in this gateway")
        path = status.action_paths.get(command, "")
        if not path:
            return self._reject(drone_id, command, f"{drone_id} does not advertise {command}")
        return path

    def _client(self, path: str, create: Callable[[], Any]) -> Any:
        # One client per path for the gateway's lifetime: one per request would leak DDS entities.
        if path not in self._clients:
            self._clients[path] = create()
        return self._clients[path]

    @staticmethod
    async def _await_ros(ros_future: Any, timeout_s: float = COMMAND_TIMEOUT_S) -> Any:
        """Awaits an rclpy future, which completes on the spin thread, from the asyncio loop."""
        loop = asyncio.get_running_loop()
        result: asyncio.Future = loop.create_future()

        def settle(done: Any) -> None:
            if result.done():
                return
            exception = done.exception()
            if exception is not None:
                result.set_exception(exception)
            else:
                result.set_result(done.result())

        ros_future.add_done_callback(lambda done: loop.call_soon_threadsafe(settle, done))
        return await asyncio.wait_for(result, timeout_s)

    @staticmethod
    def _reject(drone_id: str, command: str, message: str) -> ActionResponse:
        return ActionResponse(accepted=False, drone_id=drone_id, action=command, message=message)

    def _ensure_async_runtime(self) -> None:
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        self._loop = loop
        self._loop_thread_id = threading.get_ident()
        if self._stale_task is None or self._stale_task.done():
            self._stale_task = loop.create_task(self._stale_monitor())

    async def _stale_monitor(self) -> None:
        while True:
            await asyncio.sleep(BROADCAST_PERIOD_S)
            stale_drones = self._remove_stale_drones()
            for drone in stale_drones:
                await self._emit_status(drone)

    def _on_heartbeat(self, heartbeat: Any) -> None:
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        asyncio.run_coroutine_threadsafe(self._process_heartbeat_on_loop(heartbeat), loop)

    async def _process_heartbeat_on_loop(self, heartbeat: Any) -> None:
        status = self._status_from_heartbeat(heartbeat)
        if status is None:
            return
        await self._emit_status_if_due(status)

    def _on_mission_status(self, message: Any) -> None:
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        asyncio.run_coroutine_threadsafe(self._process_mission_status_on_loop(message), loop)

    async def _process_mission_status_on_loop(self, message: Any, now: float | None = None) -> None:
        self._assert_registry_owner()
        drone_id = str(getattr(message, "drone_id", "")).strip()
        framework = str(getattr(message, "framework", "")).strip()
        if not drone_id or not framework:
            return
        mission = MissionFramework(
            framework=framework,
            spec_schema=str(getattr(message, "spec_schema", "")),
            load_service_path=str(getattr(message, "load_service_path", "")),
            list_service_path=str(getattr(message, "list_service_path", "")),
            mission_id=str(getattr(message, "mission_id", "")),
            state=str(getattr(message, "state_label", "UNKNOWN")),
            detail=str(getattr(message, "detail", "")),
            progress=float(getattr(message, "progress", 0.0)),
            preflight=[str(check) for check in getattr(message, "preflight", [])],
            device=str(getattr(message, "device", "")),
            step_ms_p99=float(getattr(message, "step_ms_p99", 0.0)),
        )
        self._missions.setdefault(drone_id, {})[framework] = (
            mission,
            time.monotonic() if now is None else now,
        )
        entry = self._registry.get(drone_id)
        if entry is not None:
            entry.status.missions = self._frameworks(drone_id, now)

    def _on_recorder_status(self, message: Any) -> None:
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        asyncio.run_coroutine_threadsafe(self._process_recorder_status_on_loop(message), loop)

    async def _process_recorder_status_on_loop(self, message: Any, now: float | None = None) -> None:
        self._assert_registry_owner()
        try:
            fields = json.loads(str(getattr(message, "data", "")))
            drone_id = str(fields.pop("drone_id")).strip()
            recorder = RecorderStatus.model_validate(fields)
        except (ValueError, KeyError, TypeError, AttributeError) as exc:  # pydantic's error is a ValueError
            logger.warning("Ignoring a malformed recorder status: %s", exc)
            return
        if not drone_id or not recorder.service_path:
            return
        self._recorders[drone_id] = (recorder, time.monotonic() if now is None else now)
        entry = self._registry.get(drone_id)
        if entry is not None:
            entry.status.recorder = self._recorder(drone_id, now)

    def _on_localization_status(self, message: Any) -> None:
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        asyncio.run_coroutine_threadsafe(self._process_localization_status_on_loop(message), loop)

    async def _process_localization_status_on_loop(self, message: Any, now: float | None = None) -> None:
        self._assert_registry_owner()
        drone_id = str(getattr(message, "drone_id", "")).strip()
        if not drone_id:
            return
        localization = LocalizationStatus(
            **{name: bool(getattr(message, name, False)) for name in LocalizationStatus.model_fields}
        )
        self._localizations[drone_id] = (localization, time.monotonic() if now is None else now)
        entry = self._registry.get(drone_id)
        if entry is not None:
            entry.status.localization = self._localization(drone_id, now)

    def _localization(self, drone_id: str, now: float | None = None) -> LocalizationStatus | None:
        """The drone's localization status, or None when there is none or it has gone quiet."""
        current_time = time.monotonic() if now is None else now
        localization, seen = self._localizations.get(drone_id, (None, 0.0))
        if localization is not None and current_time - seen > LOCALIZATION_STALE_AFTER_S:
            del self._localizations[drone_id]
            return None
        return localization

    def _recorder(self, drone_id: str, now: float | None = None) -> RecorderStatus | None:
        """The drone's recorder, or None when there is none or its status has gone quiet."""
        current_time = time.monotonic() if now is None else now
        recorder, seen = self._recorders.get(drone_id, (None, 0.0))
        if recorder is not None and current_time - seen > RECORDER_STALE_AFTER_S:
            del self._recorders[drone_id]
            return None
        return recorder

    def _frameworks(self, drone_id: str, now: float | None = None) -> list[MissionFramework]:
        """The drone's live mission frameworks, dropping any whose status has gone quiet."""
        current_time = time.monotonic() if now is None else now
        frameworks = self._missions.get(drone_id, {})
        for name in [name for name, (_, seen) in frameworks.items() if current_time - seen > MISSION_STALE_AFTER_S]:
            del frameworks[name]
        return [mission for _, (mission, _) in sorted(frameworks.items())]

    def _status_from_heartbeat(self, heartbeat: Any, now: float | None = None) -> DroneStatus | None:
        self._assert_registry_owner()
        drone_id = str(getattr(heartbeat, "drone_id", "")).strip()
        if not drone_id:
            return None

        seen_at = time.monotonic() if now is None else now
        existing = self._registry.get(drone_id)
        previous_seen_at = existing.last_seen_at if existing is not None else None
        heartbeat_interval_ms = (
            self._heartbeat_interval_ms(previous_seen_at, seen_at) if previous_seen_at is not None else None
        )
        status = self._heartbeat_to_status(
            heartbeat,
            previous=existing.status if existing is not None else None,
            heartbeat_interval_ms=heartbeat_interval_ms,
        )
        if existing is None:
            self._registry[drone_id] = DroneRegistryEntry(
                status=status,
                first_seen_at=seen_at,
                last_seen_at=seen_at,
            )
        else:
            existing.status = status
            existing.previous_seen_at = previous_seen_at
            existing.last_seen_at = seen_at
        return status

    def _heartbeat_to_status(
        self,
        heartbeat: Any,
        previous: DroneStatus | None,
        heartbeat_interval_ms: int | None,
    ) -> DroneStatus:
        drone_id = str(heartbeat.drone_id)
        local_position_valid = bool(getattr(heartbeat, "local_position_valid", False))
        global_position_valid = bool(getattr(heartbeat, "global_position_valid", False))
        last_error = previous.last_error if previous is not None else None
        schema_version = int(getattr(heartbeat, "schema_version", 0))
        if schema_version != EXPECTED_SCHEMA_VERSION:
            last_error = f"Heartbeat schema_version {schema_version}; this gateway reads {EXPECTED_SCHEMA_VERSION}"
            if drone_id not in self._schema_warned:
                self._schema_warned.add(drone_id)
                logger.warning("%s: %s", drone_id, last_error)
        action_paths = {
            "takeoff": str(getattr(heartbeat, "takeoff_action_path", "")),
            "land": str(getattr(heartbeat, "land_action_path", "")),
            "return_home": str(getattr(heartbeat, "return_home_action_path", "")),
            "start_mission": str(getattr(heartbeat, "start_mission_service_path", "")),
            "hold": str(getattr(heartbeat, "hold_service_path", "")),
        }
        return DroneStatus(
            id=drone_id,
            namespace=str(getattr(heartbeat, "ros_namespace", "")) or f"/{drone_id}",
            connected=True,
            state=str(getattr(heartbeat, "state_label", "UNKNOWN")),
            previous_state=str(getattr(heartbeat, "previous_state_label", "")) or None,
            armed=bool(getattr(heartbeat, "armed", False)),
            offboard=bool(getattr(heartbeat, "offboard", False)),
            local_position_valid=local_position_valid,
            command_stream_active=bool(getattr(heartbeat, "command_stream_valid", False)),
            active_action=str(getattr(heartbeat, "active_action", "")) or None,
            has_vehicle_status=bool(getattr(heartbeat, "has_vehicle_status", False)),
            has_local_position=bool(getattr(heartbeat, "has_local_position", False)),
            has_land_detected=bool(getattr(heartbeat, "has_land_detected", False)),
            action_paths=action_paths,
            can_takeoff=bool(getattr(heartbeat, "can_takeoff", False)),
            can_land=bool(getattr(heartbeat, "can_land", False)),
            can_return_home=bool(getattr(heartbeat, "can_return_home", False)),
            can_start_mission=bool(getattr(heartbeat, "can_start_mission", False)),
            can_hold=bool(getattr(heartbeat, "can_hold", False)),
            x=float(getattr(heartbeat, "x", 0.0)) if local_position_valid else None,
            y=float(getattr(heartbeat, "y", 0.0)) if local_position_valid else None,
            z=float(getattr(heartbeat, "z", 0.0)) if local_position_valid else None,
            yaw=float(getattr(heartbeat, "yaw", 0.0)) if local_position_valid else None,
            global_position_valid=global_position_valid,
            lat=float(getattr(heartbeat, "lat", 0.0)) if global_position_valid else None,
            lon=float(getattr(heartbeat, "lon", 0.0)) if global_position_valid else None,
            alt=float(getattr(heartbeat, "alt", 0.0)) if global_position_valid else None,
            px4_nav_state=str(getattr(heartbeat, "px4_nav_state_label", "")) or None,
            px4_arming_state=str(getattr(heartbeat, "px4_arming_state_label", "")) or None,
            last_event=previous.last_event if previous is not None else "Heartbeat received",
            last_error=last_error,
            last_heartbeat_age_ms=heartbeat_interval_ms,
            missions=self._frameworks(drone_id),
            recorder=self._recorder(drone_id),
            localization=self._localization(drone_id),
        )

    def _remove_stale_drones(self, now: float | None = None) -> list[DroneRemoved]:
        self._assert_registry_owner()
        current_time = time.monotonic() if now is None else now
        stale_ids = [
            drone_id
            for drone_id, entry in self._registry.items()
            if entry.last_seen_at > 0.0 and current_time - entry.last_seen_at > STALE_AFTER_S
        ]
        removed: list[DroneRemoved] = []
        for drone_id in stale_ids:
            del self._registry[drone_id]
            removed.append(DroneRemoved(drone_id=drone_id, reason="Heartbeat stale"))
        return removed

    async def _emit_status_if_due(self, status: DroneStatus) -> None:
        self._assert_registry_owner()
        entry = self._registry.get(status.id)
        if entry is None:
            return
        now = time.monotonic()
        if now - entry.last_status_broadcast_at < BROADCAST_PERIOD_S:
            return
        entry.last_status_broadcast_at = now
        await self._emit_status(entry.status)

    async def _emit_status(self, status: DroneStatus | DroneRemoved) -> None:
        for callback in self._callbacks:
            await callback(status)

    @staticmethod
    def _heartbeat_interval_ms(previous_seen_at: float, seen_at: float) -> int:
        return max(0, round((seen_at - previous_seen_at) * 1000))

    def _require_status(self, drone_id: str) -> DroneStatus:
        self._assert_registry_owner()
        try:
            return self._registry[drone_id].status
        except KeyError as exc:
            raise KeyError(f"Unknown drone: {drone_id}") from exc

    def _assert_registry_owner(self) -> None:
        if self._loop_thread_id is None:
            return
        if threading.get_ident() != self._loop_thread_id:
            raise RuntimeError("Ros2DroneAdapter registry access must run on the asyncio loop thread")


def _stored_missions(names: list[str], specs_json: list[str]) -> list[StoredMission]:
    """Pairs ListMissions' parallel arrays, skipping any stored file that is not a JSON object."""
    stored = []
    for name, spec_json in zip(names, specs_json):
        try:
            spec = json.loads(spec_json)
        except json.JSONDecodeError:
            logger.warning("Stored mission %s is not valid JSON; skipped", name)
            continue
        if isinstance(spec, dict):
            stored.append(StoredMission(name=str(name), spec=spec))
    return stored
