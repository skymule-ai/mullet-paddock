from __future__ import annotations

from collections.abc import Awaitable, Callable

from fastapi import APIRouter, HTTPException, Request

from ..adapters import DroneServiceUnavailable, Ros2DroneAdapter
from ..models import (
    ActionResponse,
    DroneStatus,
    LoadMissionRequest,
    MissionFramework,
    StoredMission,
    TakeoffRequest,
)

router = APIRouter(prefix="/api/drones", tags=["drones"])
# Mission framework states a start_mission may fly: prepared and preflight-checked.
STARTABLE_MISSION_STATES = {"READY", "PAUSED"}


def adapter_from(request: Request) -> Ros2DroneAdapter:
    return request.app.state.adapter


def not_found(drone_id: str) -> HTTPException:
    return HTTPException(status_code=404, detail=f"Unknown drone: {drone_id}")


async def run_command(
    request: Request, drone_id: str, command: Callable[[Ros2DroneAdapter], Awaitable[ActionResponse]]
) -> ActionResponse:
    """Runs one operator command and logs its outcome, so every client's commands reach the event log."""
    adapter = adapter_from(request)
    try:
        response = await command(adapter)
    except KeyError as exc:
        raise not_found(drone_id) from exc
    await adapter.record_command(response)
    return response


async def start_mission_if_ready(adapter: Ros2DroneAdapter, drone_id: str) -> ActionResponse:
    """Starts the mission only if a framework on the drone has prepared and preflight-checked one.

    This interlock sits on top of mullet_core's own gating.
    """
    status = await adapter.get_status(drone_id)
    if not any(mission.state in STARTABLE_MISSION_STATES for mission in status.missions):
        return ActionResponse(
            accepted=False,
            drone_id=drone_id,
            action="start_mission",
            message="No mission framework on this drone is READY; load a mission first",
        )
    return await adapter.start_mission(drone_id)


@router.get("", response_model=list[DroneStatus])
async def list_drones(request: Request) -> list[DroneStatus]:
    return await adapter_from(request).list_drones()


@router.get("/{drone_id}", response_model=DroneStatus)
async def get_drone(drone_id: str, request: Request) -> DroneStatus:
    try:
        return await adapter_from(request).get_status(drone_id)
    except KeyError as exc:
        raise not_found(drone_id) from exc


@router.post("/{drone_id}/connect", response_model=ActionResponse)
async def connect_drone(drone_id: str, request: Request) -> ActionResponse:
    return await run_command(request, drone_id, lambda adapter: adapter.connect(drone_id))


@router.post("/{drone_id}/disconnect", response_model=ActionResponse)
async def disconnect_drone(drone_id: str, request: Request) -> ActionResponse:
    return await run_command(request, drone_id, lambda adapter: adapter.disconnect(drone_id))


@router.post("/{drone_id}/takeoff", response_model=ActionResponse)
async def takeoff_drone(drone_id: str, payload: TakeoffRequest, request: Request) -> ActionResponse:
    return await run_command(request, drone_id, lambda adapter: adapter.takeoff(drone_id, payload))


@router.post("/{drone_id}/land", response_model=ActionResponse)
async def land_drone(drone_id: str, request: Request) -> ActionResponse:
    return await run_command(request, drone_id, lambda adapter: adapter.land(drone_id))


@router.post("/{drone_id}/return-home", response_model=ActionResponse)
async def return_home(drone_id: str, request: Request) -> ActionResponse:
    return await run_command(request, drone_id, lambda adapter: adapter.return_home(drone_id))


@router.post("/{drone_id}/start-mission", response_model=ActionResponse)
async def start_mission(drone_id: str, request: Request) -> ActionResponse:
    return await run_command(request, drone_id, lambda adapter: start_mission_if_ready(adapter, drone_id))


@router.get("/{drone_id}/missions", response_model=list[MissionFramework])
async def list_missions(drone_id: str, request: Request) -> list[MissionFramework]:
    try:
        return (await adapter_from(request).get_status(drone_id)).missions
    except KeyError as exc:
        raise not_found(drone_id) from exc


@router.post("/{drone_id}/missions/{framework}/load", response_model=ActionResponse)
async def load_mission(
    drone_id: str, framework: str, payload: LoadMissionRequest, request: Request
) -> ActionResponse:
    return await run_command(
        request, drone_id, lambda adapter: adapter.load_mission(drone_id, framework, payload.spec)
    )


@router.get("/{drone_id}/missions/{framework}/stored", response_model=list[StoredMission])
async def stored_missions(drone_id: str, framework: str, request: Request) -> list[StoredMission]:
    try:
        return await adapter_from(request).list_stored_missions(drone_id, framework)
    except KeyError as exc:
        raise not_found(drone_id) from exc
    except DroneServiceUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/{drone_id}/recording/start", response_model=ActionResponse)
async def start_recording(drone_id: str, request: Request) -> ActionResponse:
    return await run_command(request, drone_id, lambda adapter: adapter.set_recording(drone_id, True))


@router.post("/{drone_id}/recording/stop", response_model=ActionResponse)
async def stop_recording(drone_id: str, request: Request) -> ActionResponse:
    return await run_command(request, drone_id, lambda adapter: adapter.set_recording(drone_id, False))


@router.post("/{drone_id}/hold", response_model=ActionResponse)
async def hold(drone_id: str, request: Request) -> ActionResponse:
    return await run_command(request, drone_id, lambda adapter: adapter.hold(drone_id))
