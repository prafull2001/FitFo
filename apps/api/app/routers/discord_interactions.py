"""Public Discord interactions endpoint — the inbound half of the stats bot.

Unauthenticated by design: Discord will not send an admin token. The Ed25519
signature IS the authentication, and it is verified on every request before
the body is looked at (see `discord_interactions.verify_signature`).

Mounted at /discord/interactions — set this as the app's "Interactions
Endpoint URL" in the Discord developer portal.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, Optional

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    Header,
    HTTPException,
    Query,
    Request,
)
from fastapi.responses import JSONResponse

from app.routers.admin_auth import require_admin_users_access

logger = logging.getLogger(__name__)

router = APIRouter(tags=["discord"])


@router.post("/discord/interactions")
async def interactions(
    request: Request,
    background: BackgroundTasks,
    x_signature_ed25519: Optional[str] = Header(default=None),
    x_signature_timestamp: Optional[str] = Header(default=None),
) -> JSONResponse:
    from app.services import discord_interactions as di

    body = await request.body()

    # Verify BEFORE parsing: an unverified body is attacker-controlled input.
    # Discord probes this endpoint with intentionally bad signatures and will
    # reject the URL unless they get a 401.
    if not di.verify_signature(body, x_signature_ed25519, x_signature_timestamp):
        raise HTTPException(status_code=401, detail="invalid request signature")

    try:
        interaction: Dict[str, Any] = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="malformed interaction body")

    response, kind = di.route_interaction(interaction)

    if kind:
        token = interaction.get("token")
        if token:
            # Answer within Discord's 3s budget, then fill the message in.
            background.add_task(di.complete_deferred, token, kind)
        else:
            logger.warning("discord interaction had no token; cannot follow up")

    return JSONResponse(response)


@router.post(
    "/admin/discord/register-commands",
    dependencies=[Depends(require_admin_users_access)],
)
def register_commands(guild_id: Optional[str] = Query(default=None)) -> Dict[str, Any]:
    """Register (or refresh) the /stats command. Admin-only, run once."""
    from app.services import discord_interactions as di

    ok, detail = di.register_commands(guild_id)
    if not ok:
        raise HTTPException(status_code=400, detail=detail)
    return {"ok": True, "detail": detail}
