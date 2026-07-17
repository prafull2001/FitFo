"""Community member invites — bring a friend, get 50% off next month.

Members share ``fitfo.app/<handle>?invite=<code>``. When the friend joins
(checkout stamp + profile link), the referrer gets a one-invoice 50% Stripe
coupon on their coaching subscription for that coach.

Separate from creator affiliate ``?ref=`` (cash/ARR) and FitFo Pro referrals.
"""

from __future__ import annotations

import logging
import os
import secrets
from datetime import datetime, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services import stripe_billing
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_CODES = "coaching_community_invite_codes"
_REFERRALS = "coaching_community_referrals"
_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
_CODE_LEN = 8


class CommunityInviteError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _public_web_url() -> str:
    return (
        os.getenv("COACHING_PUBLIC_WEB_URL")
        or os.getenv("PUBLIC_WEB_URL")
        or "https://fitfo.app"
    ).rstrip("/")


def normalize_invite_code(raw: Optional[str]) -> Optional[str]:
    text = (raw or "").strip().upper().replace("-", "").replace(" ", "")
    if not text or len(text) < 4 or len(text) > 24:
        return None
    if not all(ch.isalnum() for ch in text):
        return None
    return text


def _random_code() -> str:
    return "".join(secrets.choice(_ALPHABET) for _ in range(_CODE_LEN))


def _coach_handle(coach_id: str) -> Optional[str]:
    rows = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("handle")
        .eq("id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    handle = str((rows[0] if rows else {}).get("handle") or "").strip()
    return handle or None


def invite_link(code: str, *, coach_handle: Optional[str]) -> str:
    base = _public_web_url()
    if coach_handle:
        return f"{base}/{coach_handle}?invite={code}"
    return f"{base}/?invite={code}"


def _active_membership(profile_id: str, coach_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_entitlements")
        .select(
            "id, coach_id, profile_id, access_active, status, community_id, "
            "stripe_subscription_id, community_invite_code"
        )
        .eq("profile_id", profile_id)
        .eq("coach_id", coach_id)
        .eq("access_active", True)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def get_or_create_invite(
    profile_id: str,
    *,
    coach_id: str,
) -> Dict[str, Any]:
    """Return this member's shareable community invite for ``coach_id``."""
    if not _active_membership(profile_id, coach_id):
        raise CommunityInviteError(
            "not_a_member", "Join this community before inviting friends."
        )

    supa = get_coaching_supabase()
    existing = (
        supa.table(_CODES)
        .select("id, code, referrer_profile_id, coach_id, community_id, created_at")
        .eq("referrer_profile_id", profile_id)
        .eq("coach_id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if existing:
        row = existing[0]
    else:
        membership = _active_membership(profile_id, coach_id) or {}
        row = None
        for _ in range(6):
            candidate = _random_code()
            try:
                created = (
                    supa.table(_CODES)
                    .insert(
                        {
                            "code": candidate,
                            "referrer_profile_id": profile_id,
                            "coach_id": coach_id,
                            "community_id": membership.get("community_id"),
                        }
                    )
                    .execute()
                    .data
                    or []
                )
                if created:
                    row = created[0]
                    break
            except Exception:
                continue
        if not row:
            raise CommunityInviteError("code_unavailable", "Could not create invite code.")

    code = str(row["code"]).upper()
    handle = _coach_handle(coach_id)
    rewarded = (
        supa.table(_REFERRALS)
        .select("id")
        .eq("referrer_profile_id", profile_id)
        .eq("coach_id", coach_id)
        .eq("status", "rewarded")
        .execute()
        .data
        or []
    )
    pending = (
        supa.table(_REFERRALS)
        .select("id")
        .eq("referrer_profile_id", profile_id)
        .eq("coach_id", coach_id)
        .in_("status", ["pending", "failed"])
        .execute()
        .data
        or []
    )
    return {
        "code": code,
        "link": invite_link(code, coach_handle=handle),
        "coach_id": coach_id,
        "coach_handle": handle,
        "reward": {
            "percent_off": 50,
            "duration": "once",
            "label": "50% off next month",
        },
        "stats": {
            "rewarded": len(rewarded),
            "pending": len(pending),
        },
    }


def find_invite_by_code(code: str) -> Optional[Dict[str, Any]]:
    normalized = normalize_invite_code(code)
    if not normalized:
        return None
    rows = (
        get_coaching_supabase()
        .table(_CODES)
        .select("id, code, referrer_profile_id, coach_id, community_id")
        .ilike("code", normalized)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def stamp_entitlement_invite(
    *,
    entitlement_id: str,
    invite_code: Optional[str],
) -> None:
    """Persist invite code on the entitlement at checkout (best-effort)."""
    normalized = normalize_invite_code(invite_code)
    if not normalized or not entitlement_id:
        return
    invite = find_invite_by_code(normalized)
    if not invite:
        return
    try:
        get_coaching_supabase().table("coaching_entitlements").update(
            {"community_invite_code": normalized}
        ).eq("id", entitlement_id).execute()
    except Exception as exc:  # noqa: BLE001
        _LOG.warning(
            "stamp community invite failed entitlement=%s: %s", entitlement_id, exc
        )


def _referrer_subscription(referrer_profile_id: str, coach_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_entitlements")
        .select("id, stripe_subscription_id, access_active, status")
        .eq("profile_id", referrer_profile_id)
        .eq("coach_id", coach_id)
        .eq("access_active", True)
        .limit(5)
        .execute()
        .data
        or []
    )
    for row in rows:
        if row.get("stripe_subscription_id"):
            return row
    return None


def qualify_and_reward(
    *,
    referred_profile_id: str,
    entitlement: Mapping[str, Any],
    invite_code: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """When a friend joins, attribute + apply referrer's 50% next-month coupon.

    Idempotent per (referred_profile, coach). Never raises to callers.
    """
    try:
        return _qualify_and_reward(
            referred_profile_id=referred_profile_id,
            entitlement=entitlement,
            invite_code=invite_code,
        )
    except Exception:  # noqa: BLE001
        _LOG.exception(
            "community invite reward failed referred=%s ent=%s",
            referred_profile_id,
            entitlement.get("id"),
        )
        return None


def _qualify_and_reward(
    *,
    referred_profile_id: str,
    entitlement: Mapping[str, Any],
    invite_code: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    coach_id = str(entitlement.get("coach_id") or "").strip()
    if not coach_id or not referred_profile_id:
        return None

    code = normalize_invite_code(
        invite_code or entitlement.get("community_invite_code")
    )
    if not code:
        return None

    invite = find_invite_by_code(code)
    if not invite:
        return None
    if str(invite.get("coach_id")) != coach_id:
        return None

    referrer_id = str(invite["referrer_profile_id"])
    if referrer_id == referred_profile_id:
        return None

    # Stamp code on entitlement if missing.
    ent_id = str(entitlement.get("id") or "")
    if ent_id and not entitlement.get("community_invite_code"):
        stamp_entitlement_invite(entitlement_id=ent_id, invite_code=code)

    supa = get_coaching_supabase()
    existing = (
        supa.table(_REFERRALS)
        .select("*")
        .eq("referred_profile_id", referred_profile_id)
        .eq("coach_id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if existing:
        row = existing[0]
        if row.get("status") == "rewarded":
            return row
        referral_id = str(row["id"])
    else:
        created = (
            supa.table(_REFERRALS)
            .insert(
                {
                    "invite_code_id": invite.get("id"),
                    "code": code,
                    "referrer_profile_id": referrer_id,
                    "referred_profile_id": referred_profile_id,
                    "referred_entitlement_id": ent_id or None,
                    "coach_id": coach_id,
                    "status": "pending",
                }
            )
            .execute()
            .data
            or []
        )
        if not created:
            return None
        referral_id = str(created[0]["id"])
        row = created[0]

    return _apply_reward(referral_id, referrer_id, coach_id)


def _apply_reward(
    referral_id: str, referrer_profile_id: str, coach_id: str
) -> Dict[str, Any]:
    supa = get_coaching_supabase()
    sub_ent = _referrer_subscription(referrer_profile_id, coach_id)
    if not sub_ent or not sub_ent.get("stripe_subscription_id"):
        updated = (
            supa.table(_REFERRALS)
            .update(
                {
                    "status": "pending",
                    "reward_error": "referrer_no_subscription",
                }
            )
            .eq("id", referral_id)
            .execute()
            .data
            or []
        )
        return updated[0] if updated else {"id": referral_id, "status": "pending"}

    try:
        stripe_billing.apply_subscription_community_invite_discount(
            str(sub_ent["stripe_subscription_id"])
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.warning(
            "community invite stripe discount failed referral=%s: %s",
            referral_id,
            exc,
        )
        updated = (
            supa.table(_REFERRALS)
            .update({"status": "failed", "reward_error": str(exc)[:500]})
            .eq("id", referral_id)
            .execute()
            .data
            or []
        )
        return updated[0] if updated else {"id": referral_id, "status": "failed"}

    now = _now_iso()
    updated = (
        supa.table(_REFERRALS)
        .update(
            {
                "status": "rewarded",
                "reward_error": None,
                "rewarded_at": now,
            }
        )
        .eq("id", referral_id)
        .execute()
        .data
        or []
    )
    _LOG.info(
        "community invite rewarded referral=%s referrer=%s coach=%s",
        referral_id,
        referrer_profile_id,
        coach_id,
    )
    return updated[0] if updated else {"id": referral_id, "status": "rewarded"}


def retry_pending_rewards_for_profile(profile_id: str) -> int:
    """Retry pending invite rewards when the referrer later has a Stripe sub."""
    rows = (
        get_coaching_supabase()
        .table(_REFERRALS)
        .select("id, referrer_profile_id, coach_id, status")
        .eq("referrer_profile_id", profile_id)
        .in_("status", ["pending", "failed"])
        .limit(20)
        .execute()
        .data
        or []
    )
    applied = 0
    for row in rows:
        result = _apply_reward(
            str(row["id"]), str(row["referrer_profile_id"]), str(row["coach_id"])
        )
        if result.get("status") == "rewarded":
            applied += 1
    return applied


def list_my_referrals(profile_id: str, *, coach_id: str) -> List[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table(_REFERRALS)
        .select(
            "id, code, referred_profile_id, status, rewarded_at, created_at, reward_error"
        )
        .eq("referrer_profile_id", profile_id)
        .eq("coach_id", coach_id)
        .order("created_at", desc=True)
        .limit(50)
        .execute()
        .data
        or []
    )
    return list(rows)
