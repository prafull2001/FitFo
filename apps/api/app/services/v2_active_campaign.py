"""V2 launch push campaign targeting active and paying users.

Targets users who are active/paying subscribers OR have been active in the app
in the last 7 days (completed or saved a workout). Idempotent via
notification_log (user_id, kind, subscription_state_id=NULL).

Copy is intentionally distinct from the all-users broadcast (app_update_campaign).
Trigger via POST /admin/notifications/v2-active (dry_run=true to preview).
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Dict, Mapping, Optional

from app.services import expo_push, subscription_state
from app.services.supabase_db import (
    list_active_paying_user_ids,
    list_expo_push_tokens_for_user_delivery,
)

_LOG = logging.getLogger(__name__)

DEEP_LINK_WORKOUTS = "fitfo://workouts"
V2_ACTIVE_KIND = "v2-active-launch-2026"


@dataclass(frozen=True)
class V2ActiveCampaignResult:
    candidates: int
    sent: int
    skipped_already_sent: int
    skipped_no_tokens: int
    dry_run: bool


def _build_v2_active_copy() -> tuple[str, str]:
    return (
        "FitFo just got a major upgrade ⚡",
        "The app is completely rebuilt — open it and see the difference for yourself.",
    )


def send_v2_active_notifications(
    *,
    dry_run: bool = False,
    limit: Optional[int] = None,
) -> V2ActiveCampaignResult:
    """Send the V2 launch push to active/paying users."""
    sent = 0
    skipped_already_sent = 0
    skipped_no_tokens = 0
    kind = V2_ACTIVE_KIND
    notification_log_available = _notification_log_available()

    try:
        user_ids = list_active_paying_user_ids(limit=limit)
    except Exception as exc:
        _LOG.warning("v2_active_campaign: candidate query failed: %s", exc)
        return V2ActiveCampaignResult(
            candidates=0,
            sent=0,
            skipped_already_sent=0,
            skipped_no_tokens=0,
            dry_run=dry_run,
        )

    for user_id in user_ids:
        if notification_log_available and _already_sent(user_id=user_id, kind=kind):
            skipped_already_sent += 1
            continue

        tokens = list_expo_push_tokens_for_user_delivery(user_id)
        if not tokens:
            skipped_no_tokens += 1
            if not dry_run and notification_log_available:
                _record_send(
                    user_id=user_id,
                    kind=kind,
                    sent_payload={"skipped": "no_push_tokens"},
                    expo_response=None,
                )
            continue

        title, body = _build_v2_active_copy()
        data: Dict[str, Any] = {
            "kind": kind,
            "deepLink": DEEP_LINK_WORKOUTS,
        }

        if dry_run:
            _LOG.info(
                "v2-active dry-run would send user=%s tokens=%s title=%r",
                user_id,
                len(tokens),
                title,
            )
            sent += 1
            continue

        expo_response = expo_push.send_push(
            expo_push_tokens=tokens,
            title=title,
            body=body,
            data=data,
            log_label=f"v2-active:user_id={user_id}",
        )
        if notification_log_available:
            _record_send(
                user_id=user_id,
                kind=kind,
                sent_payload={"title": title, "body": body, "data": data},
                expo_response=expo_response,
            )
        sent += 1

    if sent or skipped_already_sent or skipped_no_tokens:
        _LOG.info(
            "v2-active: candidates=%s sent=%s skipped_sent=%s skipped_tokens=%s dry_run=%s",
            len(user_ids),
            sent,
            skipped_already_sent,
            skipped_no_tokens,
            dry_run,
        )

    return V2ActiveCampaignResult(
        candidates=len(user_ids),
        sent=sent,
        skipped_already_sent=skipped_already_sent,
        skipped_no_tokens=skipped_no_tokens,
        dry_run=dry_run,
    )


def v2_active_result_to_dict(result: V2ActiveCampaignResult) -> Mapping[str, Any]:
    return {
        "candidates": result.candidates,
        "sent": result.sent,
        "skipped_already_sent": result.skipped_already_sent,
        "skipped_no_tokens": result.skipped_no_tokens,
        "dry_run": result.dry_run,
    }


def _notification_log_available() -> bool:
    try:
        subscription_state.has_notification_log(
            user_id="00000000-0000-0000-0000-000000000000",
            kind="probe",
            subscription_state_id=None,
        )
        return True
    except Exception as exc:
        _LOG.warning(
            "v2_active_campaign: notification_log unavailable (sends won't be deduped): %s",
            exc,
        )
        return False


def _already_sent(*, user_id: str, kind: str) -> bool:
    try:
        return subscription_state.has_notification_log(
            user_id=user_id,
            kind=kind,
            subscription_state_id=None,
        )
    except Exception:
        return False


def _record_send(
    *,
    user_id: str,
    kind: str,
    sent_payload: Mapping[str, Any],
    expo_response: Optional[Mapping[str, Any]],
) -> None:
    try:
        subscription_state.insert_notification_log(
            user_id=user_id,
            kind=kind,
            subscription_state_id=None,
            sent_payload=sent_payload,
            expo_response=expo_response,
        )
    except Exception as exc:
        _LOG.warning(
            "v2_active_campaign: failed to write notification_log user=%s: %s",
            user_id,
            exc,
        )
