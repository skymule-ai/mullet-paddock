# Mullet Control Gateway

FastAPI gateway for Mullet Control Center.

## Environment

```text
MULLET_CORS_ORIGINS=http://localhost:5173
```

The gateway always runs the ROS 2 adapter and needs ROS 2 Jazzy with `mullet_interfaces` at
startup, so it runs in Docker (`make sim-dev` or `make ros2-dev` from the repo root). There is
no mock mode.

## Tests

```bash
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]"
.venv/bin/python -m pytest
```

These need no ROS: heartbeats are fed to the adapter by hand. `tests/test_sitl_live.py` flies the
simulator and runs only with `MULLET_SITL_LIVE=1` (`make test-sitl`).

## ROS 2 Mode

`ros2_adapter.py` imports ROS dependencies lazily so the unit tests stay portable.

Discovery in ROS 2 mode is heartbeat-only. The gateway starts with an empty drone list, adds drones when they publish `/mullet/heartbeat` with `mullet_interfaces/msg/DroneHeartbeat`, and removes them when heartbeat becomes stale.

The gateway's timing (broadcast rate, staleness, command timeouts) lives in
`mullet_control_gateway/gateway.yaml`, which documents each value. Every key is required, so a
bad edit stops the gateway at startup; the Docker image picks up an edit on its next build.

Commands go to the paths each heartbeat advertises: `rclpy` action clients for `takeoff`,
`land`, and `return_home` (`mullet_interfaces/action/*`), and `std_srvs/srv/Trigger` clients
for `start_mission` and `hold`. A command returns once `mullet_core` accepts or rejects it,
within `command_timeout_s`; progress arrives through the heartbeat.

For host-networked Docker runs with Fast DDS, the gateway compose file sets `FASTDDS_BUILTIN_TRANSPORTS=UDPv4` by default. Without that override, DDS discovery can show `/mullet/heartbeat` while samples are not delivered across containers.

Dockerized ROS 2 mode expects a local checkout of the shared interface package:

```bash
mkdir -p gateway/vendor
git clone git@github.com:skymule-ai/mullet-interfaces.git gateway/vendor/mullet_interfaces
```

Update that checkout before rebuilding when interface definitions change:

```bash
git -C gateway/vendor/mullet_interfaces pull --ff-only
```

## API

```text
GET  /api/health
GET  /api/drones
GET  /api/drones/{drone_id}
POST /api/drones/{drone_id}/connect
POST /api/drones/{drone_id}/disconnect
POST /api/drones/{drone_id}/takeoff
POST /api/drones/{drone_id}/land
POST /api/drones/{drone_id}/return-home
POST /api/drones/{drone_id}/start-mission    refused unless a framework is READY or PAUSED
POST /api/drones/{drone_id}/hold
GET  /api/drones/{drone_id}/events
GET  /api/drones/{drone_id}/missions
POST /api/drones/{drone_id}/missions/{framework}/load   body: {"spec": {...}}
WS   /ws/drones
WS   /ws/drones/{drone_id}
```
