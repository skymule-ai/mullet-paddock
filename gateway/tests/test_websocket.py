import asyncio
import json
from types import SimpleNamespace

import pytest

from mullet_control_gateway.main import create_app


@pytest.mark.anyio
async def test_fleet_websocket_receives_enveloped_messages():
    app = create_app()
    app.state.adapter._status_from_heartbeat(SimpleNamespace(schema_version=3, drone_id="uav_1"))
    await app.state.adapter._log("uav_1", "info", "operator", "hold accepted")
    sent_messages = []
    receive_messages = asyncio.Queue()
    await receive_messages.put({"type": "websocket.connect"})
    await receive_messages.put({"type": "websocket.disconnect", "code": 1000})

    scope = {
        "type": "websocket",
        "asgi": {"version": "3.0"},
        "scheme": "ws",
        "path": "/ws/drones",
        "raw_path": b"/ws/drones",
        "query_string": b"",
        "headers": [],
        "client": ("testclient", 50000),
        "server": ("testserver", 80),
        "subprotocols": [],
    }

    async def receive():
        return await receive_messages.get()

    async def send(message):
        sent_messages.append(message)

    await asyncio.wait_for(app(scope, receive, send), timeout=1)

    payloads = [json.loads(message["text"]) for message in sent_messages if message["type"] == "websocket.send"]
    assert sent_messages[0]["type"] == "websocket.accept"
    assert payloads[0]["type"] == "gateway_status"
    assert payloads[1]["type"] == "drone_status"
    assert payloads[1]["data"]["id"] == "uav_1"
    # The event log's backlog follows the statuses, so a reload keeps the history.
    assert payloads[2]["type"] == "drone_event"
    assert payloads[2]["data"]["message"] == "hold accepted"
