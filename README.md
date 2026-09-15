# Mullet Control Center

Operator-facing web control center for semantic Mullet drone actions.

The browser does not publish PX4 or ROS 2 commands directly. Commands flow through:

```text
Browser UI -> FastAPI gateway -> ROS 2 action/service clients -> mullet_interfaces -> mullet_core -> PX4
```

Mock mode runs without ROS 2, PX4, QGroundControl, `rclpy`, `px4_msgs`, `mullet_core`, or `mullet_interfaces` installed.

## Repository Layout

```text
frontend/   React, Vite, TypeScript operator UI
gateway/    FastAPI gateway with mock and ROS 2 adapters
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

## Operator Workflow

Every drone runs the same four-state supervisor in `mullet_core`:

```text
IDLE --takeoff--> TRANSITION --> HOLD <--start mission / hold--> MISSION
HOLD or MISSION --return home--> TRANSITION --> HOLD (over the takeoff point)
anything armed --land--> TRANSITION --> IDLE
```

The Action Control Center has five buttons: **Takeoff**, **Start mission**, **Hold**,
**Return home**, and **Land**. Land is the only way down and works from any state. The
emergency stop is the RC controller's kill switch, not this UI.

The navigation map (MapLibre GL over OpenStreetMap raster tiles) shows every drone with a
known global position as a heading arrow labelled with its id, plus a trail of its last
~2 minutes. Click an arrow to select that drone. For satellite imagery or an offline tile
server, set `VITE_MAP_TILE_URL` (an XYZ `{z}/{x}/{y}` template) and
`VITE_MAP_TILE_ATTRIBUTION` for the frontend. OpenStreetMap's public tiles are fine for
development but are not meant for heavy use.

**Mission builder** (top bar, or `#/mission-builder`) opens the fleet map full page with a
floating panel. It lists the mission frameworks the selected drone advertises on
`/mullet/mission_status` (e.g. `ergodic`), takes a spec as pasted or uploaded JSON, and
**Deploy** hands it to the framework's `LoadMission` service. Loading never flies: the drone
validates the spec, runs its preflight, and reports each check live in the panel. **Start
mission** stays disabled, and the gateway refuses it, until a framework on that drone reports
`READY` (or `PAUSED`, to resume). A map drawing editor that produces the same spec replaces
the JSON box in a later step.

## Gateway API

REST endpoints:

```text
GET  /api/health
GET  /api/drones
GET  /api/drones/{drone_id}
POST /api/drones/{drone_id}/connect
POST /api/drones/{drone_id}/disconnect
POST /api/drones/{drone_id}/takeoff          body: {"altitude_m": 2.0}
POST /api/drones/{drone_id}/land
POST /api/drones/{drone_id}/return-home
POST /api/drones/{drone_id}/start-mission    refused unless a framework is READY or PAUSED
POST /api/drones/{drone_id}/hold
GET  /api/drones/{drone_id}/events
GET  /api/drones/{drone_id}/missions         the drone's mission frameworks and their preflight
POST /api/drones/{drone_id}/missions/{framework}/load   body: {"spec": {...}}
```

Each drone status also carries `missions`, so the WebSocket streams mission state with the
heartbeat.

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
  | { type: "drone_removed"; data: DroneRemoved }
  | { type: "gateway_status"; data: GatewayHealth }
  | { type: "error"; data: { message: string } };
```

## Mock Mode

`MULLET_GATEWAY_MODE=mock` is the default. The mock adapter exposes three drones, `uav_0`,
`uav_1`, and `uav_2`, starting disconnected in `IDLE` and spaced 5 m apart around PX4 SITL's
default home (47.397971, 8.546164), so mock and SITL fleets show up in the same place.

It simulates the whole workflow with moving positions: takeoff climbs, a mission flies a slow
circle, return home flies back at 2 m/s, and land descends and disarms. It publishes the same
states and `can_*` flags that `mullet_core` would.

That in-process mock needs no ROS and suits UI work and unit tests. For the real thing, the
**live mock** (`make sim-dev`, see [Running Against Dockerized SITL](#running-against-dockerized-sitl))
runs PX4 SITL drones with their own `mullet_core` headless, and the ROS 2 gateway flies them:
states, timings and refusals are the drone's own.

## ROS 2 Integration Notes

`Ros2DroneAdapter` discovers drones from `/mullet/heartbeat` and sends commands with `rclpy`
action clients (takeoff, land, return home) and `std_srvs/Trigger` clients (start mission,
hold), on the paths each heartbeat advertises. A command returns as soon as `mullet_core`
accepts or rejects it; progress arrives through the heartbeat. ROS imports are lazy, so mock
mode never needs them.

For ROS 2 Docker development, `make ros2-dev` builds a Jazzy-based gateway image (the whole MULLET stack is ROS 2 Jazzy), runs it with host networking, copies the local `gateway/vendor/mullet_interfaces` checkout into the image, builds only that shared interface package, installs the gateway into a venv that sees the system `rclpy`, sources `/opt/ros/jazzy/setup.bash`, then sources `/ros_ws/install/setup.bash`. Set `ROS_DOMAIN_ID` in `.env.ros2` to match the drone publisher: `99` for the X500, `42` for the local simulator (`make sim-dev` passes it to the simulator too).

See [Running Against Dockerized SITL](#running-against-dockerized-sitl) for the full bring-up.

The ROS 2 Docker compose file sets `FASTDDS_BUILTIN_TRANSPORTS=UDPv4` by default. This avoids Fast DDS shared-memory transport issues across host-networked Docker containers where topic discovery works but heartbeat samples are not delivered.

The drone must publish `/mullet/heartbeat` using `mullet_interfaces/msg/DroneHeartbeat`. ROS 2 discovery is heartbeat-only: no drones appear until a publisher is active, and stale drones are removed after the heartbeat timeout.

Connect semantics in ROS 2 mode are limited to gateway monitoring. Connect must not arm, enable offboard, publish PX4 commands, or otherwise alter flight state.

## Running Against Dockerized SITL

The sibling `mullet_sitl_sim` repo is the paddock's **live mock**: real PX4 SITL drones (PX4
1.17, like the Pixhawks), each with its own `mullet_core`, on the ROS domain the gateway joins.

### 1. Bring it up

```bash
cp .env.ros2.example .env.ros2   # ROS_DOMAIN_ID (42) is the simulator's domain too
make sim-dev                     # headless sim with its cores, then the ROS 2 gateway
make frontend-dev                # another terminal
make sim-down                    # gateway and simulator down
```

`make sim-dev` runs `$(MULLET_SITL_DIR)/run.sh --headless --config $(SIM_CONFIG) --domain <ROS_DOMAIN_ID>`
(defaults `../mullet_sitl_sim` and `config/paddock.yaml`), which returns once every drone publishes
its heartbeat, then `make ros2-dev`'s gateway. No Gazebo window and no tmux: for those, start the
simulator yourself (`../mullet_sitl_sim/run.sh --config <fleet> --domain 42`) and run `make ros2-dev`.
The default fleet is two X500s; instance `N` gives:

```text
heartbeat       drone_id "uav_N" on the shared /mullet/heartbeat
FMU topics      /uav_N/fmu/in/..., /uav_N/fmu/out/...
actions         /uav_N/{takeoff,land,return_home}
services        /uav_N/{start_mission,hold}
mission input   /uav_N/command  (mullet_interfaces/MissionCommand, VELOCITY or ACCELERATION)
PX4 target      target_system N+1
```

### 2. Check it

Verify in order:

```bash
curl -s localhost:8000/api/health   # mode must be "ros2"; "mock" means MULLET_GATEWAY_MODE did not take
curl -s localhost:8000/api/drones   # uav_1 (and uav_2)
```

An empty drone list means a `ROS_DOMAIN_ID` mismatch or no running `mullet_core`, not a gateway
fault. Discovery is heartbeat-only.

The same bring-up backs an opt-in live test, skipped by default:

```bash
MULLET_SITL_LIVE=1 gateway/.venv/bin/python -m pytest gateway/tests/test_sitl_live.py
```

### 3. Fly it

Connect the drone in the UI, then use the Action Control Center:
Takeoff → Start mission → Hold → Return home → Land. Expected states:

```text
IDLE -> TRANSITION (takeoff) -> HOLD -> MISSION -> HOLD -> TRANSITION (return_home) -> HOLD
     -> TRANSITION (land) -> IDLE
```

`MISSION` follows the drone's `command` topic. Without a mission framework streaming it, the drone
holds in place and the state panel says the command stream is stale. To see it move, run a
mission framework against the drone (the ergodic MPPI's mission container with
`DRONE_ID=uav_1`, then deploy a spec from the Mission Builder), or stream a constant velocity by
hand:

```bash
docker exec -it mullet_px4_sitl bash -lc 'source /scripts/sourcefile.sh && \
  ros2 topic pub -r 20 /uav_1/command mullet_interfaces/msg/MissionCommand \
  "{mode: 1, velocity_ned_mps: [0.5, 0.0, .nan], acceleration_ned_mps2: [.nan, .nan, .nan], yaw_ned_rad: .nan}"'
```

PX4 overrides: `commander disarm -f` in the drone's PX4 shell (the RC kill switch) drops it to
`IDLE`; `commander mode posctl` (a pilot taking over) drops it to a passive `HOLD` without landing.

### Known rough edges

Simulator-side, not fixed here:

- The shipped fleet configs use different domains (`0`, `42`); `run.sh --domain` (what `make sim-dev` uses) overrides them.
- `docker-compose.yml` mounts `../:/home/mattia/WORKSPACE:rw` so the `ws/src/*` symlinks resolve inside the
  container only. The workspace does not build on the host, and that mount path is hardcoded.
- Quitting tmux tears down the simulator.
- The container entrypoint `curl`s an airframe file from GitHub on every boot, so an offline start fails.

## Heartbeat Contract

The gateway consumes `mullet_interfaces/msg/DroneHeartbeat` at `schema_version` 3 on
`/mullet/heartbeat`, published by `mullet_core` at 10 Hz. One message is a full snapshot:
FSM state and the running transition (`active_action`), PX4 nav/arming state, telemetry
validity flags, local position, WGS84 lat/lon/alt, the command paths, and a `can_*`
capability flag per command. The UI trusts those flags over any local guess about what a
drone will accept. A heartbeat with another `schema_version` is flagged in the drone's
`last_error` and the gateway log.

`state_label` is one of four values, mirroring `mullet_core`'s `DroneState` enum:

```text
IDLE   TRANSITION   HOLD   MISSION
```

`frontend/src/features/drones/stateMachine.ts` hard-codes this list. A label missing from
it renders as "Unknown state" in the operator view, so it must be updated in lockstep with
`mullet_core`. Sequencing inside a transition stays internal to the drone and never
reaches the heartbeat.

`px4_failsafe`, which mirrors PX4's own failsafe flag, arrives but is not surfaced in the API
or UI.

The message and the actions are defined in `mullet-interfaces`, which is also where this
repo requests a field or command it needs: the field is added to the IDL, `mullet_core`
populates or serves it, then the gateway and UI read it. A field declared in the IDL but not
populated by the drone arrives here as its default, silently, so confirm the producer side
before building on it.

## Safety Boundary

The frontend only calls semantic gateway endpoints. It must never publish directly to:

```text
/fmu/in/vehicle_command
/fmu/in/trajectory_setpoint
/fmu/in/offboard_control_mode
```

PX4 parameters, calibration, failsafes, and low-level configuration remain managed outside this webapp.

## Testing

```bash
make test
make lint
make build
```

Focused runs:

```bash
cd gateway && .venv/bin/python -m pytest tests/test_drones_api.py
cd frontend && npm test -- --run src/test/droneUtils.test.ts
```

### By hand in mock mode

Mock mode is the default and needs no ROS 2, Docker, or simulator, so it is the cheap loop for
exercising the API. Its three drones start disconnected:

```bash
make gateway-dev &   # or: make dev, which adds the UI on :5173

curl -s localhost:8000/api/health
curl -s localhost:8000/api/drones
curl -sX POST localhost:8000/api/drones/uav_0/connect
curl -sX POST localhost:8000/api/drones/uav_0/takeoff -H 'content-type: application/json' -d '{"altitude_m": 2.0}'
curl -s localhost:8000/api/drones/uav_0            # poll: TRANSITION -> HOLD
curl -sX POST localhost:8000/api/drones/uav_0/start-mission
curl -sX POST localhost:8000/api/drones/uav_0/return-home
curl -sX POST localhost:8000/api/drones/uav_0/land
curl -s localhost:8000/api/drones/uav_0/events
```

Things that fail quietly or waste a run:

- `takeoff` requires a JSON body (`TakeoffRequest`); a bare `POST` returns 422. Every other command
  takes no body.
- A rejected command is still HTTP 200 with `accepted: false`, so assert on the body, not the status.
  `takeoff` before `connect` answers "Drone must be connected first". Only an unknown `drone_id`
  (404) or a bad body (422) is an HTTP error.
- `GET /api/health` reports the *effective* mode. An unrecognized `MULLET_GATEWAY_MODE` silently
  falls back to `mock`.
- `/docs` and `/openapi.json` are served. Read the payload shapes there rather than guessing.
- ROS 2 mode only: a drone disappears from `/api/drones` one second after its last heartbeat.

Future work: generate TypeScript API types from the FastAPI OpenAPI schema once the gateway contract stabilizes.
