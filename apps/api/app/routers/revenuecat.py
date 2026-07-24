"""HTTP entry points for the RevenueCat → Supabase user mapping.

Exposes two endpoints:

  POST /revenuecat/sync-user
      Mobile-initiated. Persists the link between the Supabase user id and
      the RevenueCat ``app_user_id`` (which we set equal to the Supabase id
      on the client). Authenticated with the standard bearer JWT.

  POST /revenuecat/webhook
      RevenueCat-initiated. Applies subscription lifecycle events to the
      same mapping row. Authenticated with a shared secret in the
      ``Authorization`` header configured in the RC dashboard.

This is intentionally separate from the existing ``/webhooks/revenuecat``
route (see :mod:`app.routers.webhooks`) which feeds the rich
``subscription_state`` table used by trial-conversion push notifications.
The endpoints here drive a lightweight per-user mapping snapshot.
"""

from __future__ import annotations

import logging
import os
from typing import Any, Dict, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel

from app.routers.deps import require_profile_id
from app.services import posthog_server, revenuecat_users, supabase_db

_LOG = logging.getLogger(__name__)

router = APIRouter(prefix="/revenuecat", tags=["revenuecat"])


class SyncUserResponse(BaseModel):
    ok: bool
    supabase_user_id: str
    revenuecat_app_user_id: str


class SyncUserSubscriptionSnapshot(BaseModel):
    subscription_status: Optional[str] = None
    product_id: Optional[str] = None
    trial_started_at: Optional[str] = None
    expires_at: Optional[str] = None
    purchase_date: Optional[str] = None
    period_type: Optional[str] = None
    is_active: Optional[bool] = None
    unsubscribe_detected_at: Optional[str] = None
    billing_issue_detected_at: Optional[str] = None


class SyncUserRequest(BaseModel):
    subscription: Optional[SyncUserSubscriptionSnapshot] = None


def _expected_webhook_authorization() -> str:
    """Shared secret RevenueCat sends back as the ``Authorization`` header.

    Configured in RC dashboard → Project → Apps → Fitfo → Webhook URL
    settings → "Authorization header value". Must match
    ``REVENUECAT_WEBHOOK_AUTH_TOKEN`` in the API .env.
    """
    return (os.environ.get("REVENUECAT_WEBHOOK_AUTH_TOKEN") or "").strip()


@router.post("/sync-user", response_model=SyncUserResponse)
def sync_user(
    body: SyncUserRequest = SyncUserRequest(),
    profile_id: str = Depends(require_profile_id),
) -> SyncUserResponse:
    """Upsert the RevenueCat ↔ Supabase mapping for the authenticated user.

    No body required: identity comes from the bearer token, phone and Apple
    provider id are looked up from ``profiles`` server-side so the client
    can't lie about them. RevenueCat ``app_user_id`` is always set equal to
    ``profiles.id`` because that's what the mobile client uses when
    configuring the RC SDK.
    """
    try:
        profile = supabase_db.get_profile_by_id(profile_id)
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.exception("sync_user profile lookup failed for %s", profile_id)
        raise HTTPException(
            status_code=500, detail=f"Failed to load profile: {exc}"
        ) from exc

    if profile is None:
        raise HTTPException(status_code=404, detail="Profile not found.")

    phone_number = profile.get("phone")
    apple_provider_id = profile.get("apple_user_id")

    try:
        row = revenuecat_users.upsert_user_mapping(
            supabase_user_id=profile_id,
            revenuecat_app_user_id=profile_id,
            phone_number=phone_number if isinstance(phone_number, str) else None,
            apple_provider_id=apple_provider_id
            if isinstance(apple_provider_id, str)
            else None,
        )
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.exception("sync_user upsert failed for %s", profile_id)
        raise HTTPException(
            status_code=500, detail=f"Failed to sync RevenueCat mapping: {exc}"
        ) from exc

    if body.subscription is not None:
        try:
            snapshot = revenuecat_users.snapshot_from_client_payload(
                body.subscription.model_dump(exclude_none=True)
            )
            revenuecat_users.apply_client_snapshot(
                supabase_user_id=profile_id,
                **snapshot,
            )
        except Exception as exc:
            _LOG.warning(
                "sync_user subscription snapshot failed for %s: %s",
                profile_id,
                exc,
            )

        # Provision Fuel / nutrition roster as soon as Pro is known server-side.
        try:
            from app.services import coaching_client, fitfo_pro_access

            refreshed = supabase_db.get_profile_by_id(profile_id) or {
                "id": profile_id
            }
            if fitfo_pro_access.profile_has_fitfo_pro_access(refreshed):
                coaching_client.ensure_nutrition_client_for_profile(profile_id)
        except Exception as exc:
            _LOG.warning(
                "sync_user nutrition client ensure failed for %s: %s",
                profile_id,
                exc,
            )

    return SyncUserResponse(
        ok=True,
        supabase_user_id=str(row.get("supabase_user_id") or profile_id),
        revenuecat_app_user_id=str(
            row.get("revenuecat_app_user_id") or profile_id
        ),
    )


@router.post("/webhook")
async def webhook(
    request: Request,
    background_tasks: BackgroundTasks,
    authorization: Optional[str] = Header(default=None),
) -> Response:
    """Receive a RevenueCat webhook and apply it to the mapping row.

    Returns 204 on success and on intentionally-ignored events. Returns 401
    on missing/wrong shared secret, 400 on malformed JSON. Any internal
    handler exception is logged and swallowed so RC's retry queue doesn't
    pile up on a single bad event.
    """
    expected = _expected_webhook_authorization()
    if not expected:
        _LOG.error(
            "REVENUECAT_WEBHOOK_AUTH_TOKEN not set — refusing /revenuecat/webhook"
        )
        raise HTTPException(status_code=503, detail="webhook not configured")
    if not authorization or authorization.strip() != expected:
        _LOG.warning("/revenuecat/webhook auth mismatch")
        raise HTTPException(status_code=401, detail="invalid signature")

    try:
        body: Any = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="invalid JSON body")

    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="payload must be an object")

    event = body.get("event")
    if not isinstance(event, dict):
        # We log and 204 instead of 400 here so RC retries don't pile up on
        # a one-off bad envelope. The dropped event will be backfilled by
        # the next status-bearing event for the same subscriber.
        _LOG.warning("/revenuecat/webhook: payload.event missing — ignoring")
        return Response(status_code=204)

    processed = True
    try:
        revenuecat_users.handle_event(event)
    except Exception:
        processed = False
        _LOG.exception(
            "/revenuecat/webhook handler crashed event_type=%s app_user_id=%s",
            (event.get("type") or "?") if isinstance(event, dict) else "?",
            (event.get("app_user_id") or "?") if isinstance(event, dict) else "?",
        )

    app_user_id = str(
        event.get("app_user_id") or event.get("original_app_user_id") or "unknown"
    )
    event_id = str(event.get("id") or "")
    background_tasks.add_task(
        posthog_server.capture,
        "subscription_lifecycle_processed",
        distinct_id=app_user_id,
        properties={
            "event_type": str(event.get("type") or "unknown"),
            "product_id": str(event.get("product_id") or ""),
            "period_type": str(event.get("period_type") or ""),
            "store": str(event.get("store") or ""),
            "environment": str(event.get("environment") or ""),
            "processed": processed,
        },
        insert_id=f"revenuecat:{event_id}" if event_id else None,
    )
    return Response(status_code=204)
