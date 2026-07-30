"""Admin controls for the Discord stats announcements bot (FITFO-679).

Lets the team verify the numbers and the copy before (and without) waiting
for a scheduled slot:

  * ``dry_run=true``  — build and RETURN the webhook payload, post nothing.
  * default           — build and post to the configured webhook now, outside
    the once-per-day dedupe log (a manual post never blocks the scheduled one).

The scheduled path lives in app/services/discord_announcements.py and runs
from the notification scheduler; this router never touches its claim log.
"""

from __future__ import annotations

from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException, Query

from app.routers.admin_auth import require_admin_users_access

router = APIRouter(prefix="/admin/discord", tags=["admin-discord"])


@router.post("/announce", dependencies=[Depends(require_admin_users_access)])
def announce(
    kind: str = Query("morning", pattern="^(morning|midday|evening)$"),
    dry_run: bool = Query(False),
) -> Dict[str, Any]:
    from app.services import discord_announcements

    try:
        payload = discord_announcements.build_announcement(kind)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"build failed: {exc}") from exc

    if dry_run:
        return {"ok": True, "posted": False, "kind": kind, "payload": payload}

    if not discord_announcements._webhook_url():
        raise HTTPException(
            status_code=503,
            detail="DISCORD_WEBHOOK_URL is not configured on this environment.",
        )
    posted = discord_announcements._post_to_discord(payload)
    if not posted:
        raise HTTPException(status_code=502, detail="Discord webhook rejected the post (see API logs).")
    return {"ok": True, "posted": True, "kind": kind}
