from __future__ import annotations

from collections import defaultdict, deque

from .models import DroneEvent


class AuditLog:
    def __init__(self, max_events_per_drone: int = 200) -> None:
        self._events: dict[str, deque[DroneEvent]] = defaultdict(lambda: deque(maxlen=max_events_per_drone))

    def add(self, event: DroneEvent) -> None:
        self._events[event.drone_id].appendleft(event)

    def list_for_drone(self, drone_id: str) -> list[DroneEvent]:
        return list(self._events[drone_id])

