import asyncio

import pytest
from httpx import ASGITransport, AsyncClient

from mullet_control_gateway.adapters.ros2_adapter import Ros2DroneAdapter
from mullet_control_gateway.main import create_app
from mullet_control_gateway.settings import Settings


@pytest.fixture
async def client():
    async with AsyncClient(transport=ASGITransport(app=create_app()), base_url="http://test") as async_client:
        yield async_client


@pytest.mark.anyio
async def test_mock_drone_list_includes_uav_0(client: AsyncClient):
    response = await client.get("/api/drones")

    assert response.status_code == 200
    drones = response.json()
    assert drones[0]["id"] == "uav_0"
    assert drones[0]["state"] == "READY"


@pytest.mark.anyio
async def test_connect_does_not_change_px4_state(client: AsyncClient):
    response = await client.post("/api/drones/uav_0/connect")

    assert response.status_code == 200
    assert response.json()["accepted"] is True
    status = (await client.get("/api/drones/uav_0")).json()
    assert status["connected"] is True
    assert status["armed"] is False
    assert status["offboard"] is False


@pytest.mark.anyio
async def test_takeoff_and_emergency_land_return_accepted(client: AsyncClient):
    await client.post("/api/drones/uav_0/connect")
    takeoff = await client.post("/api/drones/uav_0/takeoff", json={"altitude_m": 2.0})
    land = await client.post("/api/drones/uav_0/land", json={"reason": "operator_request", "emergency": True})

    assert takeoff.status_code == 200
    assert takeoff.json()["accepted"] is True
    assert land.status_code == 200
    assert land.json()["accepted"] is True
    assert land.json()["action"] == "emergency_land"


@pytest.mark.anyio
async def test_conflicting_takeoff_is_rejected(client: AsyncClient):
    await client.post("/api/drones/uav_0/connect")
    first = await client.post("/api/drones/uav_0/takeoff", json={"altitude_m": 2.0})
    second = await client.post("/api/drones/uav_0/takeoff", json={"altitude_m": 2.0})

    assert first.json()["accepted"] is True
    assert second.json()["accepted"] is False
    assert "already active" in second.json()["message"]


@pytest.mark.anyio
async def test_enable_and_disable_offboard_flow(client: AsyncClient):
    await client.post("/api/drones/uav_0/connect")

    enable = await client.post("/api/drones/uav_0/enable-offboard")
    assert enable.status_code == 200
    assert enable.json()["accepted"] is True
    assert enable.json()["action"] == "enable_offboard"

    await asyncio.sleep(1.1)
    enabled_status = (await client.get("/api/drones/uav_0")).json()
    assert enabled_status["state"] == "OFFBOARD_HOLD"
    assert enabled_status["offboard"] is True
    assert enabled_status["armed"] is False

    disable = await client.post("/api/drones/uav_0/disable-offboard")
    assert disable.status_code == 200
    assert disable.json()["accepted"] is True
    assert disable.json()["action"] == "disable_offboard"

    await asyncio.sleep(0.7)
    disabled_status = (await client.get("/api/drones/uav_0")).json()
    assert disabled_status["state"] == "READY"
    assert disabled_status["offboard"] is False
    assert disabled_status["armed"] is False


@pytest.mark.anyio
async def test_offboard_actions_reject_invalid_states(client: AsyncClient):
    disconnected_enable = await client.post("/api/drones/uav_0/enable-offboard")
    assert disconnected_enable.status_code == 200
    assert disconnected_enable.json()["accepted"] is False
    assert "connected" in disconnected_enable.json()["message"]

    await client.post("/api/drones/uav_0/connect")
    invalid_disable = await client.post("/api/drones/uav_0/disable-offboard")
    assert invalid_disable.status_code == 200
    assert invalid_disable.json()["accepted"] is False
    assert "OFFBOARD_HOLD" in invalid_disable.json()["message"]


@pytest.mark.anyio
async def test_ros2_offboard_actions_are_clear_placeholders():
    adapter = Ros2DroneAdapter(Settings(mode="ros2"))

    enable = await adapter.enable_offboard("uav_0")
    disable = await adapter.disable_offboard("uav_0")

    assert enable.accepted is False
    assert enable.action == "enable_offboard"
    assert "not wired" in enable.message
    assert disable.accepted is False
    assert disable.action == "disable_offboard"
    assert "not wired" in disable.message


@pytest.mark.anyio
async def test_cancel_with_no_active_action_is_clear_noop(client: AsyncClient):
    response = await client.post("/api/drones/uav_0/cancel")

    assert response.status_code == 200
    assert response.json()["accepted"] is False
    assert response.json()["message"] == "No active action to cancel"


@pytest.mark.anyio
async def test_events_endpoint_returns_events(client: AsyncClient):
    await client.post("/api/drones/uav_0/connect")
    response = await client.get("/api/drones/uav_0/events")

    assert response.status_code == 200
    assert response.json()[0]["message"] == "Connected to mock drone telemetry"
