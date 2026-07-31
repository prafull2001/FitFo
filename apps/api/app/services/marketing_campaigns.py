"""Campaign and step CRUD: everything the dashboard edits.

Validation lives here rather than in the router so the seeds, the API, and any
future script all reject the same bad input. Two rules are worth calling out
because they are the ones that cost money if they slip:

  * A campaign can only go ``active`` if it passes :func:`readiness` — at least
    one enabled step with content, a resolvable audience, and a configured
    channel. "Activate" is the button that starts spending, so it refuses
    rather than silently doing nothing.
  * Editing a step never renumbers or re-times anybody already mid-sequence.
    ``step_index`` is stable; disabling a step skips it; deleting one is
    blocked once it has sends against it (archive it instead), because the
    delivery history references it.
"""

from __future__ import annotations

import logging
import re
from datetime import timedelta
from typing import Any, Dict, List, Optional, Sequence, Tuple

from app.services import marketing_blocks, marketing_db as mdb
from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

CAMPAIGN_FIELDS = "*"
STEP_FIELDS = "*"

_KEY_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,60}$")

_STATUSES = ("draft", "active", "paused", "archived")
_CHANNELS = ("email", "sms", "multi")
_KINDS = ("journey", "broadcast")

_EDITABLE_CAMPAIGN_FIELDS = {
    "name", "description", "funnel_key", "coach_id", "channel", "kind", "timezone",
    "send_hour_local", "send_minute_local", "quiet_start_hour", "quiet_end_hour",
    "send_weekdays", "default_delay_days", "send_anchor", "scheduled_at", "from_name",
    "from_email", "reply_to", "sms_from_number", "daily_send_cap", "throttle_per_sec",
    "auto_enroll", "auto_enroll_sources", "exclude_customers", "stop_on_conversion",
    "settings",
    # 236 — event-anchored and evergreen modes.
    "schedule_mode", "event_at", "event_url", "event_duration_minutes", "event_session_id",
    "email_gap_hours", "sms_gap_hours", "daily_budget_usd", "max_messages_per_contact",
    # 237 — hand-off to the next campaign on completion.
    "on_complete_campaign_id", "chain_on_statuses",
}

CHAINABLE_STATUSES = ("completed", "converted", "unsubscribed", "failed")

SCHEDULE_MODES = ("sequence", "event", "evergreen")
AUDIENCE_FILTERS = ("all", "attended", "no_show", "not_converted")

_EDITABLE_STEP_FIELDS = {
    "name", "channel", "delay_days", "send_hour_local", "send_minute_local", "subject",
    "preheader", "blocks", "html_override", "text_override", "sms_body",
    "sms_message_type", "sms_media_urls", "promo_mode", "promo_code_fixed",
    "discount_percent", "discount_amount_usd", "trial_days", "discount_scope",
    "promo_expires_days", "cta_label", "cta_url", "status", "settings",
    # 236 — event offsets and evergreen rotation.
    "offset_minutes", "audience_filter", "weight", "angle", "cooldown_days",
}


# ---------------------------------------------------------------------------
# Reads
# ---------------------------------------------------------------------------

def list_campaigns(*, include_archived: bool = False) -> List[Dict[str, Any]]:
    query = get_supabase().table(mdb.T_CAMPAIGNS).select(CAMPAIGN_FIELDS)
    if not include_archived:
        query = query.neq("status", "archived")
    rows = query.order("created_at", desc=True).execute().data or []
    for row in rows:
        row["step_count"] = _step_count(str(row["id"]))
        row["enrollment_counts"] = enrollment_counts(str(row["id"]))
    return rows


def list_active_campaigns() -> List[Dict[str, Any]]:
    """Active campaigns only, without the per-campaign rollups.

    ``list_campaigns`` pages the whole enrollment table once per campaign to
    build its status chips. That is fine for a dashboard load and wasteful
    every ten minutes in the scheduler, which needs nothing but the rows.
    """
    return (
        get_supabase()
        .table(mdb.T_CAMPAIGNS)
        .select(CAMPAIGN_FIELDS)
        .eq("status", "active")
        .order("created_at")
        .execute()
        .data
        or []
    )


def get_campaign(campaign_id: str) -> Optional[Dict[str, Any]]:
    return mdb.fetch_one(mdb.T_CAMPAIGNS, CAMPAIGN_FIELDS, filters=[("eq", "id", campaign_id)])


def get_campaign_by_key(key: str) -> Optional[Dict[str, Any]]:
    return mdb.fetch_one(
        mdb.T_CAMPAIGNS, CAMPAIGN_FIELDS, filters=[("eq", "key", str(key).strip().lower())]
    )


def require_campaign(campaign_id: str) -> Dict[str, Any]:
    campaign = get_campaign(campaign_id)
    if not campaign:
        raise ValueError("Campaign not found.")
    return campaign


def _step_count(campaign_id: str) -> int:
    try:
        return mdb.count_rows(mdb.T_STEPS, filters=[("eq", "campaign_id", campaign_id)])
    except Exception:
        return 0


def list_steps(campaign_id: str) -> List[Dict[str, Any]]:
    return (
        get_supabase()
        .table(mdb.T_STEPS)
        .select(STEP_FIELDS)
        .eq("campaign_id", campaign_id)
        .order("step_index")
        .execute()
        .data
        or []
    )


def get_step(step_id: str) -> Optional[Dict[str, Any]]:
    return mdb.fetch_one(mdb.T_STEPS, STEP_FIELDS, filters=[("eq", "id", step_id)])


def enrollment_counts(campaign_id: str) -> Dict[str, int]:
    rows = mdb.safe_page_rows(
        mdb.T_ENROLLMENTS, "status", filters=[("eq", "campaign_id", campaign_id)]
    )
    counts: Dict[str, int] = {}
    for row in rows:
        status = str(row.get("status") or "unknown")
        counts[status] = counts.get(status, 0) + 1
    counts["total"] = len(rows)
    return counts


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------

def _validate_campaign_patch(patch: Dict[str, Any]) -> Dict[str, Any]:
    clean: Dict[str, Any] = {}
    for key, value in patch.items():
        if key not in _EDITABLE_CAMPAIGN_FIELDS:
            continue
        if key == "channel" and value not in _CHANNELS:
            raise ValueError(f"channel must be one of {_CHANNELS}")
        if key == "kind" and value not in _KINDS:
            raise ValueError(f"kind must be one of {_KINDS}")
        if key in ("send_hour_local", "quiet_start_hour", "quiet_end_hour"):
            hour = mdb.coerce_int(value)
            if hour is None or not 0 <= hour <= 23:
                raise ValueError(f"{key} must be an hour between 0 and 23.")
            value = hour
        if key == "send_minute_local":
            minute = mdb.coerce_int(value)
            if minute is None or not 0 <= minute <= 59:
                raise ValueError("send_minute_local must be between 0 and 59.")
            value = minute
        if key == "send_weekdays":
            days = sorted({d for d in (mdb.coerce_int(v) for v in (value or [])) if d and 1 <= d <= 7})
            if not days:
                raise ValueError("Pick at least one day of the week to send on.")
            value = days
        if key == "default_delay_days":
            delay = mdb.coerce_int(value)
            if delay is None or delay < 0 or delay > 365:
                raise ValueError("default_delay_days must be between 0 and 365.")
            value = delay
        if key == "send_anchor" and value not in ("enrollment", "local_time"):
            raise ValueError("send_anchor must be 'enrollment' or 'local_time'.")
        if key == "daily_send_cap":
            cap = mdb.coerce_int(value, 0) or 0
            if cap < 0:
                raise ValueError("daily_send_cap cannot be negative.")
            value = cap
        if key == "throttle_per_sec":
            try:
                value = max(0.0, float(value or 0))
            except (TypeError, ValueError):
                raise ValueError("throttle_per_sec must be a number.") from None
        if key == "auto_enroll_sources":
            from app.services.marketing_contacts import LEAD_SOURCES

            value = [s for s in (value or []) if s in LEAD_SOURCES]
        if key in ("from_email", "reply_to") and value:
            # Accept both "Name <a@b.c>" and a bare address.
            candidate = str(value).strip()
            bare = candidate.split("<")[-1].rstrip(">").strip()
            if not mdb.clean_email(bare):
                raise ValueError(f"{key} must contain a valid email address.")
            value = candidate
        if key == "sms_from_number" and value:
            number = mdb.clean_phone(value)
            if not number:
                raise ValueError("sms_from_number must be a valid phone number.")
            value = number
        if key == "schedule_mode" and value not in SCHEDULE_MODES:
            raise ValueError(f"schedule_mode must be one of {SCHEDULE_MODES}")
        if key == "event_at" and value:
            if mdb.parse_utc(value) is None:
                raise ValueError("event_at must be an ISO-8601 timestamp.")
        if key in ("email_gap_hours", "sms_gap_hours"):
            hours = mdb.coerce_int(value)
            if hours is None or not 1 <= hours <= 24 * 60:
                raise ValueError(f"{key} must be between 1 and 1440 hours.")
            value = hours
        if key == "daily_budget_usd":
            try:
                value = max(0.0, round(float(value or 0), 2))
            except (TypeError, ValueError):
                raise ValueError("daily_budget_usd must be a number.") from None
        if key == "max_messages_per_contact":
            count = mdb.coerce_int(value, 0) or 0
            if count < 0 or count > 10_000:
                raise ValueError("max_messages_per_contact must be between 0 and 10000.")
            value = count
        if key == "chain_on_statuses":
            picked = [s for s in (value or []) if s in CHAINABLE_STATUSES]
            # 'converted' is accepted but almost never right: a customer
            # dropped into a nurture rotation gets pitched what they just
            # bought. Kept selectable rather than banned, because a
            # post-purchase onboarding chain is a legitimate use of it.
            value = picked or ["completed"]
        if key == "event_duration_minutes" and value is not None:
            minutes = mdb.coerce_int(value)
            if minutes is None or not 0 <= minutes <= 24 * 60:
                raise ValueError("event_duration_minutes must be between 0 and 1440.")
            value = minutes
        clean[key] = value
    return clean


def _validate_step_patch(patch: Dict[str, Any], *, channel_hint: str = "email") -> Dict[str, Any]:
    clean: Dict[str, Any] = {}
    for key, value in patch.items():
        if key not in _EDITABLE_STEP_FIELDS:
            continue
        if key == "channel":
            if value not in ("email", "sms"):
                raise ValueError("Step channel must be 'email' or 'sms'.")
        if key == "delay_days" and value is not None:
            delay = mdb.coerce_int(value)
            if delay is None or delay < 0 or delay > 365:
                raise ValueError("delay_days must be between 0 and 365.")
            value = delay
        if key in ("send_hour_local", "send_minute_local") and value is not None:
            number = mdb.coerce_int(value)
            ceiling = 23 if key == "send_hour_local" else 59
            if number is None or not 0 <= number <= ceiling:
                raise ValueError(f"{key} must be between 0 and {ceiling}.")
            value = number
        if key == "blocks":
            value = marketing_blocks.validate_blocks(value)
        if key == "promo_mode" and value not in ("none", "derived", "fixed"):
            raise ValueError("promo_mode must be 'none', 'derived', or 'fixed'.")
        if key == "discount_percent" and value is not None:
            pct = mdb.coerce_int(value)
            if pct is None or not 0 <= pct <= 90:
                raise ValueError("discount_percent must be between 0 and 90.")
            value = pct
        if key == "trial_days" and value is not None:
            days = mdb.coerce_int(value)
            if days is None or not 0 <= days <= 90:
                raise ValueError("trial_days must be between 0 and 90.")
            value = days
        if key == "discount_scope" and value not in ("first_month", "forever", "one_time"):
            raise ValueError("discount_scope must be 'first_month', 'forever', or 'one_time'.")
        if key == "sms_message_type" and value not in ("auto", "sms", "mms", "rcs"):
            raise ValueError("sms_message_type must be 'auto', 'sms', 'mms', or 'rcs'.")
        if key == "status" and value not in ("enabled", "disabled"):
            raise ValueError("Step status must be 'enabled' or 'disabled'.")
        if key == "subject" and value is not None:
            value = str(value)[:300]
        if key == "sms_body" and value is not None:
            value = str(value)[:1600]
        if key == "cta_url" and value:
            url = str(value).strip()
            if not url.startswith(("http://", "https://", "{{")):
                raise ValueError("cta_url must be an http(s) link.")
            value = url
        if key == "offset_minutes" and value is not None:
            minutes = mdb.coerce_int(value)
            # Bounded at ±30 days: a reminder further out than that is a
            # sequence campaign, not an event one.
            if minutes is None or not -43_200 <= minutes <= 43_200:
                raise ValueError("offset_minutes must be between -43200 and 43200.")
            value = minutes
        if key == "audience_filter" and value not in AUDIENCE_FILTERS:
            raise ValueError(f"audience_filter must be one of {AUDIENCE_FILTERS}")
        if key == "weight":
            weight = mdb.coerce_int(value, 1)
            if weight is None or not 0 <= weight <= 100:
                raise ValueError("weight must be between 0 and 100.")
            value = weight
        if key == "cooldown_days":
            days = mdb.coerce_int(value, 45)
            if days is None or not 0 <= days <= 3650:
                raise ValueError("cooldown_days must be between 0 and 3650.")
            value = days
        if key == "angle" and value is not None:
            value = str(value)[:60] or None
        clean[key] = value
    return clean


# ---------------------------------------------------------------------------
# Writes
# ---------------------------------------------------------------------------

def create_campaign(payload: Dict[str, Any], *, actor: Optional[str] = None) -> Dict[str, Any]:
    key = str(payload.get("key") or "").strip().lower()
    name = str(payload.get("name") or "").strip()
    if not name:
        raise ValueError("A campaign needs a name.")
    if not key:
        key = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60] or "campaign"
    if not _KEY_RE.match(key):
        raise ValueError("Key must be lowercase letters, numbers, dots, dashes or underscores.")
    if get_campaign_by_key(key):
        raise ValueError(f"A campaign with key {key!r} already exists.")

    settings = mdb.get_settings()
    row: Dict[str, Any] = {
        "key": key,
        "name": name,
        "status": "draft",
        "from_name": settings.get("default_from_name"),
        "from_email": settings.get("default_from_email"),
        "reply_to": settings.get("default_reply_to"),
        "created_by": actor,
    }
    row.update(_validate_campaign_patch(payload))
    created = get_supabase().table(mdb.T_CAMPAIGNS).insert(row).execute().data or []
    campaign = created[0] if created else row
    mdb.record_audit(
        actor=actor,
        action="campaign.create",
        entity_type="campaign",
        entity_id=campaign.get("id"),
        summary=name,
        after=campaign,
    )
    return campaign


def update_campaign(
    campaign_id: str, patch: Dict[str, Any], *, actor: Optional[str] = None
) -> Dict[str, Any]:
    before = require_campaign(campaign_id)
    clean = _validate_campaign_patch(patch)
    if not clean:
        raise ValueError("Nothing to update.")
    clean["updated_at"] = mdb.utc_now_iso()
    rows = (
        get_supabase().table(mdb.T_CAMPAIGNS).update(clean).eq("id", campaign_id).execute().data
        or []
    )
    mdb.record_audit(
        actor=actor,
        action="campaign.update",
        entity_type="campaign",
        entity_id=campaign_id,
        summary=", ".join(sorted(clean)),
        before={k: before.get(k) for k in clean},
        after=clean,
    )
    return rows[0] if rows else {}


def set_status(campaign_id: str, status: str, *, actor: Optional[str] = None) -> Dict[str, Any]:
    """Activate / pause / archive. Activation is gated on :func:`readiness`."""
    if status not in _STATUSES:
        raise ValueError(f"status must be one of {_STATUSES}")
    campaign = require_campaign(campaign_id)

    if status == "active":
        report = readiness(campaign_id)
        if not report["ready"]:
            raise ValueError(
                "This campaign is not ready to activate: "
                + "; ".join(report["blockers"])
            )

    patch: Dict[str, Any] = {"status": status, "updated_at": mdb.utc_now_iso()}
    if status == "active":
        patch["activated_at"] = mdb.utc_now_iso()
        patch["paused_at"] = None
    elif status == "paused":
        patch["paused_at"] = mdb.utc_now_iso()
    elif status == "archived":
        patch["archived_at"] = mdb.utc_now_iso()

    rows = (
        get_supabase().table(mdb.T_CAMPAIGNS).update(patch).eq("id", campaign_id).execute().data
        or []
    )
    mdb.record_audit(
        actor=actor,
        action=f"campaign.{status}",
        entity_type="campaign",
        entity_id=campaign_id,
        summary=f"{campaign.get('name')}: {campaign.get('status')} -> {status}",
    )
    _LOG.info("marketing: campaign %s status %s -> %s", campaign_id, campaign.get("status"), status)
    return rows[0] if rows else {}


def duplicate_campaign(
    campaign_id: str, *, name: Optional[str] = None, key: Optional[str] = None, actor: Optional[str] = None
) -> Dict[str, Any]:
    """Copy a campaign and all of its steps as a fresh draft.

    This is how a second community gets the same 31-day sequence without
    re-typing it, and how the SMS template becomes a real campaign.
    """
    source = require_campaign(campaign_id)
    steps = list_steps(campaign_id)

    payload = {
        k: v
        for k, v in source.items()
        if k in _EDITABLE_CAMPAIGN_FIELDS and v is not None
    }
    payload["name"] = name or f"{source.get('name')} (copy)"
    payload["key"] = (key or f"{source.get('key')}-copy").strip().lower()

    suffix = 2
    while get_campaign_by_key(payload["key"]):
        payload["key"] = f"{(key or source.get('key'))}-copy{suffix}"
        suffix += 1

    clone = create_campaign(payload, actor=actor)
    for step in steps:
        step_payload = {k: v for k, v in step.items() if k in _EDITABLE_STEP_FIELDS}
        create_step(
            str(clone["id"]),
            {**step_payload, "step_index": step.get("step_index")},
            actor=actor,
        )

    # Clone the audience *shape* but not its members. Running the same webinar
    # funnel for a second coach means a second, empty registrant list fed by
    # the same sources — copying the members instead would mail Jesse's
    # registrants about Gabe's webinar.
    cloned_lists = 0
    from app.services import marketing_contacts

    for lst in marketing_contacts.list_lists(campaign_id=campaign_id):
        try:
            marketing_contacts.create_list(
                key=f"{clone['key']}-{str(lst.get('key') or 'list').split('-')[-1]}"[:60],
                name=f"{lst.get('name')} — {clone.get('name')}",
                description=lst.get("description"),
                campaign_id=str(clone["id"]),
                funnel_key=clone.get("funnel_key"),
                auto_sources=lst.get("auto_sources") or [],
                actor=actor,
            )
            cloned_lists += 1
        except Exception:
            _LOG.warning("marketing: could not clone list for %s", clone.get("key"), exc_info=True)

    mdb.record_audit(
        actor=actor,
        action="campaign.duplicate",
        entity_type="campaign",
        entity_id=clone.get("id"),
        summary=f"from {source.get('key')} ({len(steps)} steps, {cloned_lists} lists)",
    )
    clone["step_count"] = len(steps)
    return clone


def delete_campaign(campaign_id: str, *, actor: Optional[str] = None) -> Dict[str, Any]:
    """Archive rather than delete once anything has been sent.

    Deleting would cascade the send log away, and the send log is the record
    of who we contacted — the thing a compliance question actually needs.
    """
    campaign = require_campaign(campaign_id)
    sent = mdb.count_rows(mdb.T_SENDS, filters=[("eq", "campaign_id", campaign_id)])
    if sent:
        return set_status(campaign_id, "archived", actor=actor)
    get_supabase().table(mdb.T_CAMPAIGNS).delete().eq("id", campaign_id).execute()
    mdb.record_audit(
        actor=actor,
        action="campaign.delete",
        entity_type="campaign",
        entity_id=campaign_id,
        summary=str(campaign.get("name")),
    )
    return {"deleted": True, "id": campaign_id}


# ---------------------------------------------------------------------------
# Steps
# ---------------------------------------------------------------------------

def next_step_index(campaign_id: str) -> int:
    steps = list_steps(campaign_id)
    return (max((mdb.coerce_int(s.get("step_index"), 0) or 0) for s in steps) + 1) if steps else 1


def create_step(
    campaign_id: str, payload: Dict[str, Any], *, actor: Optional[str] = None
) -> Dict[str, Any]:
    campaign = require_campaign(campaign_id)
    index = mdb.coerce_int(payload.get("step_index")) or next_step_index(campaign_id)

    channel = payload.get("channel") or (
        "sms" if campaign.get("channel") == "sms" else "email"
    )
    row: Dict[str, Any] = {
        "campaign_id": campaign_id,
        "step_index": index,
        "channel": channel,
        "status": "enabled",
    }
    row.update(_validate_step_patch({**payload, "channel": channel}))

    if row["channel"] == "email" and not row.get("blocks"):
        row["blocks"] = marketing_blocks.starter_blocks(
            headline=str(payload.get("subject") or "A quick note"),
            body="Write your message here.",
        )

    try:
        created = get_supabase().table(mdb.T_STEPS).insert(row).execute().data or []
    except Exception as exc:
        if "duplicate key" in str(exc).lower() or "23505" in str(exc):
            raise ValueError(f"Step {index} already exists in this campaign.") from exc
        raise
    step = created[0] if created else row
    mdb.record_audit(
        actor=actor,
        action="step.create",
        entity_type="step",
        entity_id=step.get("id"),
        summary=f"{campaign.get('key')} step {index} ({channel})",
    )
    return step


def update_step(step_id: str, patch: Dict[str, Any], *, actor: Optional[str] = None) -> Dict[str, Any]:
    before = get_step(step_id)
    if not before:
        raise ValueError("Step not found.")
    clean = _validate_step_patch(patch)
    if not clean:
        raise ValueError("Nothing to update.")
    clean["updated_at"] = mdb.utc_now_iso()
    rows = get_supabase().table(mdb.T_STEPS).update(clean).eq("id", step_id).execute().data or []
    mdb.record_audit(
        actor=actor,
        action="step.update",
        entity_type="step",
        entity_id=step_id,
        summary=f"step {before.get('step_index')}: {', '.join(sorted(clean))}",
        before={k: before.get(k) for k in clean if k != "blocks"},
        after={k: v for k, v in clean.items() if k != "blocks"},
    )
    return rows[0] if rows else {}


def delete_step(step_id: str, *, actor: Optional[str] = None) -> Dict[str, Any]:
    step = get_step(step_id)
    if not step:
        raise ValueError("Step not found.")
    sent = mdb.count_rows(mdb.T_SENDS, filters=[("eq", "step_id", step_id)])
    if sent:
        # History references this row; turning it off has the same effect on
        # future sends without orphaning the log.
        return update_step(step_id, {"status": "disabled"}, actor=actor)
    get_supabase().table(mdb.T_STEPS).delete().eq("id", step_id).execute()
    mdb.record_audit(
        actor=actor,
        action="step.delete",
        entity_type="step",
        entity_id=step_id,
        summary=f"step {step.get('step_index')}",
    )
    return {"deleted": True, "id": step_id}


def reorder_steps(
    campaign_id: str, ordered_step_ids: Sequence[str], *, actor: Optional[str] = None
) -> List[Dict[str, Any]]:
    """Renumber steps to match a drag-and-drop order.

    Done in two passes through a negative temporary range, because
    ``unique (campaign_id, step_index)`` would reject an in-place swap.
    """
    steps = {str(s["id"]): s for s in list_steps(campaign_id)}
    if set(ordered_step_ids) != set(steps):
        raise ValueError("Reorder must list every step in the campaign exactly once.")
    supa = get_supabase()
    for offset, step_id in enumerate(ordered_step_ids, start=1):
        supa.table(mdb.T_STEPS).update({"step_index": -offset}).eq("id", step_id).execute()
    for index, step_id in enumerate(ordered_step_ids, start=1):
        supa.table(mdb.T_STEPS).update(
            {"step_index": index, "updated_at": mdb.utc_now_iso()}
        ).eq("id", step_id).execute()
    mdb.record_audit(
        actor=actor,
        action="step.reorder",
        entity_type="campaign",
        entity_id=campaign_id,
        summary=f"{len(ordered_step_ids)} steps",
    )
    return list_steps(campaign_id)


# ---------------------------------------------------------------------------
# Readiness
# ---------------------------------------------------------------------------

def step_is_complete(step: Dict[str, Any]) -> Tuple[bool, Optional[str]]:
    if str(step.get("status")) != "enabled":
        return True, None
    if step.get("channel") == "sms":
        if not str(step.get("sms_body") or "").strip():
            return False, f"Step {step.get('step_index')} has no text body."
        return True, None
    if not str(step.get("subject") or "").strip():
        return False, f"Step {step.get('step_index')} has no subject line."
    has_content = bool(str(step.get("html_override") or "").strip()) or bool(step.get("blocks"))
    if not has_content:
        return False, f"Step {step.get('step_index')} has no content."
    return True, None


def _event_blockers(campaign: Dict[str, Any], steps: List[Dict[str, Any]]) -> List[str]:
    out: List[str] = []
    event_at = mdb.parse_utc(campaign.get("event_at"))
    if event_at is None:
        out.append("Set the event date and time — every reminder is an offset from it.")
    elif event_at <= mdb.utc_now():
        out.append(
            "The event time is in the past. Reminders are scheduled relative to it, "
            "so nothing ahead of the event would ever send."
        )
    if not any(step.get("offset_minutes") is not None for step in steps):
        out.append("No step has an offset from the event time.")
    return out


def _event_warnings(campaign: Dict[str, Any], steps: List[Dict[str, Any]]) -> List[str]:
    """Flag reminders that would land at an antisocial hour.

    Event reminders keep their exact moment rather than being pushed into the
    campaign's quiet hours, because a "we go live in 15 minutes" text delivered
    an hour later is worthless. That trade-off is only safe if the operator can
    see it before activating, which is what this produces.
    """
    from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

    event_at = mdb.parse_utc(campaign.get("event_at"))
    if event_at is None:
        return []
    try:
        tz = ZoneInfo(str(campaign.get("timezone") or "America/New_York"))
    except (ZoneInfoNotFoundError, ValueError):
        return []

    quiet_start = mdb.coerce_int(campaign.get("quiet_start_hour"), 8) or 0
    quiet_end = mdb.coerce_int(campaign.get("quiet_end_hour"), 21) or 23
    offenders: List[str] = []
    for step in sorted(steps, key=lambda s: mdb.coerce_int(s.get("offset_minutes"), 0) or 0):
        offset = step.get("offset_minutes")
        if offset is None:
            continue
        local = (event_at + timedelta(minutes=int(offset))).astimezone(tz)
        if not quiet_start <= local.hour < quiet_end:
            offenders.append(
                f"step {step.get('step_index')} ({step.get('channel')}) at "
                f"{local.strftime('%H:%M')} local"
            )
    if not offenders:
        return []
    return [
        "These reminders land outside your quiet hours and will send anyway, because "
        "event reminders keep their exact moment: " + "; ".join(offenders) + ". "
        "Move the event time or disable those steps if that is not what you want."
    ]


def readiness(campaign_id: str) -> Dict[str, Any]:
    """Can this campaign safely be switched on? Blockers are shown verbatim."""
    from app.services import email_send, marketing_contacts, telnyx_sms

    campaign = require_campaign(campaign_id)
    steps = list_steps(campaign_id)
    enabled = [s for s in steps if str(s.get("status")) == "enabled"]
    blockers: List[str] = []
    warnings: List[str] = []

    if not enabled:
        blockers.append("No enabled steps — add at least one message.")
    for step in enabled:
        ok, reason = step_is_complete(step)
        if not ok and reason:
            blockers.append(reason)

    channels = {str(s.get("channel")) for s in enabled}
    if "email" in channels and not email_send.email_configured():
        blockers.append("Email is not configured (set RESEND_API_KEY).")
    if "sms" in channels and not telnyx_sms.sms_configured():
        blockers.append("SMS is not configured (set TELNYX_API_KEY and TELNYX_FROM_NUMBER).")

    lists = marketing_contacts.list_lists(campaign_id=campaign_id)
    audience = sum(int(l.get("member_count") or 0) for l in lists)
    if not lists:
        blockers.append("No lead list is attached to this campaign.")
    elif audience == 0 and not campaign.get("auto_enroll"):
        warnings.append("The attached list is empty and auto-enrollment is off.")

    mode = str(campaign.get("schedule_mode") or "sequence")
    if mode == "event":
        blockers.extend(_event_blockers(campaign, enabled))
        warnings.extend(_event_warnings(campaign, enabled))
    elif mode == "evergreen":
        if not float(campaign.get("daily_budget_usd") or 0) and "sms" in channels:
            warnings.append(
                "This campaign texts and has no daily budget. An evergreen campaign "
                "never finishes on its own, so without a budget it has no ceiling on "
                "spend either — only the global carrier cap."
            )
        if not (mdb.coerce_int(campaign.get("max_messages_per_contact"), 0) or 0):
            warnings.append(
                "No per-contact message ceiling is set, so a contact who never "
                "converts will keep receiving messages indefinitely."
            )

    settings = mdb.get_settings()
    if not settings.get("engine_enabled"):
        warnings.append(
            "The marketing engine master switch is off — this campaign will be "
            "active but nothing will send until you turn it on."
        )

    if "sms" in channels and not settings.get("sms_carrier_verified"):
        warnings.append(
            f"Carrier verification is pending, so SMS is capped at "
            f"{settings.get('sms_daily_segment_cap')} segments a day."
        )

    return {
        "campaign_id": campaign_id,
        "ready": not blockers,
        "blockers": blockers,
        "warnings": warnings,
        "enabled_steps": len(enabled),
        "total_steps": len(steps),
        "audience_size": audience,
        "channels": sorted(channels),
    }


def campaign_summary(campaign_id: str) -> Dict[str, Any]:
    """Everything the campaign detail page needs in one round trip."""
    from app.services import marketing_contacts

    campaign = require_campaign(campaign_id)
    steps = list_steps(campaign_id)
    return {
        "campaign": campaign,
        "steps": steps,
        "lists": marketing_contacts.list_lists(campaign_id=campaign_id),
        "enrollment_counts": enrollment_counts(campaign_id),
        "readiness": readiness(campaign_id),
        "recent_changes": mdb.list_audit(entity_type="campaign", entity_id=campaign_id, limit=20),
    }
