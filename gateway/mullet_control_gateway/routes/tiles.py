"""Map tiles through a disk cache, so a site downloaded once still has its map in the field.

Only sources whose terms allow caching go through here: AWS Terrain Tiles (Terrarium DEM, open
data) and OpenFreeMap (OpenMapTiles vector tiles, including building heights). Satellite
imagery is loaded by the browser directly and is never cached.
"""

from __future__ import annotations

import asyncio
import json
import math
import os
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

from anyio import to_thread
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/tiles", tags=["tiles"])

# OpenFreeMap refuses requests without a descriptive User-Agent.
USER_AGENT = "mullet-paddock-gateway/0.1 (+https://github.com/skymule-ai/mullet-paddock)"
FETCH_TIMEOUT_S = 15.0
PREFETCH_CONCURRENCY = 8
# ponytail: caps a download at a few square kilometres of site; raise it for larger sites.
MAX_PREFETCH_TILES = 5000
OPENFREEMAP_TILEJSON = "https://tiles.openfreemap.org/planet"
TERRARIUM_TEMPLATE = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"


@dataclass(frozen=True)
class Provider:
    media_type: str
    extension: str
    max_zoom: int  # MapLibre overzooms past it.


PROVIDERS = {
    "terrain": Provider("image/png", "png", 15),
    "vector": Provider("application/x-protobuf", "pbf", 14),
}


class PrefetchRequest(BaseModel):
    """A WGS84 bounding box and the zoom range to download for offline use."""

    west: float = Field(ge=-180.0, le=180.0)
    south: float = Field(ge=-85.0, le=85.0)
    east: float = Field(ge=-180.0, le=180.0)
    north: float = Field(ge=-85.0, le=85.0)
    min_zoom: int = Field(default=10, ge=0, le=22)
    max_zoom: int = Field(default=18, ge=0, le=22)


class PrefetchResult(BaseModel):
    tiles: int
    failed: int


def _fetch(url: str) -> bytes | None:
    """GETs `url`; `None` when upstream has no such tile. Network errors raise `OSError`."""
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(request, timeout=FETCH_TIMEOUT_S) as response:
            return response.read()
    except urllib.error.HTTPError as exc:
        if exc.code in (204, 404):
            return None
        raise


def _write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    # Unique per write: concurrent fetches of the same file must not share a temporary.
    temporary = path.with_name(f".{path.name}.{uuid4().hex}.tmp")
    temporary.write_bytes(data)
    os.replace(temporary, path)


def _template(cache: Path, provider: str) -> str:
    """The upstream URL template; OpenFreeMap's is versioned, so resolve it once and keep it."""
    if provider == "terrain":
        return TERRARIUM_TEMPLATE
    tilejson = cache / provider / "tilejson.json"
    if not tilejson.exists():
        data = _fetch(OPENFREEMAP_TILEJSON)
        if data is None:
            raise OSError("OpenFreeMap has no TileJSON")
        _write(tilejson, data)
    return json.loads(tilejson.read_text())["tiles"][0]


def tile_bytes(cache: Path, provider: str, z: int, x: int, y: int) -> bytes:
    """
    One tile from the cache, fetched and stored on a miss.

    Args:
        cache: Cache root directory.
        provider: A `PROVIDERS` key.
        z: Zoom level.
        x: Tile column.
        y: Tile row.

    Returns:
        The tile; empty when upstream has none, which is cached too so it stays known offline.

    Raises:
        OSError: The tile is not cached and upstream is unreachable.
    """
    path = cache / provider / str(z) / str(x) / f"{y}.{PROVIDERS[provider].extension}"
    if path.exists():
        return path.read_bytes()
    data = _fetch(_template(cache, provider).format(z=z, x=x, y=y)) or b""
    _write(path, data)
    return data


def tiles_in(west: float, south: float, east: float, north: float, zoom: int) -> list[tuple[int, int, int]]:
    """
    The Web Mercator tiles covering a bounding box at one zoom.

    Returns:
        `(z, x, y)` triples.
    """
    count = 2**zoom

    def column(lon: float) -> int:
        return min(count - 1, max(0, int((lon + 180.0) / 360.0 * count)))

    def row(lat: float) -> int:
        y = (1.0 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2.0
        return min(count - 1, max(0, int(y * count)))

    return [
        (zoom, x, y)
        for x in range(column(west), column(east) + 1)
        for y in range(row(north), row(south) + 1)
    ]


def _cache(request: Request) -> Path:
    return request.app.state.settings.tile_cache_dir


@router.get("/{provider}/{z}/{x}/{y}")
async def tile(provider: str, z: int, x: int, y: int, request: Request) -> Response:
    source = PROVIDERS.get(provider)
    if source is None or not 0 <= z <= source.max_zoom or not (0 <= x < 2**z and 0 <= y < 2**z):
        raise HTTPException(status_code=404, detail="No such tile")
    try:
        data = await to_thread.run_sync(tile_bytes, _cache(request), provider, z, x, y)
    except OSError as exc:
        raise HTTPException(status_code=502, detail=f"{provider} tile not cached and upstream unreachable: {exc}") from exc
    if not data:
        return Response(status_code=204)
    return Response(content=data, media_type=source.media_type, headers={"Cache-Control": "public, max-age=86400"})


@router.post("/prefetch", response_model=PrefetchResult)
async def prefetch(payload: PrefetchRequest, request: Request) -> PrefetchResult:
    """Downloads every provider's tiles over a site so its map works without a network."""
    if payload.west >= payload.east or payload.south >= payload.north or payload.min_zoom > payload.max_zoom:
        raise HTTPException(status_code=422, detail="Empty bounding box or zoom range")
    jobs = [
        (provider, tile_id)
        for provider, source in PROVIDERS.items()
        for zoom in range(payload.min_zoom, min(payload.max_zoom, source.max_zoom) + 1)
        for tile_id in tiles_in(payload.west, payload.south, payload.east, payload.north, zoom)
    ]
    if len(jobs) > MAX_PREFETCH_TILES:
        raise HTTPException(
            status_code=413, detail=f"{len(jobs)} tiles exceed the {MAX_PREFETCH_TILES}-tile download cap"
        )
    cache = _cache(request)
    limit = asyncio.Semaphore(PREFETCH_CONCURRENCY)

    async def fetch(provider: str, tile_id: tuple[int, int, int]) -> bool:
        async with limit:
            try:
                await to_thread.run_sync(tile_bytes, cache, provider, *tile_id)
                return True
            except (OSError, ValueError, KeyError):
                return False

    results = await asyncio.gather(*(fetch(provider, tile_id) for provider, tile_id in jobs))
    return PrefetchResult(tiles=len(jobs), failed=results.count(False))
