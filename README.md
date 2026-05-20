# Mullet Control Center

Operator-facing web control center for semantic Mullet drone actions.

The browser does not publish PX4 or ROS 2 commands directly. Commands flow through:

```text
Browser UI -> FastAPI gateway -> ROS 2 action adapter -> mullet_core -> PX4
```

The first milestone is mock-first. It runs without ROS 2, PX4, QGroundControl, `rclpy`, `px4_msgs`, `mullet_core`, or mullet action packages installed.

## Repository Layout

```text
frontend/   React, Vite, TypeScript operator UI
gateway/    FastAPI gateway with mock and ROS 2 adapter boundary
configs/    Example drone config
docker/     Development Dockerfiles and compose file
```

## Quick Start

Install dependencies locally:

```bash
make install
```

Run with Docker in mock mode:

```bash
make dev
```

Or run services separately:

```bash
make gateway-dev
make frontend-dev
```

The gateway listens on `http://localhost:8000`.
The frontend listens on `http://localhost:5173`.

## Gateway API

REST endpoints:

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
```

WebSocket endpoints:

```text
WS /ws/drones
WS /ws/drones/{drone_id}
```

WebSocket messages use an envelope:

```ts
type GatewayMessage =
  | { type: "drone_status"; data: DroneStatus }
  | { type: "drone_event"; data: DroneEvent }
  | { type: "gateway_status"; data: GatewayHealth }
  | { type: "error"; data: { message: string } };
```

## Mock Mode

`MULLET_GATEWAY_MODE=mock` is the default. The mock adapter exposes:

```text
id: uav_0
namespace: /uav_0
state: READY
armed: false
offboard: false
local_position_valid: true
```

It simulates connect, takeoff, land, emergency land, cancellation, status updates, and event streaming.

## ROS 2 Integration Notes

`Ros2DroneAdapter` is intentionally a boundary skeleton in this milestone.

It loads configured drone metadata from `configs/drones.example.yaml`, but ROS imports are lazy and real action clients are not wired yet. Once action definitions are available, wire `rclpy` action clients for semantic actions such as takeoff and land.

Connect semantics in ROS 2 mode are limited to gateway monitoring and reachability checks. Connect must not arm, enable offboard, publish PX4 commands, or otherwise alter flight state.

## Safety Boundary

The frontend only calls semantic gateway endpoints. It must never publish directly to:

```text
/fmu/in/vehicle_command
/fmu/in/trajectory_setpoint
/fmu/in/offboard_control_mode
```

PX4 parameters, calibration, failsafes, and low-level configuration remain managed outside this webapp.

## Development Checks

```bash
make test
make lint
make build
```

Future work: generate TypeScript API types from the FastAPI OpenAPI schema once the gateway contract stabilizes.

