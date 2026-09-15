from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Awaitable, Callable
from typing import Any

from ..models import ActionResponse, DroneEvent, DroneRemoved, DroneStatus, TakeoffRequest


StatusCallback = Callable[[DroneStatus | DroneEvent | DroneRemoved], Awaitable[None]]


class DroneAdapter(ABC):
    @abstractmethod
    async def list_drones(self) -> list[DroneStatus]:
        raise NotImplementedError

    @abstractmethod
    async def get_status(self, drone_id: str) -> DroneStatus:
        raise NotImplementedError

    @abstractmethod
    async def connect(self, drone_id: str) -> ActionResponse:
        raise NotImplementedError

    @abstractmethod
    async def disconnect(self, drone_id: str) -> ActionResponse:
        raise NotImplementedError

    @abstractmethod
    async def takeoff(self, drone_id: str, request: TakeoffRequest) -> ActionResponse:
        raise NotImplementedError

    @abstractmethod
    async def land(self, drone_id: str) -> ActionResponse:
        raise NotImplementedError

    @abstractmethod
    async def return_home(self, drone_id: str) -> ActionResponse:
        raise NotImplementedError

    @abstractmethod
    async def start_mission(self, drone_id: str) -> ActionResponse:
        raise NotImplementedError

    @abstractmethod
    async def hold(self, drone_id: str) -> ActionResponse:
        raise NotImplementedError

    @abstractmethod
    async def load_mission(self, drone_id: str, framework: str, spec: dict[str, Any]) -> ActionResponse:
        """Hands `spec` to the drone's `framework`; acceptance only starts its preflight."""
        raise NotImplementedError

    @abstractmethod
    async def get_events(self, drone_id: str) -> list[DroneEvent]:
        raise NotImplementedError

    @abstractmethod
    def subscribe_status(self, callback: StatusCallback) -> None:
        raise NotImplementedError
