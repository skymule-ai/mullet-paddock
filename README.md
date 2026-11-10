# Mullet Control Center

Operator-facing web control center for semantic Mullet drone actions.

The browser does not publish PX4 or ROS 2 commands directly. Commands flow through:

```text
Browser UI -> FastAPI gateway -> ROS 2 action/service clients -> mullet_interfaces -> mullet_core -> PX4
```

There is no mock mode. Development flies the sibling `mullet-sim` (real PX4 SITL with `mullet_core`)
through the same ROS 2 gateway a real drone uses; only `ROS_DOMAIN_ID` differs.

## Repository Layout

```text
frontend/   React, Vite, TypeScript operator UI
gateway/    FastAPI gateway with the ROS 2 adapter
docker/     ROS 2 gateway Dockerfile and compose file
```

## Quick Start

Install dependencies locally:

```bash
make install
```

Fly the simulator (needs `../mullet-sim` and Docker):

```bash
cp .env.ros2.example .env.ros2
mkdir -p gateway/vendor
git clone git@github.com:skymule-ai/mullet-interfaces.git gateway/vendor/mullet_interfaces
make sim-dev          # headless SITL fleet with mullet_core, then the ROS 2 gateway
make frontend-dev     # another terminal
```

Against the real fleet, set `ROS_DOMAIN_ID=0` in `.env.ros2` (every mullet drone is on domain 0; the
simulator stays on 42, so simulated and real drones never mix) and run `make ros2-dev`, or `make dev`
for the gateway and the frontend together in one terminal; once both answer it prints the UI link
and opens it in the default browser (`make dev NO_OPEN=1` only prints it).

If `gateway/vendor/mullet_interfaces` already exists, update it before rebuilding:

```bash
git -C gateway/vendor/mullet_interfaces pull --ff-only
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

The Commands card has five buttons: **Takeoff**, **Start mission**, **Hold**,
**Return home**, and **Land**. Land is the only way down and works from any state. The
emergency stop is the RC controller's kill switch, not this UI. The buttons never move: the next
command in a normal flight is white, and anything blocked or automatic is written above them.

One map (MapLibre GL) sits behind both pages, under floating cards, and keeps its camera when
you switch page in the left rail: **Fly** (`#/`) and **Plan** (`#/mission-builder`). It shows every
drone with a known global position as a heading arrow labelled with its id, plus a trail of its
last ~2 minutes; the selected drone's label adds its coordinates. Click an arrow to select that
drone. The basemap comes from free sources through the gateway's tile cache
(`frontend/src/features/missions/mapStyle.ts`): OpenFreeMap vector tiles (roads, water,
buildings with heights, city and street names) and AWS Terrain Tiles for 3D terrain. Esri
World Imagery is an optional, online-only satellite layer: its terms do not allow caching it.

**Plan** (left rail, or `#/mission-builder`) opens the Mission Builder on the map with a floating
panel. Pick a drone discovered from its heartbeat, or **Offline (no drone)** to build a mission
anywhere and download it, then a framework. A framework the drone does not advertise on
`/mullet/mission_status`, or advertises at another spec schema, is greyed out and its tooltip
says to update the drone. Under a framework, **Previous missions** lists the specs that drone
accepted before (the drone keeps them): inspect one, edit a copy, or load it again.

The ergodic builder (`ergodic/3`, single robot) works in four steps over the map:

1. **Environment**: drag a rectangle, or click polygon points (click the first point or press
   Enter to close). Drag corners to resize, the orange knob to rotate, the centre to move, and an
   edge midpoint to add a vertex; double-click a vertex to remove it (never below three).
2. **Obstacles**: rectangles, circles and polygons with a height each; double-click a centre to
   delete. With **Map buildings as obstacles** (on by default) every basemap building touching
   the environment becomes an obstacle at its mapped height, refreshed whenever the environment
   changes. Buildings are read from the tiles on screen, so keep the environment in view at
   street zoom. Fills are clipped against the environment for display only; the drone does the
   avoiding.
3. **Density**: click to place Gaussians and drag their handles (sigma and bearing), or generate a
   random mixture (count, sigma range, altitude range). Each Gaussian shows its major and minor
   axes, a solid 1-sigma and a dashed 2-sigma ring, and a heatmap follows every edit.
4. **Mission**: id, command mode (`trajectory`/`velocity`/`acceleration` planar, or
   `trajectory_3d`/`velocity_3d`/`acceleration_3d`), duration, ceiling and vehicle limits, then
   **Deploy**. The `trajectory` modes, the default, send PX4 the planned position with velocity
   feedforward so its position loop corrects the drone's tracking error.

Undo/redo (Ctrl+Z / Ctrl+Shift+Z), erase all, open and download a spec file, and **Download
this area for offline use** (basemap and terrain tiles into the gateway cache) are in the
toolbar. The **3D view** adds terrain, 3D buildings, obstacle extrusions (amber when a 3D
mission can fly over them under the ceiling), the ceiling and the density in altitude. It keeps
the camera's centre and zoom when switching. In 3D, each obstacle carries a knob on top of its
extrusion: drag it up or down to set the height (one undo step per drag). Each density blob is an
ellipsoid with a dashed ground projection, a dashed drop line and a centre dot (no heatmap in 3D).
Click the dot or the blob's outline to select it; only the selected blob shows its gizmo, so
panning and clicking around never move a blob. The gizmo works in the fixed north/east/up frame:
drag an N, E or Up arrow to move the blob along it, or a red, green or blue ring to rotate it
around north, east or up. White tips on the blob's own axes stretch each sigma. Click the empty
map or press Escape to deselect. Blobs are placed on the ground in 2D first and lifted in 3D. Orbit with Ctrl + middle-drag (or right-drag),
or with the navigator in the top-right corner: zoom buttons, and a compass that resets north
on click and turns and tilts the view on drag. All
drawing happens in metres around an anchor with PX4's own azimuthal-equidistant projection
(`features/missions/geo.ts`), and the spec is written in WGS84 for the drone to project around
its EKF origin. The builder warns about what the drone would refuse; the drone decides.

Loading never flies: the drone validates the spec, runs its preflight, and reports each check
live in the panel. **Start mission** stays disabled, and the gateway refuses it, until a
framework on that drone reports `READY` (or `PAUSED`, to resume); the ergodic framework also
refuses to start unless the drone is inside the environment, clear of the safety margin.

## Gateway API

REST endpoints:

```text
GET  /api/health
GET  /api/drones
GET  /api/drones/{drone_id}
POST /api/drones/{drone_id}/takeoff          body: {"altitude_m": 2.0}
POST /api/drones/{drone_id}/land
POST /api/drones/{drone_id}/return-home
POST /api/drones/{drone_id}/start-mission    refused unless a framework is READY or PAUSED
POST /api/drones/{drone_id}/hold
GET  /api/drones/{drone_id}/missions         the drone's mission frameworks and their preflight
POST /api/drones/{drone_id}/missions/{framework}/load   body: {"spec": {...}}
GET  /api/drones/{drone_id}/missions/{framework}/stored the specs the framework accepted, newest first
GET  /api/tiles/{terrain|vector}/{z}/{x}/{y}          map tiles through the disk cache
POST /api/tiles/prefetch                               body: {"west","south","east","north"}
```

The tile cache lives in `MULLET_TILE_CACHE` (`.tile-cache/` in Docker). A tile is fetched once
and served from disk afterwards; `prefetch` downloads a site's tiles up to zoom 15 for the
field and refuses more than 5000 tiles.

Each drone status also carries `missions`, so the WebSocket streams mission state with the
heartbeat.

WebSocket endpoints:

```text
WS /ws/drones
WS /ws/drones/{drone_id}
```

On connect, `/ws/drones` sends the gateway status, every drone's status, then the event log
(`event_history` in `gateway.yaml`, oldest first). Events cover every command's outcome,
whichever client sent it, plus state, arming and PX4 nav changes, mission framework states,
recording on/off, and drones found and lost.

WebSocket messages use an envelope:

```ts
type GatewayMessage =
  | { type: "drone_status"; data: DroneStatus }
  | { type: "drone_event"; data: DroneEvent }
  | { type: "drone_removed"; data: DroneRemoved }
  | { type: "gateway_status"; data: GatewayHealth }
  | { type: "error"; data: { message: string } };
```

## ROS 2 Integration Notes

`Ros2DroneAdapter` discovers drones from `/mullet/heartbeat` and sends commands with `rclpy`
action clients (takeoff, land, return home) and `std_srvs/Trigger` clients (start mission,
hold), on the paths each heartbeat advertises. A command returns as soon as `mullet_core`
accepts or rejects it; progress arrives through the heartbeat. ROS imports are lazy, so the
unit tests (`make test`) need no ROS.

For ROS 2 Docker development, `make ros2-dev` builds a Jazzy-based gateway image (the whole MULLET stack is ROS 2 Jazzy), runs it with host networking, copies the local `gateway/vendor/mullet_interfaces` checkout into the image, builds only that shared interface package, installs the gateway into a venv that sees the system `rclpy`, sources `/opt/ros/jazzy/setup.bash`, then sources `/ros_ws/install/setup.bash`. Set `ROS_DOMAIN_ID` in `.env.ros2` to match the drone publisher: `0` for the real fleet, `42` for the local simulator (`make sim-dev` passes it to the simulator too).

See [Running Against Dockerized SITL](#running-against-dockerized-sitl) for the full bring-up.

The ROS 2 Docker compose file sets `FASTDDS_BUILTIN_TRANSPORTS=UDPv4` by default. This avoids Fast DDS shared-memory transport issues across host-networked Docker containers where topic discovery works but heartbeat samples are not delivered.

The drone must publish `/mullet/heartbeat` using `mullet_interfaces/msg/DroneHeartbeat`. ROS 2 discovery is heartbeat-only: no drones appear until a publisher is active, and stale drones are removed after the heartbeat timeout.

## Running Against Dockerized SITL

The sibling `mullet-sim` repo is the paddock's development fleet: real PX4 SITL drones (PX4
1.17, like the Pixhawks), each with its own `mullet_core`, on the ROS domain the gateway joins.

### 1. Bring it up

```bash
cp .env.ros2.example .env.ros2   # ROS_DOMAIN_ID (42) is the simulator's domain too
make sim-dev                     # headless sim with its cores, then the ROS 2 gateway
make frontend-dev                # another terminal
make sim-down                    # gateway and simulator down
```

`make sim-dev` runs `$(MULLET_SITL_DIR)/run.sh --headless --config $(SIM_CONFIG) --domain <ROS_DOMAIN_ID>`
(defaults `../mullet-sim` and `config/paddock.yaml`), which returns once every drone publishes
its heartbeat, then `make ros2-dev`'s gateway. No Gazebo window and no tmux: for those, start the
simulator yourself (`../mullet-sim/run.sh --config <fleet> --domain 42`) and run `make ros2-dev`.
The default fleet is two X500s; instance `N` gives:

```text
heartbeat       drone_id "uav_N" on the shared /mullet/heartbeat
FMU topics      /uav_N/fmu/in/..., /uav_N/fmu/out/...
actions         /uav_N/{takeoff,land,return_home}
services        /uav_N/{start_mission,hold}
mission input   /uav_N/command  (mullet_interfaces/MissionCommand, VELOCITY or ACCELERATION)
PX4 target      target_system N+1
```

Real drones follow the same scheme: mullet<N> is `uav_N`, with everything it publishes under
`/uav_N` (only the fleet-level `/mullet/*` topics are shared).

### 2. Check it

Verify in order:

```bash
curl -s localhost:8000/api/health
curl -s localhost:8000/api/drones   # uav_1 (and uav_2)
```

An empty drone list means a `ROS_DOMAIN_ID` mismatch or no running `mullet_core`, not a gateway
fault. Discovery is heartbeat-only.

The same bring-up backs a live test. `make test-sitl` brings the simulator and a detached gateway
up, runs it and tears everything down; against an already running `make sim-dev`:

```bash
MULLET_SITL_LIVE=1 gateway/.venv/bin/python -m pytest gateway/tests/test_sitl_live.py
```

### 3. Fly it

Select the drone in the UI, then use the Commands card:
Takeoff → Start mission → Hold → Return home → Land. Expected states:

```text
IDLE -> TRANSITION (takeoff) -> HOLD -> MISSION -> HOLD -> TRANSITION (return_home) -> HOLD
     -> TRANSITION (land) -> IDLE
```

`MISSION` follows the drone's `command` topic. Without a mission framework streaming it, the drone
holds in place and the state panel says the command stream is stale. To see it move, run a
mission framework against the drone (the ergodic MPPI's mission container with
`DRONE_ID=uav_1`, then deploy a spec from the Mission Builder), or stream a constant velocity by
hand. The paddock never launches a framework: each one owns its tests, and the paddock only waits
for its confirmation (a `READY` mission status after the framework's own preflight) before
`start-mission`. Without one, Mission Builder has nothing to deploy to.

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
/uav_N/fmu/in/vehicle_command
/uav_N/fmu/in/trajectory_setpoint
/uav_N/fmu/in/offboard_control_mode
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

### By hand against the sim

With `make sim-dev` up, the fleet is `uav_1` and `uav_2`:

```bash
curl -s localhost:8000/api/health
curl -s localhost:8000/api/drones
curl -sX POST localhost:8000/api/drones/uav_1/takeoff -H 'content-type: application/json' -d '{"altitude_m": 3.0}'
curl -s localhost:8000/api/drones/uav_1            # poll: TRANSITION -> HOLD
curl -sX POST localhost:8000/api/drones/uav_1/return-home
curl -sX POST localhost:8000/api/drones/uav_1/land
```

Things that fail quietly or waste a run:

- `takeoff` requires a JSON body (`TakeoffRequest`); a bare `POST` returns 422. Every other command
  takes no body.
- A rejected command is still HTTP 200 with `accepted: false`, so assert on the body, not the status.
  Only an unknown `drone_id` (404) or a bad body (422) is an HTTP error.
- `/docs` and `/openapi.json` are served. Read the payload shapes there rather than guessing.
- A drone disappears from `/api/drones` one second after its last heartbeat.

Future work: generate TypeScript API types from the FastAPI OpenAPI schema once the gateway contract stabilizes.
