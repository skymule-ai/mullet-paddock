from __future__ import annotations

import os
from pathlib import Path

from pydantic import BaseModel, Field

DEFAULT_TILE_CACHE = Path.home() / ".cache" / "mullet-tiles"


class Settings(BaseModel):
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:5173"])
    # Map tiles downloaded for offline use; see routes/tiles.py.
    tile_cache_dir: Path = DEFAULT_TILE_CACHE


def get_settings() -> Settings:
    origins_raw = os.getenv("MULLET_CORS_ORIGINS", "http://localhost:5173")
    origins = [origin.strip() for origin in origins_raw.split(",") if origin.strip()]
    return Settings(
        cors_origins=origins,
        tile_cache_dir=Path(os.getenv("MULLET_TILE_CACHE", str(DEFAULT_TILE_CACHE))),
    )
