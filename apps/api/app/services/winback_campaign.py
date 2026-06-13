"""One-shot V2 launch push campaigns.

``send_v2_launch_winback_notifications`` targets churned users with push tokens
(trial/sub ended, not currently active). ``send_v2_launch_broadcast_notifications``
targets every push-token holder. Sends are idempotent via notification_log
(user_id, kind, subscription_state_id=NULL) when that table exists.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Mapping, Optional

from app.services import expo_push, subscription_state
from app.services.supabase_db import (
    list_churned_winback_user_ids,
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


def _list_churned_candidate_user_ids(*, limit: Optional[int] = None) -> List[str]:
    """Prefer subscription_state churn rows; fall back to revenuecat_users."""
    try:
        rows = subscription_state.list_churned_trial_candidates(limit=None)
        user_ids: List[str] = []
        for row in rows:
            user_id = str(row.get("user_id") or "").strip()
            if not user_id or not list_expo_push_tokens_for_user(user_id):
                continue
            user_ids.append(user_id)
            if limit is not None and len(user_ids) >= limit:
                return user_ids[:limit]
        if user_ids:
            return user_ids
    except Exception as exc:
        _LOG.warning(
            "v2 launch winback: subscription_state churn query unavailable: %s",
            exc,
        )
    return list_churned_winback_user_ids(limit=limit)


def _send_v2_launch_notifications(
    *,
    user_ids: List[str],
    dry_run: bool,
    log_label_prefix: str,
) -> WinbackCampaignResult:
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
            log_label=f"{log_label_prefix}:user_id={user_id}",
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
            "%s: candidates=%s sent=%s skipped_sent=%s skipped_tokens=%s dry_run=%s",
            log_label_prefix,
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


def _run_campaign(
    *,
    list_candidates: Callable[..., List[str]],
    dry_run: bool,
    limit: Optional[int],
    log_label_prefix: str,
) -> WinbackCampaignResult:
    try:
        user_ids = list_candidates(limit=limit)
    except Exception as exc:
        _LOG.warning("%s: candidate query failed: %s", log_label_prefix, exc)
        return WinbackCampaignResult(
            candidates=0,
            sent=0,
            skipped_already_sent=0,
            skipped_no_tokens=0,
            dry_run=dry_run,
        )
    return _send_v2_launch_notifications(
        user_ids=user_ids,
        dry_run=dry_run,
        log_label_prefix=log_label_prefix,
    )


def send_v2_launch_winback_notifications(
    *,
    dry_run: bool = False,
    limit: Optional[int] = None,
) -> WinbackCampaignResult:
    """Send the V2 launch push to churned users with push tokens (excludes active subs)."""
    return _run_campaign(
        list_candidates=_list_churned_candidate_user_ids,
        dry_run=dry_run,
        limit=limit,
        log_label_prefix="v2 launch winback",
    )


def send_v2_launch_broadcast_notifications(
    *,
    dry_run: bool = False,
    limit: Optional[int] = None,
) -> WinbackCampaignResult:
    """Send the V2 launch push to every user with a registered push token."""
    return _run_campaign(
        list_candidates=list_user_ids_with_push_tokens,
        dry_run=dry_run,
        limit=limit,
        log_label_prefix="v2 launch broadcast",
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
            "v2 launch: notification_log unavailable (sends won't be deduped): %s",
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
            "v2 launch: failed to write notification_log user=%s: %s",
            user_id,
            exc,
        )


def winback_result_to_dict(result: WinbackCampaignResult) -> Mapping[str, Any]:
    return {
        "candidates": result.candidates,
        "sent": result.sent,
        "skipped_already_sent": result.skipped_already_sent,
        "skipped_no_tokens": result.skipped_no_tokens,
        "dry_run": result.dry_run,
    }
