import asyncio
import threading
import time
from types import SimpleNamespace

import pytest
from httpx import ASGITransport, AsyncClient

import mullet_control_gateway.main as gateway_main
from mullet_control_gateway.adapters.ros2_adapter import Ros2DroneAdapter
from mullet_control_gateway.main import create_app
from mullet_control_gateway.settings import Settings


def heartbeat(**overrides):
    fields = {
        "drone_id": "uav_0",
        "ros_namespace": "/uav_0",
        "state_label": "READY",
        "previous_state_label": "INIT",
        "armed": False,
        "offboard": False,
        "local_position_valid": True,
        "command_stream_valid": False,
        "active_action": "",
        "active_action_cancelable": False,
        "takeoff_active": False,
        "land_active": False,
        "enable_offboard_active": False,
        "disable_offboard_active": False,
        "arm_active": False,
        "disarm_active": False,
        "runtime_mode": "sitl",
        "has_vehicle_status": True,
        "has_local_position": True,
        "has_land_detected": True,
        "takeoff_action_path": "/custom/takeoff",
        "land_action_path": "/custom/land",
        "enable_offboard_action_path": "/custom/enable_offboard",
        "disable_offboard_action_path": "/custom/disable_offboard",
        "arm_action_path": "/custom/arm",
        "disarm_action_path": "/custom/disarm",
        "can_takeoff": True,
        "can_land": False,
        "can_enable_offboard": True,
        "can_disable_offboard": False,
        "can_arm": True,
        "can_disarm": True,
        "can_emergency_land": False,
        "x": 1.0,
        "y": 2.0,
        "z": -3.0,
        "yaw": 0.5,
        "px4_nav_state_label": "POSCTL",
        "px4_arming_state_label": "STANDBY",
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


@pytest.mark.anyio
async def test_mock_drone_list_includes_uav_0(client: AsyncClient):
    response = await client.get("/api/drones")

    assert response.status_code == 200
    drones = response.json()
    assert drones[0]["id"] == "uav_0"
    assert drones[0]["state"] == "READY"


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
async def test_takeoff_and_emergency_land_return_accepted(client: AsyncClient):
    await client.post("/api/drones/uav_0/connect")
    takeoff = await client.post("/api/drones/uav_0/takeoff", json={"altitude_m": 2.0})
    land = await client.post("/api/drones/uav_0/land", json={"reason": "operator_request", "emergency": True})

    assert takeoff.status_code == 200
    assert takeoff.json()["accepted"] is True
    assert land.status_code == 200
    assert land.json()["accepted"] is True
    assert land.json()["action"] == "emergency_land"


@pytest.mark.anyio
async def test_conflicting_takeoff_is_rejected(client: AsyncClient):
    await client.post("/api/drones/uav_0/connect")
    first = await client.post("/api/drones/uav_0/takeoff", json={"altitude_m": 2.0})
    second = await client.post("/api/drones/uav_0/takeoff", json={"altitude_m": 2.0})

    assert first.json()["accepted"] is True
    assert second.json()["accepted"] is False
    assert "already active" in second.json()["message"]


@pytest.mark.anyio
async def test_enable_and_disable_offboard_flow(client: AsyncClient):
    await client.post("/api/drones/uav_0/connect")

    enable = await client.post("/api/drones/uav_0/enable-offboard")
    assert enable.status_code == 200
    assert enable.json()["accepted"] is True
    assert enable.json()["action"] == "enable_offboard"

    await asyncio.sleep(1.1)
    enabled_status = (await client.get("/api/drones/uav_0")).json()
    assert enabled_status["state"] == "OFFBOARD_HOLD"
    assert enabled_status["offboard"] is True
    assert enabled_status["armed"] is False

    disable = await client.post("/api/drones/uav_0/disable-offboard")
    assert disable.status_code == 200
    assert disable.json()["accepted"] is True
    assert disable.json()["action"] == "disable_offboard"

    await asyncio.sleep(0.7)
    disabled_status = (await client.get("/api/drones/uav_0")).json()
    assert disabled_status["state"] == "READY"
    assert disabled_status["offboard"] is False
    assert disabled_status["armed"] is False


@pytest.mark.anyio
async def test_offboard_actions_reject_invalid_states(client: AsyncClient):
    disconnected_enable = await client.post("/api/drones/uav_0/enable-offboard")
    assert disconnected_enable.status_code == 200
    assert disconnected_enable.json()["accepted"] is False
    assert "connected" in disconnected_enable.json()["message"]

    await client.post("/api/drones/uav_0/connect")
    invalid_disable = await client.post("/api/drones/uav_0/disable-offboard")
    assert invalid_disable.status_code == 200
    assert invalid_disable.json()["accepted"] is False
    assert "OFFBOARD_HOLD" in invalid_disable.json()["message"]


@pytest.mark.anyio
async def test_ros2_offboard_actions_are_clear_placeholders(ros2_adapter: Ros2DroneAdapter):
    adapter = ros2_adapter
    adapter._status_from_heartbeat(heartbeat(drone_id="uav_0"), now=time.monotonic())

    enable = await adapter.enable_offboard("uav_0")
    disable = await adapter.disable_offboard("uav_0")

    assert enable.accepted is False
    assert enable.action == "enable_offboard"
    assert "not wired" in enable.message
    assert disable.accepted is False
    assert disable.action == "disable_offboard"
    assert "not wired" in disable.message


@pytest.mark.anyio
async def test_ros2_drone_list_is_empty_until_heartbeat(ros2_adapter: Ros2DroneAdapter):
    adapter = ros2_adapter

    assert await adapter.list_drones() == []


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
            state_label="OFFBOARD_HOLD",
            takeoff_action_path="/explicit/takeoff",
        ),
        now=now,
    )

    statuses = {status.id: status for status in await adapter.list_drones()}
    assert statuses["uav_1"].connected is True
    assert statuses["uav_2"].state == "OFFBOARD_HOLD"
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

    adapter._status_from_heartbeat(heartbeat(drone_id="uav_9", state_label="HOVER"), now=time.monotonic())
    resumed = await adapter.get_status("uav_9")
    assert resumed.connected is True
    assert resumed.state == "HOVER"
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
    first = adapter._status_from_heartbeat(heartbeat(drone_id="uav_3", state_label="READY"), now=now)
    assert first is not None
    assert first.last_heartbeat_age_ms is None
    await adapter._emit_status_if_due(first)

    emit_now = now + 0.05
    second = adapter._status_from_heartbeat(heartbeat(drone_id="uav_3", state_label="HOVER"), now=now + 0.20)
    assert second is not None
    assert second.last_heartbeat_age_ms == 200
    await adapter._emit_status_if_due(second)

    assert len(emitted) == 1
    assert emitted[0].state == "READY"
    assert emitted[0].last_heartbeat_age_ms is None
    stored = await adapter.get_status("uav_3")
    assert stored.state == "HOVER"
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
        adapter._on_heartbeat(heartbeat(drone_id="uav_threaded", state_label="HOVER"))

    monkeypatch.setattr(adapter, "_status_from_heartbeat", recording_status_from_heartbeat)

    producer_thread = threading.Thread(target=publish_from_background_thread)
    producer_thread.start()
    producer_thread.join()
    status = await wait_for_ros2_status(adapter, "uav_threaded")

    assert producer_thread_ids[0] != loop_thread_id
    assert processing_thread_ids == [loop_thread_id]
    assert status.state == "HOVER"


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


@pytest.mark.anyio
async def test_cancel_with_no_active_action_is_clear_noop(client: AsyncClient):
    response = await client.post("/api/drones/uav_0/cancel")

    assert response.status_code == 200
    assert response.json()["accepted"] is False
    assert response.json()["message"] == "No active action to cancel"


@pytest.mark.anyio
async def test_events_endpoint_returns_events(client: AsyncClient):
    await client.post("/api/drones/uav_0/connect")
    response = await client.get("/api/drones/uav_0/events")

    assert response.status_code == 200
    assert response.json()[0]["message"] == "Connected to mock drone telemetry"
