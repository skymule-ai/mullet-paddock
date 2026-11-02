"""Opt-in end-to-end test of the ROS 2 gateway against the live simulator (``make sim-dev``).

Skipped unless ``MULLET_SITL_LIVE=1``. Talks to a running gateway in ros2 mode
(``MULLET_GATEWAY_URL``, default http://localhost:8000) whose domain carries mullet-sim's
headless fleet. Takes one drone off, checks that start-mission is refused without a READY mission
framework, loads and starts an ergodic mission when that framework advertises itself on the
drone, then lands.
"""

from __future__ import annotations

import math
import os
import time
from typing import Any

import httpx
import pytest

pytestmark = pytest.mark.skipif(
    os.getenv("MULLET_SITL_LIVE") != "1", reason="needs `make sim-dev` and MULLET_SITL_LIVE=1"
)

URL = os.getenv("MULLET_GATEWAY_URL", "http://localhost:8000")
DRONE = os.getenv("MULLET_SITL_DRONE", "uav_1")
M_PER_DEG = 6371000.0 * math.pi / 180.0
STARTABLE = {"READY", "PAUSED"}


def status(client: httpx.Client) -> dict[str, Any]:
    response = client.get(f"/api/drones/{DRONE}")
    return response.json() if response.status_code == 200 else {}


def wait_for(client: httpx.Client, predicate, timeout_s: float, what: str) -> dict[str, Any]:
    deadline = time.monotonic() + timeout_s
    last: dict[str, Any] = {}
    while time.monotonic() < deadline:
        last = status(client)
        if last and predicate(last):
            return last
        time.sleep(0.5)
    pytest.fail(f"timed out after {timeout_s:.0f} s waiting for {what}; last status: {last}")


def post(client: httpx.Client, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
    response = client.post(f"/api/drones/{DRONE}/{path}", json=body)
    response.raise_for_status()
    return response.json()


def framework(drone: dict[str, Any], name: str = "ergodic") -> dict[str, Any] | None:
    return next((m for m in drone.get("missions", []) if m["framework"] == name), None)


def square_mission(lat: float, lon: float) -> dict[str, Any]:
    """A 30 m square around the drone with one density blob, as the Mission Builder would send."""
    k_lon = M_PER_DEG * math.cos(math.radians(lat))

    def at(north: float, east: float) -> list[float]:
        return [lat + north / M_PER_DEG, lon + east / k_lon]

    return {
        "schema": "ergodic/3",
        "mission_id": "paddock-live",
        "command_mode": "velocity",
        "duration_s": 20,
        "max_altitude_m": 12,
        "vehicle": {
            "radius_m": 0.45, "clearance_m": 0.15, "tracking_allowance_m": 0.2, "max_speed_mps": 1.0,
            "max_accel_mps2": 3.0, "brake_accel_mps2": 3.0, "reaction_time_s": 0.1, "max_vertical_speed_mps": 0.5,
        },
        "area": [at(-15, -15), at(15, -15), at(15, 15), at(-15, 15)],
        "obstacles": [],
        "density": [{
            "mean": [*at(6, 6), 3], "sigma_major_m": 4, "sigma_minor_m": 2, "sigma_vertical_m": 1,
            "bearing_deg": 30, "pitch_deg": 0, "roll_deg": 0, "weight": 1,
        }],
    }


def test_fly_a_simulated_drone_through_the_gateway() -> None:
    with httpx.Client(base_url=URL, timeout=30.0) as client:
        drone = wait_for(client, lambda d: d.get("can_takeoff"), 60, f"{DRONE} discovered and ready to take off")
        assert post(client, "connect")["accepted"]

        # Right after boot mullet_core can advertise can_takeoff while still rejecting takeoff with
        # "PX4 telemetry is not ready", so a fresh `make test-sitl` retries for a few seconds.
        deadline = time.monotonic() + 30
        while not (takeoff := post(client, "takeoff", {"altitude_m": 3.0}))["accepted"]:
            assert time.monotonic() < deadline, takeoff["message"]
            time.sleep(1.0)
        try:
            drone = wait_for(client, lambda d: d["state"] == "HOLD", 60, "HOLD after takeoff")

            ergodic = framework(drone)
            if ergodic is None or ergodic["state"] not in STARTABLE:
                refusal = post(client, "start-mission")
                assert not refusal["accepted"], "start-mission must need a READY mission framework"

            if ergodic is not None:
                spec = square_mission(drone["lat"], drone["lon"])
                assert post(client, "missions/ergodic/load", {"spec": spec})["accepted"]
                drone = wait_for(
                    client,
                    lambda d: (framework(d) or {}).get("mission_id") == spec["mission_id"]
                    and (framework(d) or {}).get("state") in ("READY", "FAULT"),
                    300,
                    "ergodic preflight",
                )
                ergodic = framework(drone)
                assert ergodic["state"] == "READY", f"the drone refused: {ergodic['detail']} {ergodic['preflight']}"
                assert post(client, "start-mission")["accepted"]
                wait_for(client, lambda d: d["state"] == "MISSION", 15, "MISSION")
                time.sleep(5.0)
                assert post(client, "hold")["accepted"]
                wait_for(client, lambda d: d["state"] == "HOLD", 15, "HOLD after hold")
        finally:  # never leave a drone in the air, whatever failed above
            assert post(client, "land")["accepted"]
            wait_for(client, lambda d: d["state"] == "IDLE", 90, "IDLE after land")
