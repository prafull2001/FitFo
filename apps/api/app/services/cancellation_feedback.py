"""Helpers for public cancellation + pricing-interview submissions."""

from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Any, Mapping, Optional

_MERGE_WINDOW = timedelta(days=7)

# --- Normalized churn-reason taxonomy -------------------------------------
#
# Cancel reasons arrive from four surfaces with four different vocabularies:
#   - web /cancelation radio labels        ("Too expensive", "Found something else")
#   - web /coaching/cancel interview (Q8)  ("Price", "Confusion", "Trust", "Not ready")
#   - mobile Pro cancel enum ids/labels    ("too_expensive", "didnt_need_it", …)
#   - RevenueCat / Apple store codes        ("PRICE_INCREASE", "UNSUBSCRIBE", …)
#
# To answer "why are people churning" we fold all of them into one small set
# of canonical codes so tallies are comparable across products/sources.

REASON_NOT_GIVEN = "not_given"

# Ordered so the breakdown reads sensibly when counts tie.
REASON_LABELS: dict[str, str] = {
    "too_expensive": "Too expensive",
    "not_needed": "Not using it / didn't need it",
    "missing_features": "Missing features",
    "bugs_or_issues": "Bugs or issues",
    "didnt_understand": "Confusing / didn't understand",
    "found_alternative": "Found an alternative",
    "accidental": "Didn't mean to sign up",
    "trust": "Trust concerns",
    "not_ready": "Not ready yet",
    "just_testing": "Just testing",
    "billing_issue": "Billing problem",
    "other": "Other / something else",
    REASON_NOT_GIVEN: "No reason given",
}

# Exact-match lookup for known enum ids / option labels / store codes.
# Keys are lower-cased + whitespace-trimmed.
_REASON_EXACT: dict[str, str] = {
    # mobile Pro enum ids (apps/mobile/src/lib/cancelFeedback.ts)
    "too_expensive": "too_expensive",
    "didnt_understand_app": "didnt_understand",
    "bugs_or_issues": "bugs_or_issues",
    "didnt_need_it": "not_needed",
    "missing_features": "missing_features",
    "just_testing": "just_testing",
    "other": "other",
    # mobile coaching exit survey primary_reasons
    "not_enough_support": "missing_features",
    "program_not_working": "not_needed",
    "coach_slow_to_reply": "missing_features",
    "app_confusing": "didnt_understand",
    "not_seeing_results": "not_needed",
    "life_got_busy": "not_needed",
    "found_alternative": "found_alternative",
    # web /cancelation radio labels
    "not using it enough": "not_needed",
    "didn't mean to sign up": "accidental",
    "missing a feature i need": "missing_features",
    "found something else": "found_alternative",
    "something else": "other",
    # web coaching interview Q8
    "price": "too_expensive",
    "confusion": "didnt_understand",
    "trust": "trust",
    "not ready": "not_ready",
    # RevenueCat / Apple store cancel codes
    "price_increase": "too_expensive",
    "billing_error": "billing_issue",
    "customer_support": "other",
    "developer_initiated": "other",
    "unsubscribe": "not_needed",
    "subscription_paused": "not_ready",
    "unknown": REASON_NOT_GIVEN,
}

# Substring fallback for free text. Checked in order; first hit wins.
_REASON_KEYWORDS: list[tuple[tuple[str, ...], str]] = [
    (("expens", "too much", "afford", "cost too", "pricey", "price"), "too_expensive"),
    (("bug", "crash", "glitch", "broke", "not work", "doesn't work", "error"), "bugs_or_issues"),
    (("confus", "understand", "how to", "figure out", "complicated"), "didnt_understand"),
    (("missing", "feature", "wish it", "needs a", "no option"), "missing_features"),
    (("accident", "didn't mean", "did not mean", "mistake", "by mistake"), "accidental"),
    (("competitor", "another app", "found", "switch", "instead", "alternative"), "found_alternative"),
    (("trust", "scam", "sketch", "legit"), "trust"),
    (("test", "trying it", "just checking", "curious"), "just_testing"),
    (("not ready", "later", "not the right time", "come back"), "not_ready"),
    (("don't use", "dont use", "not using", "no time", "didn't need", "dont need", "don't need", "stopped"), "not_needed"),
]


def normalize_reason_code(raw: Any) -> str:
    """Fold any raw cancel reason (enum id, option label, store code, or free
    text) into a canonical reason code. Returns ``not_given`` for empties."""
    text = str(raw or "").strip()
    if not text:
        return REASON_NOT_GIVEN
    lowered = text.lower()

    # Coaching modal stores "<Reason label>: <free text>" — the label is the
    # authoritative signal, so try the segment before the first colon first.
    head = lowered.split(":", 1)[0].strip()
    for candidate in (lowered, head):
        if candidate in _REASON_EXACT:
            return _REASON_EXACT[candidate]

    for needles, code in _REASON_KEYWORDS:
        if any(needle in lowered for needle in needles):
            return code

    return "other"


def reason_label(code: Optional[str]) -> str:
    if not code:
        return REASON_LABELS[REASON_NOT_GIVEN]
    return REASON_LABELS.get(code, code)


def normalize_phone(phone: str | None) -> str:
    return re.sub(r"\D", "", (phone or "").strip())


def identity_key(row: Mapping[str, Any]) -> str:
    email = (row.get("email") or "").strip().lower()
    if email:
        return f"email:{email}"
    phone = normalize_phone(row.get("phone"))
    if phone:
        return f"phone:{phone}"
    name = (row.get("name") or "").strip().lower()
    row_id = row.get("id")
    return f"name:{name}:{row_id}"


def answer_richness(answers: Any) -> int:
    if not isinstance(answers, dict):
        return 0
    score = 0
    for entry in answers.values():
        if not isinstance(entry, dict):
            continue
        value = entry.get("value")
        if isinstance(value, str) and value.strip():
            score += 2
        values = entry.get("values")
        if isinstance(values, list):
            score += sum(1 for item in values if str(item).strip())
        other = entry.get("other")
        if isinstance(other, str) and other.strip():
            score += 1
    return score


def pick_richer_row(
    left: Mapping[str, Any],
    right: Mapping[str, Any],
) -> dict[str, Any]:
    left_score = answer_richness(left.get("answers"))
    right_score = answer_richness(right.get("answers"))
    if left_score != right_score:
        return dict(left if left_score > right_score else right)

    left_reason = bool((left.get("cancel_reason") or "").strip())
    right_reason = bool((right.get("cancel_reason") or "").strip())
    if left_reason != right_reason:
        return dict(left if left_reason else right)

    left_at = str(left.get("created_at") or "")
    right_at = str(right.get("created_at") or "")
    return dict(left if left_at >= right_at else right)


def merge_answer_maps(
    existing: Any,
    incoming: Any,
) -> dict[str, Any]:
    merged: dict[str, Any] = dict(existing) if isinstance(existing, dict) else {}
    if not isinstance(incoming, dict):
        return merged
    for key, entry in incoming.items():
        if not isinstance(entry, dict):
            continue
        if not entry.get("value") and not entry.get("values") and not entry.get("other"):
            continue
        current = merged.get(key)
        if not isinstance(current, dict):
            merged[key] = entry
            continue
        if answer_richness({key: entry}) >= answer_richness({key: current}):
            merged[key] = entry
    return merged


def merge_submission_payload(
    existing: Mapping[str, Any],
    incoming: Mapping[str, Any],
) -> dict[str, Any]:
    merged_answers = merge_answer_maps(existing.get("answers"), incoming.get("answers"))
    cancel_reason = (incoming.get("cancel_reason") or "").strip() or (
        existing.get("cancel_reason") or ""
    ).strip() or None
    name = (incoming.get("name") or "").strip() or (existing.get("name") or "").strip()
    phone = (incoming.get("phone") or "").strip() or (existing.get("phone") or "").strip() or None
    email = (incoming.get("email") or "").strip().lower() or (
        existing.get("email") or ""
    ).strip().lower() or None

    def _prefer(key: str) -> Any:
        return (
            (str(incoming.get(key) or "").strip() or None)
            or (str(existing.get(key) or "").strip() or None)
        )

    reason_code = _prefer("reason_code") or normalize_reason_code(cancel_reason)
    return {
        "name": name,
        "phone": phone,
        "email": email,
        "wants_cancellation": bool(
            incoming.get("wants_cancellation", existing.get("wants_cancellation", True))
        ),
        "cancel_reason": cancel_reason,
        "reason_code": reason_code,
        "answers": merged_answers,
        "user_agent": (incoming.get("user_agent") or existing.get("user_agent") or None),
        "user_id": _prefer("user_id"),
        "product": _prefer("product"),
        "source": _prefer("source"),
        "platform": _prefer("platform"),
        "app_version": _prefer("app_version"),
    }


def dedupe_cancellation_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    grouped: dict[str, dict[str, Any]] = {}
    for row in rows:
        key = identity_key(row)
        current = grouped.get(key)
        grouped[key] = pick_richer_row(current, row) if current else dict(row)
    return sorted(
        grouped.values(),
        key=lambda row: str(row.get("created_at") or ""),
        reverse=True,
    )


def find_recent_duplicate(
    supa: Any,
    *,
    email: str | None,
    phone: str | None,
    window: timedelta = _MERGE_WINDOW,
) -> Optional[dict[str, Any]]:
    cutoff = (datetime.now(timezone.utc) - window).isoformat()
    normalized_email = (email or "").strip().lower()
    if normalized_email:
        rows = (
            supa.table("cancellation_feedback")
            .select("*")
            .eq("email", normalized_email)
            .gte("created_at", cutoff)
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            return rows[0]

    normalized_phone = normalize_phone(phone)
    if not normalized_phone:
        return None

    rows = (
        supa.table("cancellation_feedback")
        .select("*")
        .gte("created_at", cutoff)
        .order("created_at", desc=True)
        .limit(50)
        .execute()
        .data
        or []
    )
    for row in rows:
        if normalize_phone(row.get("phone")) == normalized_phone:
            return row
    return None
