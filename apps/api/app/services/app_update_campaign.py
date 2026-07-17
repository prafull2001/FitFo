"""One-shot app update announcement push campaign.

Targets all users with registered Expo push tokens. Idempotent via
notification_log (user_id, kind, subscription_state_id=NULL) so re-running
the admin endpoint never double-sends.

Trigger via POST /admin/notifications/app-update (dry_run=true to preview).
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Dict, Mapping, Optional

from app.services import expo_push, subscription_state
from app.services.supabase_db import (
    list_expo_push_tokens_for_user_delivery,
    list_user_ids_with_push_tokens,
)

_LOG = logging.getLogger(__name__)

DEEP_LINK_WORKOUTS = "fitfo://workouts"
APP_UPDATE_KIND = "app-update-v3-2026"


@dataclass(frozen=True)
class AppUpdateCampaignResult:
    candidates: int
    sent: int
    skipped_already_sent: int
    skipped_no_tokens: int
    dry_run: bool


def _build_app_update_copy() -> tuple[str, str]:
    return (
        "New features in FitFo 🎉",
        "We've added new features — open the app and check them out.",
    )


def send_app_update_notifications(
    *,
    dry_run: bool = False,
    limit: Optional[int] = None,
) -> AppUpdateCampaignResult:
    """Send the app update push to all users with registered push tokens."""
    sent = 0
    skipped_already_sent = 0
    skipped_no_tokens = 0
    kind = APP_UPDATE_KIND
    notification_log_available = _notification_log_available()

    try:
        user_ids = list_user_ids_with_push_tokens(limit=limit)
    except Exception as exc:
        _LOG.warning("app_update_campaign: candidate query failed: %s", exc)
        return AppUpdateCampaignResult(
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

        title, body = _build_app_update_copy()
        data: Dict[str, Any] = {
            "kind": kind,
            "deepLink": DEEP_LINK_WORKOUTS,
        }

        if dry_run:
            _LOG.info(
                "app-update dry-run would send user=%s tokens=%s title=%r",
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
            log_label=f"app-update:user_id={user_id}",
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
            "app-update: candidates=%s sent=%s skipped_sent=%s skipped_tokens=%s dry_run=%s",
            len(user_ids),
            sent,
            skipped_already_sent,
            skipped_no_tokens,
            dry_run,
        )

    return AppUpdateCampaignResult(
        candidates=len(user_ids),
        sent=sent,
        skipped_already_sent=skipped_already_sent,
        skipped_no_tokens=skipped_no_tokens,
        dry_run=dry_run,
    )


def app_update_result_to_dict(result: AppUpdateCampaignResult) -> Mapping[str, Any]:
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
            "app_update_campaign: notification_log unavailable (sends won't be deduped): %s",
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
            "app_update_campaign: failed to write notification_log user=%s: %s",
            user_id,
            exc,
        )
