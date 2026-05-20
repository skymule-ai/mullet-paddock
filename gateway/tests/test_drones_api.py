import pytest
from httpx import ASGITransport, AsyncClient

from mullet_control_gateway.main import create_app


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

