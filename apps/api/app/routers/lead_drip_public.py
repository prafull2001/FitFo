"""Public unsubscribe endpoints for the 31-day coaching lead-nurture email drip.

Unauthenticated — reached from an unsubscribe link/button in a marketing
email (and from Gmail/Outlook's native "Unsubscribe" affordance via RFC 8058
List-Unsubscribe-Post). A bad, expired, or forged token must degrade quietly:
never a 500, never a status code or response shape that reveals whether a
token is real. Every response is masked to first-char + "***@domain" so a
client-side render of this page never puts a full address on the wire.

Token -> lead resolution and the actual stop/suppress side effects live in
``coaching_lead_drip`` (232_coaching_lead_drip.sql), a sibling module owned by
another agent working in parallel. It is imported lazily inside each handler
(never at module import time) so this router can be registered even before
that module lands, and a broken/missing module degrades to {"ok": False} /
{"valid": False} instead of a 500 or an app-startup failure.

``GET /unsubscribe/check`` needs a read-only token -> email lookup, but the
only token-resolving entry point on ``coaching_lead_drip`` is
``unsubscribe_by_token`` — which mutates (stops the funnel, writes the opt-out
row). Calling that from a GET would silently unsubscribe someone just for
opening the page. So ``check`` does its own minimal, read-only select against
``coaching_lead_drip_state`` (schema per that module's own docstring) instead
of reusing ``unsubscribe_by_token`` — see ``_lookup_by_token`` below.

# registered in app/main.py
"""

from __future__ import annotations

import logging
from typing import Any, Dict, Optional

from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.services import campaigns

router = APIRouter(prefix="/unsubscribe", tags=["lead-drip-unsubscribe"])
_LOG = logging.getLogger(__name__)

_STATE_TABLE = "coaching_lead_drip_state"


class UnsubscribeEmailRequest(BaseModel):
    token: str = Field(..., min_length=1, max_length=200)


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------
def _mask_email(email: Optional[str]) -> str:
    """"vivaan@fitfo.app" -> "v***@fitfo.app". Never leaks local-part length
    beyond the first character, and falls back to a fully opaque "***" for
    anything that isn't a plain local@domain shape."""
    local, _, domain = (email or "").partition("@")
    if not local or not domain:
        return "***"
    return f"{local[0]}***@{domain}"


def _lookup_by_token(token: str) -> Optional[Dict[str, Any]]:
    """Read-only token -> {"email", "status"} lookup. Returns None for an
    unknown token OR any infra failure (unconfigured Supabase, table not yet
    migrated, etc.) — a lookup failure must look identical to "not found" to
    the caller, never a 500."""
    try:
        from app.services.coaching_db import get_coaching_supabase
    except Exception:
        _LOG.warning("lead_drip_public: coaching_db import failed", exc_info=True)
        return None

    try:
        supa = get_coaching_supabase()
        rows = (
            supa.table(_STATE_TABLE)
            .select("email, status")
            .eq("unsubscribe_token", token)
            .limit(1)
            .execute()
            .data
            or []
        )
        return rows[0] if rows else None
    except Exception:
        _LOG.warning("lead_drip_public: token lookup failed", exc_info=True)
        return None


def _do_unsubscribe(token: str) -> Dict[str, Any]:
    """Resolve + stop + suppress. Shared by /email and /one-click.

    Returns {"ok": False} for an unknown token or any failure; otherwise
    {"ok": True, "email": <masked>, "already": bool}.
    """
    token = (token or "").strip()
    if not token:
        return {"ok": False}

    try:
        from app.services import coaching_lead_drip
    except Exception:
        _LOG.warning("lead_drip_public: coaching_lead_drip import failed", exc_info=True)
        return {"ok": False}

    try:
        result = coaching_lead_drip.unsubscribe_by_token(token)
    except Exception:
        _LOG.exception("lead_drip_public: unsubscribe_by_token failed")
        return {"ok": False}

    if not result:
        return {"ok": False}

    email = (result.get("email") or "").strip()
    already = bool(result.get("already"))
    if not email:
        return {"ok": False}

    # Belt-and-suspenders: unsubscribe_by_token already suppresses + stops
    # internally, but the caller explicitly owns both side effects too, and
    # both are idempotent (upsert on email; stop_for_email no-ops once
    # nothing is left active) so calling them again here is harmless.
    try:
        campaigns.record_email_opt_out(email, source="drip_unsubscribe")
    except Exception:
        _LOG.warning(
            "lead_drip_public: record_email_opt_out failed for %s", _mask_email(email), exc_info=True
        )

    try:
        coaching_lead_drip.stop_for_email(email, reason="unsubscribed")
    except Exception:
        _LOG.warning(
            "lead_drip_public: stop_for_email failed for %s", _mask_email(email), exc_info=True
        )

    return {"ok": True, "email": _mask_email(email), "already": already}


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------
@router.post("/email")
def unsubscribe_email(body: UnsubscribeEmailRequest) -> Dict[str, Any]:
    """Confirm-click unsubscribe from the /unsubscribe web page.

    Always HTTP 200 — an unknown or malformed token returns {"ok": false}
    rather than a 4xx/5xx, so a client can't distinguish "bad token" from a
    server error, and can't use the status code to probe for valid tokens.
    """
    return _do_unsubscribe(body.token)


@router.get("/check")
def check_token(t: str = Query(default="", max_length=200)) -> Dict[str, Any]:
    """Resolve a token WITHOUT unsubscribing, so the page can show who the
    request is for before the visitor confirms. Read-only — see
    ``_lookup_by_token``."""
    token = (t or "").strip()
    if not token:
        return {"valid": False, "email": None}

    row = _lookup_by_token(token)
    if not row:
        return {"valid": False, "email": None}

    return {"valid": True, "email": _mask_email(row.get("email"))}


@router.post("/one-click")
async def unsubscribe_one_click(request: Request, t: str = Query(default="", max_length=200)) -> JSONResponse:
    """RFC 8058 ``List-Unsubscribe=One-Click`` target: mail clients (Gmail,
    Outlook, ...) POST here directly from their own "Unsubscribe" button, with
    a form-encoded ``List-Unsubscribe=One-Click`` body and an unreliable (or
    absent) Content-Type header. No confirmation step — the mail client's own
    UI already obtained consent; this must unsubscribe immediately.

    Deliberately takes no Pydantic body model and never parses the body: a
    declared JSON body would make FastAPI 422 whenever a mail client's
    form-encoded POST doesn't match it, which silently breaks the one-click
    flow (Gmail treats a non-2xx as a failed unsubscribe and won't retry
    inline). The token travels as the ``t`` query param instead. Must return
    200 regardless of body shape/content-type/absence.
    """
    try:
        result = _do_unsubscribe(t)
    except Exception:
        _LOG.exception("lead_drip_public: one-click unsubscribe failed")
        result = {"ok": False}
    return JSONResponse(result, status_code=200)
