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

Expected future wiring:

```python
from mullet_msgs.action import Takeoff, Land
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
