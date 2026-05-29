from __future__ import annotations

from ..audit_log import AuditLog
from ..drone_registry import load_drone_config
from ..models import ActionResponse, DroneEvent, DroneStatus, LandRequest, TakeoffRequest
from ..settings import Settings
from .base import DroneAdapter, StatusCallback


class Ros2DroneAdapter(DroneAdapter):
    """ROS 2 adapter boundary.

    ROS imports are intentionally lazy. Mock mode must start on machines without
    ROS 2, rclpy, px4_msgs, or mullet action packages installed.
    """

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._callbacks: list[StatusCallback] = []
        self._audit_log = AuditLog()
        self._statuses = self._load_configured_drones()
        self._rclpy = None

        # TODO:
        # Import the actual mullet_core action types once available, for example:
        # from mullet_msgs.action import Takeoff, Land
        #
        # Then create rclpy ActionClient instances for:
        # /uav_0/takeoff
        # /uav_0/land

    def setup_ros(self) -> None:
        # Lazy import keeps mock mode independent from ROS installations.
        import rclpy  # type: ignore[import-not-found]

        self._rclpy = rclpy

    async def list_drones(self) -> list[DroneStatus]:
        return list(self._statuses.values())

    async def get_status(self, drone_id: str) -> DroneStatus:
        return self._require_status(drone_id)

    async def connect(self, drone_id: str) -> ActionResponse:
        status = self._require_status(drone_id)
        status.connected = True
        status.last_event = "ROS 2 monitoring requested"
        return ActionResponse(
            accepted=True,
            drone_id=drone_id,
            action="connect",
            message="ROS 2 monitoring requested; action server checks are not implemented yet",
        )

    async def disconnect(self, drone_id: str) -> ActionResponse:
        status = self._require_status(drone_id)
        status.connected = False
        return ActionResponse(
            accepted=True,
            drone_id=drone_id,
            action="disconnect",
            message="ROS 2 monitoring stopped",
        )

    async def takeoff(self, drone_id: str, request: TakeoffRequest) -> ActionResponse:
        self._require_status(drone_id)
        return ActionResponse(
            accepted=False,
            drone_id=drone_id,
            action="takeoff",
            message="ROS 2 takeoff action client is not wired in this milestone",
        )

    async def land(self, drone_id: str, request: LandRequest) -> ActionResponse:
        self._require_status(drone_id)
        return ActionResponse(
            accepted=False,
            drone_id=drone_id,
            action="land",
            message="ROS 2 land action client is not wired in this milestone",
        )

    async def enable_offboard(self, drone_id: str) -> ActionResponse:
        self._require_status(drone_id)
        return ActionResponse(
            accepted=False,
            drone_id=drone_id,
            action="enable_offboard",
            message="ROS 2 enable_offboard action client is not wired in this milestone",
        )

    async def disable_offboard(self, drone_id: str) -> ActionResponse:
        self._require_status(drone_id)
        return ActionResponse(
            accepted=False,
            drone_id=drone_id,
            action="disable_offboard",
            message="ROS 2 disable_offboard action client is not wired in this milestone",
        )

    async def cancel(self, drone_id: str) -> ActionResponse:
        self._require_status(drone_id)
        return ActionResponse(
            accepted=False,
            drone_id=drone_id,
            action="cancel",
            message="ROS 2 cancel action client is not wired in this milestone",
        )

    async def get_events(self, drone_id: str) -> list[DroneEvent]:
        self._require_status(drone_id)
        return self._audit_log.list_for_drone(drone_id)

    def subscribe_status(self, callback: StatusCallback) -> None:
        self._callbacks.append(callback)

    def _load_configured_drones(self) -> dict[str, DroneStatus]:
        drones = load_drone_config(self._settings.drones_config_path)
        statuses: dict[str, DroneStatus] = {}
        for drone in drones:
            drone_id = str(drone.get("id", "")).strip()
            namespace = str(drone.get("namespace", f"/{drone_id}")).strip()
            if not drone_id:
                continue
            statuses[drone_id] = DroneStatus(
                id=drone_id,
                namespace=namespace,
                connected=False,
                state="INIT",
                armed=False,
                offboard=False,
                local_position_valid=False,
                command_stream_active=False,
                px4_nav_state=None,
                px4_arming_state=None,
            )
        return statuses

    def _require_status(self, drone_id: str) -> DroneStatus:
        try:
            return self._statuses[drone_id]
        except KeyError as exc:
            raise KeyError(f"Unknown drone: {drone_id}") from exc
