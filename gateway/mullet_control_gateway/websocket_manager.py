from __future__ import annotations

from fastapi import WebSocket

from .models import GatewayHealth, GatewayMessage


class WebSocketManager:
    def __init__(self) -> None:
        self._fleet_connections: set[WebSocket] = set()
        self._drone_connections: dict[str, set[WebSocket]] = {}

    async def connect(self, websocket: WebSocket, drone_id: str | None = None) -> None:
        await websocket.accept()
        if drone_id is None:
            self._fleet_connections.add(websocket)
        else:
            self._drone_connections.setdefault(drone_id, set()).add(websocket)

    def disconnect(self, websocket: WebSocket, drone_id: str | None = None) -> None:
        if drone_id is None:
            self._fleet_connections.discard(websocket)
            return
        self._drone_connections.get(drone_id, set()).discard(websocket)

    async def broadcast(self, message: GatewayMessage, drone_id: str | None = None) -> None:
        connections = set(self._fleet_connections)
        if drone_id is not None:
            connections.update(self._drone_connections.get(drone_id, set()))

        stale: list[WebSocket] = []
        payload = message.model_dump(mode="json")
        for websocket in connections:
            try:
                await websocket.send_json(payload)
            except RuntimeError:
                stale.append(websocket)

        for websocket in stale:
            self.disconnect_everywhere(websocket)

    async def broadcast_gateway_status(self, health: GatewayHealth) -> None:
        await self.broadcast(GatewayMessage(type="gateway_status", data=health))

    def disconnect_everywhere(self, websocket: WebSocket) -> None:
        self._fleet_connections.discard(websocket)
        for connections in self._drone_connections.values():
            connections.discard(websocket)
