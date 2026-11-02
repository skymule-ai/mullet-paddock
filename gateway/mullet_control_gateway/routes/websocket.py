from __future__ import annotations

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ..models import GatewayError, GatewayHealth, GatewayMessage

router = APIRouter(tags=["websocket"])


@router.websocket("/ws/drones")
async def fleet_websocket(websocket: WebSocket) -> None:
    app = websocket.app
    manager = app.state.websocket_manager
    adapter = app.state.adapter
    await manager.connect(websocket)
    try:
        await websocket.send_json(
            GatewayMessage(type="gateway_status", data=GatewayHealth(ok=True)).model_dump(mode="json")
        )
        for status in await adapter.list_drones():
            await websocket.send_json(GatewayMessage(type="drone_status", data=status).model_dump(mode="json"))
        for event in adapter.recent_events():
            await websocket.send_json(GatewayMessage(type="drone_event", data=event).model_dump(mode="json"))
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(websocket)


@router.websocket("/ws/drones/{drone_id}")
async def drone_websocket(websocket: WebSocket, drone_id: str) -> None:
    app = websocket.app
    manager = app.state.websocket_manager
    adapter = app.state.adapter
    await manager.connect(websocket, drone_id)
    try:
        try:
            status = await adapter.get_status(drone_id)
            await websocket.send_json(GatewayMessage(type="drone_status", data=status).model_dump(mode="json"))
        except KeyError:
            await websocket.send_json(
                GatewayMessage(
                    type="error",
                    data=GatewayError(message=f"Unknown drone: {drone_id}"),
                ).model_dump(mode="json")
            )
            await websocket.close(code=1008)
            return
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(websocket, drone_id)

