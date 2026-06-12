# Mullet Control Gateway

FastAPI gateway for Mullet Control Center.

## Environment

```text
MULLET_GATEWAY_MODE=mock
MULLET_CORS_ORIGINS=http://localhost:5173
MULLET_DRONES_CONFIG=../configs/drones.example.yaml
```

Supported modes:

```text
mock
ros2
```

Mock is the default.

## Run

```bash
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]"
.venv/bin/python -m uvicorn mullet_control_gateway.main:app --reload --host 0.0.0.0 --port 8000
```

## Mock Mode

Mock mode starts without ROS 2 dependencies and exposes `uav_0`. It supports connect, disconnect, takeoff, land, emergency land, cancel, status updates, and events.

## ROS 2 Mode

ROS 2 mode is a placeholder boundary for the next milestone. `ros2_adapter.py` must import ROS dependencies lazily so mock mode remains portable.

Discovery in ROS 2 mode is heartbeat-only. The gateway starts with an empty drone list, adds drones when they publish `/mullet/heartbeat` with `mullet_interfaces/msg/DroneHeartbeat`, and removes them when heartbeat becomes stale.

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

Expected future wiring:

```python
from mullet_interfaces.action import Takeoff, Land
```

Then create `rclpy` action clients for configured action names such as:

```text
/uav_0/takeoff
/uav_0/land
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
POST /api/drones/{drone_id}/cancel
GET  /api/drones/{drone_id}/events
WS   /ws/drones
WS   /ws/drones/{drone_id}
```
