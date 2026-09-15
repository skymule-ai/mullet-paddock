import asyncio
import math
import threading
import time
from types import SimpleNamespace

import pytest
from httpx import ASGITransport, AsyncClient

import mullet_control_gateway.main as gateway_main
from mullet_control_gateway.adapters.mock_adapter import HOME_LAT_DEG, HOME_LON_DEG
from mullet_control_gateway.adapters.ros2_adapter import Ros2DroneAdapter
from mullet_control_gateway.main import create_app
from mullet_control_gateway.settings import Settings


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


async def wait_for_status(client: AsyncClient, drone_id: str, predicate, timeout_s: float = 6.0) -> dict:
    deadline = time.monotonic() + timeout_s
    while True:
        status = (await client.get(f"/api/drones/{drone_id}")).json()
        if predicate(status):
            return status
        if time.monotonic() > deadline:
            raise AssertionError(f"Timed out; last state {status['state']} / {status['active_action']}")
        await asyncio.sleep(0.05)


async def command(client: AsyncClient, drone_id: str, name: str, **body) -> dict:
    return (await client.post(f"/api/drones/{drone_id}/{name}", json=body or None)).json()


async def load(client: AsyncClient, drone_id: str, framework: str, spec: dict) -> dict:
    return (await client.post(f"/api/drones/{drone_id}/missions/{framework}/load", json={"spec": spec})).json()


def mission_status(**overrides):
    fields = {
        "drone_id": "uav_0",
        "framework": "ergodic",
        "spec_schema": "ergodic/1",
        "load_service_path": "/uav_0/mission/ergodic/load",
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
async def client():
    async with AsyncClient(transport=ASGITransport(app=create_app()), base_url="http://test") as async_client:
        yield async_client


@pytest.fixture
async def ros2_adapter():
    adapter = Ros2DroneAdapter(Settings(mode="ros2"))
    try:
        yield adapter
    finally:
        adapter.shutdown_ros()
        await asyncio.sleep(0)


# --- Mock fleet -------------------------------------------------------------------------


@pytest.mark.anyio
async def test_mock_fleet_starts_idle_around_sitl_home(client: AsyncClient):
    drones = (await client.get("/api/drones")).json()

    assert [drone["id"] for drone in drones] == ["uav_0", "uav_1", "uav_2"]
    assert all(drone["state"] == "IDLE" for drone in drones)
    assert drones[0]["global_position_valid"] is True
    assert drones[0]["lat"] == pytest.approx(HOME_LAT_DEG)
    assert drones[0]["lon"] == pytest.approx(HOME_LON_DEG)
    assert drones[1]["lon"] > drones[0]["lon"]  # Spawned 5 m east.
    assert drones[0]["can_takeoff"] is True
    assert drones[0]["can_land"] is False


@pytest.mark.anyio
async def test_connect_does_not_change_px4_state(client: AsyncClient):
    response = await client.post("/api/drones/uav_0/connect")

    assert response.status_code == 200
    assert response.json()["accepted"] is True
    status = (await client.get("/api/drones/uav_0")).json()
    assert status["connected"] is True
    assert status["armed"] is False
    assert status["offboard"] is False


@pytest.mark.anyio
async def test_commands_require_connection(client: AsyncClient):
    response = await command(client, "uav_0", "takeoff", altitude_m=2.0)

    assert response["accepted"] is False
    assert "connected" in response["message"]


@pytest.mark.anyio
async def test_mock_commands_rejected_outside_their_states(client: AsyncClient):
    await client.post("/api/drones/uav_0/connect")

    land = await command(client, "uav_0", "land")
    mission = await command(client, "uav_0", "start-mission")
    hold = await command(client, "uav_0", "hold")
    return_home = await command(client, "uav_0", "return-home")

    assert land["accepted"] is False and land["message"] == "vehicle is not armed"
    # The gateway's mission interlock answers before mullet_core's own state gate.
    assert mission["accepted"] is False and "load a mission first" in mission["message"]
    assert hold["accepted"] is False
    assert return_home["accepted"] is False


@pytest.mark.anyio
async def test_mock_workflow_takeoff_mission_hold_return_home_land(client: AsyncClient):
    await client.post("/api/drones/uav_0/connect")

    assert (await command(client, "uav_0", "takeoff", altitude_m=2.0))["accepted"] is True
    assert (await command(client, "uav_0", "takeoff", altitude_m=2.0))["accepted"] is False
    transition = (await client.get("/api/drones/uav_0")).json()
    assert transition["state"] == "TRANSITION"
    assert transition["active_action"] == "takeoff"
    assert transition["can_land"] is True

    holding = await wait_for_status(client, "uav_0", lambda status: status["state"] == "HOLD")
    assert holding["z"] == pytest.approx(-2.0)
    assert holding["can_start_mission"] is True
    assert holding["missions"][0]["state"] == "EMPTY"

    # Nothing starts until a framework has prepared and checked a mission.
    refused = await command(client, "uav_0", "start-mission")
    assert refused["accepted"] is False and "load a mission first" in refused["message"]
    wrong = await load(client, "uav_0", "ergodic", {"schema": "other/1"})
    assert wrong["accepted"] is False and "ergodic/1" in wrong["message"]
    assert (await load(client, "uav_0", "herding", {"schema": "ergodic/1"}))["accepted"] is False
    assert (await load(client, "uav_0", "ergodic", {"schema": "ergodic/1", "mission_id": "field-a"}))["accepted"] is True
    ready = await wait_for_status(client, "uav_0", lambda status: status["missions"][0]["state"] == "READY")
    assert ready["missions"][0]["mission_id"] == "field-a"
    assert (await client.get("/api/drones/uav_0/missions")).json()[0]["preflight"][0] == "spec: ok"

    assert (await command(client, "uav_0", "start-mission"))["accepted"] is True
    moved = await wait_for_status(
        client, "uav_0", lambda status: math.hypot(status["x"], status["y"]) > 0.5
    )
    assert moved["state"] == "MISSION"
    assert moved["missions"][0]["state"] == "RUNNING"
    assert moved["lat"] != pytest.approx(HOME_LAT_DEG, abs=1e-7) or moved["lon"] != pytest.approx(HOME_LON_DEG, abs=1e-7)

    assert (await command(client, "uav_0", "hold"))["accepted"] is True
    held = (await client.get("/api/drones/uav_0")).json()
    assert held["state"] == "HOLD"
    assert held["missions"][0]["state"] == "PAUSED"

    assert (await command(client, "uav_0", "return-home"))["accepted"] is True
    home = await wait_for_status(client, "uav_0", lambda status: status["state"] == "HOLD")
    assert home["x"] == 0.0 and home["y"] == 0.0

    assert (await command(client, "uav_0", "land"))["accepted"] is True
    landed = await wait_for_status(client, "uav_0", lambda status: status["state"] == "IDLE")
    assert landed["armed"] is False
    assert landed["z"] == 0.0
    assert landed["can_takeoff"] is True


@pytest.mark.anyio
async def test_events_endpoint_returns_events(client: AsyncClient):
    await client.post("/api/drones/uav_0/connect")
    response = await client.get("/api/drones/uav_0/events")

    assert response.status_code == 200
    assert response.json()[0]["message"] == "Connected to mock drone telemetry"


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

    response = await ros2_adapter.load_mission("uav_0", "ergodic", {"schema": "ergodic/1"})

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
    assert status.missions[0].preflight == ["spec: ok", "device: ok gpu p99 13.5 ms"]
    # Later heartbeats keep carrying the framework; one that goes quiet drops out.
    assert adapter._status_from_heartbeat(heartbeat()).missions[0].mission_id == "field-a"
    assert adapter._frameworks("uav_0", now + 10.0) == []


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

    adapter._executor = executor
    adapter._node = node
    adapter._spin_thread = spin_thread
    adapter._heartbeat_subscription = object()
    adapter._clients["/uav_0/land"] = object()
    adapter._rclpy = rclpy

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
    assert adapter._executor is None
    assert adapter._node is None
    assert adapter._spin_thread is None
    assert adapter._heartbeat_subscription is None
    assert adapter._clients == {}
    assert adapter._rclpy is None
    assert adapter._loop is None
    assert adapter._loop_thread_id is None

    adapter.shutdown_ros()

    assert executor.shutdown_calls == 1
    assert executor.removed_nodes == [node]
    assert spin_thread.join_timeouts == [1.0]
    assert node.destroy_calls == 1
    assert rclpy.shutdown_calls == 1


def test_ros2_shutdown_is_idempotent_before_setup():
    adapter = Ros2DroneAdapter(Settings(mode="ros2"))

    adapter.shutdown_ros()
    adapter.shutdown_ros()

    assert adapter._executor is None
    assert adapter._node is None
    assert adapter._rclpy is None


@pytest.mark.anyio
async def test_ros2_adapter_lifespan_starts_and_stops(monkeypatch):
    class RecordingRos2Adapter(Ros2DroneAdapter):
        def __init__(self) -> None:
            super().__init__(Settings(mode="ros2"))
            self.setup_calls = 0
            self.shutdown_calls = 0

        def setup_ros(self) -> None:
            self.setup_calls += 1

        def shutdown_ros(self) -> None:
            self.shutdown_calls += 1

    adapter = RecordingRos2Adapter()
    monkeypatch.setattr(gateway_main, "get_settings", lambda: Settings(mode="ros2"))
    monkeypatch.setattr(gateway_main, "create_adapter", lambda settings: adapter)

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
        adapter._on_heartbeat(heartbeat(drone_id="uav_threaded", state_label="HOLD"))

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
                adapter._on_heartbeat(heartbeat(drone_id=drone_id, state_label=f"B{batch}_{index}"))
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
