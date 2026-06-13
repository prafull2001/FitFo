"""One-shot win-back push campaign for churned trial users (e.g. V2 launch).

Targets users who:
  - started a free trial (period_type=trial) but never converted to paid
  - trial access has ended (trial_end_at in the past)
  - do not currently have Pro access
  - still have at least one Expo push token registered

Sends are idempotent via notification_log (user_id, kind, subscription_state_id).
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Dict, Mapping, Optional

from app.services import expo_push, subscription_state
from app.services.supabase_db import list_expo_push_tokens_for_user

_LOG = logging.getLogger(__name__)

DEEP_LINK_V2_WINBACK = "fitfo://subscribe"


@dataclass(frozen=True)
class WinbackCampaignResult:
    candidates: int
    sent: int
    skipped_already_sent: int
    skipped_no_tokens: int
    dry_run: bool


def _build_v2_winback_copy() -> tuple[str, str]:
    return (
        "Fitfo V2 is here",
        "We rebuilt the app from the ground up. Come back for a fresh 7-day free trial.",
    )


def send_v2_launch_winback_notifications(
    *,
    dry_run: bool = False,
    limit: Optional[int] = None,
) -> WinbackCampaignResult:
    """Send the V2 launch win-back push to eligible churned trial users."""
    try:
        candidates = subscription_state.list_churned_trial_candidates(limit=limit)
    except Exception as exc:
        _LOG.warning("winback_campaign: candidate query failed: %s", exc)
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

    for row in candidates:
        user_id = str(row.get("user_id") or "").strip()
        state_id = row.get("id")
        if not user_id or not state_id:
            continue

        if subscription_state.has_notification_log(
            user_id=user_id,
            kind=expo_push.V2_LAUNCH_WINBACK_KIND,
            subscription_state_id=state_id,
        ):
            skipped_already_sent += 1
            continue

        tokens = list_expo_push_tokens_for_user(user_id)
        if not tokens:
            skipped_no_tokens += 1
            if not dry_run:
                subscription_state.insert_notification_log(
                    user_id=user_id,
                    kind=expo_push.V2_LAUNCH_WINBACK_KIND,
                    subscription_state_id=state_id,
                    sent_payload={"skipped": "no_push_tokens"},
                    expo_response=None,
                )
            continue

        title, body = _build_v2_winback_copy()
        data: Dict[str, Any] = {
            "kind": expo_push.V2_LAUNCH_WINBACK_KIND,
            "deepLink": DEEP_LINK_V2_WINBACK,
            "subscriptionStateId": state_id,
        }

        if dry_run:
            _LOG.info(
                "winback dry-run would send user=%s tokens=%s title=%r",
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
            log_label=f"v2-winback:user_id={user_id}",
        )
        subscription_state.insert_notification_log(
            user_id=user_id,
            kind=expo_push.V2_LAUNCH_WINBACK_KIND,
            subscription_state_id=state_id,
            sent_payload={"title": title, "body": body, "data": data},
            expo_response=expo_response,
        )
        sent += 1

    if sent or skipped_already_sent or skipped_no_tokens:
        _LOG.info(
            "v2 winback campaign: candidates=%s sent=%s skipped_sent=%s skipped_tokens=%s dry_run=%s",
            len(candidates),
            sent,
            skipped_already_sent,
            skipped_no_tokens,
            dry_run,
        )

    return WinbackCampaignResult(
        candidates=len(candidates),
        sent=sent,
        skipped_already_sent=skipped_already_sent,
        skipped_no_tokens=skipped_no_tokens,
        dry_run=dry_run,
    )


def winback_result_to_dict(result: WinbackCampaignResult) -> Mapping[str, Any]:
    return {
        "candidates": result.candidates,
        "sent": result.sent,
        "skipped_already_sent": result.skipped_already_sent,
        "skipped_no_tokens": result.skipped_no_tokens,
        "dry_run": result.dry_run,
    }
