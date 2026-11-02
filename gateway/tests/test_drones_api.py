import asyncio
import json
import threading
import time
from types import SimpleNamespace

import pytest
import yaml
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError

import mullet_control_gateway.main as gateway_main
from mullet_control_gateway.adapters.messages import mission_change, status_changes, stored_missions
from mullet_control_gateway.adapters.registry import ExpiringCache
from mullet_control_gateway.adapters.ros2_adapter import Ros2DroneAdapter
from mullet_control_gateway.main import create_app
from mullet_control_gateway.models import ActionResponse, DroneStatus, MissionFramework
from mullet_control_gateway.settings import CONFIG_PATH, Settings, load_config


def heartbeat(**overrides):
    fields = {
        "schema_version": 3,
        "drone_id": "uav_0",
        "ros_namespace": "/uav_0",
        "state_label": "IDLE",
        "previous_state_label": "TRANSITION",
        "active_action": "",
        "armed": False,
        "offboard": False,
        "local_position_valid": True,
        "command_stream_valid": False,
        "has_vehicle_status": True,
        "has_local_position": True,
        "has_land_detected": True,
        "takeoff_action_path": "/custom/takeoff",
        "land_action_path": "/custom/land",
        "return_home_action_path": "/custom/return_home",
        "start_mission_service_path": "/custom/start_mission",
        "hold_service_path": "/custom/hold",
        "can_takeoff": True,
        "can_land": False,
        "can_return_home": False,
        "can_start_mission": False,
        "can_hold": False,
        "x": 1.0,
        "y": 2.0,
        "z": -3.0,
        "yaw": 0.5,
        "global_position_valid": True,
        "lat": 47.4,
        "lon": 8.5,
        "alt": 491.0,
        "px4_nav_state_label": "POSCTL",
        "px4_arming_state_label": "DISARMED",
    }
    fields.update(overrides)
    return SimpleNamespace(**fields)


async def wait_for_ros2_status(adapter: Ros2DroneAdapter, drone_id: str):
    for _ in range(50):
        try:
            return await adapter.get_status(drone_id)
        except KeyError:
            await asyncio.sleep(0.01)
    raise AssertionError(f"Timed out waiting for {drone_id}")


async def command(client: AsyncClient, drone_id: str, name: str, **body) -> dict:
    return (await client.post(f"/api/drones/{drone_id}/{name}", json=body or None)).json()


def mission_status(**overrides):
    fields = {
        "drone_id": "uav_0",
        "framework": "ergodic",
        "spec_schema": "ergodic/2",
        "load_service_path": "/uav_0/mission/ergodic/load",
        "list_service_path": "/uav_0/mission/ergodic/list",
        "mission_id": "field-a",
        "state_label": "READY",
        "detail": "ready",
        "progress": 0.0,
        "preflight": ["spec: ok", "device: ok gpu p99 13.5 ms"],
        "device": "gpu",
        "step_ms_p99": 13.5,
    }
    fields.update(overrides)
    return SimpleNamespace(**fields)


def recorder_status(**overrides):
    fields = {
        "drone_id": "uav_0",
        "service_path": "/uav_0/recorder/record",
        "recording": False,
        "run": "",
        "path": "",
        "samples": 0,
        "missions": [],
        "seconds": 0.0,
        "detail": "idle",
    }
    fields.update(overrides)
    return SimpleNamespace(data=json.dumps(fields))


class FakeRosExecutor:
    def __init__(self) -> None:
        self.shutdown_calls = 0
        self.removed_nodes = []

    def shutdown(self) -> None:
        self.shutdown_calls += 1

    def remove_node(self, node) -> None:
        self.removed_nodes.append(node)


class FakeRosNode:
    def __init__(self) -> None:
        self.destroy_calls = 0

    def destroy_node(self) -> None:
        self.destroy_calls += 1


class FakeRosThread:
    def __init__(self) -> None:
        self.join_timeouts = []

    def join(self, timeout=None) -> None:
        self.join_timeouts.append(timeout)


class FakeRclpy:
    def __init__(self) -> None:
        self.shutdown_calls = 0
        self.active = True

    def ok(self) -> bool:
        return self.active

    def shutdown(self) -> None:
        self.shutdown_calls += 1
        self.active = False


@pytest.fixture
def app():
    return create_app()


@pytest.fixture
async def client(app):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as async_client:
        yield async_client


@pytest.fixture
async def ros2_adapter():
    adapter = Ros2DroneAdapter()
    try:
        yield adapter
    finally:
        adapter.shutdown_ros()
        await asyncio.sleep(0)


# --- Routes ----------------------------------------------------------------------------
# httpx's ASGITransport skips the lifespan, so ROS never starts; heartbeats are fed by hand.


@pytest.mark.anyio
async def test_unknown_drone_is_404(client: AsyncClient):
    assert (await client.get("/api/drones/uav_0")).status_code == 404
    assert (await client.post("/api/drones/uav_0/hold")).status_code == 404


@pytest.mark.anyio
async def test_connect_does_not_change_px4_state(app, client: AsyncClient):
    app.state.adapter._status_from_heartbeat(heartbeat())
    response = await client.post("/api/drones/uav_0/connect")

    assert response.status_code == 200
    assert response.json()["accepted"] is True
    status = (await client.get("/api/drones/uav_0")).json()
    assert status["armed"] is False
    assert status["offboard"] is False


@pytest.mark.anyio
async def test_takeoff_requires_a_body(app, client: AsyncClient):
    app.state.adapter._status_from_heartbeat(heartbeat())

    assert (await client.post("/api/drones/uav_0/takeoff")).status_code == 422


@pytest.mark.anyio
async def test_start_mission_needs_a_ready_framework(app, client: AsyncClient):
    adapter = app.state.adapter
    adapter._status_from_heartbeat(heartbeat(state_label="HOLD", can_start_mission=True))

    refused = await command(client, "uav_0", "start-mission")
    assert refused["accepted"] is False and "load a mission first" in refused["message"]

    await adapter._process_mission_status_on_loop(mission_status())
    adapter._status_from_heartbeat(heartbeat(state_label="HOLD", can_start_mission=True))
    assert (await client.get("/api/drones/uav_0/missions")).json()[0]["state"] == "READY"
    # Past the interlock, the command reaches the adapter, which has no ROS here.
    passed = await command(client, "uav_0", "start-mission")
    assert passed["accepted"] is False and "not running" in passed["message"]


@pytest.mark.anyio
async def test_commands_reach_the_event_log(app, client: AsyncClient):
    app.state.adapter._status_from_heartbeat(heartbeat())

    await command(client, "uav_0", "start-mission")

    event = app.state.adapter.recent_events()[-1]
    assert (event.drone_id, event.severity, event.source) == ("uav_0", "warning", "operator")
    assert event.message == "start_mission rejected: No mission framework on this drone is READY; load a mission first"


@pytest.mark.anyio
async def test_stored_missions_need_the_drone_and_its_library(app, client: AsyncClient):
    assert (await client.get("/api/drones/uav_0/missions/ergodic/stored")).status_code == 404

    app.state.adapter._status_from_heartbeat(heartbeat())
    response = await client.get("/api/drones/uav_0/missions/ergodic/stored")
    # No ROS in the route tests: the library is unreachable, which is a 503, not an empty list.
    assert response.status_code == 503 and "not running" in response.json()["detail"]


@pytest.mark.anyio
async def test_recording_routes_reach_the_recorder(app, client: AsyncClient, monkeypatch):
    assert (await client.post("/api/drones/uav_0/recording/start")).status_code == 404

    adapter = app.state.adapter
    adapter._status_from_heartbeat(heartbeat())
    refused = await command(client, "uav_0", "recording/start")
    assert refused["accepted"] is False and "runs no flight recorder" in refused["message"]

    await adapter._process_recorder_status_on_loop(recorder_status())
    # Recording only observes, so it is not gated on the flight state: IDLE and MISSION alike.
    passed = await command(client, "uav_0", "recording/start")
    assert passed["action"] == "start_recording" and "not running" in passed["message"]

    calls = []

    async def fake_set_recording(drone_id, record):
        calls.append((drone_id, record))
        return ActionResponse(accepted=True, drone_id=drone_id, action="stop_recording", message="saved")

    monkeypatch.setattr(adapter, "set_recording", fake_set_recording)
    await command(client, "uav_0", "recording/start")
    await command(client, "uav_0", "recording/stop")
    assert calls == [("uav_0", True), ("uav_0", False)]


def test_stored_missions_skip_files_that_are_not_specs():
    stored = stored_missions(["b", "bad", "list", "a"], ['{"mission_id": "b"}', "{", "[1]", '{"mission_id": "a"}'])

    assert [(mission.name, mission.spec["mission_id"]) for mission in stored] == [("b", "b"), ("a", "a")]


def test_status_changes_describe_what_the_operator_follows():
    def status(**fields):
        base = {"id": "uav_0", "namespace": "/uav_0", "connected": True, "state": "IDLE", "armed": False,
                "offboard": False, "local_position_valid": True, "command_stream_active": False}
        return DroneStatus(**{**base, **fields})

    assert status_changes(None, status()) == [("info", "discovered in IDLE")]
    assert status_changes(status(), status()) == []
    assert status_changes(status(), status(state="TRANSITION", active_action="takeoff", armed=True)) == [
        ("info", "IDLE → TRANSITION (takeoff)"),
        ("info", "armed"),
    ]
    assert status_changes(status(), status(last_error="schema")) == [("error", "schema")]
    assert status_changes(status(last_error="schema"), status(last_error="schema")) == []


def test_mission_change_reports_state_changes_and_faults():
    def mission(state, **fields):
        return MissionFramework(framework="ergodic", spec_schema="ergodic/3", load_service_path="/load",
                                state=state, **fields)

    assert mission_change(None, mission("SELF_TEST")) == ("info", "SELF_TEST")
    assert mission_change(mission("READY"), mission("READY")) is None
    assert mission_change(mission("PREPARING"), mission("READY", mission_id="m1")) == ("info", "PREPARING → READY (m1)")
    assert mission_change(mission("RUNNING"), mission("FAULT", detail="NaN")) == ("error", "RUNNING → FAULT: NaN")


def test_expiring_cache_forgets_quiet_values():
    cache: ExpiringCache[str, int] = ExpiringCache(ttl_s=2.0)
    cache.put("a", 1, now=10.0)
    cache.put("b", 2, now=11.0)

    assert cache.get("a", now=12.0) == 1
    assert cache.items(now=12.5) == [("b", 2)]
    assert cache.get("a", now=12.0) is None  # evicted at 12.5, not revived by an earlier clock


def test_shipped_config_loads():
    assert load_config().broadcast_period_s > 0


@pytest.mark.parametrize("change", [{"command_timeout_s": None}, {"command_timeout": 3.0}, {"load_timeout_s": 0}])
def test_config_refuses_missing_unknown_or_non_positive_keys(tmp_path, change):
    raw = yaml.safe_load(CONFIG_PATH.read_text())
    for key, value in change.items():
        if value is None:
            del raw[key]
        else:
            raw[key] = value
    path = tmp_path / "gateway.yaml"
    path.write_text(yaml.safe_dump(raw))

    with pytest.raises(ValidationError):
        load_config(path)


# --- ROS 2 adapter ----------------------------------------------------------------------


@pytest.mark.anyio
async def test_ros2_heartbeat_maps_schema_3_fields(ros2_adapter: Ros2DroneAdapter):
    status = ros2_adapter._status_from_heartbeat(
        heartbeat(state_label="TRANSITION", active_action="return_home", can_hold=True), now=time.monotonic()
    )

    assert status is not None
    assert status.state == "TRANSITION"
    assert status.active_action == "return_home"
    assert status.can_hold is True
    assert (status.lat, status.lon, status.alt) == (47.4, 8.5, 491.0)
    assert status.action_paths["return_home"] == "/custom/return_home"
    assert status.action_paths["start_mission"] == "/custom/start_mission"
    assert status.action_paths["hold"] == "/custom/hold"
    assert status.last_error is None


@pytest.mark.anyio
async def test_ros2_invalid_global_position_is_not_reported(ros2_adapter: Ros2DroneAdapter):
    status = ros2_adapter._status_from_heartbeat(heartbeat(global_position_valid=False), now=time.monotonic())

    assert status is not None
    assert status.lat is None and status.lon is None


@pytest.mark.anyio
async def test_ros2_schema_mismatch_is_surfaced(ros2_adapter: Ros2DroneAdapter):
    status = ros2_adapter._status_from_heartbeat(heartbeat(schema_version=2), now=time.monotonic())

    assert status is not None
    assert "schema_version 2" in (status.last_error or "")


@pytest.mark.anyio
async def test_ros2_commands_without_ros_runtime_are_rejected(ros2_adapter: Ros2DroneAdapter):
    adapter = ros2_adapter
    adapter._status_from_heartbeat(heartbeat(drone_id="uav_0"), now=time.monotonic())

    responses = [
        await adapter.land("uav_0"),
        await adapter.return_home("uav_0"),
        await adapter.start_mission("uav_0"),
        await adapter.hold("uav_0"),
    ]

    for response in responses:
        assert response.accepted is False
        assert "not running" in response.message
    with pytest.raises(KeyError):
        await adapter.hold("uav_unknown")


@pytest.mark.anyio
async def test_ros2_load_mission_without_ros_runtime_is_rejected(ros2_adapter: Ros2DroneAdapter):
    ros2_adapter._status_from_heartbeat(heartbeat(), now=time.monotonic())

    response = await ros2_adapter.load_mission("uav_0", "ergodic", {"schema": "ergodic/2"})

    assert response.accepted is False and "not running" in response.message


@pytest.mark.anyio
async def test_ros2_mission_status_rides_on_the_drone_status(ros2_adapter: Ros2DroneAdapter):
    adapter = ros2_adapter
    now = time.monotonic()
    adapter._status_from_heartbeat(heartbeat(), now=now)

    await adapter._process_mission_status_on_loop(mission_status(), now=now)
    status = await adapter.get_status("uav_0")

    assert [mission.state for mission in status.missions] == ["READY"]
    assert status.missions[0].load_service_path == "/uav_0/mission/ergodic/load"
    assert status.missions[0].list_service_path == "/uav_0/mission/ergodic/list"
    assert status.missions[0].preflight == ["spec: ok", "device: ok gpu p99 13.5 ms"]
    # Later heartbeats keep carrying the framework; one that goes quiet drops out.
    assert adapter._status_from_heartbeat(heartbeat()).missions[0].mission_id == "field-a"
    assert adapter._frameworks("uav_0", now + 10.0) == []


@pytest.mark.anyio
async def test_ros2_recorder_status_rides_on_the_drone_status(ros2_adapter: Ros2DroneAdapter):
    adapter = ros2_adapter
    now = time.monotonic()
    # A status before the drone's first heartbeat is kept for it.
    await adapter._process_recorder_status_on_loop(recorder_status(recording=True, run="20260923-091500", samples=12), now=now)
    status = adapter._status_from_heartbeat(heartbeat(), now=now)

    assert status.recorder is not None
    assert (status.recorder.recording, status.recorder.run, status.recorder.samples) == (True, "20260923-091500", 12)
    await adapter._process_recorder_status_on_loop(recorder_status(detail="stopped; 12 samples saved"), now=now)
    assert (await adapter.get_status("uav_0")).recorder.recording is False
    # A recorder that goes quiet (container stopped) drops out, and the button with it.
    assert adapter._recorder("uav_0", now + 10.0) is None
    assert adapter._status_from_heartbeat(heartbeat()).recorder is None


@pytest.mark.anyio
async def test_ros2_localization_status_rides_on_the_drone_status(ros2_adapter: Ros2DroneAdapter):
    adapter = ros2_adapter
    now = time.monotonic()
    outdoor = SimpleNamespace(drone_id="uav_0", gnss_pos=True, gnss_vel=True, mag_hdg=True, yaw_aligned=True)
    # A status before the drone's first heartbeat is kept for it; missing fields read False.
    await adapter._process_localization_status_on_loop(outdoor, now=now)
    status = adapter._status_from_heartbeat(heartbeat(), now=now)

    assert status.localization is not None
    assert (status.localization.gnss_pos, status.localization.mag_hdg, status.localization.ev_pos) == (True, True, False)
    await adapter._process_localization_status_on_loop(SimpleNamespace(drone_id="uav_0", ev_pos=True), now=now)
    assert (await adapter.get_status("uav_0")).localization.ev_pos is True
    await adapter._process_localization_status_on_loop(SimpleNamespace(drone_id="", gnss_pos=True), now=now)
    # Gone quiet (mullet_core stopped, or no estimator flags): the badge drops out.
    assert adapter._localization("uav_0", now + 10.0) is None
    assert adapter._status_from_heartbeat(heartbeat()).localization is None


@pytest.mark.anyio
async def test_ros2_malformed_recorder_status_is_ignored(ros2_adapter: Ros2DroneAdapter):
    adapter = ros2_adapter
    adapter._status_from_heartbeat(heartbeat(), now=time.monotonic())

    for message in (
        SimpleNamespace(data="{not json"),
        SimpleNamespace(data="[1, 2]"),
        SimpleNamespace(data=json.dumps({"service_path": "/uav_0/recorder/record"})),  # no drone_id
        recorder_status(service_path=""),
        recorder_status(samples="many"),
        SimpleNamespace(),
    ):
        await adapter._process_recorder_status_on_loop(message)

    assert (await adapter.get_status("uav_0")).recorder is None


@pytest.mark.anyio
async def test_ros2_recording_without_ros_runtime_is_rejected(ros2_adapter: Ros2DroneAdapter):
    adapter = ros2_adapter
    adapter._status_from_heartbeat(heartbeat(), now=time.monotonic())

    refused = await adapter.set_recording("uav_0", True)
    assert refused.accepted is False and "runs no flight recorder" in refused.message

    await adapter._process_recorder_status_on_loop(recorder_status())
    stop = await adapter.set_recording("uav_0", False)
    assert (stop.accepted, stop.action) == (False, "stop_recording") and "not running" in stop.message
    with pytest.raises(KeyError):
        await adapter.set_recording("uav_unknown", True)


@pytest.mark.anyio
async def test_ros2_drone_list_is_empty_until_heartbeat(ros2_adapter: Ros2DroneAdapter):
    assert await ros2_adapter.list_drones() == []


@pytest.mark.anyio
async def test_ros2_shutdown_tears_down_runtime_resources(ros2_adapter: Ros2DroneAdapter):
    adapter = ros2_adapter
    await adapter.list_drones()
    stale_task = adapter._stale_task
    executor = FakeRosExecutor()
    node = FakeRosNode()
    spin_thread = FakeRosThread()
    rclpy = FakeRclpy()

    ros = adapter._ros
    ros._executor = executor
    ros._node = node
    ros._spin_thread = spin_thread
    ros._subscriptions = [object()]
    ros._clients["/uav_0/land"] = object()
    ros._rclpy = rclpy

    adapter.shutdown_ros()
    await asyncio.sleep(0)

    assert stale_task is not None
    assert stale_task.cancelled()
    assert executor.shutdown_calls == 1
    assert executor.removed_nodes == [node]
    assert spin_thread.join_timeouts == [1.0]
    assert node.destroy_calls == 1
    assert rclpy.shutdown_calls == 1
    assert adapter._stale_task is None
    assert ros._executor is None
    assert ros._node is None
    assert ros._spin_thread is None
    assert ros._subscriptions == []
    assert ros._clients == {}
    assert ros._rclpy is None
    assert adapter._loop is None
    assert adapter._loop_thread_id is None

    adapter.shutdown_ros()

    assert executor.shutdown_calls == 1
    assert executor.removed_nodes == [node]
    assert spin_thread.join_timeouts == [1.0]
    assert node.destroy_calls == 1
    assert rclpy.shutdown_calls == 1


def test_ros2_shutdown_is_idempotent_before_setup():
    adapter = Ros2DroneAdapter()

    adapter.shutdown_ros()
    adapter.shutdown_ros()

    assert adapter._ros._executor is None
    assert adapter._ros._node is None
    assert adapter._ros._rclpy is None


@pytest.mark.anyio
async def test_ros2_adapter_lifespan_starts_and_stops(monkeypatch):
    class RecordingRos2Adapter(Ros2DroneAdapter):
        def __init__(self) -> None:
            super().__init__()
            self.setup_calls = 0
            self.shutdown_calls = 0

        def setup_ros(self) -> None:
            self.setup_calls += 1

        def shutdown_ros(self) -> None:
            self.shutdown_calls += 1

    adapter = RecordingRos2Adapter()
    monkeypatch.setattr(gateway_main, "get_settings", lambda: Settings(config=load_config()))
    monkeypatch.setattr(gateway_main, "Ros2DroneAdapter", lambda _config: adapter)

    app = gateway_main.create_app()
    async with app.router.lifespan_context(app):
        assert adapter.setup_calls == 1
        assert adapter.shutdown_calls == 0

    assert adapter.setup_calls == 1
    assert adapter.shutdown_calls == 1


@pytest.mark.anyio
async def test_ros2_heartbeat_discovers_multiple_drones(ros2_adapter: Ros2DroneAdapter):
    adapter = ros2_adapter
    now = time.monotonic()

    adapter._status_from_heartbeat(heartbeat(drone_id="uav_1", ros_namespace="/uav_1"), now=now)
    adapter._status_from_heartbeat(
        heartbeat(
            drone_id="uav_2",
            ros_namespace="/fleet/uav_2",
            state_label="HOLD",
            takeoff_action_path="/explicit/takeoff",
        ),
        now=now,
    )

    statuses = {status.id: status for status in await adapter.list_drones()}
    assert statuses["uav_1"].connected is True
    assert statuses["uav_2"].state == "HOLD"
    assert statuses["uav_2"].action_paths["takeoff"] == "/explicit/takeoff"


@pytest.mark.anyio
async def test_ros2_status_snapshots_preserve_heartbeat_interval(ros2_adapter: Ros2DroneAdapter):
    adapter = ros2_adapter
    now = time.monotonic()

    first = adapter._status_from_heartbeat(heartbeat(drone_id="uav_snapshot"), now=now)
    assert first is not None
    assert first.last_heartbeat_age_ms is None

    listed = {status.id: status for status in await adapter.list_drones()}
    fetched = await adapter.get_status("uav_snapshot")
    assert listed["uav_snapshot"].last_heartbeat_age_ms is None
    assert fetched.last_heartbeat_age_ms is None

    second = adapter._status_from_heartbeat(heartbeat(drone_id="uav_snapshot"), now=now + 0.20)
    assert second is not None
    assert second.last_heartbeat_age_ms == 200

    listed = {status.id: status for status in await adapter.list_drones()}
    fetched = await adapter.get_status("uav_snapshot")
    assert listed["uav_snapshot"].last_heartbeat_age_ms == 200
    assert fetched.last_heartbeat_age_ms == 200


@pytest.mark.anyio
async def test_ros2_heartbeat_stale_removes_and_resume_discovers_again(ros2_adapter: Ros2DroneAdapter):
    adapter = ros2_adapter
    now = time.monotonic()

    adapter._status_from_heartbeat(heartbeat(drone_id="uav_9"), now=now)
    assert (await adapter.get_status("uav_9")).connected is True

    removed = adapter._remove_stale_drones(now=now + 1.1)
    assert removed[0].drone_id == "uav_9"
    assert removed[0].reason == "Heartbeat stale"
    assert await adapter.list_drones() == []
    with pytest.raises(KeyError):
        await adapter.get_status("uav_9")

    adapter._status_from_heartbeat(heartbeat(drone_id="uav_9", state_label="HOLD"), now=time.monotonic())
    resumed = await adapter.get_status("uav_9")
    assert resumed.connected is True
    assert resumed.state == "HOLD"
    assert resumed.last_heartbeat_age_ms is None


@pytest.mark.anyio
async def test_ros2_websocket_throttle_keeps_latest_status(monkeypatch, ros2_adapter: Ros2DroneAdapter):
    adapter = ros2_adapter
    emitted = []
    now = 100.0
    emit_now = now

    async def callback(status):
        emitted.append(status)

    adapter.subscribe_status(callback)
    monkeypatch.setattr(time, "monotonic", lambda: emit_now)
    first = adapter._status_from_heartbeat(heartbeat(drone_id="uav_3", state_label="IDLE"), now=now)
    assert first is not None
    assert first.last_heartbeat_age_ms is None
    await adapter._emit_status_if_due(first)

    emit_now = now + 0.05
    second = adapter._status_from_heartbeat(heartbeat(drone_id="uav_3", state_label="HOLD"), now=now + 0.20)
    assert second is not None
    assert second.last_heartbeat_age_ms == 200
    await adapter._emit_status_if_due(second)

    assert len(emitted) == 1
    assert emitted[0].state == "IDLE"
    assert emitted[0].last_heartbeat_age_ms is None
    stored = await adapter.get_status("uav_3")
    assert stored.state == "HOLD"
    assert stored.last_heartbeat_age_ms == 200


@pytest.mark.anyio
async def test_ros2_on_heartbeat_processes_registry_on_asyncio_loop(
    monkeypatch,
    ros2_adapter: Ros2DroneAdapter,
):
    adapter = ros2_adapter
    await adapter.list_drones()
    loop_thread_id = threading.get_ident()
    producer_thread_ids: list[int] = []
    processing_thread_ids: list[int] = []
    original_status_from_heartbeat = adapter._status_from_heartbeat

    def recording_status_from_heartbeat(ros_heartbeat, now=None):
        processing_thread_ids.append(threading.get_ident())
        return original_status_from_heartbeat(ros_heartbeat, now=now)

    def publish_from_background_thread():
        producer_thread_ids.append(threading.get_ident())
        adapter._hop(adapter._process_heartbeat_on_loop)(heartbeat(drone_id="uav_threaded", state_label="HOLD"))

    monkeypatch.setattr(adapter, "_status_from_heartbeat", recording_status_from_heartbeat)

    producer_thread = threading.Thread(target=publish_from_background_thread)
    producer_thread.start()
    producer_thread.join()
    status = await wait_for_ros2_status(adapter, "uav_threaded")

    assert producer_thread_ids[0] != loop_thread_id
    assert processing_thread_ids == [loop_thread_id]
    assert status.state == "HOLD"


@pytest.mark.anyio
async def test_ros2_threaded_heartbeats_do_not_race_with_registry_reads(ros2_adapter: Ros2DroneAdapter):
    adapter = ros2_adapter
    await adapter.list_drones()
    worker_errors: list[BaseException] = []

    def publish_batch(batch: int):
        try:
            for index in range(100):
                drone_id = f"uav_{index % 5}"
                adapter._hop(adapter._process_heartbeat_on_loop)(heartbeat(drone_id=drone_id, state_label=f"B{batch}_{index}"))
        except BaseException as exc:
            worker_errors.append(exc)

    worker_threads = [threading.Thread(target=publish_batch, args=(batch,)) for batch in range(4)]
    for worker_thread in worker_threads:
        worker_thread.start()

    while any(worker_thread.is_alive() for worker_thread in worker_threads):
        for status in await adapter.list_drones():
            assert (await adapter.get_status(status.id)).id == status.id
        adapter._remove_stale_drones(now=time.monotonic())
        await asyncio.sleep(0)

    for worker_thread in worker_threads:
        worker_thread.join()
    expected_ids = {f"uav_{index}" for index in range(5)}
    for _ in range(50):
        statuses = {status.id: status for status in await adapter.list_drones()}
        if set(statuses) == expected_ids:
            break
        await asyncio.sleep(0.01)
    else:
        raise AssertionError(f"Timed out waiting for final statuses: {set(statuses)}")

    assert worker_errors == []
    assert set(statuses) == expected_ids


@pytest.mark.anyio
async def test_ros2_heartbeats_and_staleness_reach_the_event_log(ros2_adapter: Ros2DroneAdapter):
    adapter = ros2_adapter
    pushed = []

    async def collect(payload):
        pushed.append(payload)

    adapter.subscribe_status(collect)
    await adapter._process_heartbeat_on_loop(heartbeat(drone_id="uav_7"))
    await adapter._process_heartbeat_on_loop(heartbeat(drone_id="uav_7", state_label="HOLD"))
    adapter._registry["uav_7"].last_seen_at = time.monotonic() - 2.0
    await adapter.list_drones()

    lines = [(event.source, event.message) for event in adapter.recent_events()]
    assert lines == [("drone", "discovered in IDLE"), ("drone", "IDLE → HOLD"), ("gateway", "heartbeat lost")]
    # The REST sweep pushes the removal too, so a browser hears the drone went away.
    assert any(getattr(payload, "reason", None) == "Heartbeat stale" for payload in pushed)
