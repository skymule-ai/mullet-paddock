# Mullet Control Center

Operator-facing web control center for semantic Mullet drone actions.

The browser does not publish PX4 or ROS 2 commands directly. Commands flow through:

```text
Browser UI -> FastAPI gateway -> ROS 2 action adapter -> mullet_interfaces actions -> mullet_core -> PX4
```

The first milestone is mock-first. It runs without ROS 2, PX4, QGroundControl, `rclpy`, `px4_msgs`, `mullet_core`, `mullet_interfaces`, or mullet action packages installed.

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

Run the gateway in ROS 2 mode with Docker:

```bash
cp .env.ros2.example .env.ros2
mkdir -p gateway/vendor
git clone git@github.com:skymule-ai/mullet-interfaces.git gateway/vendor/mullet_interfaces
# Edit .env.ros2 so ROS_DOMAIN_ID matches the drone publisher if needed.
make ros2-dev
```

If `gateway/vendor/mullet_interfaces` already exists, update it before rebuilding:

```bash
git -C gateway/vendor/mullet_interfaces pull --ff-only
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

ROS imports are lazy and real action clients are not wired yet. Once action definitions are available, wire `rclpy` action clients for semantic actions such as takeoff and land.

For ROS 2 Docker development, `make ros2-dev` builds a Humble-based gateway image, runs it with host networking, copies the local `gateway/vendor/mullet_interfaces` checkout into the image, builds only that shared interface package, sources `/opt/ros/humble/setup.bash`, then sources `/ros_ws/install/setup.bash`. Set `ROS_DOMAIN_ID` in `.env.ros2` to match the drone publisher. For the local `mullet_sitl_sim` x500 MPPI config, use `ROS_DOMAIN_ID=42`.

When running the gateway against `/home/mattia/Documents/mullet_sitl_sim`, start the simulator first:

```bash
cd /home/mattia/Documents/mullet_sitl_sim
CONFIG_PATH=config/drones_x500_mppi.yaml ./run.sh
```

Then start the gateway and frontend from this repo:

```bash
make ros2-dev
make frontend-dev
```

The ROS 2 Docker compose file sets `FASTDDS_BUILTIN_TRANSPORTS=UDPv4` by default. This avoids Fast DDS shared-memory transport issues across host-networked Docker containers where topic discovery works but heartbeat samples are not delivered.

The drone must publish `/mullet/heartbeat` using `mullet_interfaces/msg/DroneHeartbeat`. The topic name is stable; only the ROS interface package name moved from `mullet_core` to `mullet_interfaces`. ROS 2 discovery is heartbeat-only: no drones appear until a publisher is active, and stale drones are removed after the heartbeat timeout.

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
