from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .adapters import Ros2DroneAdapter
from .models import DroneEvent, DroneRemoved, DroneStatus, GatewayMessage
from .routes import drones, health, tiles, websocket
from .settings import Settings, get_settings
from .websocket_manager import WebSocketManager


def create_adapter(settings: Settings) -> Ros2DroneAdapter:
    return Ros2DroneAdapter(settings)


def create_app() -> FastAPI:
    settings = get_settings()
    manager = WebSocketManager()
    adapter = create_adapter(settings)

    async def publish(payload: DroneStatus | DroneEvent | DroneRemoved) -> None:
        if isinstance(payload, DroneEvent):
            await manager.broadcast(GatewayMessage(type="drone_event", data=payload), payload.drone_id)
            return
        if isinstance(payload, DroneRemoved):
            await manager.broadcast(GatewayMessage(type="drone_removed", data=payload), payload.drone_id)
            return
        await manager.broadcast(GatewayMessage(type="drone_status", data=payload), payload.id)

    adapter.subscribe_status(publish)

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        adapter.setup_ros()
        try:
            yield
        finally:
            adapter.shutdown_ros()

    app = FastAPI(title="Mullet Control Gateway", version="0.1.0", lifespan=lifespan)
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
    app.include_router(tiles.router)
    app.include_router(websocket.router)
    return app


app = create_app()
