"""Provision accounts for past-due subscribers ahead of the charge.

When Stripe can't collect (card declined, billing hiccup) we don't want the
client stuck outside the product — we build their account NOW and email them
their access code plus a Stripe hosted-invoice link so they can pay when ready.

For every row in the failed-payments list this grants the full 2:1 launch
account the paid webhook would have created:

  * find their ``coaching_2on1_presale_leads`` row (by launch subscription id,
    then by email), creating one when the checkout never produced a lead
  * stamp ``launch_paid_at`` so the in-app code redemption doesn't bounce with
    ``payment_required`` (the redeem path gates on a paid lead)
  * mint / reuse their ``JN-`` community access code
  * flip any past-due/unpaid ``coaching_entitlements`` back to
    ``access_active`` so existing members are let back in immediately
  * email each person their code + sign-in steps + pay link — one email per
    person, never a shared thread

When they pay via the Stripe invoice link, ``invoice.payment_succeeded`` marks
entitlements active and they drop off the failed-payments list automatically
(Stripe only lists past-due/unpaid subs).

Preview mode renders the exact same per-person emails but sends every one to
an internal inbox (unique subjects so Gmail can't collapse them into one
thread) and performs **no** database writes.
"""

from __future__ import annotations

import logging
import secrets
from datetime import datetime, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services import coaching_2on1_launch as launch
from app.services import coaching_emails
from app.services.admin_business import _open_invoice_details, list_failed_payments
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_LEADS_TABLE = "coaching_2on1_presale_leads"
_LEAD_COLS = (
    "id, name, email, phone, launch_paid_at, launch_subscription_id, "
    "community_access_code, code_redeemed_at, redeemed_profile_id"
)

# Where the "preview send" lands unless the caller overrides it.
DEFAULT_PREVIEW_RECIPIENT = "arjunpkulkarni@gmail.com"

# Shown in previews for people who don't have a real code minted yet (preview
# never writes, so it can't mint). The real blast always mints a real code.
_PREVIEW_PLACEHOLDER_CODE = "JN-SAMPLE"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _invoice_details_for_row(row: Mapping[str, Any]) -> tuple[Optional[str], Optional[str]]:
    """Hosted invoice URL + amount label for a failed-payment row."""
    invoice_url = row.get("invoice_url")
    amount_label = row.get("amount_label")
    if not invoice_url:
        details = _open_invoice_details(row.get("stripe_subscription_id"))
        invoice_url = details.get("invoice_url")
        amount_label = amount_label or details.get("amount_label")
    return (
        str(invoice_url).strip() if invoice_url else None,
        str(amount_label).strip() if amount_label else None,
    )


def _find_lead(
    supa, *, email: str, subscription_id: Optional[str]
) -> Optional[Dict[str, Any]]:
    """Locate the launch lead for a failed-payment row.

    The subscription id is the strongest link (stamped by the paid webhook);
    email is the fallback for leads whose webhook never landed.
    """
    if subscription_id:
        try:
            rows = (
                supa.table(_LEADS_TABLE)
                .select(_LEAD_COLS)
                .eq("launch_subscription_id", subscription_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            if rows:
                return rows[0]
        except Exception:
            _LOG.warning(
                "recovery: lead lookup by sub failed sub=%s", subscription_id, exc_info=True
            )
    try:
        rows = (
            supa.table(_LEADS_TABLE)
            .select(_LEAD_COLS)
            .ilike("email", email)
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            return rows[0]
    except Exception:
        _LOG.warning("recovery: lead lookup by email failed email=%s", email, exc_info=True)
    return None


def _create_lead(supa, *, email: str, subscription_id: Optional[str]) -> Optional[Dict[str, Any]]:
    """Create a lead for a subscriber who has none (checkout without a lead row).

    ``phone`` is NOT NULL UNIQUE but we only know the email, so store a
    deterministic non-numeric placeholder — phone lookups normalize to digits
    and will simply never match it.
    """
    payload: Dict[str, Any] = {
        "name": None,
        "phone": f"no-phone:{email}",
        "email": email,
        "source": "failed-payment-recovery",
    }
    if subscription_id:
        payload["launch_subscription_id"] = subscription_id
    try:
        rows = supa.table(_LEADS_TABLE).insert(payload).execute().data or []
        return rows[0] if rows else None
    except Exception:
        _LOG.warning("recovery: lead create failed email=%s", email, exc_info=True)
        return None


def _comp_lead_access(
    supa, lead: Mapping[str, Any], *, email: str, subscription_id: Optional[str]
) -> bool:
    """Mark the lead paid so their access code redeems; backfill email/sub id."""
    patch: Dict[str, Any] = {"pipeline_status": "paid"}
    if not lead.get("launch_paid_at"):
        patch["launch_paid_at"] = _now()
    if subscription_id and not (lead.get("launch_subscription_id") or "").strip():
        patch["launch_subscription_id"] = subscription_id
    if email and not (lead.get("email") or "").strip():
        patch["email"] = email
    try:
        supa.table(_LEADS_TABLE).update(patch).eq("id", lead["id"]).execute()
        return True
    except Exception:
        # Older DBs may lack pipeline_status — retry without it.
        patch.pop("pipeline_status", None)
        if not patch:
            return True
        try:
            supa.table(_LEADS_TABLE).update(patch).eq("id", lead["id"]).execute()
            return True
        except Exception:
            _LOG.warning("recovery: paid stamp failed lead=%s", lead.get("id"), exc_info=True)
            return False


def _reactivate_entitlements(
    supa, *, email: str, subscription_id: Optional[str]
) -> int:
    """Turn access back on for this person's past-due/unpaid entitlements.

    Existing members (renewal failed, webhook flipped ``access_active`` off)
    get let back in without re-redeeming anything. Cancelled rows stay
    cancelled — this is a comp, not a resurrection.
    """
    reactivated = 0
    for column, value in (
        ("stripe_subscription_id", subscription_id),
        ("email", email),
    ):
        if not value:
            continue
        try:
            rows = (
                supa.table("coaching_entitlements")
                .update({"access_active": True, "updated_at": _now()})
                .eq(column, value)
                .eq("access_active", False)
                .in_("status", ["past_due", "unpaid"])
                .execute()
                .data
                or []
            )
            reactivated += len(rows)
        except Exception:
            _LOG.warning(
                "recovery: entitlement reactivation failed %s=%s", column, value, exc_info=True
            )
    return reactivated


def grant_account(row: Mapping[str, Any]) -> Dict[str, Any]:
    """Provision one failed-payment row: lead + paid stamp + code + access.

    Returns a result dict (never raises) so the blast can report per-person.
    """
    email = str(row.get("email") or "").strip().lower()
    subscription_id = (str(row.get("stripe_subscription_id") or "").strip()) or None
    result: Dict[str, Any] = {
        "email": email,
        "lead_created": False,
        "access_code": None,
        "already_redeemed": False,
        "entitlements_reactivated": 0,
        "granted": False,
    }
    if "@" not in email:
        return result

    try:
        supa = get_coaching_supabase()
    except Exception:
        _LOG.warning("recovery: supabase unavailable", exc_info=True)
        return result

    lead = _find_lead(supa, email=email, subscription_id=subscription_id)
    if not lead:
        lead = _create_lead(supa, email=email, subscription_id=subscription_id)
        if not lead:
            return result
        result["lead_created"] = True

    stamped = _comp_lead_access(supa, lead, email=email, subscription_id=subscription_id)

    # Reuse their existing code (redeemed or not) — rotating a live code would
    # orphan the account it's bound to. Mint only when there's none yet.
    code = launch.issue_access_code(lead)
    result["access_code"] = code
    result["already_redeemed"] = bool(lead.get("code_redeemed_at"))
    result["entitlements_reactivated"] = _reactivate_entitlements(
        supa, email=email, subscription_id=subscription_id
    )
    result["granted"] = bool(stamped and code)
    result["name"] = lead.get("name")
    return result


def run_account_grant_blast(*, limit: Optional[int] = None) -> Dict[str, Any]:
    """Provision everyone in the failed-payments list and email each their code.

    One email per person (their own address, their own thread). Returns counts.
    """
    rows = list_failed_payments()["failed_payments"]
    if limit is not None:
        rows = rows[: max(0, limit)]

    granted = 0
    sent = 0
    failed = 0
    details: List[Dict[str, Any]] = []
    for row in rows:
        outcome = grant_account(row)
        if outcome["granted"]:
            granted += 1
        invoice_url, amount_label = _invoice_details_for_row(row)
        ok = False
        if outcome["access_code"]:
            ok = coaching_emails.send_account_ready_email(
                buyer_email=outcome["email"],
                access_code=outcome["access_code"],
                name=outcome.get("name"),
                invoice_url=invoice_url,
                amount_label=amount_label,
            )
        if ok:
            sent += 1
        else:
            failed += 1
        outcome["email_sent"] = ok
        outcome.pop("access_code", None)  # keep codes out of API responses/logs
        details.append(outcome)

    summary = {
        "candidates": len(rows),
        "granted": granted,
        "sent": sent,
        "failed": failed,
        "details": details,
    }
    _LOG.info(
        "recovery: account grant blast candidates=%s granted=%s sent=%s failed=%s",
        len(rows),
        granted,
        sent,
        failed,
    )
    return summary


def run_account_grant_preview(
    *, to: Optional[str] = None, limit: Optional[int] = None
) -> Dict[str, Any]:
    """Send every person's rendered email to an internal inbox. No DB writes.

    Each preview gets a unique ``[Preview — <client email>]`` subject so an
    inbox that threads by subject (Gmail) shows one message per person.
    """
    recipient = (to or "").strip() or DEFAULT_PREVIEW_RECIPIENT
    rows = list_failed_payments()["failed_payments"]
    if limit is not None:
        rows = rows[: max(0, limit)]

    try:
        supa = get_coaching_supabase()
    except Exception:
        supa = None
        _LOG.warning("recovery: preview without supabase — placeholder codes", exc_info=True)

    sent = 0
    failed = 0
    for row in rows:
        email = str(row.get("email") or "").strip().lower()
        subscription_id = (str(row.get("stripe_subscription_id") or "").strip()) or None
        invoice_url, amount_label = _invoice_details_for_row(row)
        code: Optional[str] = None
        name: Optional[str] = None
        if supa is not None:
            lead = _find_lead(supa, email=email, subscription_id=subscription_id)
            if lead:
                code = (lead.get("community_access_code") or "").strip() or None
                name = lead.get("name")
        ok = coaching_emails.send_account_ready_email(
            buyer_email=email,
            access_code=code or _PREVIEW_PLACEHOLDER_CODE,
            name=name,
            invoice_url=invoice_url,
            amount_label=amount_label,
            to_override=recipient,
            subject_prefix=f"[Preview — {email} · {secrets.token_hex(2)}] ",
        )
        if ok:
            sent += 1
        else:
            failed += 1

    _LOG.info(
        "recovery: preview blast to=%s candidates=%s sent=%s failed=%s",
        recipient,
        len(rows),
        sent,
        failed,
    )
    return {"candidates": len(rows), "sent": sent, "failed": failed, "preview_to": recipient}
