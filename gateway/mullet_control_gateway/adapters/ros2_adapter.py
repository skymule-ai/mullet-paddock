from __future__ import annotations

import asyncio
import threading
import time
from dataclasses import dataclass
from typing import Any

from ..audit_log import AuditLog
from ..models import ActionResponse, DroneEvent, DroneRemoved, DroneStatus, LandRequest, TakeoffRequest
from ..settings import Settings
from .base import DroneAdapter, StatusCallback

STALE_AFTER_S = 1.0
BROADCAST_PERIOD_S = 0.2
ROS_SHUTDOWN_JOIN_TIMEOUT_S = 1.0


@dataclass
class DroneRegistryEntry:
    status: DroneStatus
    first_seen_at: float
    last_seen_at: float
    previous_seen_at: float | None = None
    last_status_broadcast_at: float = 0.0


class Ros2DroneAdapter(DroneAdapter):
    """ROS 2 adapter boundary.

    ROS imports are intentionally lazy. Mock mode must start on machines without
    ROS 2, rclpy, px4_msgs, or mullet action packages installed.
    """

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._callbacks: list[StatusCallback] = []
        self._audit_log = AuditLog()
        self._registry: dict[str, DroneRegistryEntry] = {}
        self._rclpy = None
        self._node = None
        self._heartbeat_subscription = None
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

        # Lazy import keeps mock mode independent from ROS installations.
        import rclpy  # type: ignore[import-not-found]
        from rclpy.executors import SingleThreadedExecutor  # type: ignore[import-not-found]
        from rclpy.qos import DurabilityPolicy, QoSProfile, ReliabilityPolicy  # type: ignore[import-not-found]
        from mullet_interfaces.msg import DroneHeartbeat  # type: ignore[import-not-found]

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
            message="ROS 2 monitoring requested; action server checks are not implemented yet",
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
        self._ensure_async_runtime()
        self._require_status(drone_id)
        return ActionResponse(
            accepted=False,
            drone_id=drone_id,
            action="takeoff",
            message="ROS 2 takeoff action client is not wired in this milestone",
        )

    async def land(self, drone_id: str, request: LandRequest) -> ActionResponse:
        self._ensure_async_runtime()
        self._require_status(drone_id)
        return ActionResponse(
            accepted=False,
            drone_id=drone_id,
            action="land",
            message="ROS 2 land action client is not wired in this milestone",
        )

    async def enable_offboard(self, drone_id: str) -> ActionResponse:
        self._ensure_async_runtime()
        self._require_status(drone_id)
        return ActionResponse(
            accepted=False,
            drone_id=drone_id,
            action="enable_offboard",
            message="ROS 2 enable_offboard action client is not wired in this milestone",
        )

    async def disable_offboard(self, drone_id: str) -> ActionResponse:
        self._ensure_async_runtime()
        self._require_status(drone_id)
        return ActionResponse(
            accepted=False,
            drone_id=drone_id,
            action="disable_offboard",
            message="ROS 2 disable_offboard action client is not wired in this milestone",
        )

    async def cancel(self, drone_id: str) -> ActionResponse:
        self._ensure_async_runtime()
        self._require_status(drone_id)
        return ActionResponse(
            accepted=False,
            drone_id=drone_id,
            action="cancel",
            message="ROS 2 cancel action client is not wired in this milestone",
        )

    async def get_events(self, drone_id: str) -> list[DroneEvent]:
        self._ensure_async_runtime()
        self._require_status(drone_id)
        return self._audit_log.list_for_drone(drone_id)

    def subscribe_status(self, callback: StatusCallback) -> None:
        self._callbacks.append(callback)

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
        action_paths = {
            "takeoff": str(getattr(heartbeat, "takeoff_action_path", "")),
            "land": str(getattr(heartbeat, "land_action_path", "")),
            "enable_offboard": str(getattr(heartbeat, "enable_offboard_action_path", "")),
            "disable_offboard": str(getattr(heartbeat, "disable_offboard_action_path", "")),
            "arm": str(getattr(heartbeat, "arm_action_path", "")),
            "disarm": str(getattr(heartbeat, "disarm_action_path", "")),
        }
        status = DroneStatus(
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
            can_cancel_action=bool(getattr(heartbeat, "active_action_cancelable", False)),
            takeoff_goal_active=bool(getattr(heartbeat, "takeoff_active", False)),
            land_goal_active=bool(getattr(heartbeat, "land_active", False)),
            enable_offboard_goal_active=bool(getattr(heartbeat, "enable_offboard_active", False)),
            disable_offboard_goal_active=bool(getattr(heartbeat, "disable_offboard_active", False)),
            arm_goal_active=bool(getattr(heartbeat, "arm_active", False)),
            disarm_goal_active=bool(getattr(heartbeat, "disarm_active", False)),
            runtime_mode=str(getattr(heartbeat, "runtime_mode", "")) or None,
            has_vehicle_status=bool(getattr(heartbeat, "has_vehicle_status", False)),
            has_local_position=bool(getattr(heartbeat, "has_local_position", False)),
            has_land_detected=bool(getattr(heartbeat, "has_land_detected", False)),
            action_paths=action_paths,
            can_takeoff=bool(getattr(heartbeat, "can_takeoff", False)),
            can_land=bool(getattr(heartbeat, "can_land", False)),
            can_enable_offboard=bool(getattr(heartbeat, "can_enable_offboard", False)),
            can_disable_offboard=bool(getattr(heartbeat, "can_disable_offboard", False)),
            can_arm=bool(getattr(heartbeat, "can_arm", False)),
            can_disarm=bool(getattr(heartbeat, "can_disarm", False)),
            can_emergency_land=bool(getattr(heartbeat, "can_emergency_land", False)),
            x=float(getattr(heartbeat, "x", 0.0)) if local_position_valid else None,
            y=float(getattr(heartbeat, "y", 0.0)) if local_position_valid else None,
            z=float(getattr(heartbeat, "z", 0.0)) if local_position_valid else None,
            yaw=float(getattr(heartbeat, "yaw", 0.0)) if local_position_valid else None,
            px4_nav_state=str(getattr(heartbeat, "px4_nav_state_label", "")) or None,
            px4_arming_state=str(getattr(heartbeat, "px4_arming_state_label", "")) or None,
            last_event=previous.last_event if previous is not None else "Heartbeat received",
            last_error=previous.last_error if previous is not None else None,
            last_heartbeat_age_ms=heartbeat_interval_ms,
        )
        return status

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
