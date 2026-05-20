from __future__ import annotations

import os
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field


class Settings(BaseModel):
    mode: Literal["mock", "ros2"] = Field(default="mock")
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:5173"])
    drones_config_path: Path = Field(
        default_factory=lambda: Path(__file__).resolve().parents[2] / "configs" / "drones.example.yaml"
    )


def get_settings() -> Settings:
    mode = os.getenv("MULLET_GATEWAY_MODE", "mock").lower()
    if mode not in {"mock", "ros2"}:
        mode = "mock"

    origins_raw = os.getenv("MULLET_CORS_ORIGINS", "http://localhost:5173")
    origins = [origin.strip() for origin in origins_raw.split(",") if origin.strip()]
    config_path = Path(
        os.getenv(
            "MULLET_DRONES_CONFIG",
            str(Path(__file__).resolve().parents[2] / "configs" / "drones.example.yaml"),
        )
    ).resolve()
    return Settings(mode=mode, cors_origins=origins, drones_config_path=config_path)
