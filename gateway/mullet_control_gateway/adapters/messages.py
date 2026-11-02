"""Pure conversions from the ROS 2 messages the gateway reads to its Pydantic models, and the
event-log lines a change between two of those models produces.

Nothing here holds state, touches rclpy, or imports a ROS package, so the unit tests can feed these
functions `SimpleNamespace` stand-ins for messages.

Every field is read through `getattr(message, name, default)`. Because of that, a field that
mullet_core renames or drops silently becomes its default and raises nothing. The one loud guard is
the heartbeat's `schema_version`, compared with `EXPECTED_SCHEMA_VERSION` (see `schema_error`).
When mullet_core changes the heartbeat, update this module together with `models.py` and the
frontend's `droneTypes.ts`.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from ..models import DroneStatus, LocalizationStatus, MissionFramework, RecorderStatus, Severity, StoredMission

# The DroneHeartbeat schema this gateway reads. mullet_core bumps it on any .msg change, and
# fields read through getattr() would otherwise go silently empty.
EXPECTED_SCHEMA_VERSION = 3

# Maps each command name to the heartbeat field that advertises the ROS path serving it. Takeoff,
# land and return_home are mullet_interfaces actions; start_mission and hold are std_srvs/Trigger.
ACTION_PATH_FIELDS: dict[str, str] = {
    "takeoff": "takeoff_action_path",
    "land": "land_action_path",
    "return_home": "return_home_action_path",
    "start_mission": "start_mission_service_path",
    "hold": "hold_service_path",
}

logger = logging.getLogger(__name__)


def schema_error(heartbeat: Any) -> str | None:
    """Reports a heartbeat whose schema differs from the one this gateway reads.

    Args:
        heartbeat: A `mullet_interfaces/DroneHeartbeat`, or any object with the same attributes.

    Returns:
        A message for `DroneStatus.last_error` if `heartbeat.schema_version` (0 when missing) is
        not `EXPECTED_SCHEMA_VERSION`, otherwise None.
    """
    schema_version = int(getattr(heartbeat, "schema_version", 0))
    if schema_version == EXPECTED_SCHEMA_VERSION:
        return None
    return f"Heartbeat schema_version {schema_version}; this gateway reads {EXPECTED_SCHEMA_VERSION}"


def heartbeat_to_status(
    heartbeat: Any,
    *,
    previous: DroneStatus | None,
    last_error: str | None,
    heartbeat_interval_ms: int | None,
    missions: list[MissionFramework],
    recorder: RecorderStatus | None,
    localization: LocalizationStatus | None,
) -> DroneStatus:
    """Builds the drone's full status from one heartbeat plus the side channels that ride on it.

    The heartbeat is authoritative for the flight state and the `can_*` capability flags. Local
    (`x`, `y`, `z`, `yaw`) and global (`lat`, `lon`, `alt`) positions are reported only while the
    matching `*_position_valid` flag is set, and are None otherwise.

    Args:
        heartbeat: A `mullet_interfaces/DroneHeartbeat` with a non-blank `drone_id`, which
            becomes `DroneStatus.id` with surrounding whitespace stripped.
        previous: The status built from this drone's previous heartbeat, or None on first sight.
            Only its `last_event` is carried over.
        last_error: The value for `DroneStatus.last_error`. The caller decides it, because it
            combines `schema_error()` with the previous error.
        heartbeat_interval_ms: Milliseconds since the previous heartbeat, or None on first sight.
        missions: The drone's live mission frameworks, sorted by framework name.
        recorder: The drone's live flight recorder, or None.
        localization: The drone's live localization status, or None.

    Returns:
        A new `DroneStatus` with `connected=True`.
    """
    drone_id = str(heartbeat.drone_id).strip()
    local_position_valid = bool(getattr(heartbeat, "local_position_valid", False))
    global_position_valid = bool(getattr(heartbeat, "global_position_valid", False))

    def local(name: str) -> float | None:
        return float(getattr(heartbeat, name, 0.0)) if local_position_valid else None

    def global_(name: str) -> float | None:
        return float(getattr(heartbeat, name, 0.0)) if global_position_valid else None

    return DroneStatus(
        id=drone_id,
        namespace=str(getattr(heartbeat, "ros_namespace", "")) or f"/{drone_id}",
        connected=True,
        state=str(getattr(heartbeat, "state_label", "UNKNOWN")),
        previous_state=str(getattr(heartbeat, "previous_state_label", "")) or None,
        armed=bool(getattr(heartbeat, "armed", False)),
        offboard=bool(getattr(heartbeat, "offboard", False)),
        local_position_valid=local_position_valid,
        command_stream_active=bool(getattr(heartbeat, "command_stream_valid", False)),
        active_action=str(getattr(heartbeat, "active_action", "")) or None,
        has_vehicle_status=bool(getattr(heartbeat, "has_vehicle_status", False)),
        has_local_position=bool(getattr(heartbeat, "has_local_position", False)),
        has_land_detected=bool(getattr(heartbeat, "has_land_detected", False)),
        action_paths={command: str(getattr(heartbeat, field, "")) for command, field in ACTION_PATH_FIELDS.items()},
        can_takeoff=bool(getattr(heartbeat, "can_takeoff", False)),
        can_land=bool(getattr(heartbeat, "can_land", False)),
        can_return_home=bool(getattr(heartbeat, "can_return_home", False)),
        can_start_mission=bool(getattr(heartbeat, "can_start_mission", False)),
        can_hold=bool(getattr(heartbeat, "can_hold", False)),
        x=local("x"),
        y=local("y"),
        z=local("z"),
        yaw=local("yaw"),
        global_position_valid=global_position_valid,
        lat=global_("lat"),
        lon=global_("lon"),
        alt=global_("alt"),
        px4_nav_state=str(getattr(heartbeat, "px4_nav_state_label", "")) or None,
        px4_arming_state=str(getattr(heartbeat, "px4_arming_state_label", "")) or None,
        last_event=previous.last_event if previous is not None else "Heartbeat received",
        last_error=last_error,
        last_heartbeat_age_ms=heartbeat_interval_ms,
        missions=missions,
        recorder=recorder,
        localization=localization,
    )


def mission_from_message(message: Any) -> tuple[str, MissionFramework] | None:
    """Reads one `mullet_interfaces/MissionStatus`, which a mission framework publishes at 2 Hz.

    Args:
        message: The MissionStatus, or any object with the same attributes.

    Returns:
        `(drone_id, mission)`, or None if the drone_id or framework is blank. Such a message
        cannot be attributed to a drone and is dropped.
    """
    drone_id = str(getattr(message, "drone_id", "")).strip()
    framework = str(getattr(message, "framework", "")).strip()
    if not drone_id or not framework:
        return None
    return drone_id, MissionFramework(
        framework=framework,
        spec_schema=str(getattr(message, "spec_schema", "")),
        load_service_path=str(getattr(message, "load_service_path", "")),
        list_service_path=str(getattr(message, "list_service_path", "")),
        mission_id=str(getattr(message, "mission_id", "")),
        state=str(getattr(message, "state_label", "UNKNOWN")),
        detail=str(getattr(message, "detail", "")),
        progress=float(getattr(message, "progress", 0.0)),
        preflight=[str(check) for check in getattr(message, "preflight", [])],
        device=str(getattr(message, "device", "")),
        step_ms_p99=float(getattr(message, "step_ms_p99", 0.0)),
    )


def recorder_from_message(message: Any) -> tuple[str, RecorderStatus] | None:
    """Reads one flight recorder status: a JSON object in a `std_msgs/String`, published at 1 Hz.

    The object carries `drone_id` plus the fields of `RecorderStatus`.

    Args:
        message: The `std_msgs/String`, or any object with a `data` attribute.

    Returns:
        `(drone_id, recorder)`, or None in two cases: the payload is not valid JSON or does not
        validate as a `RecorderStatus` (logged as a warning), or the drone_id or `service_path`
        is blank (dropped silently, since a recorder without a service cannot be commanded).
    """
    try:
        fields = json.loads(str(getattr(message, "data", "")))
        drone_id = str(fields.pop("drone_id")).strip()
        recorder = RecorderStatus.model_validate(fields)
    except (ValueError, KeyError, TypeError, AttributeError) as exc:  # pydantic's error is a ValueError
        logger.warning("Ignoring a malformed recorder status: %s", exc)
        return None
    if not drone_id or not recorder.service_path:
        return None
    return drone_id, recorder


def localization_from_message(message: Any) -> tuple[str, LocalizationStatus] | None:
    """Reads one `mullet_interfaces/LocalizationStatus`, which mullet_core publishes at 1 Hz.

    Every `LocalizationStatus` field is a bool naming one source EKF2 fuses, read from the
    message attribute of the same name. A missing attribute reads as False.

    Args:
        message: The LocalizationStatus, or any object with the same attributes.

    Returns:
        `(drone_id, localization)`, or None if the drone_id is blank.
    """
    drone_id = str(getattr(message, "drone_id", "")).strip()
    if not drone_id:
        return None
    return drone_id, LocalizationStatus(
        **{name: bool(getattr(message, name, False)) for name in LocalizationStatus.model_fields}
    )


def stored_missions(names: list[str], specs_json: list[str]) -> list[StoredMission]:
    """Pairs the parallel arrays of a `mullet_interfaces/ListMissions` response.

    Args:
        names: The stored missions' names, in the framework's order (newest first).
        specs_json: The JSON text of each spec, index-aligned with `names`.

    Returns:
        One `StoredMission` per pair, in input order. Pairs whose text is not valid JSON are
        skipped with a warning. Pairs whose JSON is not an object (for example a list) are
        skipped silently.
    """
    stored = []
    for name, spec_json in zip(names, specs_json):
        try:
            spec = json.loads(spec_json)
        except json.JSONDecodeError:
            logger.warning("Stored mission %s is not valid JSON; skipped", name)
            continue
        if isinstance(spec, dict):
            stored.append(StoredMission(name=str(name), spec=spec))
    return stored


def status_changes(previous: DroneStatus | None, status: DroneStatus) -> list[tuple[Severity, str]]:
    """Lists what changed between two statuses of one drone, as event-log lines.

    Args:
        previous: The drone's status before this heartbeat, or None if it was just discovered.
        status: The status this heartbeat produced.

    Returns:
        `(severity, message)` pairs, empty when nothing the operator follows has changed.
    """
    if previous is None:
        changes: list[tuple[Severity, str]] = [("info", f"discovered in {status.state}")]
        if status.last_error:
            changes.append(("error", status.last_error))
        return changes
    changes = []
    if status.state != previous.state:
        action = f" ({status.active_action})" if status.active_action else ""
        changes.append(("info", f"{previous.state} → {status.state}{action}"))
    if status.armed != previous.armed:
        changes.append(("info", "armed" if status.armed else "disarmed"))
    if status.px4_nav_state != previous.px4_nav_state:
        changes.append(("info", f"PX4 nav {previous.px4_nav_state} → {status.px4_nav_state}"))
    if status.last_error and status.last_error != previous.last_error:
        changes.append(("error", status.last_error))
    return changes


def mission_change(previous: MissionFramework | None, mission: MissionFramework) -> tuple[Severity, str] | None:
    """Describes a mission framework's state change as an event-log line.

    Args:
        previous: The framework's last status, or None if it was not advertised (or had gone quiet).
        mission: Its status just received.

    Returns:
        `(severity, message)`, with `error` for FAULT, or None if the state has not changed.
    """
    if previous is not None and previous.state == mission.state:
        return None
    message = mission.state if previous is None else f"{previous.state} → {mission.state}"
    if mission.mission_id:
        message += f" ({mission.mission_id})"
    if mission.detail:
        message += f": {mission.detail}"
    return ("error" if mission.state == "FAULT" else "info"), message
