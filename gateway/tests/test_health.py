import pytest
from httpx import ASGITransport, AsyncClient

from mullet_control_gateway.main import create_app


@pytest.mark.anyio
async def test_health_returns_ok():
    async with AsyncClient(transport=ASGITransport(app=create_app()), base_url="http://test") as client:
        response = await client.get("/api/health")

    assert response.status_code == 200
    assert response.json()["ok"] is True
    assert response.json()["mode"] == "mock"


@pytest.mark.anyio
async def test_cors_allows_local_frontend():
    async with AsyncClient(transport=ASGITransport(app=create_app()), base_url="http://test") as client:
        response = await client.options(
            "/api/health",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "GET",
            },
        )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"

