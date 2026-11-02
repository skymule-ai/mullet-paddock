"""What the gateway remembers about each drone, and how long it trusts it.

Every timestamp here is in `time.monotonic()` seconds. Nothing here is thread-safe: the adapter
touches this state only on its asyncio loop thread.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Generic, TypeVar

from ..models import DroneStatus

K = TypeVar("K")
V = TypeVar("V")


@dataclass
class DroneRegistryEntry:
    """One discovered drone: its latest status plus the times the gateway heard it.

    Attributes:
        status: The status built from the drone's latest heartbeat. Side-channel handlers update
            its `missions`, `recorder` and `localization` in place between heartbeats.
        first_seen_at: When the first heartbeat of this discovery arrived.
        last_seen_at: When the latest heartbeat arrived. Staleness (`drone_stale_after_s`) is measured from here.
        previous_seen_at: When the heartbeat before the latest arrived, or None until a second one.
        last_status_broadcast_at: When this drone's status was last pushed to subscribers. It
            throttles broadcasts to one per `broadcast_period_s` (`gateway.yaml`).
    """

    status: DroneStatus
    first_seen_at: float
    last_seen_at: float
    previous_seen_at: float | None = None
    last_status_broadcast_at: float = 0.0


class ExpiringCache(Generic[K, V]):
    """The latest value per key, forgotten once it is older than a time-to-live.

    It holds periodic side-channel statuses (missions, recorder, localization). A publisher that
    goes quiet disappears from the drone's status instead of lingering with stale data. Expired
    entries are evicted lazily, on read.
    """

    def __init__(self, ttl_s: float) -> None:
        """Creates an empty cache.

        Args:
            ttl_s: How many seconds after `put` a value stops being returned.
        """
        self._ttl_s = ttl_s
        self._entries: dict[K, tuple[V, float]] = {}

    def put(self, key: K, value: V, now: float) -> None:
        """Stores `value` under `key`, replacing any earlier value and its age.

        Args:
            key: The cache key.
            value: The value to store.
            now: The current monotonic time, which the value's age is measured from.
        """
        self._entries[key] = (value, now)

    def get(self, key: K, now: float) -> V | None:
        """Returns the value under `key` if it is still fresh.

        Args:
            key: The cache key.
            now: The current monotonic time.

        Returns:
            The stored value, or None if there is none or it has expired (and is now evicted).
        """
        self._evict(now)
        entry = self._entries.get(key)
        return entry[0] if entry is not None else None

    def items(self, now: float) -> list[tuple[K, V]]:
        """Returns every fresh `(key, value)` pair, in insertion order.

        Args:
            now: The current monotonic time.

        Returns:
            The pairs that have not expired. Expired ones are evicted.
        """
        self._evict(now)
        return [(key, value) for key, (value, _) in self._entries.items()]

    def _evict(self, now: float) -> None:
        """Drops every entry stored more than `ttl_s` before `now`.

        Args:
            now: The current monotonic time.
        """
        for key in [key for key, (_, seen) in self._entries.items() if now - seen > self._ttl_s]:
            del self._entries[key]
