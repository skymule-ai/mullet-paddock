"""`Ros2DroneAdapter`: the gateway's one bridge between HTTP/WebSocket requests and the drones' ROS 2 API.

Inbound, it discovers drones from `/mullet/heartbeat` and folds three side channels into each
drone's `DroneStatus`: mission frameworks, the flight recorder and localization. It pushes status
changes to subscribers, throttled per drone. Outbound, it turns each operator command into the
mullet_interfaces action, `std_srvs` service or framework service that the drone advertises.

Pure message conversion lives in `messages.py`, per-drone state in `registry.py`, and rclpy
lifecycle in `ros_runtime.py`.
"""

from __future__ import annotations

import asyncio
import json
import logging
import threading
import time
from collections import deque
from collections.abc import Awaitable, Callable
from typing import Any

from ..models import (
    ActionResponse,
    DroneEvent,
    DroneRemoved,
    DroneStatus,
    LocalizationStatus,
    MissionFramework,
    RecorderStatus,
    Severity,
    StoredMission,
    TakeoffRequest,
)
from ..settings import GatewayConfig, load_config
from .messages import (
    heartbeat_to_status,
    localization_from_message,
    mission_change,
    mission_from_message,
    recorder_from_message,
    schema_error,
    status_changes,
    stored_missions,
)
from .registry import DroneRegistryEntry, ExpiringCache
from .ros_runtime import DroneServiceUnavailable, RosRuntime, await_future

__all__ = ["DroneServiceUnavailable", "Ros2DroneAdapter", "StatusCallback"]

StatusCallback = Callable[[DroneStatus | DroneEvent | DroneRemoved], Awaitable[None]]

logger = logging.getLogger(__name__)


class Ros2DroneAdapter:
    """Discovers drones over ROS 2, keeps their status, and forwards operator commands to them.

    Threading model: rclpy callbacks fire on the runtime's spin thread and do nothing except hop
    onto the asyncio loop (`_hop`). The registry and the side-channel caches are read and written
    only on the loop thread, and `_assert_registry_owner` enforces that once a loop has been seen.

    Commands return as soon as the drone accepts or rejects them. Their progress arrives later
    through the heartbeat. A refusal, including ROS not running here, is an `ActionResponse` with
    `accepted=False` and a reason for the operator. Only an unknown drone raises (`KeyError`).

    ROS packages are imported lazily, so the unit tests run without ROS 2. They call
    `_status_from_heartbeat` and the `_process_*_on_loop` handlers directly, with stand-in messages.
    """

    def __init__(self, config: GatewayConfig | None = None) -> None:
        """Creates an adapter with no drones and ROS not started. `setup_ros` starts it.

        Args:
            config: The gateway's timing. Defaults to the shipped `gateway.yaml`.
        """
        self._config = config if config is not None else load_config()
        self._callbacks: list[StatusCallback] = []
        self._registry: dict[str, DroneRegistryEntry] = {}
        # Drones whose schema mismatch has been logged, so it is logged once rather than per heartbeat.
        self._schema_warned: set[str] = set()
        self._missions: ExpiringCache[tuple[str, str], MissionFramework] = ExpiringCache(
            self._config.mission_stale_after_s
        )
        self._recorders: ExpiringCache[str, RecorderStatus] = ExpiringCache(self._config.recorder_stale_after_s)
        self._localizations: ExpiringCache[str, LocalizationStatus] = ExpiringCache(
            self._config.localization_stale_after_s
        )
        # The fleet's event log, oldest first. A drone's events outlive it, since its loss is one.
        self._events: deque[DroneEvent] = deque(maxlen=self._config.event_history)
        self._ros = RosRuntime()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._loop_thread_id: int | None = None
        self._stale_task: asyncio.Task | None = None

    # --- Lifecycle ------------------------------------------------------------------------

    def setup_ros(self) -> None:
        """Starts the ROS runtime and binds its callbacks to the running asyncio loop.

        Call it from the gateway's lifespan, on the loop thread. It does nothing if ROS is
        already started.

        Raises:
            RuntimeError: Called outside a running asyncio loop.
            ImportError: rclpy or mullet_interfaces is not installed.
        """
        if self._ros.started:
            return
        self._ensure_async_runtime()
        if self._loop is None or self._loop_thread_id != threading.get_ident():
            raise RuntimeError("ROS setup must run from the gateway asyncio loop")
        self._ros.start(
            on_heartbeat=self._hop(self._process_heartbeat_on_loop),
            on_mission_status=self._hop(self._process_mission_status_on_loop),
            on_recorder_status=self._hop(self._process_recorder_status_on_loop),
            on_localization_status=self._hop(self._process_localization_status_on_loop),
        )

    def shutdown_ros(self) -> None:
        """Cancels the stale sweep, stops the ROS runtime and unbinds the loop.

        Safe to call before `setup_ros` and more than once. Discovered drones stay in the
        registry.
        """
        if self._stale_task is not None and not self._stale_task.done():
            self._stale_task.cancel()
        self._stale_task = None
        self._ros.stop()
        self._loop = None
        self._loop_thread_id = None

    def subscribe_status(self, callback: StatusCallback) -> None:
        """Registers a callback for every pushed status, removal and event.

        Args:
            callback: Awaited on the loop with a `DroneStatus` (throttled to one per drone per
                `broadcast_period_s`), a `DroneRemoved` (once, when a drone goes stale) or a
                `DroneEvent` (each one, as it is logged).
        """
        self._callbacks.append(callback)

    # --- Queries --------------------------------------------------------------------------

    async def list_drones(self) -> list[DroneStatus]:
        """Returns every drone heard within `drone_stale_after_s`, in discovery order.

        Returns:
            The drones' latest statuses.
        """
        self._ensure_async_runtime()
        await self._sweep_stale()
        return [entry.status for entry in self._registry.values()]

    async def get_status(self, drone_id: str) -> DroneStatus:
        """Returns one drone's latest status.

        Args:
            drone_id: The drone's id, as its heartbeat sends it.

        Returns:
            The drone's latest status.

        Raises:
            KeyError: The drone is unknown or has gone stale.
        """
        self._ensure_async_runtime()
        await self._sweep_stale()
        return self._require_status(drone_id)

    def recent_events(self) -> list[DroneEvent]:
        """Returns the fleet's event log, for a browser that has just connected.

        Returns:
            Up to `event_history` events, oldest first.
        """
        return list(self._events)

    async def list_stored_missions(self, drone_id: str, framework: str) -> list[StoredMission]:
        """Lists the specs a framework has accepted, by calling its advertised ListMissions service.

        The drone is the mission library, and this gateway stores nothing.

        Args:
            drone_id: The drone's id.
            framework: The mission framework's name, e.g. `ergodic`.

        Returns:
            The stored specs, newest first. Files that are not JSON objects are skipped.

        Raises:
            KeyError: The drone is unknown.
            DroneServiceUnavailable: ROS is not running here, the drone advertises no library for
                `framework`, or the service is not ready or does not answer within `command_timeout_s`.
        """
        self._ensure_async_runtime()
        self._require_status(drone_id)
        self._ros.require_running()
        mission = self._framework(drone_id, framework)
        if mission is None or not mission.list_service_path:
            raise DroneServiceUnavailable(f"{drone_id} advertises no {framework} mission library")
        from mullet_interfaces.srv import ListMissions  # type: ignore[import-not-found]

        response = await self._call_service(
            ListMissions, mission.list_service_path, ListMissions.Request(), self._config.command_timeout_s
        )
        return stored_missions(response.names, response.specs_json)

    # --- Commands -------------------------------------------------------------------------

    async def connect(self, drone_id: str) -> ActionResponse:
        """Acknowledges an operator connect. Monitoring is already on for every discovered drone.

        Args:
            drone_id: The drone's id.

        Returns:
            An accepted `connect` response.

        Raises:
            KeyError: The drone is unknown.
        """
        self._ensure_async_runtime()
        status = self._require_status(drone_id)
        status.last_event = "ROS 2 monitoring requested"
        return ActionResponse(accepted=True, drone_id=drone_id, action="connect", message="ROS 2 monitoring requested")

    async def disconnect(self, drone_id: str) -> ActionResponse:
        """Marks the drone disconnected until its next heartbeat sets it connected again.

        Args:
            drone_id: The drone's id.

        Returns:
            An accepted `disconnect` response.

        Raises:
            KeyError: The drone is unknown.
        """
        self._ensure_async_runtime()
        status = self._require_status(drone_id)
        status.connected = False
        return ActionResponse(accepted=True, drone_id=drone_id, action="disconnect", message="ROS 2 monitoring stopped")

    async def takeoff(self, drone_id: str, request: TakeoffRequest) -> ActionResponse:
        """Sends a `mullet_interfaces/Takeoff` goal that keeps the drone's current yaw.

        Args:
            drone_id: The drone's id.
            request: The target altitude, in metres above the takeoff point.

        Returns:
            mullet_core's acceptance with the goal id, or the reason it was refused.

        Raises:
            KeyError: The drone is unknown.
        """
        return await self._send_goal(
            drone_id, "takeoff", "Takeoff", altitude_m=float(request.altitude_m), yaw_rad=0.0, use_current_yaw=True
        )

    async def land(self, drone_id: str) -> ActionResponse:
        """Sends a `mullet_interfaces/Land` goal.

        Args:
            drone_id: The drone's id.

        Returns:
            mullet_core's acceptance with the goal id, or the reason it was refused.

        Raises:
            KeyError: The drone is unknown.
        """
        return await self._send_goal(drone_id, "land", "Land")

    async def return_home(self, drone_id: str) -> ActionResponse:
        """Sends a `mullet_interfaces/ReturnHome` goal.

        Args:
            drone_id: The drone's id.

        Returns:
            mullet_core's acceptance with the goal id, or the reason it was refused.

        Raises:
            KeyError: The drone is unknown.
        """
        return await self._send_goal(drone_id, "return_home", "ReturnHome")

    async def start_mission(self, drone_id: str) -> ActionResponse:
        """Calls mullet_core's `start_mission` `std_srvs/Trigger`.

        The route checks beforehand that a framework is READY or PAUSED. This method does not.

        Args:
            drone_id: The drone's id.

        Returns:
            mullet_core's answer, whose message gives the reason for a refusal.

        Raises:
            KeyError: The drone is unknown.
        """
        return await self._call_trigger(drone_id, "start_mission")

    async def hold(self, drone_id: str) -> ActionResponse:
        """Calls mullet_core's `hold` `std_srvs/Trigger`.

        Args:
            drone_id: The drone's id.

        Returns:
            mullet_core's answer, whose message gives the reason for a refusal.

        Raises:
            KeyError: The drone is unknown.
        """
        return await self._call_trigger(drone_id, "hold")

    async def load_mission(self, drone_id: str, framework: str, spec: dict[str, Any]) -> ActionResponse:
        """Sends a spec to the framework's advertised LoadMission service, as JSON.

        Acceptance only starts the framework's preflight. Readiness arrives later in its
        MissionStatus.

        Args:
            drone_id: The drone's id.
            framework: The mission framework's name, e.g. `ergodic`.
            spec: The mission document, in the framework's `spec_schema`.

        Returns:
            Acceptance naming the mission id, or the reason for refusal: ROS is not running, the
            framework is not advertised, the service is unreachable or does not answer within
            `load_timeout_s`, or the framework rejected the spec.

        Raises:
            KeyError: The drone is unknown.
        """
        command = "load_mission"
        self._ensure_async_runtime()
        self._require_status(drone_id)
        try:
            self._ros.require_running()
            mission = self._framework(drone_id, framework)
            if mission is None:
                raise DroneServiceUnavailable(f"{drone_id} advertises no {framework} mission framework")
            from mullet_interfaces.srv import LoadMission  # type: ignore[import-not-found]

            response = await self._call_service(
                LoadMission,
                mission.load_service_path,
                LoadMission.Request(spec_json=json.dumps(spec)),
                self._config.load_timeout_s,
            )
        except DroneServiceUnavailable as exc:
            return _reject(drone_id, command, str(exc))
        if not response.accepted:
            return _reject(drone_id, command, str(response.reason))
        return ActionResponse(
            accepted=True,
            drone_id=drone_id,
            action=command,
            message=f"mission '{response.mission_id}' accepted; preflight running",
        )

    async def set_recording(self, drone_id: str, record: bool) -> ActionResponse:
        """Starts or stops the flight recorder through the `std_srvs/SetBool` it advertises.

        Stopping writes the run to disk on the drone. Recording only observes, so the flight
        state does not gate it.

        Args:
            drone_id: The drone's id.
            record: True to start recording, False to stop.

        Returns:
            The recorder's answer, whose message says what it did, as action `start_recording`
            or `stop_recording`. It is a refusal when the drone runs no recorder, ROS is not
            running, or the service does not answer within `recording_timeout_s`.

        Raises:
            KeyError: The drone is unknown.
        """
        command = "start_recording" if record else "stop_recording"
        self._ensure_async_runtime()
        self._require_status(drone_id)
        recorder = self._recorder(drone_id)
        if recorder is None:
            return _reject(drone_id, command, f"{drone_id} runs no flight recorder")
        try:
            self._ros.require_running()
            from std_srvs.srv import SetBool  # type: ignore[import-not-found]

            response = await self._call_service(
                SetBool, recorder.service_path, SetBool.Request(data=record), self._config.recording_timeout_s
            )
        except DroneServiceUnavailable as exc:
            return _reject(drone_id, command, str(exc))
        return ActionResponse(
            accepted=bool(response.success), drone_id=drone_id, action=command, message=str(response.message)
        )

    async def record_command(self, response: ActionResponse) -> None:
        """Logs an operator command's outcome, so every client's commands reach the event log.

        Args:
            response: What the command returned; a refusal is logged as a warning.
        """
        outcome = "accepted" if response.accepted else "rejected"
        message = f"{response.action} {outcome}"
        if response.message and response.message != message:
            message += f": {response.message}"
        await self._log(response.drone_id, "info" if response.accepted else "warning", "operator", message)

    # --- Command plumbing -----------------------------------------------------------------

    async def _send_goal(self, drone_id: str, command: str, type_name: str, **goal_fields: Any) -> ActionResponse:
        """Sends a mullet_interfaces action goal on the path the heartbeat advertises.

        It returns once mullet_core accepts or rejects the goal, and does not wait for the result.

        Args:
            drone_id: The drone's id.
            command: The command name, a key of `DroneStatus.action_paths`.
            type_name: The action type's name in `mullet_interfaces.action`, e.g. `Land`.
            **goal_fields: The fields of the action's Goal.

        Returns:
            An accepted response with the goal id as hex, or the reason for refusal.

        Raises:
            KeyError: The drone is unknown.
        """
        try:
            path = self._command_path(drone_id, command)
            from mullet_interfaces import action as mullet_actions  # type: ignore[import-not-found]

            action_type = getattr(mullet_actions, type_name)
            client = self._ros.action_client(action_type, path)
            if not client.server_is_ready():
                raise DroneServiceUnavailable(f"{path} is not available")
            goal_handle = await _answer(
                client.send_goal_async(action_type.Goal(**goal_fields)), path, self._config.command_timeout_s
            )
        except DroneServiceUnavailable as exc:
            return _reject(drone_id, command, str(exc))
        if not goal_handle.accepted:
            return _reject(drone_id, command, f"mullet_core rejected {command}; its log has the reason")
        return ActionResponse(
            accepted=True,
            drone_id=drone_id,
            action=command,
            message=f"{command} accepted",
            goal_id=bytes(goal_handle.goal_id.uuid).hex(),
        )

    async def _call_trigger(self, drone_id: str, command: str) -> ActionResponse:
        """Calls one of mullet_core's `std_srvs/Trigger` services on the path the heartbeat advertises.

        Args:
            drone_id: The drone's id.
            command: The command name, a key of `DroneStatus.action_paths`.

        Returns:
            The service's answer, whose message gives the reason for a refusal, or our own
            refusal when it could not be reached.

        Raises:
            KeyError: The drone is unknown.
        """
        try:
            path = self._command_path(drone_id, command)
            from std_srvs.srv import Trigger  # type: ignore[import-not-found]

            response = await self._call_service(Trigger, path, Trigger.Request(), self._config.command_timeout_s)
        except DroneServiceUnavailable as exc:
            return _reject(drone_id, command, str(exc))
        return ActionResponse(
            accepted=bool(response.success), drone_id=drone_id, action=command, message=str(response.message)
        )

    async def _call_service(self, srv_type: Any, path: str, request: Any, timeout_s: float) -> Any:
        """Calls a ROS service and awaits its response.

        Args:
            srv_type: The service type, e.g. `std_srvs.srv.Trigger`.
            path: The fully qualified service name.
            request: An instance of `srv_type.Request`.
            timeout_s: How many seconds to wait for the response.

        Returns:
            The service's response.

        Raises:
            DroneServiceUnavailable: ROS is not running, or the service is not ready or does not
                answer within `timeout_s`.
        """
        client = self._ros.service_client(srv_type, path)
        if not client.service_is_ready():
            raise DroneServiceUnavailable(f"{path} is not available")
        return await _answer(client.call_async(request), path, timeout_s)

    def _command_path(self, drone_id: str, command: str) -> str:
        """Returns the ROS path the drone's latest heartbeat advertises for `command`.

        Args:
            drone_id: The drone's id.
            command: The command name, a key of `DroneStatus.action_paths`.

        Returns:
            The fully qualified action or service name.

        Raises:
            KeyError: The drone is unknown.
            DroneServiceUnavailable: ROS is not running, or the drone advertises no path for `command`.
        """
        self._ensure_async_runtime()
        status = self._require_status(drone_id)
        self._ros.require_running()
        path = status.action_paths.get(command, "")
        if not path:
            raise DroneServiceUnavailable(f"{drone_id} does not advertise {command}")
        return path

    # --- Inbound messages (loop thread) ---------------------------------------------------

    def _hop(self, handler: Callable[[Any], Awaitable[None]]) -> Callable[[Any], None]:
        """Wraps a loop-side handler as a subscription callback that runs on the spin thread.

        Args:
            handler: A coroutine function that processes one message on the asyncio loop.

        Returns:
            A callback that schedules `handler(message)` on the bound loop and returns at once.
            It drops the message if no loop is bound or the loop is closed.
        """

        def on_message(message: Any) -> None:
            loop = self._loop
            if loop is None or loop.is_closed():
                return
            asyncio.run_coroutine_threadsafe(handler(message), loop)

        return on_message

    async def _process_heartbeat_on_loop(self, heartbeat: Any) -> None:
        """Records one heartbeat and pushes the drone's status if its broadcast is due.

        Args:
            heartbeat: A `mullet_interfaces/DroneHeartbeat`.
        """
        entry = self._registry.get(str(getattr(heartbeat, "drone_id", "")).strip())
        previous = entry.status if entry is not None else None
        status = self._status_from_heartbeat(heartbeat)
        if status is None:
            return
        for severity, message in status_changes(previous, status):
            await self._log(status.id, severity, "drone", message)
        await self._emit_status_if_due(status)

    async def _process_mission_status_on_loop(self, message: Any, now: float | None = None) -> None:
        """Caches one framework's MissionStatus and refreshes the drone's `missions`.

        Args:
            message: A `mullet_interfaces/MissionStatus`. Messages without a drone_id or
                framework are ignored.
            now: The monotonic time to file it under. Defaults to the current time. Tests set it.
        """
        self._assert_registry_owner()
        parsed = mission_from_message(message)
        if parsed is None:
            return
        drone_id, mission = parsed
        now = _now(now)
        change = mission_change(self._missions.get((drone_id, mission.framework), now), mission)
        self._missions.put((drone_id, mission.framework), mission, now)
        if change is not None:
            await self._log(drone_id, change[0], mission.framework, change[1])
        entry = self._registry.get(drone_id)
        if entry is not None:
            entry.status.missions = self._frameworks(drone_id, now)

    async def _process_recorder_status_on_loop(self, message: Any, now: float | None = None) -> None:
        """Caches one recorder status and refreshes the drone's `recorder`.

        Args:
            message: A `std_msgs/String` carrying the recorder's JSON. Malformed ones are
                logged and ignored.
            now: The monotonic time to file it under. Defaults to the current time. Tests set it.
        """
        self._assert_registry_owner()
        parsed = recorder_from_message(message)
        if parsed is None:
            return
        drone_id, recorder = parsed
        now = _now(now)
        previous = self._recorders.get(drone_id, now)
        self._recorders.put(drone_id, recorder, now)
        if previous is not None and previous.recording != recorder.recording:
            line = "recording started" if recorder.recording else "recording stopped"
            await self._log(drone_id, "info", "recorder", line)
        entry = self._registry.get(drone_id)
        if entry is not None:
            entry.status.recorder = self._recorder(drone_id, now)

    async def _process_localization_status_on_loop(self, message: Any, now: float | None = None) -> None:
        """Caches one LocalizationStatus and refreshes the drone's `localization`.

        Args:
            message: A `mullet_interfaces/LocalizationStatus`. Messages without a drone_id are
                ignored.
            now: The monotonic time to file it under. Defaults to the current time. Tests set it.
        """
        self._assert_registry_owner()
        parsed = localization_from_message(message)
        if parsed is None:
            return
        drone_id, localization = parsed
        now = _now(now)
        self._localizations.put(drone_id, localization, now)
        entry = self._registry.get(drone_id)
        if entry is not None:
            entry.status.localization = self._localization(drone_id, now)

    def _status_from_heartbeat(self, heartbeat: Any, now: float | None = None) -> DroneStatus | None:
        """Builds the drone's status from a heartbeat and records it, discovering the drone if new.

        A schema mismatch is written to `last_error` and logged once per drone. Otherwise
        `last_error` carries over from the previous status.

        Args:
            heartbeat: A `mullet_interfaces/DroneHeartbeat`.
            now: The monotonic time it arrived. Defaults to the current time. Tests set it.

        Returns:
            The new status, or None if the heartbeat has a blank drone_id (ignored).
        """
        self._assert_registry_owner()
        drone_id = str(getattr(heartbeat, "drone_id", "")).strip()
        if not drone_id:
            return None
        seen_at = _now(now)
        existing = self._registry.get(drone_id)
        previous = existing.status if existing is not None else None

        last_error = schema_error(heartbeat)
        if last_error is None:
            last_error = previous.last_error if previous is not None else None
        elif drone_id not in self._schema_warned:
            self._schema_warned.add(drone_id)
            logger.warning("%s: %s", drone_id, last_error)

        status = heartbeat_to_status(
            heartbeat,
            previous=previous,
            last_error=last_error,
            heartbeat_interval_ms=(
                max(0, round((seen_at - existing.last_seen_at) * 1000)) if existing is not None else None
            ),
            missions=self._frameworks(drone_id, seen_at),
            recorder=self._recorder(drone_id, seen_at),
            localization=self._localization(drone_id, seen_at),
        )
        if existing is None:
            self._registry[drone_id] = DroneRegistryEntry(status=status, first_seen_at=seen_at, last_seen_at=seen_at)
        else:
            existing.status = status
            existing.previous_seen_at = existing.last_seen_at
            existing.last_seen_at = seen_at
        return status

    # --- Side-channel lookups -------------------------------------------------------------

    def _frameworks(self, drone_id: str, now: float | None = None) -> list[MissionFramework]:
        """Returns the drone's live mission frameworks, sorted by name.

        Args:
            drone_id: The drone's id.
            now: The monotonic time to judge freshness at. Defaults to the current time.

        Returns:
            Every framework heard within `mission_stale_after_s`.
        """
        return [
            mission
            for (owner, _), mission in sorted(self._missions.items(_now(now)), key=lambda item: item[0])
            if owner == drone_id
        ]

    def _framework(self, drone_id: str, framework: str) -> MissionFramework | None:
        """Returns one of the drone's live mission frameworks.

        Args:
            drone_id: The drone's id.
            framework: The framework's name.

        Returns:
            The framework's latest status, or None if it is not advertised or has gone quiet.
        """
        return self._missions.get((drone_id, framework), _now(None))

    def _recorder(self, drone_id: str, now: float | None = None) -> RecorderStatus | None:
        """Returns the drone's flight recorder status.

        Args:
            drone_id: The drone's id.
            now: The monotonic time to judge freshness at. Defaults to the current time.

        Returns:
            The status, or None if the drone runs no recorder or it has been silent for longer
            than `recorder_stale_after_s`.
        """
        return self._recorders.get(drone_id, _now(now))

    def _localization(self, drone_id: str, now: float | None = None) -> LocalizationStatus | None:
        """Returns which sources the drone's EKF2 fuses.

        Args:
            drone_id: The drone's id.
            now: The monotonic time to judge freshness at. Defaults to the current time.

        Returns:
            The status, or None if there is none or it has been silent for longer than
            `localization_stale_after_s`.
        """
        return self._localizations.get(drone_id, _now(now))

    # --- Registry and broadcast (loop thread) ---------------------------------------------

    def _ensure_async_runtime(self) -> None:
        """Binds the adapter to the running asyncio loop and starts the stale sweep if it is not running.

        Every public method calls this first. Outside a running loop it does nothing.
        """
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        self._loop = loop
        self._loop_thread_id = threading.get_ident()
        if self._stale_task is None or self._stale_task.done():
            self._stale_task = loop.create_task(self._stale_monitor())

    async def _stale_monitor(self) -> None:
        """Every `broadcast_period_s`, sweeps stale drones. It runs until `shutdown_ros` cancels it."""
        while True:
            await asyncio.sleep(self._config.broadcast_period_s)
            await self._sweep_stale()

    async def _sweep_stale(self) -> None:
        """Removes stale drones, pushing a `DroneRemoved` and logging the loss for each."""
        for removed in self._remove_stale_drones():
            await self._emit(removed)
            await self._log(removed.drone_id, "warning", "gateway", "heartbeat lost")

    def _remove_stale_drones(self, now: float | None = None) -> list[DroneRemoved]:
        """Removes every drone whose last heartbeat is older than `drone_stale_after_s`.

        A drone that heartbeats again is rediscovered as new.

        Args:
            now: The monotonic time to judge staleness at. Defaults to the current time.

        Returns:
            One `DroneRemoved` per removed drone, with reason "Heartbeat stale".
        """
        self._assert_registry_owner()
        current_time = _now(now)
        stale_ids = [
            drone_id
            for drone_id, entry in self._registry.items()
            if entry.last_seen_at > 0.0 and current_time - entry.last_seen_at > self._config.drone_stale_after_s
        ]
        for drone_id in stale_ids:
            del self._registry[drone_id]
        return [DroneRemoved(drone_id=drone_id, reason="Heartbeat stale") for drone_id in stale_ids]

    async def _emit_status_if_due(self, status: DroneStatus) -> None:
        """Pushes the drone's latest status unless one went out within `broadcast_period_s`.

        The status that gets pushed is always the registry's current one. Heartbeats skipped
        by the throttle are superseded, not queued.

        Args:
            status: A status just recorded. Only its `id` is used.
        """
        self._assert_registry_owner()
        entry = self._registry.get(status.id)
        if entry is None:
            return
        now = time.monotonic()
        if now - entry.last_status_broadcast_at < self._config.broadcast_period_s:
            return
        entry.last_status_broadcast_at = now
        await self._emit(entry.status)

    async def _log(self, drone_id: str, severity: Severity, source: str, message: str) -> None:
        """Appends an event to the fleet's log and pushes it to subscribers.

        Args:
            drone_id: The drone it concerns.
            severity: `info`, `warning` or `error`; the log colours the line by it.
            source: Who it comes from: `operator`, `drone`, `gateway`, `recorder` or a framework.
            message: The line, for the operator.
        """
        event = DroneEvent(drone_id=drone_id, severity=severity, source=source, message=message)
        self._events.append(event)
        await self._emit(event)

    async def _emit(self, payload: DroneStatus | DroneRemoved | DroneEvent) -> None:
        """Awaits every subscriber with `payload`, in subscription order.

        Args:
            payload: The status, removal or event to push.
        """
        for callback in self._callbacks:
            await callback(payload)

    def _require_status(self, drone_id: str) -> DroneStatus:
        """Returns the registered drone's status.

        Args:
            drone_id: The drone's id.

        Returns:
            The drone's latest status. It is the live object, so changes to it are visible to readers.

        Raises:
            KeyError: The drone is unknown.
        """
        self._assert_registry_owner()
        try:
            return self._registry[drone_id].status
        except KeyError as exc:
            raise KeyError(f"Unknown drone: {drone_id}") from exc

    def _assert_registry_owner(self) -> None:
        """Checks that the caller is on the bound loop's thread. It passes if no loop is bound yet.

        Raises:
            RuntimeError: Called from another thread, such as the ROS spin thread.
        """
        if self._loop_thread_id is None:
            return
        if threading.get_ident() != self._loop_thread_id:
            raise RuntimeError("Ros2DroneAdapter registry access must run on the asyncio loop thread")


def _now(now: float | None) -> float:
    """Returns `now`, or the current monotonic time if it is None.

    Args:
        now: An explicit monotonic time (tests), or None.

    Returns:
        A monotonic time in seconds.
    """
    return time.monotonic() if now is None else now


def _reject(drone_id: str, command: str, message: str) -> ActionResponse:
    """Builds a refused `ActionResponse`.

    Args:
        drone_id: The drone's id.
        command: The command that was refused.
        message: The reason, for the operator.

    Returns:
        The response with `accepted=False`.
    """
    return ActionResponse(accepted=False, drone_id=drone_id, action=command, message=message)


async def _answer(ros_future: Any, path: str, timeout_s: float) -> Any:
    """Awaits a ROS call's answer, and turns a timeout into the operator-facing error.

    Args:
        ros_future: The rclpy future of a service call or goal request.
        path: The ROS name the call went to, used in the error message.
        timeout_s: How many seconds to wait.

    Returns:
        The future's result.

    Raises:
        DroneServiceUnavailable: No answer within `timeout_s`.
    """
    try:
        return await await_future(ros_future, timeout_s)
    except asyncio.TimeoutError as exc:
        raise DroneServiceUnavailable(f"{path} did not answer within {timeout_s:.0f} s") from exc
