# CLAUDE.md

Guidance for AI coding sessions working in this repository.

## What this is

`mullet-paddock` (the "Mullet Control Center") is the operator-facing ground station for
Mullet drones: a FastAPI gateway plus a React/Vite/TypeScript UI. The browser never speaks
ROS 2 or PX4 directly. Every command travels:

```text
Browser UI -> FastAPI gateway -> ROS 2 action adapter -> mullet_interfaces actions -> mullet_core -> PX4
```

Sibling repos in the same workspace:

- `mullet-interfaces` — shared ROS 2 action/msg IDL (`Takeoff`, `Land`, `ReturnHome`;
  `DroneHeartbeat` msg). `start_mission` and `hold` are `std_srvs/srv/Trigger` services. Vendored into the ROS 2
  Docker image at `gateway/vendor/mullet_interfaces`. It is the stack's wire contract and
  the place this repo asks for data it does not have; its `README.md` describes how.
- `mullet-core` — the C++ PX4 offboard supervisor that publishes the heartbeat this gateway
  consumes and serves the actions it calls.

**Safety boundary**: the frontend calls semantic gateway endpoints only. Nothing here may
publish to `/uav_N/fmu/in/vehicle_command`, `/uav_N/fmu/in/trajectory_setpoint`, or
`/uav_N/fmu/in/offboard_control_mode` (any drone N). PX4 parameters, calibration, and failsafes are managed
outside this webapp.

## Architecture

- `gateway/mullet_control_gateway/` — FastAPI app (`main.py`), `routes/` (drones,
  websocket, health, tiles), `models.py` (Pydantic `DroneStatus`/`DroneEvent`/`ActionResponse`),
  `websocket_manager.py`, `settings.py` (env settings, and `GatewayConfig` loaded from `gateway.yaml`:
  the broadcast rate, staleness, command timeouts and event-log length, every key required).
- `gateway/mullet_control_gateway/adapters/` — `ros2_adapter.py` holds `Ros2DroneAdapter`, the one
  adapter: routes call it directly through `app.state.adapter`. It is built on `messages.py` (pure
  ROS message → model conversion, `EXPECTED_SCHEMA_VERSION`), `registry.py` (per-drone state and
  `ExpiringCache` for the side channels) and `ros_runtime.py` (`RosRuntime`: the rclpy node,
  subscriptions, client cache and spin thread; the only place rclpy objects are made).
  The adapter also keeps the fleet's event log (`_log`, `recent_events`): every command's outcome
  (`routes/drones.py` `run_command`, whoever sent it), state, arming and PX4 nav changes
  (`messages.status_changes`), mission framework states (`messages.mission_change`), recording
  on/off, and drones found and lost. Each event goes out as `drone_event`, and `/ws/drones` replays
  the log to a browser that connects.
- `frontend/src/features/drones/` — `droneStore.ts` (state), `droneTypes.ts` (wire types),
  `droneUtils.ts` (action availability), `stateMachine.ts` (the four-state drone model and
  the operator's next options).
- `frontend/src/components/shell/` — the frame around every page. `AppShell.tsx` owns the one map
  behind the pages, so the camera, markers and trails survive switching; `NavRail.tsx` (with the
  gateway and link state), `MapTools.tsx` and `NotificationPill.tsx` surround it. Pages float their
  cards over the map and let the gaps through to it (`pointer-events`).
  `features/drones/useGatewayLink.ts` feeds the store.
- `frontend/src/components/chat/ChatPanel.tsx`, `features/chat/` and `api/duetto.ts` — the chat with
  the model that flies mullet-duetto's simulated drones (a turn's tool calls fold into one line, `features/chat/turns.ts`; the operator chooses there how much to be asked),
  in a third column of the shell, resized from its left edge
  (`ChatResizer.tsx`); while the server is connected `shell/StopPill.tsx` keeps Stop on every page, and
  `useChatNotices.ts` raises a closed chat's stops and approvals on the notification pill. It exists only when
  `VITE_AGENT_URL` names its WebSocket; that repo's `AGENTS.md` defines the messages. The store holds
  only what the server says, and a flight starts only from the server, after Approve.
- `frontend/src/features/notifications/` — `notify({ level, message, key?, unlogged? })` raises a message on
  the pill from anywhere, inside or outside React; a keyed one stays until
  `clearNotification(key)`. An urgent one is also logged, unless the gateway already logs its cause. `watchFleet.ts` raises what the fleet does, on changes only, so
  telemetry neither renders anything nor re-raises a dismissed message.
- `frontend/src/components/ui/` — shared primitives: `Card`, `IconButton`, `NumberField`.
- `frontend/src/components/fly/` — the operator page. `FlyPage.tsx` composes the cards and sends
  commands; `StateStrip.tsx` renders the state strip;
  `CameraCard.tsx` shows the selected drone's live picture, only when `VITE_CAMERA_URL` names a server of
  `/frames/<drone>.jpg` (mullet-duetto's simulator has one); `MissionCard.tsx` shows what the drone holds;
  `CommandPanel.tsx` dispatches the five commands (takeoff, start mission, hold, return home, land)
  and the Record toggle. It sticks to the bottom of its column so Land is always reachable, writes
  reasons above the buttons so they never move a button, and takes both those reasons and the
  highlighted next command from `stateMachine.ts`.
  `EventLog.tsx` prints the gateway's event log as terminal lines (time, drone, source, message),
  newest at the bottom, following new lines until the operator scrolls up; it stays open
  after the drone's heartbeat is lost.
- `frontend/src/components/map/DroneMap.tsx` — the MapLibre fleet map. It subscribes to the
  zustand store imperatively and redraws markers and trails in one `requestAnimationFrame`, so telemetry never re-renders React.
  Each drone has its Skymule colour (`features/drones/droneColor.ts`); the selected one shows its position in a label
  that `placeLabel.ts` keeps off the other drones on every camera move. `fitFleet.ts` frames the fleet, at first and
  from the map tools. maplibre-gl 6
  locates its web worker from its own bundle URL, which Vite's bundling breaks: `main.tsx`
  sets it with `setWorkerUrl(... ?worker&url)` and `vite.config.ts` builds workers as ES
  modules. Tests mock `maplibre-gl` because jsdom has no WebGL.
- `frontend/src/components/missions/` — the Mission Builder. `MissionBuilderPage.tsx` hosts the
  floating panel on the shell's map; `DroneFrameworkPanel.tsx` picks a drone (or offline) and a
  framework, greying out one the drone does not advertise at the builder's schema, and lists
  the drone's stored missions;   `ergodic/` is the `ergodic/3` builder (`ErgodicBuilder.tsx`
  orchestrating `BuilderToolbar`, `ObstacleList`, `DensityPanel`, `MissionSettings` and
  `ItemInspector`, which types every parameter of the item selected in `draftStore.ts`,
  `useBuilderCamera.ts` the 2D/3D view, `ergodicLayers.ts` MapLibre rendering,
  `useMapEditor.ts` pointer tools,
  `useHeightHandles.ts` the 3D height knobs and blob ellipsoid overlay, DOM over the map placed with the internal
  `map._camera.transform` because MapLibre projects nothing above the ground publicly). Frameworks
  are discovered from `/mullet/mission_status` (gateway: `messages.mission_from_message`, `Ros2DroneAdapter._frameworks`) and
  ride on each `DroneStatus.missions`; the gateway refuses `start-mission` unless one is
  `READY` or `PAUSED`, and `getActionAvailability` mirrors that gate.
- `frontend/src/features/missions/` — the builder's logic, all pure and unit-tested:
  `frameworks.ts` (registry and availability), `geo.ts` (PX4 map projection), `mapStyle.ts`
  (the shared basemap), `mapTheme.ts` (every colour the map draws), `builderStore.ts` (the open builder, which
  survives switching page), and `ergodic/` (`draft.ts`
  shapes and edits, `draftStore.ts` undo
  history, `gmm.ts` density and the safety margin, `ellipsoid.ts` the 3D blob frame, `spec.ts` the `ergodic/3` document and
  warnings). `gmm.ts` mirrors `inflation_radius`, the grid resolutions and `MAX_GRID_CELLS` of
  the ergodic framework's `deploy/`, and `footprint()` in `ellipsoid.ts` the horizontal marginal
  `compile_mission` flies; change them together.
- `gateway/mullet_control_gateway/routes/tiles.py` — the map tile disk cache and offline
  prefetch (AWS Terrain Tiles, OpenFreeMap). Satellite imagery is never proxied.
- Pages are picked by the URL hash (`frontend/src/app/routes.ts`); there is no router.
- `frontend/src/styles/` — plain CSS, no framework. `tokens.css` holds every colour, size and font;
  colour is reserved for meaning, and the contrast and target-size floors for field use are
  written there. Fonts are bundled, because the field laptop may be offline.
- `docker/`, `Makefile` — the ROS 2 gateway image, compose, and the simulator bring-up.

## SITL-first

There is no mock fleet. The gateway always runs the ROS 2 adapter, and development flies the
sibling `../mullet-sim` headless (real PX4 SITL, one `mullet_core` per drone): the same
code path as a real drone, which differs only by `ROS_DOMAIN_ID`. The gateway needs ROS 2
Jazzy at startup, so it runs in Docker (`make sim-dev`/`make ros2-dev`); the frontend runs on
the host.

The paddock never launches mission frameworks. Each framework owns and runs its own tests;
the paddock only asks for its confirmation — a `READY` `MissionStatus` after the framework's
preflight — before `start-mission`. Without a framework running on the drone, Mission Builder
has nothing to deploy to.

`ros2_adapter.py` subscribes to `/mullet/heartbeat` and drives discovery from it. It also
reads `/mullet/recorder_status` (JSON in a `std_msgs/String`, from ergodic_mppi's recorder
service; not yet in `mullet-interfaces`) into `DroneStatus.recorder`, and Record calls the
`std_srvs/SetBool` it advertises. Recording only observes, so it is not gated on the flight state.
`/mullet/localization_status` (`mullet_interfaces/LocalizationStatus`, 1 Hz from mullet_core: which
sources EKF2 fuses) rides on `DroneStatus.localization` and drives the read-only badge in
`DroneCard.tsx` through `localizationMode()`; with an older vendored `mullet_interfaces` the
gateway runs without it. Commands
use `rclpy` `ActionClient`s (takeoff, land, return_home) and `std_srvs/Trigger` clients
(start_mission, hold) on the paths the heartbeat advertises, cached per path. A command
returns once `mullet_core` accepts or rejects it; progress arrives through the heartbeat. ROS
imports are lazy, so `make test` needs no ROS: unit tests feed `SimpleNamespace` heartbeats to
`_status_from_heartbeat()`, and httpx's `ASGITransport` skips the lifespan that starts rclpy.

## Upstream contract with mullet-core

Two places couple to `mullet-core` and both fail quietly rather than loudly:

- `frontend/src/features/drones/stateMachine.ts` hard-codes `DRONE_STATES`, mirroring the
  `DroneState` enum in `mullet-core/include/mullet_core/flight/types.hpp` and the labels
  emitted by `stateName()` in `mullet-core/src/flight/labels.cpp`. A label the drone sends
  that is missing here makes `isKnownDroneState()` return false and the operator view render
  "Unknown state" — no error, no log. `droneUtils.ts` and `StateStrip.tsx` key off the
  same labels.
- `heartbeat_to_status()` in `adapters/messages.py` reads every heartbeat field through
  `getattr(heartbeat, name, default)`. A renamed or dropped field silently becomes the
  default instead of raising. The one loud guard is `EXPECTED_SCHEMA_VERSION`: a heartbeat
  with another `schema_version` logs a warning and sets the drone's `last_error`.

When `mullet_core` changes its FSM or heartbeat schema, check both. The heartbeat's `can_*`
capability flags are authoritative for whether a command will be accepted;
`getActionAvailability()` only adds the mission interlock. There are no local fallbacks.

Adding a heartbeat field touches three repos in order: `mullet-interfaces` declares it in the
`.msg`, `mullet-core` populates it in `buildHeartbeatMessage()` and bumps `schema_version`,
and this one reads it (`adapters/messages.py`, `models.py`, `droneTypes.ts`, and whichever component displays it).

That order is also the request path when the UI needs something the heartbeat does not
carry, or a command no action exposes: propose it against the IDL in `mullet-interfaces`,
not against `mullet_core` directly. Until core populates or serves it, the field is
indistinguishable here from one that is always empty — `getattr` returns the default either
way. Do not build UI on a field until you have confirmed `buildHeartbeatMessage()` assigns
it.

## Build & test

```bash
make install          # gateway venv + npm install
make test             # gateway pytest, then frontend vitest (no ROS, no simulator)
make test-sitl        # simulator + gateway up, live test, everything down
make lint             # frontend typecheck (tsc --noEmit)
make build            # frontend production build

make sim-dev          # ../mullet-sim headless (PX4 + mullet_core), then ros2-dev
make sim-down         # gateway and simulator down
make ros2-dev         # gateway only, docker compose (needs .env.ros2), e.g. against the X500
make frontend-dev     # vite on :5173
make dev              # ros2-dev and frontend-dev together, one terminal; opens the UI when up
```

Focused runs:

```bash
cd gateway && .venv/bin/python -m pytest tests/test_drones_api.py
cd frontend && npm test -- --run src/test/droneUtils.test.ts
```

Exercising the API by hand (curl walkthrough against the sim, plus the sharp edges that fail
quietly): README `## Testing`. The simulator bring-up and its live test (`make test-sitl`):
README `## Running Against Dockerized SITL`.

ROS 2 mode needs `ROS_DOMAIN_ID` in `.env.ros2` to match the drone publisher: `make sim-dev`
passes it to the simulator (default `42`); the real fleet uses `0` (mullet<N> = `uav_N`, everything
under `/uav_N`). The compose file sets
`FASTDDS_BUILTIN_TRANSPORTS=UDPv4` because Fast DDS shared-memory transport across
host-networked containers discovers topics but drops heartbeat samples.

## Code style

- Python: 3.11+, `from __future__ import annotations`, PEP 604 unions (`str | None`),
  Pydantic models for anything crossing the HTTP or WebSocket boundary, `async def` for
  adapter methods. Private helpers take a leading underscore.
- TypeScript: strict mode, `type`-only imports for types, `as const` arrays with derived
  union types (see `DRONE_STATES`) so a bad label fails the build rather than at runtime.
  Prefer exhaustive `switch` on those unions over `if` chains with a default.
- A new drone capability is an `async` method on `Ros2DroneAdapter` plus the route that calls it.
