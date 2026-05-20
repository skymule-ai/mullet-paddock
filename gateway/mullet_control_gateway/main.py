from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .adapters import MockDroneAdapter, Ros2DroneAdapter
from .adapters.base import DroneAdapter
from .models import DroneEvent, DroneStatus, GatewayMessage
from .routes import drones, health, websocket
from .settings import Settings, get_settings
from .websocket_manager import WebSocketManager


def create_adapter(settings: Settings) -> DroneAdapter:
    if settings.mode == "ros2":
        return Ros2DroneAdapter(settings)
    return MockDroneAdapter()


def create_app() -> FastAPI:
    settings = get_settings()
    manager = WebSocketManager()
    adapter = create_adapter(settings)

    async def publish(payload: DroneStatus | DroneEvent) -> None:
        message_type = "drone_event" if isinstance(payload, DroneEvent) else "drone_status"
        await manager.broadcast(GatewayMessage(type=message_type, data=payload), payload.drone_id if isinstance(payload, DroneEvent) else payload.id)

    adapter.subscribe_status(publish)

    app = FastAPI(title="Mullet Control Gateway", version="0.1.0")
    app.state.settings = settings
    app.state.websocket_manager = manager
    app.state.adapter = adapter

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(health.router)
    app.include_router(drones.router)
    app.include_router(websocket.router)
    return app


app = create_app()

