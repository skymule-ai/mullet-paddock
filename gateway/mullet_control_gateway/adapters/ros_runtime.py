"""The gateway's rclpy runtime: one node, its subscriptions, its clients, and the thread spinning it.

This is the only module that creates or destroys rclpy objects. ROS packages are imported lazily
inside methods, so importing this module (and running the unit tests) needs no ROS installation.

Threading: `start` and `stop` run on the gateway's asyncio loop thread. The executor spins on a
daemon thread of its own, and subscription callbacks and future completions fire there.
`await_future` carries a completion back to the loop.

Safety boundary: this node subscribes to `/mullet/*` topics and calls the actions and services
that drones advertise. It must never publish to `/fmu/in/*`.
"""

from __future__ import annotations

import asyncio
import logging
import threading
from collections.abc import Callable
from typing import Any

# How long `stop` waits for the spin thread to exit before giving up on it (it is a daemon).
ROS_SHUTDOWN_JOIN_TIMEOUT_S = 1.0

logger = logging.getLogger(__name__)

MessageCallback = Callable[[Any], None]


class DroneServiceUnavailable(RuntimeError):
    """A drone-side service the request needs cannot be reached right now.

    It is raised when ROS is not running in this gateway, when the drone does not advertise the
    service, when the server is not ready, or when the server does not answer in time. The
    message says which, and is meant for the operator.
    """


class RosRuntime:
    """Owns the rclpy node and everything hanging off it.

    Clients are cached per path for the node's lifetime and destroyed with it on `stop`.
    """

    def __init__(self) -> None:
        """Creates a stopped runtime. Nothing touches rclpy until `start`."""
        self._rclpy: Any = None
        self._node: Any = None
        self._executor: Any = None
        self._spin_thread: threading.Thread | None = None
        self._subscriptions: list[Any] = []
        # Path -> action or service client; see `_client`.
        self._clients: dict[str, Any] = {}

    @property
    def running(self) -> bool:
        """Whether the node exists, so clients can be created and calls made."""
        return self._node is not None

    @property
    def started(self) -> bool:
        """Whether `start` has run and `stop` has not since. A second `start` is then a no-op."""
        return self._executor is not None

    def start(
        self,
        on_heartbeat: MessageCallback,
        on_mission_status: MessageCallback,
        on_recorder_status: MessageCallback,
        on_localization_status: MessageCallback,
    ) -> None:
        """Initialises rclpy, creates the node and its subscriptions, and starts spinning it.

        The callbacks fire on the spin thread, one message at a time. They must return quickly
        and must not touch asyncio state directly.

        Args:
            on_heartbeat: Receives each `mullet_interfaces/DroneHeartbeat` on `/mullet/heartbeat`.
            on_mission_status: Receives each `mullet_interfaces/MissionStatus` on
                `/mullet/mission_status`.
            on_recorder_status: Receives each `std_msgs/String` (JSON) on `/mullet/recorder_status`.
            on_localization_status: Receives each `mullet_interfaces/LocalizationStatus` on
                `/mullet/localization_status`. It is not subscribed (a warning is logged instead)
                when the vendored mullet_interfaces predates that message.

        Raises:
            ImportError: rclpy, std_msgs or mullet_interfaces is not installed.
        """
        if self.started:
            return
        import rclpy  # type: ignore[import-not-found]
        from rclpy.executors import SingleThreadedExecutor  # type: ignore[import-not-found]
        from rclpy.qos import DurabilityPolicy, QoSProfile, ReliabilityPolicy  # type: ignore[import-not-found]
        import mullet_interfaces.msg  # type: ignore[import-not-found]
        from mullet_interfaces.msg import DroneHeartbeat, MissionStatus  # type: ignore[import-not-found]
        from std_msgs.msg import String  # type: ignore[import-not-found]

        def qos(depth: int) -> Any:
            return QoSProfile(depth=depth, reliability=ReliabilityPolicy.RELIABLE, durability=DurabilityPolicy.VOLATILE)

        self._rclpy = rclpy
        if not rclpy.ok():
            rclpy.init(args=None)
        node = self._node = rclpy.create_node("mullet_paddock_heartbeat_adapter")
        self._subscriptions = [
            node.create_subscription(DroneHeartbeat, "/mullet/heartbeat", on_heartbeat, qos(5)),
            node.create_subscription(MissionStatus, "/mullet/mission_status", on_mission_status, qos(10)),
            # JSON in a std_msgs/String, so the recorder ships without a mullet_interfaces
            # release; move it to a typed RecorderStatus.msg there once the fields settle.
            node.create_subscription(String, "/mullet/recorder_status", on_recorder_status, qos(10)),
        ]
        # An older vendored mullet_interfaces has no LocalizationStatus: run without the badge.
        localization_msg = getattr(mullet_interfaces.msg, "LocalizationStatus", None)
        if localization_msg is None:
            logger.warning("mullet_interfaces has no LocalizationStatus; update gateway/vendor/mullet_interfaces")
        else:
            self._subscriptions.append(
                node.create_subscription(
                    localization_msg, "/mullet/localization_status", on_localization_status, qos(5)
                )
            )
        self._executor = SingleThreadedExecutor()
        self._executor.add_node(node)
        self._spin_thread = threading.Thread(target=self._executor.spin, daemon=True)
        self._spin_thread.start()

    def stop(self) -> None:
        """Stops spinning and destroys the node, its subscriptions and clients, then shuts rclpy down.

        Safe to call before `start` and more than once. Every teardown call is skipped when its
        object is missing, so test fakes need only the methods they care about.
        """
        executor = self._executor
        node = self._node
        spin_thread = self._spin_thread
        rclpy = self._rclpy

        if executor is not None:
            executor_shutdown = getattr(executor, "shutdown", None)
            if executor_shutdown is not None:
                executor_shutdown()

        if spin_thread is not None and spin_thread is not threading.current_thread():
            spin_thread.join(timeout=ROS_SHUTDOWN_JOIN_TIMEOUT_S)

        if executor is not None and node is not None:
            remove_node = getattr(executor, "remove_node", None)
            if remove_node is not None:
                remove_node(node)

        self._subscriptions = []
        self._clients.clear()  # Destroyed with the node.

        if node is not None:
            destroy_node = getattr(node, "destroy_node", None)
            if destroy_node is not None:
                destroy_node()

        if rclpy is not None and rclpy.ok():
            rclpy.shutdown()

        self._executor = None
        self._node = None
        self._spin_thread = None
        self._rclpy = None

    def require_running(self) -> None:
        """Checks that the node exists, before any ROS type is imported or client made.

        Raises:
            DroneServiceUnavailable: ROS is not running in this gateway.
        """
        if not self.running:
            raise DroneServiceUnavailable("ROS 2 is not running in this gateway")

    def service_client(self, srv_type: Any, path: str) -> Any:
        """Returns the cached service client for `path`, creating it on first use.

        Args:
            srv_type: The service type, e.g. `std_srvs.srv.Trigger`.
            path: The fully qualified service name the drone advertised.

        Returns:
            An `rclpy.client.Client`.

        Raises:
            DroneServiceUnavailable: ROS is not running in this gateway.
        """
        return self._client(path, lambda: self._node.create_client(srv_type, path))

    def action_client(self, action_type: Any, path: str) -> Any:
        """Returns the cached action client for `path`, creating it on first use.

        Args:
            action_type: The action type, e.g. `mullet_interfaces.action.Land`.
            path: The fully qualified action name the drone advertised.

        Returns:
            An `rclpy.action.ActionClient`.

        Raises:
            DroneServiceUnavailable: ROS is not running in this gateway.
        """
        from rclpy.action import ActionClient  # type: ignore[import-not-found]

        return self._client(path, lambda: ActionClient(self._node, action_type, path))

    def _client(self, path: str, create: Callable[[], Any]) -> Any:
        """Returns the client cached under `path`, creating it with `create` if there is none.

        The cache keeps one client per path for the node's lifetime, because creating one per
        request would leak DDS entities.

        Args:
            path: The ROS name the client talks to.
            create: Builds the client. It is called only on a cache miss.

        Returns:
            The cached client.

        Raises:
            DroneServiceUnavailable: ROS is not running in this gateway.
        """
        self.require_running()
        if path not in self._clients:
            self._clients[path] = create()
        return self._clients[path]


async def await_future(ros_future: Any, timeout_s: float) -> Any:
    """Awaits an rclpy future, which completes on the spin thread, from the asyncio loop.

    Args:
        ros_future: An `rclpy.task.Future`, e.g. from `call_async` or `send_goal_async`.
        timeout_s: How many seconds to wait before giving up.

    Returns:
        The future's result.

    Raises:
        asyncio.TimeoutError: The future did not complete within `timeout_s`. The ROS call is not
            cancelled; its late result is dropped.
        Exception: Whatever the ROS future raised.
    """
    loop = asyncio.get_running_loop()
    result: asyncio.Future = loop.create_future()

    def settle(done: Any) -> None:
        if result.done():  # Timed out already.
            return
        exception = done.exception()
        if exception is not None:
            result.set_exception(exception)
        else:
            result.set_result(done.result())

    ros_future.add_done_callback(lambda done: loop.call_soon_threadsafe(settle, done))
    return await asyncio.wait_for(result, timeout_s)
