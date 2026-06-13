"""One-shot V2 launch push campaigns.

``send_v2_launch_broadcast_notifications`` targets every user with a registered
push token (mass V2 announcement). Sends are idempotent via notification_log
(user_id, kind, subscription_state_id=NULL).
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Dict, Mapping, Optional

from app.services import expo_push, subscription_state
from app.services.supabase_db import (
    list_expo_push_tokens_for_user,
    list_user_ids_with_push_tokens,
)

_LOG = logging.getLogger(__name__)

DEEP_LINK_V2_LAUNCH = "fitfo://subscribe"
V2_LAUNCH_PROMO_CODE = "Striker"


@dataclass(frozen=True)
class WinbackCampaignResult:
    candidates: int
    sent: int
    skipped_already_sent: int
    skipped_no_tokens: int
    dry_run: bool


def _build_v2_launch_broadcast_copy() -> tuple[str, str]:
    return (
        "Jacob here",
        f"We just launched V2 with cool new features. Code {V2_LAUNCH_PROMO_CODE} for a free week.",
    )


def send_v2_launch_broadcast_notifications(
    *,
    dry_run: bool = False,
    limit: Optional[int] = None,
) -> WinbackCampaignResult:
    """Send the V2 launch push to every user with a registered push token."""
    try:
        user_ids = list_user_ids_with_push_tokens(limit=limit)
    except Exception as exc:
        _LOG.warning("v2_launch_broadcast: candidate query failed: %s", exc)
        return WinbackCampaignResult(
            candidates=0,
            sent=0,
            skipped_already_sent=0,
            skipped_no_tokens=0,
            dry_run=dry_run,
        )

    sent = 0
    skipped_already_sent = 0
    skipped_no_tokens = 0
    kind = expo_push.V2_LAUNCH_BROADCAST_KIND
    notification_log_available = _notification_log_available()

    for user_id in user_ids:
        if notification_log_available and _already_sent(user_id=user_id, kind=kind):
            skipped_already_sent += 1
            continue

        tokens = list_expo_push_tokens_for_user(user_id)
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

        title, body = _build_v2_launch_broadcast_copy()
        data: Dict[str, Any] = {
            "kind": kind,
            "deepLink": DEEP_LINK_V2_LAUNCH,
            "promoCode": V2_LAUNCH_PROMO_CODE,
        }

        if dry_run:
            _LOG.info(
                "v2 launch dry-run would send user=%s tokens=%s title=%r",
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
            log_label=f"v2-launch:user_id={user_id}",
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
            "v2 launch broadcast: candidates=%s sent=%s skipped_sent=%s skipped_tokens=%s dry_run=%s",
            len(user_ids),
            sent,
            skipped_already_sent,
            skipped_no_tokens,
            dry_run,
        )

    return WinbackCampaignResult(
        candidates=len(user_ids),
        sent=sent,
        skipped_already_sent=skipped_already_sent,
        skipped_no_tokens=skipped_no_tokens,
        dry_run=dry_run,
    )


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
            "v2 launch broadcast: notification_log unavailable (sends won't be deduped): %s",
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
            "v2 launch broadcast: failed to write notification_log user=%s: %s",
            user_id,
            exc,
        )


# Backwards-compatible alias for scripts/admin routes wired before broadcast scope.
send_v2_launch_winback_notifications = send_v2_launch_broadcast_notifications


def winback_result_to_dict(result: WinbackCampaignResult) -> Mapping[str, Any]:
    return {
        "candidates": result.candidates,
        "sent": result.sent,
        "skipped_already_sent": result.skipped_already_sent,
        "skipped_no_tokens": result.skipped_no_tokens,
        "dry_run": result.dry_run,
    }
