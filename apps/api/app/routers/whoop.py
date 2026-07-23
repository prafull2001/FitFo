"""WHOOP integration endpoints.

Connect flow (authorization-code, mobile via expo-web-browser):

  GET  /whoop/connect     (auth)   → { authorize_url } to open in a browser
  GET  /whoop/availability (public) → { available } — server-side config ready?
  GET  /whoop/callback    (public) → WHOOP redirect target; exchanges the code,
                                      stores encrypted tokens, kicks off backfill,
                                      then 302s to the fitfo:// deep link
  GET  /whoop/status      (auth)   → { connected, connected_at, scopes }
  GET  /whoop/summary     (auth)   → latest recovery + sleep + strain (stored rows)
  DELETE /whoop/disconnect (auth)  → revoke WHOOP access + delete stored data
  POST /whoop/webhook     (signed) → WHOOP pushes recovery/sleep updates

The callback is public (WHOOP redirects a browser to it), so the ``state`` is a
signed short-lived token that binds the redirect back to the profile that
started it — see ``jwt_auth.create_whoop_state_token``.
"""

from __future__ import annotations

import logging
from typing import Any, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Request
from fastapi.responses import RedirectResponse, Response
from pydantic import BaseModel

from app.routers.deps import require_profile_id
from app.services import (
    jwt_auth,
    supabase_db,
    whoop_client,
    whoop_oauth,
    whoop_sync,
    whoop_webhook,
)

_LOG = logging.getLogger(__name__)

router = APIRouter(prefix="/whoop", tags=["whoop"])

# Success and failure both return to this single deep link (with a ?status=
# query) so the app's expo-web-browser auth session prefix-matches either way.
_RETURN_DEEP_LINK = "fitfo://whoop-connected"


def _return(status: str, reason: Optional[str] = None) -> RedirectResponse:
    url = f"{_RETURN_DEEP_LINK}?status={status}"
    if reason:
        url = f"{url}&reason={reason}"
    return RedirectResponse(url, status_code=302)


# ── Response models ─────────────────────────────────────────────────────────

class ConnectResponse(BaseModel):
    authorize_url: str


class StatusResponse(BaseModel):
    connected: bool
    connected_at: Optional[str] = None
    scopes: Optional[str] = None


class RecoverySummary(BaseModel):
    cycle_id: Optional[int] = None
    recovery_score: Optional[int] = None
    resting_heart_rate: Optional[int] = None
    hrv_rmssd_milli: Optional[float] = None
    score_state: Optional[str] = None
    updated_at: Optional[str] = None


class SleepSummary(BaseModel):
    sleep_id: Optional[str] = None
    start: Optional[str] = None
    end: Optional[str] = None
    score_state: Optional[str] = None
    performance_pct: Optional[float] = None
    efficiency_pct: Optional[float] = None
    consistency_pct: Optional[float] = None
    respiratory_rate: Optional[float] = None
    in_bed_time_milli: Optional[int] = None
    rem_sleep_time_milli: Optional[int] = None
    slow_wave_sleep_time_milli: Optional[int] = None
    sleep_cycle_count: Optional[int] = None
    disturbance_count: Optional[int] = None


class StrainSummary(BaseModel):
    cycle_id: Optional[int] = None
    start: Optional[str] = None
    score_state: Optional[str] = None
    strain: Optional[float] = None
    kilojoule: Optional[float] = None
    average_heart_rate: Optional[int] = None
    max_heart_rate: Optional[int] = None


class SummaryResponse(BaseModel):
    connected: bool
    recovery: Optional[RecoverySummary] = None
    sleep: Optional[SleepSummary] = None
    strain: Optional[StrainSummary] = None


class AvailabilityResponse(BaseModel):
    """Whether the server can start a WHOOP OAuth flow (env + token encryption)."""

    available: bool


# ── Connect / callback ──────────────────────────────────────────────────────

@router.get("/availability", response_model=AvailabilityResponse)
def availability() -> AvailabilityResponse:
    return AvailabilityResponse(available=whoop_oauth.is_configured())


@router.get("/connect", response_model=ConnectResponse)
def connect(profile_id: str = Depends(require_profile_id)) -> ConnectResponse:
    if not whoop_oauth.is_configured():
        raise HTTPException(status_code=503, detail="WHOOP integration not configured.")
    state = whoop_oauth.create_state(profile_id)
    return ConnectResponse(authorize_url=whoop_oauth.build_authorize_url(state=state))


@router.get("/callback")
def callback(
    background_tasks: BackgroundTasks,
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None,
) -> RedirectResponse:
    """Public WHOOP redirect target. Always 302s back into the app."""
    if error or not code or not state:
        _LOG.info("whoop callback declined/invalid: error=%s", error)
        return _return("error", "denied")

    try:
        profile_id = whoop_oauth.profile_id_from_state(state)
    except jwt_auth.InvalidAccessTokenError:
        return _return("error", "state")

    try:
        tokens = whoop_oauth.exchange_code(code)
        access_token = tokens["access_token"]
        refresh_token = tokens.get("refresh_token")

        whoop_user_id: Optional[int] = None
        try:
            profile = whoop_client.get_profile(access_token)
            raw_user_id = profile.get("user_id")
            whoop_user_id = int(raw_user_id) if raw_user_id is not None else None
        except Exception:  # noqa: BLE001 - profile is best-effort; tokens still valid
            _LOG.warning("whoop callback: profile fetch failed for %s", profile_id)

        from app.services import whoop_crypto

        supabase_db.upsert_whoop_connection(
            profile_id,
            whoop_user_id=whoop_user_id,
            access_token_enc=whoop_crypto.encrypt_token(access_token),
            refresh_token_enc=(
                whoop_crypto.encrypt_token(refresh_token) if refresh_token else None
            ),
            token_expires_at=whoop_oauth.expires_at_from_response(tokens).isoformat(),
            scopes=tokens.get("scope"),
        )
    except whoop_crypto.WhoopCryptoNotConfiguredError:
        _LOG.error("whoop callback: WHOOP_TOKEN_ENC_KEY not configured")
        return _return("error", "crypto")
    except supabase_db.SupabaseNotConfiguredError:
        return _return("error", "server")
    except whoop_oauth.WhoopOAuthError as exc:
        _LOG.warning("whoop callback token exchange failed for %s: %s", profile_id, exc)
        return _return("error", "exchange")
    except Exception:  # noqa: BLE001
        _LOG.exception("whoop callback failed for profile %s", profile_id)
        return _return("error", "exchange")

    background_tasks.add_task(whoop_sync.backfill, profile_id)
    return _return("ok")


# ── Status / summary ────────────────────────────────────────────────────────

@router.get("/status", response_model=StatusResponse)
def status(profile_id: str = Depends(require_profile_id)) -> StatusResponse:
    row = supabase_db.get_whoop_connection(profile_id)
    if row is None or row.get("revoked_at"):
        return StatusResponse(connected=False)
    return StatusResponse(
        connected=True,
        connected_at=row.get("connected_at"),
        scopes=row.get("scopes"),
    )


@router.get("/summary", response_model=SummaryResponse)
def summary(profile_id: str = Depends(require_profile_id)) -> SummaryResponse:
    row = supabase_db.get_whoop_connection(profile_id)
    if row is None or row.get("revoked_at"):
        return SummaryResponse(connected=False)

    recovery_row = supabase_db.get_latest_whoop_recovery(profile_id)
    sleep_row = supabase_db.get_latest_whoop_sleep(profile_id)
    cycle_row = supabase_db.get_latest_whoop_cycle(profile_id)

    recovery = (
        RecoverySummary(
            cycle_id=recovery_row.get("cycle_id"),
            recovery_score=recovery_row.get("recovery_score"),
            resting_heart_rate=recovery_row.get("resting_heart_rate"),
            hrv_rmssd_milli=recovery_row.get("hrv_rmssd_milli"),
            score_state=recovery_row.get("score_state"),
            updated_at=recovery_row.get("whoop_updated_at"),
        )
        if recovery_row
        else None
    )
    sleep = (
        SleepSummary(
            sleep_id=sleep_row.get("sleep_id"),
            start=sleep_row.get("start_at"),
            end=sleep_row.get("end_at"),
            score_state=sleep_row.get("score_state"),
            performance_pct=sleep_row.get("sleep_performance_pct"),
            efficiency_pct=sleep_row.get("sleep_efficiency_pct"),
            consistency_pct=sleep_row.get("sleep_consistency_pct"),
            respiratory_rate=sleep_row.get("respiratory_rate"),
            in_bed_time_milli=sleep_row.get("total_in_bed_time_milli"),
            rem_sleep_time_milli=sleep_row.get("total_rem_sleep_time_milli"),
            slow_wave_sleep_time_milli=sleep_row.get("total_slow_wave_sleep_time_milli"),
            sleep_cycle_count=sleep_row.get("sleep_cycle_count"),
            disturbance_count=sleep_row.get("disturbance_count"),
        )
        if sleep_row
        else None
    )
    strain = (
        StrainSummary(
            cycle_id=cycle_row.get("cycle_id"),
            start=cycle_row.get("start_at"),
            score_state=cycle_row.get("score_state"),
            strain=cycle_row.get("strain"),
            kilojoule=cycle_row.get("kilojoule"),
            average_heart_rate=cycle_row.get("average_heart_rate"),
            max_heart_rate=cycle_row.get("max_heart_rate"),
        )
        if cycle_row
        else None
    )
    return SummaryResponse(connected=True, recovery=recovery, sleep=sleep, strain=strain)


# ── Disconnect ──────────────────────────────────────────────────────────────

@router.delete("/disconnect")
def disconnect(profile_id: str = Depends(require_profile_id)) -> Response:
    row = supabase_db.get_whoop_connection(profile_id)
    if row is not None:
        # Best-effort revoke at WHOOP; proceed with local cleanup regardless.
        try:
            from app.services import whoop_crypto

            access_token = whoop_crypto.decrypt_token(row["access_token_enc"])
            whoop_client.revoke_access(access_token)
        except Exception:  # noqa: BLE001
            _LOG.warning("whoop disconnect: remote revoke failed for %s", profile_id)
        supabase_db.delete_whoop_connection(profile_id)
        supabase_db.delete_whoop_data(profile_id)
    return Response(status_code=204)


# ── Webhook ─────────────────────────────────────────────────────────────────

@router.post("/webhook")
async def webhook(
    request: Request,
    background_tasks: BackgroundTasks,
    x_whoop_signature: Optional[str] = Header(default=None),
    x_whoop_signature_timestamp: Optional[str] = Header(default=None),
) -> Response:
    """Receive a WHOOP webhook, verify its signature, enqueue a record sync.

    Returns 200 for accepted and intentionally-ignored events; 401 on a bad
    signature; 400 on malformed JSON. Unknown WHOOP users are a silent no-op.
    """
    raw_body = await request.body()
    if not whoop_webhook.verify_signature(
        raw_body=raw_body,
        signature_b64=x_whoop_signature,
        timestamp=x_whoop_signature_timestamp,
    ):
        raise HTTPException(status_code=401, detail="invalid signature")

    try:
        body: Any = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="invalid JSON body")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="payload must be an object")

    event_type = body.get("type")
    whoop_user_id = body.get("user_id")
    whoop_id = body.get("id")
    if not isinstance(event_type, str) or whoop_user_id is None or whoop_id is None:
        return Response(status_code=200)

    try:
        connection = supabase_db.get_whoop_connection_by_whoop_user_id(int(whoop_user_id))
    except Exception:  # noqa: BLE001
        connection = None
    if connection is None:
        # Not our user (or unconfigured) — acknowledge without acting.
        return Response(status_code=200)

    background_tasks.add_task(
        whoop_sync.handle_webhook_event,
        connection["profile_id"],
        event_type,
        whoop_id,
    )
    return Response(status_code=200)
