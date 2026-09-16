from __future__ import annotations

from fastapi import APIRouter

from ..models import GatewayHealth

router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health", response_model=GatewayHealth)
async def health() -> GatewayHealth:
    return GatewayHealth(ok=True)

