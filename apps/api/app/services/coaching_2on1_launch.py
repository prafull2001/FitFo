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

from app.services.coaching_2on1_inbound import query_presale_leads_by_phone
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


def _canonical_code(raw: str) -> str:
    """Rebuild the stored ``JN-XXXXXX`` form from any user-typed variant.

    Codes are issued as ``JN-`` + 6 chars but typed/entered every which way: the
    mobile input strips dashes + spaces and uppercases, and people paste with or
    without the dash. We compact to alphanumerics, then re-insert the dash for
    the canonical prefixed form so the DB lookup always matches.
    """
    compact = "".join(ch for ch in (raw or "").upper() if ch.isalnum())
    if not compact:
        return ""
    body_len = 6
    if compact.startswith(_CODE_PREFIX) and len(compact) == len(_CODE_PREFIX) + body_len:
        return f"{_CODE_PREFIX}-{compact[len(_CODE_PREFIX):]}"
    return compact


def _coach_public(coach_id: Optional[str]) -> Optional[Dict[str, Any]]:
    """Public coach card (matches coaching_client._coach_public shape)."""
    if not coach_id:
        return None
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("id, name, handle, brand_name, photo_url, bio")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        return rows[0] if rows else None
    except Exception:
        _LOG.warning("launch: coach lookup failed coach=%s", coach_id, exc_info=True)
        return None


def get_launch_owner_coach() -> Optional[Dict[str, Any]]:
    """Read-only lookup of the launch community's owner coach (Jacob).

    Used by the preview path so we don't create coaches/community as a side
    effect of a read. The coaches are seeded (sql/073) and lazily ensured on
    redemption, so this resolves once either has run.
    """
    spec = LAUNCH_COACHES[0]
    coach_id = _find_coach_id(handle=spec["handle"], email=spec["email"])
    if not coach_id:
        return None
    return _coach_public(coach_id)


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
    try:
        rows = query_presale_leads_by_phone(
            phone,
            "id, name, phone, launch_token, launch_opened_at, launch_paid_at, "
            "community_access_code, card_saved_at, stripe_customer_id",
            limit=1,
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
def issue_access_code(lead: Mapping[str, Any], *, force_new: bool = False) -> Optional[str]:
    """Return the lead's community access code, minting one if needed.

    When ``force_new`` is true (manual SMS outreach), always rotate to a fresh
    code and reset redemption so the new code can be used again.
    """
    existing = (lead.get("community_access_code") or "").strip()
    if existing and not force_new:
        return existing
    lead_id = lead.get("id")
    if not lead_id:
        return None
    supa = get_coaching_supabase()
    for _ in range(5):
        code = _gen_access_code()
        patch: Dict[str, Any] = {"community_access_code": code, "code_issued_at": _now()}
        if force_new:
            patch["code_redeemed_at"] = None
            patch["redeemed_profile_id"] = None
        try:
            supa.table(_TABLE).update(patch).eq("id", lead_id).execute()
            _LOG.info(
                "launch: access code issued lead=%s name=%s code=%s force_new=%s",
                lead_id,
                lead.get("name"),
                code,
                force_new,
            )
            return code
        except Exception:
            # Older DBs may lack code_issued_at — still persist the code.
            try:
                fallback = {"community_access_code": code}
                if force_new:
                    fallback["code_redeemed_at"] = None
                    fallback["redeemed_profile_id"] = None
                supa.table(_TABLE).update(fallback).eq("id", lead_id).execute()
                _LOG.info(
                    "launch: access code issued (no code_issued_at) lead=%s code=%s force_new=%s",
                    lead_id,
                    code,
                    force_new,
                )
                return code
            except Exception:  # noqa: BLE001 — unique collision, retry
                _LOG.warning("launch: code collision, retrying", exc_info=True)
    return None


def _select_presale_lead_by_id(supa, lead_id: str) -> Optional[Dict[str, Any]]:
    """Load a presale lead, tolerating older schemas missing access-code columns."""
    for cols in (
        "id, name, phone, community_access_code, code_redeemed_at",
        "id, name, phone, community_access_code",
        "id, name, phone",
    ):
        try:
            rows = (
                supa.table(_TABLE)
                .select(cols)
                .eq("id", lead_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            if rows:
                return rows[0]
        except Exception:
            _LOG.warning(
                "launch: lead select failed lead=%s cols=%s",
                lead_id,
                cols,
                exc_info=True,
            )
    return None


def _access_code_result(lead: Mapping[str, Any], *, force_new: bool = False) -> Dict[str, Any]:
    """Build an access-code payload for a lead row that was already loaded."""
    code = issue_access_code(lead, force_new=force_new)
    if not code:
        _LOG.error(
            "launch: access code mint failed lead=%s name=%s — run migration 072?",
            lead.get("id"),
            lead.get("name"),
        )
    return {
        "lead_id": str(lead["id"]),
        "access_code": code or "",
        "name": lead.get("name"),
    }


def issue_access_code_for_lead_id(
    lead_id: str,
    *,
    force_new: bool = False,
) -> Optional[Dict[str, Any]]:
    """Load a presale lead and return its community access code, minting if needed."""
    lead_id = (lead_id or "").strip()
    if not lead_id:
        return None
    supa = get_coaching_supabase()
    lead = _select_presale_lead_by_id(supa, lead_id)
    if not lead:
        _LOG.warning("launch: no presale lead for id=%s", lead_id)
        return None
    return _access_code_result(lead, force_new=force_new)


def issue_access_code_for_phone(
    phone: str,
    *,
    force_new: bool = False,
) -> Optional[Dict[str, Any]]:
    """Find a presale lead by phone and return its access code, minting if needed."""
    phone = (phone or "").strip()
    if not phone:
        return None
    for cols in (
        "id, name, phone, community_access_code, code_redeemed_at",
        "id, name, phone, community_access_code",
        "id, name, phone",
    ):
        try:
            rows = query_presale_leads_by_phone(phone, cols, limit=1)
        except Exception:
            _LOG.warning(
                "launch: access code phone lookup failed phone=%s cols=%s",
                phone,
                cols,
                exc_info=True,
            )
            continue
        if rows:
            return _access_code_result(rows[0], force_new=force_new)
    _LOG.warning("launch: no presale lead for phone=%s", phone)
    return None


def _launch_link_result(lead: Mapping[str, Any]) -> Optional[Dict[str, Any]]:
    # Manual SMS launch links should always show a freshly minted access code.
    issue_access_code(lead, force_new=True)
    token = ensure_launch_token(lead)
    if not token:
        return None
    return {
        "lead_id": str(lead["id"]),
        "link": launch_link(token),
        "name": lead.get("name"),
        "has_card": bool(lead.get("card_saved_at") or lead.get("stripe_customer_id")),
    }


def resolve_launch_link_for_lead_id(lead_id: str) -> Optional[Dict[str, Any]]:
    """Mint (if needed) and return a lead's tracked /launch link for manual SMS."""
    lead_id = (lead_id or "").strip()
    if not lead_id:
        return None
    supa = get_coaching_supabase()
    for cols in (
        "id, name, phone, launch_token, card_saved_at, stripe_customer_id",
        "id, name, phone, launch_token",
        "id, name, phone",
    ):
        try:
            rows = (
                supa.table(_TABLE)
                .select(cols)
                .eq("id", lead_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            if rows:
                return _launch_link_result(rows[0])
        except Exception:
            _LOG.warning(
                "launch: link lead lookup failed lead=%s cols=%s",
                lead_id,
                cols,
                exc_info=True,
            )
    _LOG.warning("launch: no presale lead for link id=%s", lead_id)
    return None


def resolve_launch_link_for_phone(phone: str) -> Optional[Dict[str, Any]]:
    """Resolve a phone to its personal launch link for manual SMS outreach."""
    issue_access_code_for_phone(phone, force_new=True)
    info = get_or_create_link_by_phone(phone)
    if not info or not info.get("link"):
        return None
    return {
        "link": info["link"],
        "name": info.get("name"),
        "has_card": bool(info.get("has_card")),
    }


def record_launch_paid(
    *,
    phone: str,
    subscription_id: Optional[str] = None,
    email: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Stamp the launch payment on the lead and mint the community access code.

    Matched by phone (from Stripe metadata). Idempotent: a second webhook for the
    same lead won't overwrite the paid timestamp or re-issue the code.
    """
    try:
        rows = query_presale_leads_by_phone(
            phone,
            "id, name, phone, email, launch_paid_at, community_access_code",
            limit=1,
        )
    except Exception:
        _LOG.warning("launch: record_launch_paid lookup failed", exc_info=True)
        return None
    if not rows:
        _LOG.warning("launch: record_launch_paid no lead for phone=%s", phone)
        return None
    lead = rows[0]

    # First webhook for this lead → send the welcome email once. A replayed
    # webhook (already paid) won't re-email since launch_paid_at is set.
    first_paid = not lead.get("launch_paid_at")

    # Backfill the email Stripe collected at checkout if we don't have one — both
    # to persist it on the lead and so the welcome email has somewhere to go.
    clean_email = (email or "").strip().lower()
    needs_email = not (lead.get("email") or "").strip()

    patch: Dict[str, Any] = {"pipeline_status": "paid"}
    if first_paid:
        patch["launch_paid_at"] = _now()
    if subscription_id:
        patch["launch_subscription_id"] = str(subscription_id)
    if needs_email and clean_email and "@" in clean_email:
        patch["email"] = clean_email
        lead = {**lead, "email": clean_email}
    supa = get_coaching_supabase()
    try:
        supa.table(_TABLE).update(patch).eq("id", lead["id"]).execute()
    except Exception:
        _LOG.warning("launch: paid stamp failed lead=%s", lead.get("id"), exc_info=True)

    code = issue_access_code(lead)

    if first_paid:
        _send_launch_welcome_email(lead, code)

    profile_id = str(lead.get("redeemed_profile_id") or "").strip()
    if profile_id:
        sync_launch_billing_for_profile(profile_id)

    return {"lead_id": str(lead["id"]), "name": lead.get("name"), "access_code": code}


def get_lead_by_profile_id(profile_id: str) -> Optional[Dict[str, Any]]:
    """Presale lead row for a member who redeemed a JN- code in the app."""
    pid = (profile_id or "").strip()
    if not pid:
        return None
    try:
        rows = (
            get_coaching_supabase()
            .table(_TABLE)
            .select(
                "id, name, email, phone, launch_token, launch_paid_at, "
                "launch_subscription_id, code_redeemed_at, redeemed_profile_id, "
                "pipeline_status"
            )
            .eq("redeemed_profile_id", pid)
            .order("code_redeemed_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        return rows[0] if rows else None
    except Exception:
        _LOG.warning("launch: lead lookup by profile failed profile=%s", pid, exc_info=True)
        return None


def _launch_profile_still_claimed(profile_id: str) -> bool:
    """True when a launch code is still tied to an existing FitFo profile."""
    pid = str(profile_id or "").strip()
    if not pid:
        return False
    try:
        from app.services.coaching_client import _profile_exists

        return _profile_exists(pid)
    except Exception:
        return False


def _launch_access_active(profile_id: str) -> bool:
    """True when the profile still holds an ACTIVE launch coaching entitlement.

    ``access_active`` is flipped off by the Stripe cancellation webhook, so a
    member who cancelled reads False here even though their code-redemption stamp
    on the lead survives. Scoped to the launch owner coach so being active in a
    DIFFERENT community never counts as being in the launch community — that's
    what lets one person hold codes for multiple subscriptions independently.
    """
    pid = str(profile_id or "").strip()
    if not pid:
        return False
    try:
        spec = LAUNCH_COACHES[0]
        coach_id = _find_coach_id(handle=spec["handle"], email=spec["email"])
        query = (
            get_coaching_supabase()
            .table("coaching_entitlements")
            .select("id")
            .eq("profile_id", pid)
            .eq("access_active", True)
        )
        if coach_id:
            query = query.eq("coach_id", coach_id)
        return bool((query.limit(1).execute().data) or [])
    except Exception:
        return False


def release_launch_redemption_for_profile(profile_id: str) -> None:
    """Clear launch-code redemption so a deleted member can redeem again."""
    pid = (profile_id or "").strip()
    if not pid:
        return
    try:
        get_coaching_supabase().table(_TABLE).update(
            {"code_redeemed_at": None, "redeemed_profile_id": None}
        ).eq("redeemed_profile_id", pid).execute()
    except Exception:
        _LOG.warning(
            "launch: failed to clear redemption for deleted profile=%s",
            pid,
            exc_info=True,
        )


def launch_checkout_url_for_lead(lead: Mapping[str, Any]) -> Optional[str]:
    """Personal /launch checkout link for a presale lead row."""
    token = ensure_launch_token(lead)
    if not token:
        return None
    try:
        from app.services import stripe_billing

        base = stripe_billing.public_web_url().rstrip("/")
    except Exception:
        base = public_web_url()
    return f"{base}/launch?u={token}"


def launch_checkout_url_for_profile(profile_id: str) -> Optional[str]:
    """Personal /launch checkout link for a member to start or resume billing."""
    lead = get_lead_by_profile_id(profile_id)
    if not lead:
        return None
    return launch_checkout_url_for_lead(lead)


def _lead_launch_is_paid(lead: Mapping[str, Any], *, sync_stripe: bool = True) -> bool:
    """True when the lead has completed the $100/mo launch charge.

    When ``sync_stripe`` is set, an active Stripe subscription with a missing
    ``launch_paid_at`` (webhook miss) is reconciled via :func:`record_launch_paid`.
    """
    if lead.get("launch_paid_at"):
        return True
    if not sync_stripe:
        return False

    sub_id = (lead.get("launch_subscription_id") or "").strip()
    if not sub_id:
        return False

    try:
        from app.services import stripe_billing

        sub = stripe_billing.retrieve_subscription(sub_id)
    except Exception:
        _LOG.warning(
            "launch: paid check stripe read failed sub=%s", sub_id, exc_info=True
        )
        return False

    if str((sub or {}).get("status") or "") != "active":
        return False

    phone = (lead.get("phone") or "").strip()
    if len(phone) < 7:
        return False

    email = (lead.get("email") or "").strip().lower() or None
    try:
        record_launch_paid(phone=phone, subscription_id=sub_id, email=email)
    except Exception:
        _LOG.warning(
            "launch: paid reconcile failed lead=%s sub=%s",
            lead.get("id"),
            sub_id,
            exc_info=True,
        )
        return False
    return True


def sync_launch_billing_for_profile(profile_id: str) -> None:
    """Link the lead's Stripe subscription onto coaching entitlements + mirror period end.

    Launch members often redeem a JN- code before (or without) a linked Stripe sub on
    their entitlement row. Hub billing UI and coach dashboard both depend on this sync.
    Best-effort — never raises.
    """
    pid = (profile_id or "").strip()
    if not pid:
        return
    lead = get_lead_by_profile_id(pid)
    if not lead:
        return

    # Reconcile webhook misses onto the lead row; never revoke access here.
    _lead_launch_is_paid(lead)

    subscription_id = (lead.get("launch_subscription_id") or "").strip() or None
    coach_ids = launch_coach_ids()
    if not coach_ids:
        return

    supa = get_coaching_supabase()
    try:
        rows = (
            supa.table("coaching_entitlements")
            .select(
                "id, coach_id, stripe_subscription_id, access_active, status, "
                "cancel_at_period_end, current_period_end"
            )
            .eq("profile_id", pid)
            .execute()
            .data
            or []
        )
        coach_id_set = set(coach_ids)
        ent_rows = [
            row for row in rows if str(row.get("coach_id") or "") in coach_id_set
        ]
    except Exception:
        _LOG.warning("launch: billing sync entitlement lookup failed", exc_info=True)
        return

    if not ent_rows:
        return

    stripe_patch: Dict[str, Any] = {}
    if subscription_id:
        try:
            from app.services import stripe_billing

            sub = stripe_billing.retrieve_subscription(subscription_id)
            if sub:
                stripe_patch["cancel_at_period_end"] = bool(sub.get("cancel_at_period_end"))
                period_end = sub.get("current_period_end")
                if period_end:
                    stripe_patch["current_period_end"] = datetime.fromtimestamp(
                        int(period_end), tz=timezone.utc
                    ).isoformat()
                status = str(sub.get("status") or "")
                if status in ("active", "trialing"):
                    stripe_patch["access_active"] = True
                    stripe_patch["status"] = "active"
                elif status in ("canceled", "unpaid", "incomplete_expired"):
                    stripe_patch["access_active"] = False
                    stripe_patch["status"] = "cancelled"
        except Exception:
            _LOG.warning(
                "launch: billing sync stripe read failed sub=%s", subscription_id, exc_info=True
            )

    now = _now()
    for ent in ent_rows:
        patch: Dict[str, Any] = {"updated_at": now, **stripe_patch}
        if subscription_id and not (ent.get("stripe_subscription_id") or "").strip():
            patch["stripe_subscription_id"] = subscription_id
        if not patch.keys() - {"updated_at"}:
            continue
        try:
            supa.table("coaching_entitlements").update(patch).eq("id", ent["id"]).execute()
        except Exception:
            _LOG.warning(
                "launch: billing sync entitlement patch failed ent=%s",
                ent.get("id"),
                exc_info=True,
            )


def launch_billing_status_for_profile(profile_id: str) -> Optional[Dict[str, Any]]:
    """Compact billing snapshot for coach dashboard + hub (after sync)."""
    pid = (profile_id or "").strip()
    if not pid:
        return None
    sync_launch_billing_for_profile(pid)
    lead = get_lead_by_profile_id(pid)
    if not lead:
        return None

    coach_ids = launch_coach_ids()
    ent = None
    if coach_ids:
        try:
            rows = (
                get_coaching_supabase()
                .table("coaching_entitlements")
                .select(
                    "stripe_subscription_id, access_active, status, "
                    "cancel_at_period_end, current_period_end, coach_id"
                )
                .eq("profile_id", pid)
                .execute()
                .data
                or []
            )
            coach_id_set = set(coach_ids)
            scoped = [row for row in rows if str(row.get("coach_id") or "") in coach_id_set]
            scoped.sort(key=lambda row: bool(row.get("access_active")), reverse=True)
            ent = scoped[0] if scoped else None
        except Exception:
            ent = None

    sub_id = (ent or {}).get("stripe_subscription_id") or lead.get("launch_subscription_id")
    paid = bool(lead.get("launch_paid_at"))
    access_active = bool((ent or {}).get("access_active")) if ent else paid
    cancel_pending = bool((ent or {}).get("cancel_at_period_end"))

    if sub_id and access_active and not cancel_pending:
        status = "active"
    elif sub_id and cancel_pending:
        status = "cancel_pending"
    elif sub_id and not access_active:
        status = "lapsed"
    elif paid and not sub_id:
        status = "paid_unlinked"
    else:
        status = "no_billing"

    return {
        "status": status,
        "launch_paid_at": lead.get("launch_paid_at"),
        "launch_subscription_id": sub_id,
        "cancel_at_period_end": cancel_pending,
        "current_period_end": (ent or {}).get("current_period_end"),
        "checkout_url": launch_checkout_url_for_profile(pid),
    }


def _send_launch_welcome_email(
    lead: Mapping[str, Any], access_code: Optional[str]
) -> None:
    """Best-effort payment-confirmation email with the access code. Never raises."""
    email = (lead.get("email") or "").strip().lower()
    if not email or "@" not in email:
        _LOG.warning(
            "launch: welcome email skipped, no email for lead=%s", lead.get("id")
        )
        return
    try:
        from app.services import coaching_emails

        coaching_emails.send_2on1_launch_welcome(
            buyer_email=email,
            access_code=access_code,
            name=lead.get("name"),
        )
    except Exception:
        _LOG.warning(
            "launch: welcome email failed lead=%s", lead.get("id"), exc_info=True
        )


# ---------------------------------------------------------------------------
# Community bootstrap + redemption
# ---------------------------------------------------------------------------
def _find_coach_id(*, handle: str, email: str) -> Optional[str]:
    """Resolve a launch coach row by dashboard handle or login email."""
    supa = get_coaching_supabase()
    for field, value in (("handle", handle), ("email", email)):
        if not (value or "").strip():
            continue
        try:
            rows = (
                supa.table("coaching_coaches")
                .select("id")
                .eq(field, value.strip().lower() if field == "email" else value.strip())
                .limit(1)
                .execute()
                .data
                or []
            )
            if rows:
                return str(rows[0]["id"])
        except Exception:
            _LOG.warning("launch: coach lookup failed %s=%s", field, value, exc_info=True)
    return None


def _get_or_create_coach(handle: str, name: str, email: str) -> Optional[str]:
    existing = _find_coach_id(handle=handle, email=email)
    if existing:
        return existing
    supa = get_coaching_supabase()
    try:
        res = (
            supa.table("coaching_coaches")
            .insert({"handle": handle, "name": name, "email": email, "active": True})
            .execute()
        )
        created = res.data or []
        return str(created[0]["id"]) if created else None
    except Exception:
        # Likely an email/handle race — re-read by handle or email (073 may have
        # seeded Jacob/Nuno under storefront handles like jacoboestreichercoaching).
        found = _find_coach_id(handle=handle, email=email)
        if found:
            return found
        _LOG.exception("launch: get_or_create_coach failed handle=%s email=%s", handle, email)
        return None


def launch_coach_ids() -> list[str]:
    """Coach row ids for Jacob & Nuno (storefront handles included)."""
    ids: list[str] = []
    for spec in LAUNCH_COACHES:
        cid = _find_coach_id(handle=spec["handle"], email=spec["email"])
        if cid:
            ids.append(str(cid))
    return list(dict.fromkeys(ids))


def sync_launch_client_for_all_coaches(
    *,
    profile_id: str,
    lead: Mapping[str, Any],
    email: Optional[str] = None,
    name: Optional[str] = None,
) -> Optional[str]:
    """Link a redeemer to every launch coach roster. Returns the owner coach client id."""
    community = ensure_launch_community()
    owner_coach_id = str(community.get("owner_coach_id") or "") if community else ""
    primary_client_id: Optional[str] = None
    for coach_id in launch_coach_ids():
        client_id = _ensure_launch_client(
            profile_id=profile_id,
            coach_id=coach_id,
            lead=lead,
            email=email,
            name=name,
        )
        if coach_id == owner_coach_id and client_id:
            primary_client_id = client_id
    return primary_client_id


def backfill_shared_launch_clients() -> None:
    """Best-effort: every JN- redeemer appears on both coaches' rosters."""
    supa = get_coaching_supabase()
    try:
        rows = (
            supa.table(_TABLE)
            .select("id, name, email, redeemed_profile_id, code_redeemed_at")
            .not_.is_("code_redeemed_at", "null")
            .not_.is_("redeemed_profile_id", "null")
            .execute()
            .data
            or []
        )
    except Exception:
        _LOG.warning("launch: backfill shared clients query failed", exc_info=True)
        return
    for lead in rows:
        profile_id = str(lead.get("redeemed_profile_id") or "").strip()
        if not profile_id:
            continue
        try:
            sync_launch_client_for_all_coaches(profile_id=profile_id, lead=lead)
        except Exception:
            _LOG.warning(
                "launch: backfill client failed lead=%s profile=%s",
                lead.get("id"),
                profile_id,
                exc_info=True,
            )


def ensure_launch_community() -> Optional[Dict[str, Any]]:
    """Idempotently create the Jacob & Nuno coaches + shared community.

    Returns ``{"community_id", "owner_coach_id"}`` (owner is the first coach,
    Jacob; the second, Nuno, is added as a co-coach member) or ``None`` on
    failure. Never raises. The owner coach id is the one we hang the Pro-bearing
    coaching entitlement on at redemption.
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
            .select("id, coach_id")
            .eq("coach_id", owner_id)
            .eq("name", LAUNCH_COMMUNITY_NAME)
            .limit(1)
            .execute()
            .data
            or []
        )
        if not existing:
            existing = (
                supa.table("coaching_communities")
                .select("id, coach_id")
                .eq("name", LAUNCH_COMMUNITY_NAME)
                .limit(1)
                .execute()
                .data
                or []
            )
        if existing:
            community_id = str(existing[0]["id"])
            if existing[0].get("coach_id"):
                owner_id = str(existing[0]["coach_id"])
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
        return {"community_id": community_id, "owner_coach_id": owner_id}
    except Exception:
        _LOG.exception("launch: ensure_launch_community failed")
        return None


def _ensure_launch_client(
    *,
    profile_id: str,
    coach_id: Optional[str],
    lead: Mapping[str, Any],
    email: Optional[str] = None,
    name: Optional[str] = None,
) -> Optional[str]:
    """Ensure a coaching_clients row exists for a launch redeemer."""
    if not coach_id:
        return None
    from app.services.coaching_client import get_client_by_profile

    coach_id_str = str(coach_id)
    existing = get_client_by_profile(profile_id, coach_id=coach_id_str)
    if existing:
        return str(existing["id"])

    resolved_email = (email or "").strip().lower()
    if not resolved_email:
        resolved_email = (lead.get("email") or "").strip().lower()
    if not resolved_email:
        try:
            from app.services.supabase_db import get_profile_by_id

            prof = get_profile_by_id(profile_id)
            resolved_email = str((prof or {}).get("email") or "").strip().lower()
        except Exception:
            resolved_email = ""
    if not resolved_email:
        resolved_email = f"{profile_id}@app.fitfo"

    display_name = (
        (name or "").strip()
        or (lead.get("name") or "").strip()
        or "FitFo member"
    )
    supa = get_coaching_supabase()
    try:
        created = (
            supa.table("coaching_clients")
            .insert(
                {
                    "coach_id": coach_id_str,
                    "profile_id": profile_id,
                    "email": resolved_email,
                    "name": display_name,
                    "status": "active",
                    "linked_at": _now(),
                }
            )
            .execute()
            .data
            or []
        )
        if created:
            client_id = str(created[0]["id"])
            from app.services.coaching_client import sync_profile_intake_to_client

            sync_profile_intake_to_client(profile_id, client_id)
            return client_id
    except Exception:
        _LOG.warning(
            "launch: client create failed profile=%s coach=%s",
            profile_id,
            coach_id_str,
            exc_info=True,
        )
    existing = get_client_by_profile(profile_id, coach_id=coach_id_str)
    return str(existing["id"]) if existing else None


def _ensure_launch_entitlement(
    *,
    profile_id: str,
    coach_id: Optional[str],
    lead: Mapping[str, Any],
    email: Optional[str] = None,
    client_id: Optional[str] = None,
) -> None:
    """Grant the launch member a Pro-bearing coaching entitlement.

    Fitfo Pro is unlocked by an active row in ``coaching_entitlements`` (see
    :mod:`app.services.fitfo_pro_access`), NOT by bare community membership. A
    launch buyer who only got a ``coaching_community_members`` row would stay on
    the free tier despite paying, so we create/refresh an active entitlement for
    them here.

    The entitlement is linked to the launch Stripe subscription so the existing
    coaching webhook (``customer.subscription.deleted`` / ``invoice.payment_failed``)
    flips ``access_active`` off — and Pro with it — when the $100/mo sub ends.

    Best-effort: never raises, so a transient entitlement error can't fail the
    community redemption (membership has already been granted by the caller).
    """
    if not coach_id:
        _LOG.warning("launch: no owner coach to grant entitlement profile=%s", profile_id)
        return

    supa = get_coaching_supabase()
    subscription_id = (lead.get("launch_subscription_id") or "").strip() or None

    # coaching_entitlements.email is NOT NULL. Prefer a real email, else a stable
    # per-profile placeholder so the row is valid and unique-ish.
    resolved_email = (email or "").strip().lower()
    if not resolved_email:
        resolved_email = (lead.get("email") or "").strip().lower()
    if not resolved_email:
        try:
            from app.services.supabase_db import get_profile_by_id

            prof = get_profile_by_id(profile_id)
            resolved_email = str((prof or {}).get("email") or "").strip().lower()
        except Exception:
            resolved_email = ""
    if not resolved_email:
        resolved_email = f"{profile_id}@app.fitfo"

    try:
        # Dedup: the launch subscription is unique per entitlement, so prefer it;
        # otherwise fall back to this profile+coach pair (idempotent re-redeem).
        existing: list = []
        if subscription_id:
            existing = (
                supa.table("coaching_entitlements")
                .select("id")
                .eq("stripe_subscription_id", subscription_id)
                .limit(1)
                .execute()
                .data
                or []
            )
        if not existing:
            existing = (
                supa.table("coaching_entitlements")
                .select("id")
                .eq("coach_id", coach_id)
                .eq("profile_id", profile_id)
                .limit(1)
                .execute()
                .data
                or []
            )

        now = _now()
        patch: Dict[str, Any] = {
            "coach_id": coach_id,
            "profile_id": profile_id,
            "email": resolved_email,
            "access_active": True,
            "status": "active",
            "granted_at": now,
            "revoked_at": None,
            "updated_at": now,
        }
        if client_id:
            patch["client_id"] = client_id
        if subscription_id:
            patch["stripe_subscription_id"] = subscription_id

        if existing:
            supa.table("coaching_entitlements").update(patch).eq(
                "id", existing[0]["id"]
            ).execute()
        else:
            patch["created_at"] = now
            supa.table("coaching_entitlements").insert(patch).execute()
        _LOG.info(
            "launch: entitlement granted profile=%s coach=%s sub=%s",
            profile_id,
            coach_id,
            subscription_id,
        )
    except Exception:
        _LOG.warning(
            "launch: entitlement grant failed profile=%s coach=%s",
            profile_id,
            coach_id,
            exc_info=True,
        )


def launch_checkout_url_for_code(code: str) -> Optional[str]:
    """Checkout link for the lead that owns a community access code."""
    canonical = _canonical_code(code)
    if not canonical:
        return None
    try:
        rows = (
            get_coaching_supabase()
            .table(_TABLE)
            .select("launch_token, launch_paid_at")
            .eq("community_access_code", canonical)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        return None
    if not rows:
        return None
    return launch_checkout_url_for_lead(rows[0])


def preview_code(*, code: str, profile_id: str) -> Dict[str, Any]:
    """Resolve a launch access code to the community/coach it unlocks, WITHOUT
    redeeming. Mirrors :func:`coaching_client.preview_claim_code` so onboarding
    can confirm who the user is joining before they redeem.

    Raises ValueError("invalid_code") / ("already_redeemed") for caller mapping.
    """
    code = _canonical_code(code)
    if not code:
        raise ValueError("invalid_code")
    profile_id = (profile_id or "").strip()

    supa = get_coaching_supabase()
    rows = (
        supa.table(_TABLE)
        .select(
            "id, community_access_code, code_redeemed_at, redeemed_profile_id, "
            "launch_paid_at, launch_subscription_id, launch_token"
        )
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
    redeemed_profile_id = str(lead.get("redeemed_profile_id") or "")
    redeemed_by_me = bool(already) and redeemed_profile_id == profile_id
    # "Already in this community" only when they redeemed this code AND still hold
    # active launch access. A cancelled member (access_active off) is "lapsed",
    # not in — so we don't falsely claim membership, while their redemption stamp
    # is left untouched (no billing change here; redeem_code owns that).
    has_access = redeemed_by_me and _launch_access_active(profile_id)
    already_mine = has_access
    claim_lapsed = redeemed_by_me and not has_access
    if (
        already
        and redeemed_profile_id not in ("", profile_id)
        and _launch_profile_still_claimed(redeemed_profile_id)
    ):
        raise ValueError("already_redeemed")

    paid = _lead_launch_is_paid(lead)
    return {
        "coach": get_launch_owner_coach(),
        "community_name": LAUNCH_COMMUNITY_NAME,
        "already_claimed_by_me": already_mine,
        "claim_lapsed": claim_lapsed,
        "paid": paid,
        "checkout_url": None if paid else launch_checkout_url_for_lead(lead),
    }


def redeem_code(
    *, code: str, profile_id: str, email: Optional[str] = None, name: Optional[str] = None
) -> Dict[str, Any]:
    """Redeem a community access code for an app user (profile_id).

    Validates the code against a paid lead, grants the Pro-bearing coaching
    entitlement AND in-app Jacob & Nuno community membership, then stamps
    redemption on the lead. Returns a small result dict. Raises
    ValueError("invalid_code") / ("already_redeemed") for caller mapping.
    """
    code = _canonical_code(code)
    if not code:
        raise ValueError("invalid_code")
    profile_id = (profile_id or "").strip()
    if not profile_id:
        raise ValueError("missing_profile")

    supa = get_coaching_supabase()
    rows = (
        supa.table(_TABLE)
        .select(
            "id, name, email, phone, community_access_code, code_redeemed_at, "
            "redeemed_profile_id, launch_subscription_id, launch_paid_at, launch_token"
        )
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
    redeemed_profile_id = str(lead.get("redeemed_profile_id") or "")
    already_mine = bool(already) and redeemed_profile_id == profile_id
    if (
        already
        and redeemed_profile_id not in ("", profile_id)
        and _launch_profile_still_claimed(redeemed_profile_id)
    ):
        # Code already bound to a different live account.
        raise ValueError("already_redeemed")

    if not already_mine and not _lead_launch_is_paid(lead):
        raise ValueError("payment_required")

    community = ensure_launch_community()
    if not community:
        raise ValueError("community_unavailable")
    community_id = community["community_id"]
    owner_coach_id = community.get("owner_coach_id")

    client_id = sync_launch_client_for_all_coaches(
        profile_id=profile_id,
        lead=lead,
        email=email,
        name=name,
    )

    # Pro lives on the coaching entitlement, so grant that first — it's the whole
    # point of redeeming. Community membership is the social layer on top.
    _ensure_launch_entitlement(
        profile_id=profile_id,
        coach_id=owner_coach_id,
        lead=lead,
        email=email,
        client_id=client_id,
    )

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

    sync_launch_billing_for_profile(profile_id)

    return {
        "ok": True,
        "community_id": community_id,
        "community_name": LAUNCH_COMMUNITY_NAME,
        "coach": _coach_public(owner_coach_id),
    }
