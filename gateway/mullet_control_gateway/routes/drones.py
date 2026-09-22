from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from ..adapters.base import DroneAdapter, DroneServiceUnavailable
from ..models import (
    ActionResponse,
    DroneEvent,
    DroneStatus,
    LoadMissionRequest,
    MissionFramework,
    StoredMission,
    TakeoffRequest,
)

router = APIRouter(prefix="/api/drones", tags=["drones"])
# Mission framework states a start_mission may fly: prepared and preflight-checked.
STARTABLE_MISSION_STATES = {"READY", "PAUSED"}


def adapter_from(request: Request) -> DroneAdapter:
    return request.app.state.adapter


def not_found(drone_id: str) -> HTTPException:
    return HTTPException(status_code=404, detail=f"Unknown drone: {drone_id}")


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
    try:
        return await adapter_from(request).connect(drone_id)
    except KeyError as exc:
        raise not_found(drone_id) from exc


@router.post("/{drone_id}/disconnect", response_model=ActionResponse)
async def disconnect_drone(drone_id: str, request: Request) -> ActionResponse:
    try:
        return await adapter_from(request).disconnect(drone_id)
    except KeyError as exc:
        raise not_found(drone_id) from exc


@router.post("/{drone_id}/takeoff", response_model=ActionResponse)
async def takeoff_drone(drone_id: str, payload: TakeoffRequest, request: Request) -> ActionResponse:
    try:
        return await adapter_from(request).takeoff(drone_id, payload)
    except KeyError as exc:
        raise not_found(drone_id) from exc


@router.post("/{drone_id}/land", response_model=ActionResponse)
async def land_drone(drone_id: str, request: Request) -> ActionResponse:
    try:
        return await adapter_from(request).land(drone_id)
    except KeyError as exc:
        raise not_found(drone_id) from exc


@router.post("/{drone_id}/return-home", response_model=ActionResponse)
async def return_home(drone_id: str, request: Request) -> ActionResponse:
    try:
        return await adapter_from(request).return_home(drone_id)
    except KeyError as exc:
        raise not_found(drone_id) from exc


@router.post("/{drone_id}/start-mission", response_model=ActionResponse)
async def start_mission(drone_id: str, request: Request) -> ActionResponse:
    adapter = adapter_from(request)
    try:
        status = await adapter.get_status(drone_id)
        # Interlock on top of mullet_core's own gating: only start a mission a framework on
        # this drone has prepared and preflight-checked.
        if not any(mission.state in STARTABLE_MISSION_STATES for mission in status.missions):
            return ActionResponse(
                accepted=False,
                drone_id=drone_id,
                action="start_mission",
                message="No mission framework on this drone is READY; load a mission first",
            )
        return await adapter.start_mission(drone_id)
    except KeyError as exc:
        raise not_found(drone_id) from exc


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
    try:
        return await adapter_from(request).load_mission(drone_id, framework, payload.spec)
    except KeyError as exc:
        raise not_found(drone_id) from exc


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
    try:
        return await adapter_from(request).set_recording(drone_id, True)
    except KeyError as exc:
        raise not_found(drone_id) from exc


@router.post("/{drone_id}/recording/stop", response_model=ActionResponse)
async def stop_recording(drone_id: str, request: Request) -> ActionResponse:
    try:
        return await adapter_from(request).set_recording(drone_id, False)
    except KeyError as exc:
        raise not_found(drone_id) from exc


@router.post("/{drone_id}/hold", response_model=ActionResponse)
async def hold(drone_id: str, request: Request) -> ActionResponse:
    try:
        return await adapter_from(request).hold(drone_id)
    except KeyError as exc:
        raise not_found(drone_id) from exc


@router.get("/{drone_id}/events", response_model=list[DroneEvent])
async def drone_events(drone_id: str, request: Request) -> list[DroneEvent]:
    try:
        return await adapter_from(request).get_events(drone_id)
    except KeyError as exc:
        raise not_found(drone_id) from exc
