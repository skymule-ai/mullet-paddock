from __future__ import annotations

import os
from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, Field, PositiveFloat, PositiveInt

DEFAULT_TILE_CACHE = Path.home() / ".cache" / "mullet-tiles"
CONFIG_PATH = Path(__file__).with_name("gateway.yaml")


class GatewayConfig(BaseModel):
    """The gateway's timing and event-log length, read from `gateway.yaml`, which documents each value.

    No field has a default, so the numbers live only in the file.
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    broadcast_period_s: PositiveFloat
    drone_stale_after_s: PositiveFloat
    command_timeout_s: PositiveFloat
    load_timeout_s: PositiveFloat
    recording_timeout_s: PositiveFloat
    mission_stale_after_s: PositiveFloat
    recorder_stale_after_s: PositiveFloat
    localization_stale_after_s: PositiveFloat
    event_history: PositiveInt


def load_config(path: Path = CONFIG_PATH) -> GatewayConfig:
    """Reads and validates the gateway's config file.

    Args:
        path: The YAML file. Defaults to the `gateway.yaml` shipped with the package.

    Returns:
        The validated config.

    Raises:
        pydantic.ValidationError: A key is missing, unknown or not a positive number.
    """
    return GatewayConfig.model_validate(yaml.safe_load(path.read_text()))


class Settings(BaseModel):
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:5173"])
    # Map tiles downloaded for offline use; see routes/tiles.py.
    tile_cache_dir: Path = DEFAULT_TILE_CACHE
    config: GatewayConfig


def get_settings() -> Settings:
    origins_raw = os.getenv("MULLET_CORS_ORIGINS", "http://localhost:5173")
    origins = [origin.strip() for origin in origins_raw.split(",") if origin.strip()]
    return Settings(
        cors_origins=origins,
        tile_cache_dir=Path(os.getenv("MULLET_TILE_CACHE", str(DEFAULT_TILE_CACHE))),
        config=load_config(),
    )
