"""Admin tools to inspect and repair FitFo Pro subscription state for a user."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services import fitfo_pro_access, revenuecat_api, revenuecat_users, subscription_state
from app.services.referrals import _extend_pro_bonus
from app.services import supabase_db
from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

FITFO_PRO_ENTITLEMENT = "pro"


class AdminSubscriptionError(Exception):
    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _payment_history_from_subscriber(payload: Mapping[str, Any]) -> List[Dict[str, Any]]:
    subscriber = payload.get("subscriber")
    if not isinstance(subscriber, Mapping):
        return []

    rows: List[Dict[str, Any]] = []
    subscriptions = subscriber.get("subscriptions")
    if isinstance(subscriptions, Mapping):
        for product_id, sub in subscriptions.items():
            if not isinstance(sub, Mapping):
                continue
            rows.append(
                {
                    "kind": "subscription",
                    "product_id": str(product_id),
                    "store": sub.get("store"),
                    "period_type": sub.get("period_type"),
                    "purchase_date": sub.get("purchase_date"),
                    "expires_date": sub.get("expires_date"),
                    "original_purchase_date": sub.get("original_purchase_date"),
                    "unsubscribe_detected_at": sub.get("unsubscribe_detected_at"),
                    "billing_issues_detected_at": sub.get("billing_issues_detected_at"),
                    "is_sandbox": sub.get("is_sandbox"),
                }
            )

    entitlements = subscriber.get("entitlements")
    if isinstance(entitlements, Mapping):
        for entitlement_id, ent in entitlements.items():
            if not isinstance(ent, Mapping):
                continue
            rows.append(
                {
                    "kind": "entitlement",
                    "entitlement_id": str(entitlement_id),
                    "product_id": ent.get("product_identifier"),
                    "purchase_date": ent.get("purchase_date"),
                    "expires_date": ent.get("expires_date"),
                    "store": ent.get("store"),
                }
            )

    rows.sort(
        key=lambda row: str(row.get("purchase_date") or row.get("expires_date") or ""),
        reverse=True,
    )
    return rows


def _coaching_entitlements_for_profile(profile_id: str) -> List[Dict[str, Any]]:
    try:
        from app.services.coaching_db import get_coaching_supabase

        supa = get_coaching_supabase()
        rows = (
            supa.table("coaching_entitlements")
            .select(
                "id, coach_id, email, status, access_active, granted_at, created_at, "
                "current_period_end, cancel_at_period_end, stripe_subscription_id"
            )
            .eq("profile_id", profile_id)
            .order("created_at", desc=True)
            .limit(20)
            .execute()
            .data
            or []
        )
        if not rows:
            return []

        coach_ids = list({str(r["coach_id"]) for r in rows if r.get("coach_id")})
        coaches_by_id: Dict[str, Dict[str, Any]] = {}
        if coach_ids:
            coach_rows = (
                supa.table("coaching_coaches")
                .select("id, name, handle, brand_name")
                .in_("id", coach_ids)
                .execute()
                .data
                or []
            )
            coaches_by_id = {str(c["id"]): c for c in coach_rows if c.get("id")}

        out: List[Dict[str, Any]] = []
        for row in rows:
            coach = coaches_by_id.get(str(row.get("coach_id") or ""), {})
            out.append(
                {
                    "entitlement_id": str(row.get("id") or ""),
                    "coach_id": row.get("coach_id"),
                    "coach_name": coach.get("brand_name") or coach.get("name"),
                    "coach_handle": coach.get("handle"),
                    "email": row.get("email"),
                    "status": row.get("status"),
                    "access_active": bool(row.get("access_active")),
                    "granted_at": row.get("granted_at"),
                    "created_at": row.get("created_at"),
                    "current_period_end": row.get("current_period_end"),
                    "cancel_at_period_end": row.get("cancel_at_period_end"),
                    "stripe_subscription_id": row.get("stripe_subscription_id"),
                }
            )
        return out
    except Exception:
        return []


def _pro_access_breakdown(profile: Mapping[str, Any]) -> Dict[str, Any]:
    user_id = str(profile.get("id") or "")
    return {
        "has_fitfo_pro_access": fitfo_pro_access.profile_has_fitfo_pro_access(profile),
        "has_revenuecat_pro": (
            subscription_state.user_has_active_pro(user_id) if user_id else False
        ),
        "has_pro_bonus": fitfo_pro_access.profile_has_active_pro_bonus(profile),
        "has_coaching_entitlement": fitfo_pro_access.profile_has_active_coaching_entitlement(
            profile
        ),
        "has_creator_pass": bool(profile.get("creator_pass_redeemed_at")),
        "has_creator_code_trial": fitfo_pro_access.profile_has_active_creator_code_trial(profile),
        "pro_bonus_expires_at": profile.get("pro_bonus_expires_at"),
        "pro_bonus_source": profile.get("pro_bonus_source"),
    }


def _load_profile(user_id: str) -> Dict[str, Any]:
    supa = get_supabase()
    rows = supa.table("profiles").select("*").eq("id", user_id).limit(1).execute().data or []
    if not rows:
        raise AdminSubscriptionError("user_not_found")
    return rows[0]


def _subscription_rows(user_id: str) -> List[Dict[str, Any]]:
    supa = get_supabase()
    return (
        supa.table("subscription_state")
        .select("*")
        .eq("user_id", user_id)
        .order("updated_at", desc=True)
        .limit(10)
        .execute()
        .data
        or []
    )


def _revenuecat_row(user_id: str) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    rows = (
        supa.table("revenuecat_users")
        .select("*")
        .eq("supabase_user_id", user_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def get_subscription_overview(user_id: str) -> Dict[str, Any]:
    profile = _load_profile(user_id)
    rc_row = _revenuecat_row(user_id)
    payment_history: List[Dict[str, Any]] = []
    revenuecat_error: Optional[str] = None

    if revenuecat_api.is_configured():
        payload, error = revenuecat_api.fetch_subscriber(user_id)
        if payload:
            payment_history = _payment_history_from_subscriber(payload)
        elif error:
            revenuecat_error = error
    else:
        revenuecat_error = "RevenueCat secret API key not configured on API server"

    return {
        "user_id": user_id,
        "pro_access": _pro_access_breakdown(profile),
        "revenuecat_user": rc_row,
        "subscription_state_rows": _subscription_rows(user_id),
        "coaching_entitlements": _coaching_entitlements_for_profile(user_id),
        "payment_history": payment_history,
        "revenuecat_error": revenuecat_error,
    }


def _persist_revenuecat_snapshot(
    *,
    user_id: str,
    profile: Mapping[str, Any],
    payload: Mapping[str, Any],
    snapshot: Mapping[str, Any],
) -> None:
    subscriber = payload.get("subscriber")
    subscriber = dict(subscriber) if isinstance(subscriber, Mapping) else {}
    original_app_user_id = (
        str(subscriber.get("original_app_user_id") or "").strip() or user_id
    )

    revenuecat_users.upsert_user_mapping(
        supabase_user_id=user_id,
        revenuecat_app_user_id=user_id,
        phone_number=profile.get("phone"),
        apple_provider_id=profile.get("apple_user_id"),
    )

    rc_patch = dict(snapshot.get("revenuecat") or {})
    rc_patch["updated_at"] = _utc_now_iso()
    rc_patch["last_event_type"] = "ADMIN_RESTORE"
    rc_patch["last_event_at"] = _utc_now_iso()
    get_supabase().table("revenuecat_users").update(rc_patch).eq(
        "supabase_user_id", user_id
    ).execute()

    sub_patch = dict(snapshot.get("subscription") or {})
    sub_patch.update(
        {
            "revenuecat_app_user_id": user_id,
            "original_app_user_id": original_app_user_id,
            "entitlement_id": FITFO_PRO_ENTITLEMENT,
            "last_event_type": "ADMIN_RESTORE",
            "last_event_at": _utc_now_iso(),
        }
    )
    subscription_state.upsert_subscription_state(
        user_id,
        original_app_user_id=original_app_user_id,
        fields=sub_patch,
    )


def restore_subscription_from_revenuecat(user_id: str) -> Dict[str, Any]:
    """Pull live RevenueCat state and write it into our DB mirrors."""
    if not revenuecat_api.is_configured():
        raise AdminSubscriptionError(
            "revenuecat_not_configured",
            "RevenueCat secret API key not configured on API server",
        )

    profile = _load_profile(user_id)
    payload, error = revenuecat_api.fetch_subscriber(user_id)
    if error:
        raise AdminSubscriptionError("revenuecat_fetch_failed", error)
    if not payload:
        raise AdminSubscriptionError("revenuecat_empty", "Empty RevenueCat response")

    snapshot = revenuecat_api.subscriber_to_admin_snapshot(payload)
    if not snapshot:
        raise AdminSubscriptionError(
            "no_subscription_found",
            "No active subscription entitlements found in RevenueCat for this user",
        )

    try:
        _persist_revenuecat_snapshot(
            user_id=user_id,
            profile=profile,
            payload=payload,
            snapshot=snapshot,
        )
    except Exception as exc:
        _LOG.exception("admin restore subscription failed user_id=%s", user_id)
        raise AdminSubscriptionError("persist_failed", str(exc)) from exc

    overview = get_subscription_overview(user_id)
    overview["restored"] = True
    overview["restored_subscription"] = snapshot.get("subscription")
    overview["restored_revenuecat"] = snapshot.get("revenuecat")
    return overview


def grant_pro_entitlement(*, user_id: str, days: int = 30) -> Dict[str, Any]:
    """Grant timed FitFo Pro via profiles.pro_bonus_expires_at (server-side)."""
    if days < 1 or days > 3650:
        raise AdminSubscriptionError("invalid_days", "days must be between 1 and 3650")

    _load_profile(user_id)
    _extend_pro_bonus(user_id, days, source="admin_grant")
    overview = get_subscription_overview(user_id)
    overview["granted_days"] = days
    overview["granted_kind"] = "bonus"
    return overview


def _normalize_username(username: str) -> str:
    return (username or "").strip().lstrip("@").lower()


def resolve_user_id(*, user_id: Optional[str] = None, username: Optional[str] = None) -> str:
    """Resolve a profile id from user_id or @username (incl. aliases)."""
    uid = str(user_id or "").strip()
    if uid:
        return uid
    clean = _normalize_username(username or "")
    if not clean:
        raise AdminSubscriptionError("user_required", "user_id or username required")
    resolved = supabase_db.resolve_profile_id_by_username_or_alias(clean)
    if not resolved:
        raise AdminSubscriptionError("user_not_found", f"No user @{clean}")
    return resolved


def _notify_pro_granted(
    user_id: str,
    *,
    kind: str,
    days: Optional[int] = None,
) -> Dict[str, bool]:
    """Best-effort push (+ email) so the athlete knows they got Pro."""
    pushed = False
    emailed = False
    if kind == "pass":
        title = "You have FitFo Pro"
        body = "FitFo Pro is unlocked on your account. Open the app to use everything."
    else:
        n = int(days or 0) or 30
        title = "You have FitFo Pro"
        body = (
            f"You've been given {n} day{'s' if n != 1 else ''} of FitFo Pro. "
            "Open the app to enjoy it."
        )

    try:
        from app.services import expo_push

        tokens = supabase_db.list_expo_push_tokens_for_user_delivery(user_id)
        if tokens:
            expo_push.send_push(
                expo_push_tokens=tokens,
                title=title,
                body=body,
                data={"type": "fitfo_pro_granted", "kind": kind},
                log_label=f"pro-grant:{user_id}",
            )
            pushed = True
    except Exception as exc:  # noqa: BLE001
        _LOG.info("pro grant push skipped user=%s: %s", user_id, exc)

    try:
        from app.services.email_send import send_email

        profile = _load_profile(user_id)
        to = str(profile.get("email") or "").strip()
        if to and "@" in to:
            send_email(
                to=to,
                subject=title,
                text=body,
                html=f"<p>{body}</p>",
            )
            emailed = True
    except Exception as exc:  # noqa: BLE001
        _LOG.info("pro grant email skipped user=%s: %s", user_id, exc)

    return {"pushed": pushed, "emailed": emailed}


def grant_pro(
    *,
    user_id: Optional[str] = None,
    username: Optional[str] = None,
    days: int = 30,
    kind: str = "pass",
) -> Dict[str, Any]:
    """Grant FitFo Pro by user id or @username.

    ``kind="pass"`` (default) stamps a permanent creator pass.
    ``kind="bonus"`` extends timed Pro for ``days``.
    Notifies the user (push + email when available) after a new grant.
    """
    resolved_id = resolve_user_id(user_id=user_id, username=username)
    profile = _load_profile(resolved_id)
    handle = _normalize_username(str(profile.get("username") or username or ""))

    mode = (kind or "pass").strip().lower()
    if mode == "pass":
        if profile.get("creator_pass_redeemed_at"):
            overview = get_subscription_overview(resolved_id)
            overview["granted_kind"] = "pass"
            overview["already_had_pass"] = True
            overview["username"] = handle or None
            overview["notified"] = False
            return overview
        supabase_db.redeem_creator_pass(resolved_id, code="ADMIN_GRANT")
        notify = _notify_pro_granted(resolved_id, kind="pass")
        overview = get_subscription_overview(resolved_id)
        overview["granted_kind"] = "pass"
        overview["already_had_pass"] = False
        overview["username"] = handle or None
        overview["notified"] = bool(notify.get("pushed") or notify.get("emailed"))
        overview["notify"] = notify
        return overview

    if mode != "bonus":
        raise AdminSubscriptionError("invalid_kind", "kind must be 'pass' or 'bonus'")
    overview = grant_pro_entitlement(user_id=resolved_id, days=days)
    notify = _notify_pro_granted(resolved_id, kind="bonus", days=days)
    overview["username"] = handle or None
    overview["notified"] = bool(notify.get("pushed") or notify.get("emailed"))
    overview["notify"] = notify
    return overview
