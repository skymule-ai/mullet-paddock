from __future__ import annotations

import asyncio
from collections.abc import Awaitable
from typing import Callable
from uuid import uuid4

from ..audit_log import AuditLog
from ..models import ActionResponse, DroneEvent, DroneStatus, LandRequest, TakeoffRequest, utc_now_iso
from .base import DroneAdapter, StatusCallback


class MockDroneAdapter(DroneAdapter):
    def __init__(self) -> None:
        self._status: dict[str, DroneStatus] = {
            "uav_0": DroneStatus(
                id="uav_0",
                namespace="/uav_0",
                connected=False,
                state="READY",
                armed=False,
                offboard=False,
                local_position_valid=True,
                command_stream_active=False,
                x=0.0,
                y=0.0,
                z=0.0,
                yaw=0.0,
                px4_nav_state="MANUAL",
                px4_arming_state="STANDBY",
                last_heartbeat_age_ms=24,
            )
        }
        self._audit_log = AuditLog()
        self._callbacks: list[StatusCallback] = []
        self._tasks: dict[str, asyncio.Task] = {}
        self._lock = asyncio.Lock()

    async def list_drones(self) -> list[DroneStatus]:
        return list(self._status.values())

    async def get_status(self, drone_id: str) -> DroneStatus:
        return self._require_status(drone_id)

    async def connect(self, drone_id: str) -> ActionResponse:
        async with self._lock:
            status = self._require_status(drone_id)
            status.connected = True
            status.last_event = "Gateway monitoring started"
            status.last_heartbeat_age_ms = 12
            await self._emit_event(drone_id, "info", "mock_adapter", "Connected to mock drone telemetry")
            await self._emit_status(status)
        return ActionResponse(
            accepted=True,
            drone_id=drone_id,
            action="connect",
            message="Mock drone connected for gateway monitoring",
        )

    async def disconnect(self, drone_id: str) -> ActionResponse:
        async with self._lock:
            await self._cancel_task(drone_id)
            status = self._require_status(drone_id)
            status.connected = False
            status.active_action = None
            status.active_goal_id = None
            status.action_phase = None
            status.action_feedback = None
            status.action_started_at = None
            status.can_cancel_action = False
            status.takeoff_goal_active = False
            status.land_goal_active = False
            status.command_stream_active = False
            await self._emit_event(drone_id, "info", "mock_adapter", "Disconnected mock drone telemetry")
            await self._emit_status(status)
        return ActionResponse(
            accepted=True,
            drone_id=drone_id,
            action="disconnect",
            message="Mock drone disconnected from gateway monitoring",
        )

    async def takeoff(self, drone_id: str, request: TakeoffRequest) -> ActionResponse:
        async with self._lock:
            status = self._require_status(drone_id)
            if not status.connected:
                return self._reject(drone_id, "takeoff", "Drone must be connected before takeoff")
            if status.active_action == "takeoff":
                return self._reject(drone_id, "takeoff", "Takeoff is already active", status.active_goal_id)
            if status.active_action == "land":
                return self._reject(drone_id, "takeoff", "Cannot take off while landing is active", status.active_goal_id)
            if status.active_action is not None:
                return self._reject(drone_id, "takeoff", f"Cannot take off while {status.active_action} is active", status.active_goal_id)
            if status.state not in {"READY", "OFFBOARD_HOLD"}:
                return self._reject(drone_id, "takeoff", "Takeoff is only available from READY or OFFBOARD_HOLD")

            goal_id = str(uuid4())
            self._set_action(status, "takeoff", goal_id, "accepted", f"Takeoff accepted to {request.altitude_m:.1f} m")
            status.takeoff_goal_active = True
            await self._emit_event(drone_id, "info", "operator", f"Takeoff requested to {request.altitude_m:.1f} m")
            await self._emit_status(status)
            self._tasks[drone_id] = asyncio.create_task(self._run_takeoff(drone_id, request.altitude_m, goal_id))

        return ActionResponse(
            accepted=True,
            drone_id=drone_id,
            action="takeoff",
            message="Takeoff accepted",
            goal_id=goal_id,
        )

    async def land(self, drone_id: str, request: LandRequest) -> ActionResponse:
        async with self._lock:
            status = self._require_status(drone_id)
            if not status.connected:
                return self._reject(drone_id, "land", "Drone must be connected before land")
            if status.active_action == "land":
                return self._reject(drone_id, "land", "Landing is already active", status.active_goal_id)

            if request.emergency and status.active_action == "takeoff":
                await self._cancel_task(drone_id)
                await self._emit_event(drone_id, "warning", "operator", "Emergency land preempted active takeoff")
            elif status.active_action is not None:
                return self._reject(drone_id, "land", f"Cannot land while {status.active_action} is active", status.active_goal_id)

            goal_id = str(uuid4())
            phase = "emergency_land_accepted" if request.emergency else "accepted"
            message = "Emergency land accepted" if request.emergency else "Land accepted"
            self._set_action(status, "land", goal_id, phase, message)
            status.land_goal_active = True
            await self._emit_event(
                drone_id,
                "warning" if request.emergency else "info",
                "operator",
                f"{'Emergency land' if request.emergency else 'Land'} requested: {request.reason}",
            )
            await self._emit_status(status)
            self._tasks[drone_id] = asyncio.create_task(self._run_land(drone_id, goal_id, request.emergency))

        return ActionResponse(
            accepted=True,
            drone_id=drone_id,
            action="emergency_land" if request.emergency else "land",
            message=message,
            goal_id=goal_id,
        )

    async def enable_offboard(self, drone_id: str) -> ActionResponse:
        async with self._lock:
            status = self._require_status(drone_id)
            if not status.connected:
                return self._reject(drone_id, "enable_offboard", "Drone must be connected before enabling offboard")
            if status.active_action is not None:
                return self._reject(
                    drone_id,
                    "enable_offboard",
                    f"Cannot enable offboard while {status.active_action} is active",
                    status.active_goal_id,
                )
            if status.state != "READY":
                return self._reject(drone_id, "enable_offboard", "Enable Offboard is only available from READY")
            if status.armed:
                return self._reject(drone_id, "enable_offboard", "Enable Offboard requires a disarmed drone")
            if status.offboard:
                return self._reject(drone_id, "enable_offboard", "Drone is already in offboard mode")
            if not status.local_position_valid:
                return self._reject(drone_id, "enable_offboard", "Enable Offboard requires valid local position")

            goal_id = str(uuid4())
            self._set_action(status, "enable_offboard", goal_id, "accepted", "Enable Offboard accepted")
            await self._emit_event(drone_id, "info", "operator", "Enable Offboard requested")
            await self._emit_status(status)
            self._tasks[drone_id] = asyncio.create_task(self._run_enable_offboard(drone_id, goal_id))

        return ActionResponse(
            accepted=True,
            drone_id=drone_id,
            action="enable_offboard",
            message="Enable Offboard accepted",
            goal_id=goal_id,
        )

    async def disable_offboard(self, drone_id: str) -> ActionResponse:
        async with self._lock:
            status = self._require_status(drone_id)
            if not status.connected:
                return self._reject(drone_id, "disable_offboard", "Drone must be connected before disabling offboard")
            if status.active_action is not None:
                return self._reject(
                    drone_id,
                    "disable_offboard",
                    f"Cannot disable offboard while {status.active_action} is active",
                    status.active_goal_id,
                )
            if status.state != "OFFBOARD_HOLD":
                return self._reject(drone_id, "disable_offboard", "Disable Offboard is only available from OFFBOARD_HOLD")
            if status.armed:
                return self._reject(drone_id, "disable_offboard", "Disable Offboard requires a disarmed drone")
            if not status.offboard:
                return self._reject(drone_id, "disable_offboard", "Drone is not in offboard mode")

            goal_id = str(uuid4())
            self._set_action(status, "disable_offboard", goal_id, "accepted", "Disable Offboard accepted")
            await self._emit_event(drone_id, "info", "operator", "Disable Offboard requested")
            await self._emit_status(status)
            self._tasks[drone_id] = asyncio.create_task(self._run_disable_offboard(drone_id, goal_id))

        return ActionResponse(
            accepted=True,
            drone_id=drone_id,
            action="disable_offboard",
            message="Disable Offboard accepted",
            goal_id=goal_id,
        )

    async def cancel(self, drone_id: str) -> ActionResponse:
        async with self._lock:
            status = self._require_status(drone_id)
            if status.active_action is None:
                return ActionResponse(
                    accepted=False,
                    drone_id=drone_id,
                    action="cancel",
                    message="No active action to cancel",
                    goal_id=None,
                )

            active_action = status.active_action
            active_goal_id = status.active_goal_id
            await self._cancel_task(drone_id)
            if active_action == "takeoff" and status.armed:
                await self._emit_event(drone_id, "warning", "operator", "Cancelled takeoff; entering landing")
                self._set_action(status, "land", str(uuid4()), "cancel_recovery", "Landing after cancelled takeoff")
                status.land_goal_active = True
                await self._emit_status(status)
                self._tasks[drone_id] = asyncio.create_task(self._run_land(drone_id, status.active_goal_id or "", False))
            elif active_action == "disable_offboard":
                status.state = "OFFBOARD_HOLD"
                status.armed = False
                status.offboard = True
                status.command_stream_active = True
                status.px4_nav_state = "OFFBOARD"
                status.px4_arming_state = "STANDBY"
                self._clear_action(status)
                await self._emit_event(drone_id, "info", "operator", "Cancelled active disable_offboard action")
                await self._emit_status(status)
            else:
                status.state = "READY"
                status.armed = False
                status.offboard = False
                status.command_stream_active = False
                status.px4_nav_state = "MANUAL"
                status.px4_arming_state = "STANDBY"
                self._clear_action(status)
                await self._emit_event(drone_id, "info", "operator", f"Cancelled active {active_action} action")
                await self._emit_status(status)

        return ActionResponse(
            accepted=True,
            drone_id=drone_id,
            action="cancel",
            message=f"Cancelled {active_action}",
            goal_id=active_goal_id,
        )

    async def get_events(self, drone_id: str) -> list[DroneEvent]:
        self._require_status(drone_id)
        return self._audit_log.list_for_drone(drone_id)

    def subscribe_status(self, callback: StatusCallback) -> None:
        self._callbacks.append(callback)

    def _require_status(self, drone_id: str) -> DroneStatus:
        try:
            return self._status[drone_id]
        except KeyError as exc:
            raise KeyError(f"Unknown drone: {drone_id}") from exc

    def _reject(self, drone_id: str, action: str, message: str, goal_id: str | None = None) -> ActionResponse:
        return ActionResponse(accepted=False, drone_id=drone_id, action=action, message=message, goal_id=goal_id)

    async def _run_takeoff(self, drone_id: str, altitude_m: float, goal_id: str) -> None:
        transitions = [
            ("TAKEOFF_REQUESTED", False, False, "takeoff_requested", "Takeoff command queued"),
            ("WARMUP_SETPOINTS", False, False, "warmup_setpoints", "Sending warmup setpoints"),
            ("REQUEST_OFFBOARD", False, True, "request_offboard", "Requesting OFFBOARD mode"),
            ("REQUEST_ARM", False, True, "request_arm", "Requesting arm"),
            ("TAKEOFF", True, True, "takeoff", "Climbing to target altitude"),
            ("HOVER", True, True, "complete", "Takeoff complete; holding position"),
        ]
        try:
            for state, armed, offboard, phase, feedback in transitions:
                await asyncio.sleep(0.25)
                async with self._lock:
                    status = self._require_status(drone_id)
                    if status.active_goal_id != goal_id:
                        return
                    status.previous_state = status.state
                    status.state = state
                    status.armed = armed
                    status.offboard = offboard
                    status.command_stream_active = offboard
                    status.action_phase = phase
                    status.action_feedback = feedback
                    status.x = 0.0
                    status.y = 0.0
                    status.z = -altitude_m if state == "HOVER" else status.z
                    status.px4_nav_state = "OFFBOARD" if offboard else "MANUAL"
                    status.px4_arming_state = "ARMED" if armed else "STANDBY"
                    await self._emit_status(status)

            async with self._lock:
                status = self._require_status(drone_id)
                if status.active_goal_id == goal_id:
                    self._clear_action(status)
                    status.state = "HOVER"
                    status.takeoff_goal_active = False
                    await self._emit_event(drone_id, "info", "mock_adapter", "Takeoff completed; drone is hovering")
                    await self._emit_status(status)
        except asyncio.CancelledError:
            return

    async def _run_land(self, drone_id: str, goal_id: str, emergency: bool) -> None:
        transitions = [
            ("LANDING", "landing", "Descending for emergency land" if emergency else "Descending"),
            ("DISARMED", "disarmed", "Vehicle disarmed"),
            ("READY", "complete", "Landing complete; ready"),
        ]
        try:
            for state, phase, feedback in transitions:
                await asyncio.sleep(0.25)
                async with self._lock:
                    status = self._require_status(drone_id)
                    if status.active_goal_id != goal_id:
                        return
                    status.previous_state = status.state
                    status.state = state
                    status.action_phase = phase
                    status.action_feedback = feedback
                    if state == "LANDING":
                        status.armed = True
                        status.offboard = True
                        status.command_stream_active = True
                    else:
                        status.armed = False
                        status.offboard = False
                        status.command_stream_active = False
                        status.z = 0.0
                    status.px4_nav_state = "AUTO.LAND" if state == "LANDING" else "MANUAL"
                    status.px4_arming_state = "ARMED" if status.armed else "STANDBY"
                    await self._emit_status(status)

            async with self._lock:
                status = self._require_status(drone_id)
                if status.active_goal_id == goal_id:
                    self._clear_action(status)
                    status.state = "READY"
                    await self._emit_event(
                        drone_id,
                        "warning" if emergency else "info",
                        "mock_adapter",
                        "Emergency land completed" if emergency else "Land completed",
                    )
                    await self._emit_status(status)
        except asyncio.CancelledError:
            return

    async def _run_enable_offboard(self, drone_id: str, goal_id: str) -> None:
        transitions = [
            ("ENABLE_OFFBOARD_REQUESTED", False, "enable_offboard_requested", "Enable Offboard command queued"),
            ("WARMUP_OFFBOARD_HOLD_SETPOINTS", False, "warmup_offboard_hold_setpoints", "Streaming hold setpoints"),
            ("REQUEST_OFFBOARD_ONLY", False, "request_offboard_only", "Requesting OFFBOARD mode"),
            ("OFFBOARD_HOLD", True, "complete", "Offboard enabled; holding position"),
        ]
        try:
            for state, offboard, phase, feedback in transitions:
                await asyncio.sleep(0.25)
                async with self._lock:
                    status = self._require_status(drone_id)
                    if status.active_goal_id != goal_id:
                        return
                    status.previous_state = status.state
                    status.state = state
                    status.armed = False
                    status.offboard = offboard
                    status.command_stream_active = state != "ENABLE_OFFBOARD_REQUESTED"
                    status.action_phase = phase
                    status.action_feedback = feedback
                    status.px4_nav_state = "OFFBOARD" if offboard else "MANUAL"
                    status.px4_arming_state = "STANDBY"
                    await self._emit_status(status)

            async with self._lock:
                status = self._require_status(drone_id)
                if status.active_goal_id == goal_id:
                    self._clear_action(status)
                    status.state = "OFFBOARD_HOLD"
                    status.armed = False
                    status.offboard = True
                    status.command_stream_active = True
                    status.px4_nav_state = "OFFBOARD"
                    status.px4_arming_state = "STANDBY"
                    await self._emit_event(drone_id, "info", "mock_adapter", "Enable Offboard completed; holding position")
                    await self._emit_status(status)
        except asyncio.CancelledError:
            return

    async def _run_disable_offboard(self, drone_id: str, goal_id: str) -> None:
        transitions = [
            ("DISABLE_OFFBOARD_REQUESTED", True, "disable_offboard_requested", "Requesting Position mode"),
            ("READY", False, "complete", "Offboard disabled; ready"),
        ]
        try:
            for state, offboard, phase, feedback in transitions:
                await asyncio.sleep(0.25)
                async with self._lock:
                    status = self._require_status(drone_id)
                    if status.active_goal_id != goal_id:
                        return
                    status.previous_state = status.state
                    status.state = state
                    status.armed = False
                    status.offboard = offboard
                    status.command_stream_active = offboard
                    status.action_phase = phase
                    status.action_feedback = feedback
                    status.px4_nav_state = "OFFBOARD" if offboard else "POSITION"
                    status.px4_arming_state = "STANDBY"
                    await self._emit_status(status)

            async with self._lock:
                status = self._require_status(drone_id)
                if status.active_goal_id == goal_id:
                    self._clear_action(status)
                    status.state = "READY"
                    status.armed = False
                    status.offboard = False
                    status.command_stream_active = False
                    status.px4_nav_state = "POSITION"
                    status.px4_arming_state = "STANDBY"
                    await self._emit_event(drone_id, "info", "mock_adapter", "Disable Offboard completed; drone is ready")
                    await self._emit_status(status)
        except asyncio.CancelledError:
            return

    def _set_action(self, status: DroneStatus, action: str, goal_id: str, phase: str, feedback: str) -> None:
        status.active_action = action  # type: ignore[assignment]
        status.active_goal_id = goal_id
        status.action_phase = phase
        status.action_feedback = feedback
        status.action_started_at = utc_now_iso()
        status.can_cancel_action = True
        status.takeoff_goal_active = action == "takeoff"
        status.land_goal_active = action == "land"

    def _clear_action(self, status: DroneStatus) -> None:
        status.active_action = None
        status.active_goal_id = None
        status.action_phase = None
        status.action_feedback = None
        status.action_started_at = None
        status.can_cancel_action = False
        status.takeoff_goal_active = False
        status.land_goal_active = False

    async def _cancel_task(self, drone_id: str) -> None:
        task = self._tasks.pop(drone_id, None)
        if task is not None and not task.done():
            task.cancel()

    async def _emit_status(self, status: DroneStatus) -> None:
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
