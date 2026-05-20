from __future__ import annotations

from pathlib import Path

import yaml


def load_drone_config(path: Path) -> list[dict]:
    if not path.exists():
        return []
    with path.open("r", encoding="utf-8") as config_file:
        data = yaml.safe_load(config_file) or {}
    drones = data.get("drones", [])
    if not isinstance(drones, list):
        return []
    return [drone for drone in drones if isinstance(drone, dict)]

