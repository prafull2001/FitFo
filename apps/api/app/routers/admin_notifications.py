"""Admin endpoints for one-shot push notification campaigns."""

from __future__ import annotations

import logging
from typing import Any, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services.coaching_db import SupabaseNotConfiguredError
from app.services import twilio_sms
from app.services.app_update_campaign import (
    app_update_result_to_dict,
    send_app_update_notifications,
)
from app.services.coaching_2on1_blast import (
    PresaleBlastResult,
    audience_to_dict,
    count_candidates,
    count_email_candidates,
    get_audience,
    list_leads as list_2on1_leads,
    result_to_dict as presale_blast_result_to_dict,
    run_blast,
    run_email_blast,
)
from app.services import email_send
from app.services.custom_broadcast import (
    CustomBroadcastResult,
    custom_broadcast_result_to_dict,
    list_segments,
    make_kind,
    resolve_segment,
    run_broadcast,
    validate_message,
)
from app.services.v2_active_campaign import (
    send_v2_active_notifications,
    v2_active_result_to_dict,
)
from app.services.winback_campaign import (
    send_v2_launch_broadcast_notifications,
    send_v2_launch_winback_notifications,
    winback_result_to_dict,
)

router = APIRouter(prefix="/admin/notifications", tags=["admin-notifications"])
_LOG = logging.getLogger(__name__)


class V2WinbackRequest(BaseModel):
    dry_run: bool = Field(
        default=True,
        description="When true, counts eligible users without sending pushes.",
    )
    limit: Optional[int] = Field(
        default=None,
        ge=1,
        le=50_000,
        description="Optional cap for staged rollout.",
    )
    all_users: bool = Field(
        default=False,
        description="When true, targets every push-token holder instead of churned only.",
    )


@router.post("/v2-winback", dependencies=[Depends(require_admin_users_access)])
def send_v2_winback(body: V2WinbackRequest) -> dict[str, Any]:
    """Send (or preview) the V2 launch push to churned users with push tokens."""
    if body.all_users:
        result = send_v2_launch_broadcast_notifications(
            dry_run=body.dry_run,
            limit=body.limit,
        )
    else:
        result = send_v2_launch_winback_notifications(
            dry_run=body.dry_run,
            limit=body.limit,
        )
    return winback_result_to_dict(result)


class AppUpdateRequest(BaseModel):
    dry_run: bool = Field(
        default=True,
        description="When true, counts eligible users without sending pushes.",
    )
    limit: Optional[int] = Field(
        default=None,
        ge=1,
        le=50_000,
        description="Optional cap for staged rollout.",
    )


@router.post("/app-update", dependencies=[Depends(require_admin_users_access)])
def send_app_update(body: AppUpdateRequest) -> dict[str, Any]:
    """Send (or preview) the app update announcement to all push-token holders.

    Always runs with dry_run=True by default — set dry_run=false to actually send.
    Idempotent: re-running with the same APP_UPDATE_KIND never double-sends.
    """
    result = send_app_update_notifications(dry_run=body.dry_run, limit=body.limit)
    return app_update_result_to_dict(result)


class V2ActiveRequest(BaseModel):
    dry_run: bool = Field(
        default=True,
        description="When true, counts eligible users without sending pushes.",
    )
    limit: Optional[int] = Field(
        default=None,
        ge=1,
        le=50_000,
        description="Optional cap for staged rollout.",
    )


@router.post("/v2-active", dependencies=[Depends(require_admin_users_access)])
def send_v2_active(body: V2ActiveRequest) -> dict[str, Any]:
    """Send (or preview) the V2 launch push to active/paying users.

    Targets active subscribers, trialing subscribers, creator pass holders,
    and users who completed or saved a workout in the last 7 days.
    Idempotent — re-running never double-sends (V2_ACTIVE_KIND dedup).
    """
    result = send_v2_active_notifications(dry_run=body.dry_run, limit=body.limit)
    return v2_active_result_to_dict(result)


class CoachingNextTaskRequest(BaseModel):
    dry_run: bool = Field(
        default=True,
        description="When true, resolves the eligible audience without sending pushes.",
    )
    limit: Optional[int] = Field(
        default=None,
        ge=1,
        le=50_000,
        description="Optional cap on clients evaluated this run.",
    )


@router.post(
    "/coaching-next-task", dependencies=[Depends(require_admin_users_access)]
)
def send_coaching_next_task(body: CoachingNextTaskRequest) -> dict[str, Any]:
    """Send (or preview) the daily 'do your next task' push to active clients.

    Mirrors the scheduled tick. Idempotent per client per local day — re-running
    never double-sends. Defaults to dry_run=True; set dry_run=false to send now.
    """
    from app.services.coaching_next_task_nudge import fire_next_task_reminders

    result = fire_next_task_reminders(dry_run=body.dry_run, limit=body.limit)
    return {**result, "dry_run": body.dry_run}


@router.get("/segments", dependencies=[Depends(require_admin_users_access)])
def get_segments() -> dict[str, Any]:
    """Available user segments for custom broadcasts (for the admin dropdown)."""
    return {"segments": list_segments()}


class CustomBroadcastRequest(BaseModel):
    segment: str = Field(description="Segment key from GET /admin/notifications/segments.")
    title: str = Field(min_length=1, max_length=120, description="Push notification title.")
    body: str = Field(min_length=1, max_length=500, description="Push notification body.")
    deep_link: Optional[str] = Field(
        default=None,
        max_length=300,
        description="Optional deep link (e.g. fitfo://workouts) opened on tap.",
    )
    dry_run: bool = Field(
        default=True,
        description="When true, counts eligible users without sending pushes.",
    )
    limit: Optional[int] = Field(
        default=None,
        ge=1,
        le=50_000,
        description="Optional cap for staged rollout.",
    )


@router.post("/custom", dependencies=[Depends(require_admin_users_access)])
def send_custom(
    body: CustomBroadcastRequest,
    background_tasks: BackgroundTasks,
) -> dict[str, Any]:
    """Send (or preview) a custom push to a chosen user segment.

    Defaults to dry_run=True — set dry_run=false to actually send. Preview
    returns the audience size instantly without sending. A real send is
    dispatched to a background task and returns immediately (queued=true) so
    large audiences never hit the gateway timeout.
    """
    try:
        title, message = validate_message(title=body.title, body=body.body)
        user_ids = resolve_segment(body.segment, limit=body.limit)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    kind = make_kind(title=title)

    if body.dry_run:
        result = CustomBroadcastResult(
            segment=body.segment,
            kind=kind,
            candidates=len(user_ids),
            sent=len(user_ids),
            dry_run=True,
            queued=False,
        )
        return custom_broadcast_result_to_dict(result)

    background_tasks.add_task(
        run_broadcast,
        user_ids=user_ids,
        title=title,
        body=message,
        deep_link=body.deep_link,
        kind=kind,
    )
    result = CustomBroadcastResult(
        segment=body.segment,
        kind=kind,
        candidates=len(user_ids),
        sent=0,
        dry_run=False,
        queued=True,
    )
    return custom_broadcast_result_to_dict(result)


@router.get("/2on1-presale", dependencies=[Depends(require_admin_users_access)])
def get_2on1_presale_audience() -> dict[str, Any]:
    """Audience size + the individual signups for the 2:1 coaching presale."""
    from app.services import sendblue

    audience = get_audience()
    return {
        **audience_to_dict(audience),
        "sms_configured": twilio_sms.sms_configured(),
        "email_configured": email_send.email_configured(),
        "sendblue_configured": sendblue.configured(),
        "sendblue_number": sendblue.get_number() or None,
        "leads": list_2on1_leads(),
    }


class TwoOnOneAccessCodeByPhoneRequest(BaseModel):
    phone: str = Field(min_length=7, max_length=32)


@router.post(
    "/2on1-presale/leads/{lead_id}/launch-link",
    dependencies=[Depends(require_admin_users_access)],
)
def issue_2on1_presale_launch_link(lead_id: str) -> dict[str, Any]:
    """Mint (if needed) a lead's personal launch link for manual SMS outreach."""
    from app.services import coaching_2on1_launch as launch

    try:
        result = launch.resolve_launch_link_for_lead_id(lead_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not result or not result.get("link"):
        raise HTTPException(status_code=404, detail="Lead not found")
    return result


@router.post(
    "/2on1-presale/launch-link",
    dependencies=[Depends(require_admin_users_access)],
)
def issue_2on1_presale_launch_link_by_phone(
    body: TwoOnOneAccessCodeByPhoneRequest,
) -> dict[str, Any]:
    """Resolve a launch link matched by phone (manual SMS outreach)."""
    from app.services import coaching_2on1_launch as launch

    try:
        result = launch.resolve_launch_link_for_phone(body.phone)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not result or not result.get("link"):
        raise HTTPException(status_code=404, detail="Lead not found for that phone")
    return result


@router.post(
    "/2on1-presale/leads/{lead_id}/access-code",
    dependencies=[Depends(require_admin_users_access)],
)
def issue_2on1_presale_access_code(lead_id: str) -> dict[str, Any]:
    """Mint (or return) a lead's community access code for manual SMS outreach."""
    from app.services import coaching_2on1_launch as launch

    try:
        result = launch.issue_access_code_for_lead_id(lead_id, force_new=True)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not result:
        raise HTTPException(status_code=404, detail="Lead not found")
    if not result.get("access_code"):
        raise HTTPException(
            status_code=500,
            detail="Could not mint access code — run coaching 2:1 launch migrations",
        )
    return result


@router.post(
    "/2on1-presale/access-code",
    dependencies=[Depends(require_admin_users_access)],
)
def issue_2on1_presale_access_code_by_phone(
    body: TwoOnOneAccessCodeByPhoneRequest,
) -> dict[str, Any]:
    """Mint (or return) a lead's access code matched by phone (manual SMS outreach)."""
    from app.services import coaching_2on1_launch as launch

    try:
        result = launch.issue_access_code_for_phone(body.phone, force_new=True)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not result:
        raise HTTPException(status_code=404, detail="Lead not found for that phone")
    if not result.get("access_code"):
        raise HTTPException(
            status_code=500,
            detail="Could not mint access code — run coaching 2:1 launch migrations",
        )
    return result


class TwoOnOneEmailBlastRequest(BaseModel):
    message: Optional[str] = Field(
        default=None,
        max_length=1200,
        description="Ignored — launch blast uses the fixed Jacob & Nuno template.",
    )
    only_pending: bool = Field(
        default=True,
        description="When true, skip leads already emailed (email_notified_at set).",
    )
    only_no_card: bool = Field(
        default=True,
        description="When true, only email leads without a card on file.",
    )
    dry_run: bool = Field(
        default=True,
        description="When true, counts the audience without emailing anyone.",
    )
    limit: Optional[int] = Field(
        default=None,
        ge=1,
        le=50_000,
        description="Optional cap for a staged send.",
    )
    source: Optional[str] = Field(
        default=None,
        max_length=100,
        description="Limit to one offer (e.g. 'jacob-and-nuno'). Omit for all 2:1 leads.",
    )


class TwoOnOneBlastRequest(BaseModel):
    message: str = Field(
        min_length=1,
        max_length=1200,
        description="SMS body. Use {name} to insert the lead's first name.",
    )
    only_pending: bool = Field(
        default=True,
        description="When true, skip leads already texted (notified_at set).",
    )
    dry_run: bool = Field(
        default=True,
        description="When true, counts the audience without texting anyone.",
    )
    limit: Optional[int] = Field(
        default=None,
        ge=1,
        le=50_000,
        description="Optional cap for a staged send.",
    )
    source: Optional[str] = Field(
        default=None,
        max_length=100,
        description="Limit to one offer/coach pair (e.g. 'jacob-and-nuno'). "
        "Omit to text everyone across all 2:1 offers.",
    )


@router.post("/2on1-presale", dependencies=[Depends(require_admin_users_access)])
def send_2on1_presale(
    body: TwoOnOneBlastRequest,
    background_tasks: BackgroundTasks,
) -> dict[str, Any]:
    """Text (or preview) the 2:1 coaching presale list that the program is live.

    Defaults to dry_run=True — set dry_run=false to actually send. Preview
    returns the audience size instantly. A real send is dispatched to a
    background task (queued=true) so large lists never hit the gateway timeout.
    """
    message = body.message.strip()
    if not message:
        raise HTTPException(status_code=400, detail="Message is required.")

    source = (body.source or "").strip() or None
    candidates = count_candidates(
        only_pending=body.only_pending, limit=body.limit, source=source
    )

    if body.dry_run:
        return presale_blast_result_to_dict(
            PresaleBlastResult(
                candidates=candidates,
                sent=0,
                failed=0,
                dry_run=True,
                queued=False,
            )
        )

    if not twilio_sms.sms_configured():
        raise HTTPException(
            status_code=503,
            detail=(
                "Twilio SMS is not configured. Set TWILIO_SMS_ENABLED=1 and "
                "TWILIO_MESSAGING_SERVICE_SID or TWILIO_SMS_FROM "
                "(plus TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN)."
            ),
        )

    background_tasks.add_task(
        run_blast,
        message=message,
        only_pending=body.only_pending,
        limit=body.limit,
        source=source,
    )
    return presale_blast_result_to_dict(
        PresaleBlastResult(
            candidates=candidates,
            sent=0,
            failed=0,
            dry_run=False,
            queued=True,
        )
    )


@router.post(
    "/2on1-presale/resend-confirmation-emails",
    dependencies=[Depends(require_admin_users_access)],
)
def resend_2on1_presale_confirmation_emails(
    background_tasks: BackgroundTasks,
    limit: int = Query(default=500, ge=1, le=500),
    dry_run: bool = Query(default=False),
) -> dict[str, Any]:
    """Send card-save confirmation emails to leads that never received one."""
    from app.services import coaching_public

    if not email_send.email_configured():
        raise HTTPException(
            status_code=503,
            detail="RESEND_API_KEY is not configured — confirmation emails cannot send.",
        )
    if dry_run:
        return coaching_public.preview_2on1_presale_confirmation_emails(limit=limit)
    preview = coaching_public.preview_2on1_presale_confirmation_emails(limit=limit)
    background_tasks.add_task(
        coaching_public.backfill_2on1_presale_confirmation_emails, limit=limit
    )
    return {
        "queued": True,
        "dry_run": False,
        "candidates": preview.get("candidates", 0),
        "note": "Confirmation emails sending in the background — check API logs.",
    }


class TestEmailRequest(BaseModel):
    to: str = Field(..., min_length=3, max_length=320)
    name: Optional[str] = Field(default=None, max_length=80)
    message: Optional[str] = Field(default=None, max_length=1200)


@router.post(
    "/test-email",
    dependencies=[Depends(require_admin_users_access)],
)
def send_test_branded_email(body: TestEmailRequest) -> dict[str, Any]:
    """Send one branded launch email to a single address (smoke test)."""
    from app.services import coaching_emails

    to = body.to.strip().lower()
    if "@" not in to:
        raise HTTPException(status_code=400, detail="Enter a valid email address.")

    if not email_send.email_configured():
        raise HTTPException(
            status_code=503,
            detail="RESEND_API_KEY is not configured — emails cannot send.",
        )

    ok = coaching_emails.send_2on1_presale_launch_blast(
        buyer_email=to,
        body_text="",
        name=body.name,
    )
    if not ok:
        raise HTTPException(status_code=502, detail="Resend rejected the test email.")
    return {"ok": True, "to": to}


@router.post(
    "/2on1-presale/email-blast",
    dependencies=[Depends(require_admin_users_access)],
)
def send_2on1_presale_email_blast(
    body: TwoOnOneEmailBlastRequest,
    background_tasks: BackgroundTasks,
) -> dict[str, Any]:
    """Email (or preview) the 2:1 presale list via Resend — leads must have email."""
    source = (body.source or "").strip() or None
    candidates = count_email_candidates(
        only_pending=body.only_pending,
        only_no_card=body.only_no_card,
        limit=body.limit,
        source=source,
    )

    if body.dry_run:
        return presale_blast_result_to_dict(
            PresaleBlastResult(
                candidates=candidates,
                sent=0,
                failed=0,
                dry_run=True,
                queued=False,
            )
        )

    if not email_send.email_configured():
        raise HTTPException(
            status_code=503,
            detail="RESEND_API_KEY is not configured — emails cannot send.",
        )

    background_tasks.add_task(
        _run_email_blast_task,
        only_pending=body.only_pending,
        only_no_card=body.only_no_card,
        limit=body.limit,
        source=source,
    )
    return presale_blast_result_to_dict(
        PresaleBlastResult(
            candidates=candidates,
            sent=0,
            failed=0,
            dry_run=False,
            queued=True,
        )
    )


def _run_email_blast_task(
    *,
    only_pending: bool,
    only_no_card: bool,
    limit: Optional[int],
    source: Optional[str],
) -> None:
    try:
        run_email_blast(
            only_pending=only_pending,
            only_no_card=only_no_card,
            limit=limit,
            source=source,
        )
    except Exception:
        _LOG.exception("2on1 presale email blast failed")


@router.post(
    "/2on1-presale/backfill-billing",
    dependencies=[Depends(require_admin_users_access)],
)
def backfill_2on1_presale_billing(
    background_tasks: BackgroundTasks,
    limit: int = Query(default=200, ge=1, le=500),
    dry_run: bool = Query(default=False),
) -> dict[str, Any]:
    """Schedule launch billing for card-down leads whose presale sub was cancelled."""
    from app.services import coaching_public, stripe_billing

    if not stripe_billing.is_configured():
        raise HTTPException(
            status_code=503,
            detail="Stripe is not configured — billing backfill cannot run.",
        )
    try:
        if dry_run:
            return coaching_public.backfill_2on1_presale_billing_subscriptions(
                limit=limit, dry_run=True
            )

        preview = coaching_public.backfill_2on1_presale_billing_subscriptions(
            limit=limit, dry_run=True
        )
        background_tasks.add_task(
            coaching_public.backfill_2on1_presale_billing_subscriptions,
            limit=limit,
            dry_run=False,
        )
        return {
            "queued": True,
            "dry_run": False,
            "scanned": preview.get("scanned", 0),
            "expected_created": preview.get("created", 0),
            "expected_reactivated": preview.get("reactivated", 0),
            "launch_at": preview.get("launch_at"),
            "note": "Backfill running in the background — check API logs for errors.",
        }
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail="Supabase is not configured.") from exc
    except Exception as exc:
        _LOG.exception("2on1 presale billing backfill failed")
        raise HTTPException(
            status_code=500,
            detail=f"Billing backfill failed: {exc}",
        ) from exc


@router.post(
    "/2on1-presale/charge-launch",
    dependencies=[Depends(require_admin_users_access)],
)
def charge_2on1_presale_launch(
    background_tasks: BackgroundTasks,
    limit: int = Query(default=200, ge=1, le=500),
    dry_run: bool = Query(default=False),
) -> dict[str, Any]:
    """Bill card-down presale leads now — end trials / recreate canceled subs."""
    from app.services import coaching_public, stripe_billing

    if not stripe_billing.is_configured():
        raise HTTPException(
            status_code=503,
            detail="Stripe is not configured — launch charge cannot run.",
        )
    try:
        if dry_run:
            return coaching_public.charge_2on1_presale_launch_subscriptions(
                limit=limit, dry_run=True
            )

        preview = coaching_public.charge_2on1_presale_launch_subscriptions(
            limit=limit, dry_run=True
        )
        background_tasks.add_task(
            coaching_public.charge_2on1_presale_launch_subscriptions,
            limit=limit,
            dry_run=False,
        )
        return {
            "queued": True,
            "dry_run": False,
            "card_down": preview.get("card_down", 0),
            "already_paid": preview.get("already_paid", 0),
            "scanned": preview.get("scanned", 0),
            "expected_charged": preview.get("charged", 0),
            "expected_reactivated": preview.get("reactivated", 0),
            "expected_recreated": preview.get("recreated", 0),
            "note": "Charging in the background — check Stripe + API logs.",
        }
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail="Supabase is not configured.") from exc
    except Exception as exc:
        _LOG.exception("2on1 presale launch charge failed")
        raise HTTPException(
            status_code=500,
            detail=f"Launch charge failed: {exc}",
        ) from exc
