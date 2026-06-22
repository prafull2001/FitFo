"""Referral program — invite codes + dual Pro-month rewards.

Rewards reuse FitFo's server-side timed-Pro mechanism: granting Pro = extending
profiles.pro_bonus_expires_at, which fitfo_pro_access already honors. No Apple
Offer Codes / RevenueCat involvement.

Attribution (v1 product decision): the REFERRER is rewarded on the friend's
signup; the friend enters the code at signup. Guards here:
  * a code must resolve to a real referrer
  * no self-referral (referrer != referred)
  * an account can be referred at most once (DB unique on referrals.referred_id)
"""

from __future__ import annotations

import logging
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Mapping, Optional

from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

REWARD_DAYS = 30
# No ambiguous characters (0/O, 1/I/L) so codes are easy to read aloud / type.
_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
_SUFFIX_LEN = 5


class ReferralError(Exception):
    """User-facing referral failure with a stable machine code."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _public_web_url() -> str:
    return (os.getenv("PUBLIC_WEB_URL") or "https://www.fitfo.app").rstrip("/")


def invite_link(code: str) -> str:
    return f"{_public_web_url()}/i/{code}"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_dt(value: Any) -> Optional[datetime]:
    raw = str(value or "").strip()
    if not raw:
        return None
    if raw.endswith("Z"):
        raw = f"{raw[:-1]}+00:00"
    try:
        dt = datetime.fromisoformat(raw)
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _name_stub(profile: Mapping[str, Any]) -> str:
    base = str(profile.get("username") or profile.get("full_name") or "").strip()
    letters = "".join(ch for ch in base.upper() if ch in _ALPHABET)
    return (letters[:5] or "FIT")


def _random_suffix() -> str:
    return "".join(secrets.choice(_ALPHABET) for _ in range(_SUFFIX_LEN))


# ─── Codes ───────────────────────────────────────────────────────────────


def get_or_create_code(profile: Mapping[str, Any]) -> str:
    """Return this user's invite code, generating + persisting one on first use."""
    existing = str(profile.get("referral_code") or "").strip()
    if existing:
        return existing

    user_id = str(profile["id"])
    supa = get_supabase()
    stub = _name_stub(profile)
    # Retry on the (rare) unique collision against profiles_referral_code_key.
    for _ in range(6):
        candidate = f"{stub}-{_random_suffix()}"
        try:
            res = (
                supa.table("profiles")
                .update({"referral_code": candidate})
                .eq("id", user_id)
                .execute()
            )
            if res.data:
                return candidate
        except Exception:
            continue
    raise ReferralError("code_unavailable", "Could not generate an invite code.")


def find_referrer_by_code(code: str) -> Optional[Dict[str, Any]]:
    norm = (code or "").strip()
    if not norm:
        return None
    supa = get_supabase()
    res = (
        supa.table("profiles")
        .select("id, full_name, username, referral_code")
        # Case-insensitive exact match (no wildcards) against the stored code.
        .ilike("referral_code", norm)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


# ─── Rewards ─────────────────────────────────────────────────────────────


def _extend_pro_bonus(user_id: str, days: int, source: str) -> None:
    """Extend (never shorten) a user's Pro bonus window by `days`."""
    supa = get_supabase()
    cur = (
        supa.table("profiles")
        .select("pro_bonus_expires_at")
        .eq("id", user_id)
        .limit(1)
        .execute()
    )
    base = _now()
    existing = _parse_dt((cur.data or [{}])[0].get("pro_bonus_expires_at"))
    if existing and existing > base:
        base = existing
    new_expiry = (base + timedelta(days=days)).isoformat()
    supa.table("profiles").update(
        {"pro_bonus_expires_at": new_expiry, "pro_bonus_source": source}
    ).eq("id", user_id).execute()


def redeem(*, new_user_id: str, code: str) -> Dict[str, Any]:
    """Apply a referral for a newly signed-up user. Idempotent per referred_id.

    Grants the referred friend their Pro month immediately and (v1: signup
    trigger) rewards the referrer at the same time.
    """
    supa = get_supabase()

    referrer = find_referrer_by_code(code)
    if referrer is None:
        raise ReferralError("invalid_code", "That invite code isn't valid.")
    referrer_id = str(referrer["id"])

    if referrer_id == str(new_user_id):
        raise ReferralError("self_referral", "You can't refer yourself.")

    # One attribution per account (DB-enforced too, but check for a clean error).
    prior = (
        supa.table("referrals")
        .select("id")
        .eq("referred_id", new_user_id)
        .limit(1)
        .execute()
    )
    if prior.data:
        raise ReferralError("already_referred", "This account already used an invite.")

    now_iso = _now().isoformat()
    try:
        supa.table("referrals").insert(
            {
                "referrer_id": referrer_id,
                "referred_id": new_user_id,
                "code": str(referrer.get("referral_code") or code).strip(),
                "status": "rewarded",
                "qualifying_event": "signup",
                "referrer_reward_days": REWARD_DAYS,
                "referred_reward_days": REWARD_DAYS,
                "reward_granted_at": now_iso,
            }
        ).execute()
    except Exception as exc:
        # Unique violation = concurrent double-redeem; treat as already referred.
        raise ReferralError("already_referred", "This account already used an invite.") from exc

    _extend_pro_bonus(new_user_id, REWARD_DAYS, source="referral_signup")
    _extend_pro_bonus(referrer_id, REWARD_DAYS, source="referral_reward")

    return {
        "ok": True,
        "referred_reward_days": REWARD_DAYS,
        "referrer_id": referrer_id,
        "referrer_name": referrer.get("full_name") or referrer.get("username"),
    }


# ─── Progress tracking ───────────────────────────────────────────────────


def get_summary(profile: Mapping[str, Any]) -> Dict[str, Any]:
    """Code + link + referral list + reward state for the in-app tracker."""
    code = get_or_create_code(profile)
    user_id = str(profile["id"])
    supa = get_supabase()

    rows = (
        supa.table("referrals")
        .select("referred_id, status, reward_granted_at, created_at")
        .eq("referrer_id", user_id)
        .order("created_at", desc=True)
        .execute()
        .data
        or []
    )

    # Hydrate referred display names (best-effort).
    referred_ids = [r["referred_id"] for r in rows if r.get("referred_id")]
    names: Dict[str, str] = {}
    if referred_ids:
        people = (
            supa.table("profiles")
            .select("id, full_name, username, avatar_url")
            .in_("id", referred_ids)
            .execute()
            .data
            or []
        )
        names = {p["id"]: (p.get("full_name") or p.get("username") or "Friend") for p in people}
        avatars = {p["id"]: p.get("avatar_url") for p in people}
    else:
        avatars = {}

    referrals = [
        {
            "name": names.get(r["referred_id"], "Friend"),
            "avatar_url": avatars.get(r["referred_id"]),
            "status": r.get("status"),
            "joined_at": r.get("created_at"),
        }
        for r in rows
    ]
    rewarded = sum(1 for r in rows if r.get("status") == "rewarded")

    return {
        "code": code,
        "link": invite_link(code),
        "referred_count": len(rows),
        "rewarded_count": rewarded,
        "months_earned": rewarded,  # 1 month per rewarded referral
        "pro_bonus_expires_at": profile.get("pro_bonus_expires_at"),
        "referrals": referrals,
    }
