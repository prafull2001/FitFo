"""2:1 launch funnel — per-lead tracked link + in-app community access code.

After a lead texts FITFO, the Sendblue agent hands them a personal link:

    https://www.fitfo.app/launch?u=<launch_token>

The launch page + its redirects stamp a funnel on the lead row so the admin sheet
shows exactly who to follow up with:

    launch_opened_at -> ios_clicked_at / android_clicked_at -> launch_paid_at

When the $100/mo launch subscription is paid we mint a one-time
``community_access_code`` that unlocks the in-app **Jacob & Nuno** community when
redeemed from the app.

Everything here is best-effort where it sits on a webhook path and never raises in
a way that would make Stripe/Sendblue retry-storm.
"""

from __future__ import annotations

import logging
import os
import secrets
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Mapping, Optional

from dotenv import load_dotenv

from app.services.coaching_2on1_inbound import phone_candidates
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_TABLE = "coaching_2on1_presale_leads"

# The launch subscription that the /launch page charges.
LAUNCH_PRICE_CENTS = 10_000  # $100
LAUNCH_INTERVAL = "month"
LAUNCH_OFFER_NAME = "2:1 Coaching — Jacob & Nuno"

# The shared in-app community the access code unlocks. Jacob and Nuno each get a
# coach account; the community is owned by Jacob with Nuno added as co-coach.
LAUNCH_COMMUNITY_NAME = "Jacob & Nuno"
LAUNCH_COACHES = (
    {"handle": "jacob", "name": "Jacob", "email": "jacob@fitfo.app"},
    {"handle": "nuno", "name": "Nuno", "email": "nuno@fitfo.app"},
)

# Access codes are short, human-readable, and avoid ambiguous characters so they
# can be read off a screen / repeated over text without confusion.
_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_CODE_PREFIX = "JN"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def public_web_url() -> str:
    """Base origin for building the public launch link."""
    value = (
        os.environ.get("COACHING_PUBLIC_WEB_URL")
        or os.environ.get("PUBLIC_WEB_URL")
        or ""
    ).strip()
    if not value:
        root = Path(__file__).resolve().parents[2]
        load_dotenv(root / ".env", override=False)
        value = (
            os.environ.get("COACHING_PUBLIC_WEB_URL")
            or os.environ.get("PUBLIC_WEB_URL")
            or "https://www.fitfo.app"
        ).strip()
    return value.rstrip("/")


def launch_link(token: str) -> str:
    return f"{public_web_url()}/launch?u={token}"


# ---------------------------------------------------------------------------
# Tokens + lookup
# ---------------------------------------------------------------------------
def _gen_token() -> str:
    # ~16 url-safe chars, unguessable.
    return secrets.token_urlsafe(12)[:16]


def _gen_access_code() -> str:
    body = "".join(secrets.choice(_CODE_ALPHABET) for _ in range(6))
    return f"{_CODE_PREFIX}-{body}"


def ensure_launch_token(lead: Mapping[str, Any]) -> Optional[str]:
    """Return the lead's launch token, generating + persisting one if missing."""
    existing = (lead.get("launch_token") or "").strip()
    if existing:
        return existing
    lead_id = lead.get("id")
    if not lead_id:
        return None
    supa = get_coaching_supabase()
    for _ in range(5):
        token = _gen_token()
        try:
            supa.table(_TABLE).update({"launch_token": token}).eq(
                "id", lead_id
            ).execute()
            return token
        except Exception:  # noqa: BLE001 — unique collision, retry
            _LOG.warning("launch: token collision, retrying", exc_info=True)
    return None


def get_lead_by_token(token: str) -> Optional[Mapping[str, Any]]:
    token = (token or "").strip()
    if not token:
        return None
    supa = get_coaching_supabase()
    try:
        rows = (
            supa.table(_TABLE)
            .select("*")
            .eq("launch_token", token)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        _LOG.warning("launch: lead lookup by token failed", exc_info=True)
        return None
    return rows[0] if rows else None


def get_or_create_link_by_phone(phone: str) -> Optional[Dict[str, Any]]:
    """Resolve a phone to its launch link (used by the Sendblue agent API).

    Picks the most recent matching lead, mints a token if needed, and returns the
    link plus current funnel state so the agent can personalize its reply.
    """
    candidates = phone_candidates(phone)
    if not candidates:
        return None
    supa = get_coaching_supabase()
    try:
        rows = (
            supa.table(_TABLE)
            .select(
                "id, name, phone, launch_token, launch_opened_at, launch_paid_at, "
                "community_access_code, card_saved_at, stripe_customer_id"
            )
            .in_("phone", candidates)
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        _LOG.warning("launch: link lookup by phone failed", exc_info=True)
        return None
    if not rows:
        return None
    lead = rows[0]
    token = ensure_launch_token(lead)
    if not token:
        return None
    return {
        "name": lead.get("name"),
        "phone": lead.get("phone"),
        "link": launch_link(token),
        "opened": bool(lead.get("launch_opened_at")),
        "paid": bool(lead.get("launch_paid_at")),
        "has_card": bool(lead.get("card_saved_at") or lead.get("stripe_customer_id")),
        "access_code": lead.get("community_access_code"),
    }


# ---------------------------------------------------------------------------
# Funnel tracking
# ---------------------------------------------------------------------------
def _stamp_first(token: str, column: str) -> Optional[Mapping[str, Any]]:
    """Stamp ``column`` with now() only if it isn't already set. Returns the lead."""
    lead = get_lead_by_token(token)
    if not lead:
        return None
    if not lead.get(column):
        try:
            get_coaching_supabase().table(_TABLE).update({column: _now()}).eq(
                "id", lead["id"]
            ).execute()
        except Exception:
            _LOG.warning("launch: stamp %s failed", column, exc_info=True)
    return lead


def mark_opened(token: str) -> Optional[Mapping[str, Any]]:
    return _stamp_first(token, "launch_opened_at")


def mark_store_click(token: str, store: str) -> Optional[Mapping[str, Any]]:
    column = "ios_clicked_at" if store == "ios" else "android_clicked_at"
    return _stamp_first(token, column)


# ---------------------------------------------------------------------------
# Payment -> access code
# ---------------------------------------------------------------------------
def issue_access_code(lead: Mapping[str, Any]) -> Optional[str]:
    """Return the lead's community access code, minting one if needed."""
    existing = (lead.get("community_access_code") or "").strip()
    if existing:
        return existing
    lead_id = lead.get("id")
    if not lead_id:
        return None
    supa = get_coaching_supabase()
    for _ in range(5):
        code = _gen_access_code()
        try:
            supa.table(_TABLE).update(
                {"community_access_code": code, "code_issued_at": _now()}
            ).eq("id", lead_id).execute()
            return code
        except Exception:  # noqa: BLE001 — unique collision, retry
            _LOG.warning("launch: code collision, retrying", exc_info=True)
    return None


def record_launch_paid(
    *, phone: str, subscription_id: Optional[str] = None
) -> Optional[Dict[str, Any]]:
    """Stamp the launch payment on the lead and mint the community access code.

    Matched by phone (from Stripe metadata). Idempotent: a second webhook for the
    same lead won't overwrite the paid timestamp or re-issue the code.
    """
    candidates = phone_candidates(phone)
    if not candidates:
        _LOG.warning("launch: record_launch_paid no phone candidates")
        return None
    supa = get_coaching_supabase()
    try:
        rows = (
            supa.table(_TABLE)
            .select("id, name, phone, launch_paid_at, community_access_code")
            .in_("phone", candidates)
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        _LOG.warning("launch: record_launch_paid lookup failed", exc_info=True)
        return None
    if not rows:
        _LOG.warning("launch: record_launch_paid no lead for phone=%s", phone)
        return None
    lead = rows[0]

    patch: Dict[str, Any] = {"pipeline_status": "paid"}
    if not lead.get("launch_paid_at"):
        patch["launch_paid_at"] = _now()
    if subscription_id:
        patch["launch_subscription_id"] = str(subscription_id)
    try:
        supa.table(_TABLE).update(patch).eq("id", lead["id"]).execute()
    except Exception:
        _LOG.warning("launch: paid stamp failed lead=%s", lead.get("id"), exc_info=True)

    code = issue_access_code(lead)
    return {"lead_id": str(lead["id"]), "name": lead.get("name"), "access_code": code}


# ---------------------------------------------------------------------------
# Community bootstrap + redemption
# ---------------------------------------------------------------------------
def _get_or_create_coach(handle: str, name: str, email: str) -> Optional[str]:
    supa = get_coaching_supabase()
    try:
        rows = (
            supa.table("coaching_coaches")
            .select("id")
            .eq("handle", handle)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            return str(rows[0]["id"])
        res = (
            supa.table("coaching_coaches")
            .insert({"handle": handle, "name": name, "email": email, "active": True})
            .execute()
        )
        created = res.data or []
        return str(created[0]["id"]) if created else None
    except Exception:
        # Likely an email/handle race — re-read.
        try:
            rows = (
                supa.table("coaching_coaches")
                .select("id")
                .eq("handle", handle)
                .limit(1)
                .execute()
                .data
                or []
            )
            return str(rows[0]["id"]) if rows else None
        except Exception:
            _LOG.exception("launch: get_or_create_coach failed handle=%s", handle)
            return None


def ensure_launch_community() -> Optional[str]:
    """Idempotently create the Jacob & Nuno coaches + shared community.

    Returns the community id. Owned by the first coach (Jacob); the second (Nuno)
    is added as a co-coach member. Never raises.
    """
    from app.services import coaching_community

    try:
        coach_ids = [
            _get_or_create_coach(c["handle"], c["name"], c["email"])
            for c in LAUNCH_COACHES
        ]
        coach_ids = [cid for cid in coach_ids if cid]
        if not coach_ids:
            return None
        owner_id = coach_ids[0]
        supa = get_coaching_supabase()

        existing = (
            supa.table("coaching_communities")
            .select("id")
            .eq("coach_id", owner_id)
            .eq("name", LAUNCH_COMMUNITY_NAME)
            .limit(1)
            .execute()
            .data
            or []
        )
        if existing:
            community_id = str(existing[0]["id"])
        else:
            res = (
                supa.table("coaching_communities")
                .insert(
                    {
                        "coach_id": owner_id,
                        "name": LAUNCH_COMMUNITY_NAME,
                        "is_default": False,
                        "status": "active",
                        "access_source": "stripe",
                        "updated_at": _now(),
                    }
                )
                .execute()
            )
            community_id = str((res.data or [{}])[0].get("id"))

        if not community_id:
            return None

        # Channels + both coaches as owners/co-coaches.
        coaching_community._ensure_default_channels(community_id)  # noqa: SLF001
        coaching_community.add_member(
            community_id, coach_id=owner_id, role="owner", status="active"
        )
        for cid in coach_ids[1:]:
            coaching_community.add_member(
                community_id, coach_id=cid, role="coach", status="active"
            )
        return community_id
    except Exception:
        _LOG.exception("launch: ensure_launch_community failed")
        return None


def redeem_code(
    *, code: str, profile_id: str, email: Optional[str] = None, name: Optional[str] = None
) -> Dict[str, Any]:
    """Redeem a community access code for an app user (profile_id).

    Validates the code against a paid lead, grants in-app Jacob & Nuno community
    membership, and stamps redemption on the lead. Returns a small result dict.
    Raises ValueError("invalid_code") / ("already_redeemed") for caller mapping.
    """
    from app.services import coaching_community

    code = (code or "").strip().upper()
    if not code:
        raise ValueError("invalid_code")
    profile_id = (profile_id or "").strip()
    if not profile_id:
        raise ValueError("missing_profile")

    supa = get_coaching_supabase()
    rows = (
        supa.table(_TABLE)
        .select("id, name, community_access_code, code_redeemed_at, redeemed_profile_id")
        .eq("community_access_code", code)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise ValueError("invalid_code")
    lead = rows[0]

    already = lead.get("code_redeemed_at")
    if already and str(lead.get("redeemed_profile_id") or "") not in ("", profile_id):
        # Code already bound to a different account.
        raise ValueError("already_redeemed")

    community_id = ensure_launch_community()
    if not community_id:
        raise ValueError("community_unavailable")

    # Dedup membership by profile_id (members table has no unique on profile_id).
    existing_member = (
        supa.table("coaching_community_members")
        .select("id")
        .eq("community_id", community_id)
        .eq("profile_id", profile_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not existing_member:
        try:
            supa.table("coaching_community_members").insert(
                {
                    "community_id": community_id,
                    "profile_id": profile_id,
                    "role": "client",
                    "status": "active",
                }
            ).execute()
        except Exception:
            _LOG.warning("launch: community member insert race", exc_info=True)

    if not already:
        try:
            supa.table(_TABLE).update(
                {"code_redeemed_at": _now(), "redeemed_profile_id": profile_id}
            ).eq("id", lead["id"]).execute()
        except Exception:
            _LOG.warning("launch: redeem stamp failed", exc_info=True)

    return {
        "ok": True,
        "community_id": community_id,
        "community_name": LAUNCH_COMMUNITY_NAME,
    }
