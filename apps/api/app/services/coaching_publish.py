"""Publish coach onboarding offers into the billable coaching_offers catalog.

Onboarding keeps flexible draft jsonb (coaching_coach_onboarding.offers). When a
coach publishes, we upsert rows into coaching_offers so they can be transacted.

Charges run on FitFo's platform Stripe account with inline pricing, so we do NOT
create per-coach Stripe Price objects here — committing the amount is enough.
"""

from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Mapping, Optional, Set

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_SORT_ORDER = {"one_on_one": 0, "mass": 1, "program": 2}


def _collect_draft_offers(onboarding: Mapping[str, Any]) -> List[Dict[str, Any]]:
    offers = onboarding.get("offers")
    if isinstance(offers, list) and offers:
        return [o for o in offers if isinstance(o, dict)]
    legacy = onboarding.get("coach_offer")
    if isinstance(legacy, dict) and legacy:
        return [legacy]
    return []


def _slugify(raw: str, fallback: str) -> str:
    cleaned = re.sub(r"[^a-z0-9_-]+", "_", (raw or "").strip().lower()).strip("_")
    return (cleaned[:80] or fallback)[:80]


def _unique_slug(
    draft: Mapping[str, Any],
    idx: int,
    used: Set[str],
    *,
    draft_count: int = 1,
) -> str:
    """Stable unique slug so multi-tier saves don't collapse onto ``offer``.

    Legacy drafts all used ``id: "offer"``. Publishing three of those upserted the
    same catalog row three times (last write wins), so the public page kept a
    single price. Prefer the plan name whenever id is missing/legacy or we are
    publishing more than one priced plan.
    """
    fallback = f"plan_{idx + 1}"
    raw_id = str(draft.get("id") or draft.get("type") or "").strip()
    name = str(draft.get("name") or draft.get("offer_name") or "").strip()
    if draft_count > 1 or raw_id.lower() in ("", "offer"):
        base = _slugify(name or raw_id or fallback, fallback)
    else:
        base = _slugify(raw_id or name or fallback, fallback)
    if base == "offer":
        base = _slugify(name or fallback, fallback)
    slug = base
    n = 2
    while slug in used:
        suffix = f"_{n}"
        slug = f"{base[: max(1, 80 - len(suffix))]}{suffix}"
        n += 1
    used.add(slug)
    return slug


def _map_offer_type(draft: Mapping[str, Any]) -> str:
    pricing = str(draft.get("pricing_model") or "").lower()
    if draft.get("application_required") or pricing == "application":
        return "application"
    if pricing in ("payment_plan", "installments"):
        return "payment_plan"
    if pricing in (
        "monthly",
        "yearly",
        "subscription",
        "month",
        "year",
        "every_n_months",
        "every",
        "quarterly",
    ):
        return "subscription"
    if pricing in ("one_time", "once", "bundle", "package"):
        return "one_time"
    # Default priced coaching to subscription unless explicitly one-time.
    if draft.get("price_cents") or draft.get("offer_price_cents"):
        return "subscription"
    return "one_time"


def _billing_interval(draft: Mapping[str, Any], offer_type: str) -> Optional[str]:
    pricing = str(draft.get("pricing_model") or "").lower()
    if pricing in ("yearly", "year"):
        return "year"
    if offer_type == "subscription":
        return "month"
    return None


def _billing_interval_count(draft: Mapping[str, Any], offer_type: str) -> int:
    if offer_type != "subscription":
        return 1
    pricing = str(draft.get("pricing_model") or "").lower()
    if pricing in ("yearly", "year"):
        return 1
    raw = draft.get("billing_interval_count")
    try:
        n = int(raw or 1)
    except (TypeError, ValueError):
        n = 1
    if pricing in ("every_n_months", "every", "quarterly"):
        if pricing == "quarterly" and n < 2:
            n = 3
        return max(1, min(n, 36))
    return 1


def _description(draft: Mapping[str, Any]) -> Optional[str]:
    desc = draft.get("description") or draft.get("offer_description")
    if not desc:
        duration = draft.get("offer_duration")
        if duration:
            desc = str(duration).strip()
    if not desc:
        includes = draft.get("includes") or draft.get("services")
        if isinstance(includes, list):
            desc = ", ".join(str(x) for x in includes if x)
    return str(desc).strip()[:2000] if desc else None


def _offer_row(
    coach_id: str,
    draft: Mapping[str, Any],
    sort_order: int,
    *,
    slug: str,
) -> Dict[str, Any]:
    name = str(draft.get("name") or draft.get("offer_name") or "Coaching").strip()[:200] or "Coaching"
    offer_type = _map_offer_type(draft)
    amount = draft.get("price_cents")
    if amount is None:
        amount = draft.get("offer_price_cents") or 0
    interval_count = _billing_interval_count(draft, offer_type)
    meta: Dict[str, Any] = {}
    if isinstance(draft.get("metadata"), dict):
        meta.update(draft["metadata"])
    if interval_count > 1:
        meta["billing_interval_count"] = interval_count
    else:
        meta.pop("billing_interval_count", None)

    return {
        "coach_id": coach_id,
        "slug": slug,
        "name": name,
        "description": _description(draft),
        "offer_type": offer_type,
        "amount_cents": max(0, int(amount or 0)),
        "currency": str(draft.get("currency") or "usd").lower(),
        "billing_interval": _billing_interval(draft, offer_type),
        "installment_count": draft.get("installment_count"),
        "requires_application": bool(
            draft.get("application_required") or offer_type == "application"
        ),
        "capacity": draft.get("capacity"),
        "metadata": meta,
        "active": True,
        "sort_order": sort_order,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }


def publish_coach_offers(*, coach_id: str, onboarding: Mapping[str, Any]) -> List[Dict[str, Any]]:
    """Upsert coaching_offers from onboarding drafts. Returns the committed rows.

    Drafts removed from onboarding are deactivated (not deleted) so existing
    entitlements that reference them stay valid.
    """
    drafts = _collect_draft_offers(onboarding)
    if not drafts:
        return []

    # Count only transactable drafts so slug policy matches what we actually publish.
    priced_or_app = [
        d
        for d in drafts
        if int(d.get("price_cents") or d.get("offer_price_cents") or 0) > 0
        or str(d.get("pricing_model") or "").lower() == "application"
        or d.get("application_required")
    ]
    draft_count = max(len(priced_or_app), 1)

    supa = get_coaching_supabase()
    published: List[Dict[str, Any]] = []
    kept_slugs: set[str] = set()
    used_slugs: Set[str] = set()
    for idx, draft in enumerate(drafts):
        sort_order = _SORT_ORDER.get(str(draft.get("id") or ""), idx)
        slug = _unique_slug(draft, idx, used_slugs, draft_count=draft_count)
        row = _offer_row(coach_id, draft, sort_order, slug=slug)

        # Only commit offers that can actually be transacted: a priced offer or
        # an application-gated one. (Drafts with no price yet are skipped, but we
        # do NOT gate on publish_status — a live coach page means intent to sell.)
        if row["amount_cents"] <= 0 and row["offer_type"] != "application":
            continue

        kept_slugs.add(row["slug"])
        existing = (
            supa.table("coaching_offers")
            .select("id")
            .eq("coach_id", coach_id)
            .eq("slug", row["slug"])
            .limit(1)
            .execute()
            .data
        )
        try:
            if existing:
                res = (
                    supa.table("coaching_offers")
                    .update(row)
                    .eq("id", existing[0]["id"])
                    .execute()
                )
            else:
                res = supa.table("coaching_offers").insert(row).execute()
            if res.data:
                published.append(res.data[0])
        except Exception as exc:
            _LOG.exception(
                "failed to publish offer coach=%s slug=%s: %s", coach_id, row["slug"], exc
            )

    # Drop price points the coach removed from the dashboard editor.
    if kept_slugs:
        try:
            active = (
                supa.table("coaching_offers")
                .select("id, slug")
                .eq("coach_id", coach_id)
                .eq("active", True)
                .execute()
                .data
                or []
            )
            now = datetime.now(timezone.utc).isoformat()
            for existing in active:
                slug = str(existing.get("slug") or "")
                if slug and slug not in kept_slugs:
                    supa.table("coaching_offers").update(
                        {"active": False, "updated_at": now}
                    ).eq("id", existing["id"]).execute()
        except Exception as exc:
            _LOG.exception(
                "failed to deactivate stale offers coach=%s: %s", coach_id, exc
            )

    return published
