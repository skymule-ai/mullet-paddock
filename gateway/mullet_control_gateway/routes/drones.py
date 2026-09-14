from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from ..adapters.base import DroneAdapter
from ..models import ActionResponse, DroneEvent, DroneStatus, TakeoffRequest

router = APIRouter(prefix="/api/drones", tags=["drones"])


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
    try:
        return await adapter_from(request).start_mission(drone_id)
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
