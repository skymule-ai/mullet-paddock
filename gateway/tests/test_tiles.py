import pytest
from httpx import ASGITransport, AsyncClient

import mullet_control_gateway.routes.tiles as tiles
from mullet_control_gateway.main import create_app


@pytest.fixture
def cache(tmp_path, monkeypatch):
    monkeypatch.setenv("MULLET_TILE_CACHE", str(tmp_path))
    return tmp_path


@pytest.fixture
async def client(cache):
    async with AsyncClient(transport=ASGITransport(app=create_app()), base_url="http://test") as async_client:
        yield async_client


@pytest.fixture
def upstream(monkeypatch):
    """Records upstream fetches; a tile ending in /0.png does not exist upstream."""
    fetched = []

    def fetch(url: str):
        fetched.append(url)
        if url == tiles.OPENFREEMAP_TILEJSON:
            return b'{"tiles": ["https://tiles.example/v1/{z}/{x}/{y}.pbf"]}'
        return None if url.endswith("/0.png") else f"tile:{url}".encode()

    monkeypatch.setattr(tiles, "_fetch", fetch)
    return fetched


def test_tiles_in_covers_the_box():
    # Zurich at zoom 14: a ~200 m box spans one or two tiles per axis.
    covering = tiles.tiles_in(8.540, 47.370, 8.543, 47.372, 14)
    assert (14, 8580, 5737) in covering  # log-tan Web Mercator formula
    assert 1 <= len(covering) <= 4
    assert tiles.tiles_in(-180.0, -85.0, 180.0, 85.0, 1) == [(1, 0, 0), (1, 0, 1), (1, 1, 0), (1, 1, 1)]


@pytest.mark.anyio
async def test_a_tile_is_fetched_once_then_served_from_disk(client, cache, upstream):
    first = await client.get("/api/tiles/terrain/14/8612/5747")
    second = await client.get("/api/tiles/terrain/14/8612/5747")

    assert first.status_code == second.status_code == 200
    assert first.headers["content-type"] == "image/png"
    assert second.content == first.content
    assert len(upstream) == 1
    assert (cache / "terrain" / "14" / "8612" / "5747.png").exists()


@pytest.mark.anyio
async def test_vector_tiles_use_the_resolved_versioned_url(client, upstream):
    response = await client.get("/api/tiles/vector/3/4/2")

    assert response.content == b"tile:https://tiles.example/v1/3/4/2.pbf"
    await client.get("/api/tiles/vector/3/4/3")
    assert upstream.count(tiles.OPENFREEMAP_TILEJSON) == 1


@pytest.mark.anyio
async def test_missing_and_unreachable_tiles(client, monkeypatch, upstream):
    assert (await client.get("/api/tiles/terrain/1/0/0")).status_code == 204
    assert (await client.get("/api/tiles/terrain/16/0/0")).status_code == 404  # past max zoom
    assert (await client.get("/api/tiles/satellite/1/0/0")).status_code == 404

    def offline(url):
        raise OSError("network is unreachable")

    monkeypatch.setattr(tiles, "_fetch", offline)
    assert (await client.get("/api/tiles/terrain/1/1/1")).status_code == 502
    # What was downloaded before still serves.
    assert (await client.get("/api/tiles/terrain/1/0/0")).status_code == 204


def test_concurrent_first_fetches_of_one_tile_all_succeed(cache, upstream):
    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(8) as pool:
        results = list(pool.map(lambda _: tiles.tile_bytes(cache, "vector", 3, 4, 2), range(32)))
    assert len(set(results)) == 1


@pytest.mark.anyio
async def test_prefetch_downloads_every_provider_and_caps_the_size(client, upstream):
    box = {"west": 8.540, "south": 47.370, "east": 8.543, "north": 47.372}
    result = (await client.post("/api/tiles/prefetch", json={**box, "min_zoom": 13, "max_zoom": 14})).json()

    assert result["failed"] == 0
    assert result["tiles"] == len([url for url in upstream if url != tiles.OPENFREEMAP_TILEJSON])
    too_big = {"west": -10.0, "south": 40.0, "east": 10.0, "north": 50.0, "min_zoom": 10, "max_zoom": 14}
    assert (await client.post("/api/tiles/prefetch", json=too_big)).status_code == 413
    backwards = {**box, "west": 8.6}
    assert (await client.post("/api/tiles/prefetch", json=backwards)).status_code == 422
