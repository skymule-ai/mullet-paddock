from __future__ import annotations

from fastapi import APIRouter, Request

from ..models import GatewayHealth

router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health", response_model=GatewayHealth)
async def health(request: Request) -> GatewayHealth:
    return GatewayHealth(ok=True, mode=request.app.state.settings.mode)

