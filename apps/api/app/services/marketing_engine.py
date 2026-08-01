"""The send engine: who is due, what they get, and the guardrails around it.

One tick does four things, in this order, and the order matters:

  1. **Sync** — pull newly-arrived leads onto each active campaign's lists.
  2. **Enroll** — give new list members a position in the sequence.
  3. **Send** — for every enrollment whose next step is due, claim it, render
     it, and hand it to the provider.
  4. **Advance** — move the cursor and schedule the next step.

Everything that can stop a send is checked as late as possible, immediately
before the provider call, because a lead can unsubscribe or buy between the
moment a message is scheduled and the moment it would go out:

  * suppression (``email_opt_outs`` / ``sms_opt_outs``)
  * conversion (an active coaching entitlement)
  * quiet hours and allowed weekdays, in the recipient's own timezone
  * the daily carrier cap (T-Mobile drops silently past it, so we stop first)
  * the global master switch

Idempotency is the ``unique (enrollment_id, step_id)`` partial index on
``marketing_sends``. A row is claimed *before* rendering, so two workers racing
the same tick cannot both send step N, and a crash mid-send leaves a
recoverable ``claimed`` row instead of a silent gap.
"""

from __future__ import annotations

import logging
import os
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.services import (
    email_send,
    marketing_blocks,
    marketing_campaigns,
    marketing_contacts,
    marketing_db as mdb,
    marketing_pricing,
    marketing_promo,
    marketing_tracking,
    telnyx_sms,
)
from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

# A step that has failed this many times stops the enrollment rather than
# retrying forever against a permanently bad address.
_MAX_STEP_ATTEMPTS = 3

# How far past its due time a message may still go out. Beyond this the step is
# skipped rather than delivered — a "day 4" email arriving a week late reads as
# a system that is broken, which is worse than a gap.
_MAX_LATENESS_HOURS = 36

_DEFAULT_TZ = "America/New_York"


# ---------------------------------------------------------------------------
# Time windows
# ---------------------------------------------------------------------------

def _zone(name: Optional[str]) -> ZoneInfo:
    try:
        return ZoneInfo(str(name or _DEFAULT_TZ))
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo(_DEFAULT_TZ)


def _contact_zone(campaign: Dict[str, Any], contact: Dict[str, Any]) -> ZoneInfo:
    """Prefer the recipient's own timezone; fall back to the campaign's.

    Quiet hours are a legal constraint in the *recipient's* local time, not the
    sender's, so a contact whose timezone we know gets theirs.
    """
    return _zone(contact.get("timezone") or campaign.get("timezone"))


def _allowed_weekdays(campaign: Dict[str, Any]) -> Set[int]:
    days = {
        d
        for d in (mdb.coerce_int(v) for v in (campaign.get("send_weekdays") or []))
        if d and 1 <= d <= 7
    }
    return days or {1, 2, 3, 4, 5, 6, 7}


def shift_into_window(
    target: datetime, campaign: Dict[str, Any], tz: ZoneInfo
) -> datetime:
    """Move a target time forward until it is inside the sending window.

    Never backwards: a message can be delayed to a legal hour, but pulling it
    earlier would land it before the delay the campaign asked for.
    """
    quiet_start = mdb.coerce_int(campaign.get("quiet_start_hour"), 8) or 0
    quiet_end = mdb.coerce_int(campaign.get("quiet_end_hour"), 21) or 23
    send_hour = mdb.coerce_int(campaign.get("send_hour_local"), 14) or 0
    send_minute = mdb.coerce_int(campaign.get("send_minute_local"), 0) or 0
    weekdays = _allowed_weekdays(campaign)

    local = target.astimezone(tz)
    for _ in range(14):
        if local.hour < quiet_start:
            local = local.replace(hour=quiet_start, minute=0, second=0, microsecond=0)
        if local.hour >= quiet_end:
            local = (local + timedelta(days=1)).replace(
                hour=max(send_hour, quiet_start), minute=send_minute, second=0, microsecond=0
            )
            continue
        if local.isoweekday() not in weekdays:
            local = (local + timedelta(days=1)).replace(
                hour=max(send_hour, quiet_start), minute=send_minute, second=0, microsecond=0
            )
            continue
        break
    return local.astimezone(timezone.utc)


def compute_due_at(
    *,
    campaign: Dict[str, Any],
    step: Optional[Dict[str, Any]],
    anchor: datetime,
    tz: ZoneInfo,
) -> Optional[datetime]:
    """When the given step should reach this contact.

    ``anchor`` is enrollment time for step 1 and the previous send for later
    steps. With ``send_anchor='enrollment'`` the original signup hour is kept
    (a lead who asked at 9pm keeps hearing from us in the evening); with
    ``'local_time'`` everything snaps to the campaign's chosen hour.
    """
    if step is None:
        return None
    delay = step.get("delay_days")
    if delay is None:
        delay = campaign.get("default_delay_days")
    delay_days = max(0, mdb.coerce_int(delay, 1) or 0)

    target = anchor + timedelta(days=delay_days)

    if str(campaign.get("send_anchor") or "local_time") == "local_time":
        hour = mdb.coerce_int(step.get("send_hour_local"))
        if hour is None:
            hour = mdb.coerce_int(campaign.get("send_hour_local"), 14) or 0
        minute = mdb.coerce_int(step.get("send_minute_local"))
        if minute is None:
            minute = mdb.coerce_int(campaign.get("send_minute_local"), 0) or 0
        local = target.astimezone(tz).replace(
            hour=hour, minute=minute, second=0, microsecond=0
        )
        target = local.astimezone(timezone.utc)

    return shift_into_window(target, campaign, tz)


def within_send_window(now: datetime, campaign: Dict[str, Any], tz: ZoneInfo) -> bool:
    """Is right now a legal moment to send to this recipient?

    Checked again at send time, not only at scheduling time: a campaign that
    was paused overnight comes back with everything overdue, and the whole
    backlog must not fire at 3am.
    """
    local = now.astimezone(tz)
    quiet_start = mdb.coerce_int(campaign.get("quiet_start_hour"), 8) or 0
    quiet_end = mdb.coerce_int(campaign.get("quiet_end_hour"), 21) or 23
    if not quiet_start <= local.hour < quiet_end:
        return False
    return local.isoweekday() in _allowed_weekdays(campaign)


# ---------------------------------------------------------------------------
# Step selection
# ---------------------------------------------------------------------------

def next_step_for(steps: Sequence[Dict[str, Any]], cursor: int) -> Optional[Dict[str, Any]]:
    """The first enabled step after ``cursor``.

    Disabled steps are stepped over without touching the cursor's meaning, so
    turning day 12 off does not renumber days 13-31 for people mid-sequence.
    """
    for step in sorted(steps, key=lambda s: mdb.coerce_int(s.get("step_index"), 0) or 0):
        index = mdb.coerce_int(step.get("step_index"), 0) or 0
        if index > cursor and str(step.get("status")) == "enabled":
            return step
    return None


# ---------------------------------------------------------------------------
# Schedule modes
# ---------------------------------------------------------------------------

def schedule_mode(campaign: Dict[str, Any]) -> str:
    mode = str(campaign.get("schedule_mode") or "sequence")
    return mode if mode in ("sequence", "event", "evergreen") else "sequence"


def _enabled_steps(steps: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    return [s for s in steps if str(s.get("status")) == "enabled"]


def audience_matches(
    step: Dict[str, Any],
    *,
    enrollment: Dict[str, Any],
    contact: Dict[str, Any],
    campaign: Dict[str, Any],
    now: datetime,
) -> bool:
    """Does this registrant belong to the step's branch?

    ``no_show`` only becomes true once the event has actually started — before
    that, nobody has failed to attend yet, and firing the replay branch early
    tells somebody they missed a webinar that has not happened.
    """
    audience = str(step.get("audience_filter") or "all")
    if audience == "all":
        return True
    if audience == "not_converted":
        return not contact.get("converted_at")
    event_at = mdb.parse_utc(campaign.get("event_at"))
    attended = bool(enrollment.get("attended_at"))
    if audience == "attended":
        return attended
    if audience == "no_show":
        if event_at is None or now < event_at:
            return False
        return not attended
    return True


def event_due_at(
    campaign: Dict[str, Any],
    step: Dict[str, Any],
    enrollment: Optional[Dict[str, Any]] = None,
) -> Optional[datetime]:
    """Exact moment an event-mode step should go out.

    A NULL ``offset_minutes`` means "on registration" rather than "at the
    event". The instant confirmation has to work that way: somebody who signs
    up twenty minutes before a webinar still needs their join link, and an
    offset of 0 would schedule it for the moment the webinar starts.

    Everything else is ``event_at + offset`` and is deliberately *not* pushed
    into the campaign's quiet hours or weekday window — a "we go live in 15
    minutes" reminder delivered an hour later is worse than not sending it.
    Readiness surfaces a warning naming any reminder that lands outside normal
    hours, so the operator sees the trade-off before activating rather than the
    engine silently rewriting the schedule.
    """
    if step.get("offset_minutes") is None:
        anchor = mdb.parse_utc((enrollment or {}).get("registered_at")) or mdb.parse_utc(
            (enrollment or {}).get("enrolled_at")
        )
        return anchor
    event_at = mdb.parse_utc(campaign.get("event_at"))
    if event_at is None:
        return None
    return event_at + timedelta(minutes=int(step["offset_minutes"]))


def event_tolerance_minutes(step: Dict[str, Any]) -> int:
    """How late an event reminder may still be useful.

    Tight near the event and loose far from it: somebody registering twenty
    minutes before the webinar should get "we're live", not a backlog of the
    24-hour and 1-hour reminders they were never around for. Registration
    confirmations get a full day, because a confirmation is still worth having
    late.
    """
    if step.get("offset_minutes") is None:
        return 24 * 60
    offset = abs(int(step["offset_minutes"]))
    if offset <= 60:
        return 20
    if offset <= 360:
        return 90
    return 12 * 60


def _next_event_step(
    *,
    campaign: Dict[str, Any],
    steps: Sequence[Dict[str, Any]],
    enrollment: Dict[str, Any],
    contact: Dict[str, Any],
    sent_step_ids: Set[str],
    now: datetime,
) -> Optional[Dict[str, Any]]:
    candidates: List[Tuple[datetime, int, Dict[str, Any]]] = []
    for step in steps:
        if str(step["id"]) in sent_step_ids:
            continue
        if not audience_matches(
            step, enrollment=enrollment, contact=contact, campaign=campaign, now=now
        ):
            continue
        due = event_due_at(campaign, step, enrollment)
        if due is None or due > now:
            continue
        if (now - due) > timedelta(minutes=event_tolerance_minutes(step)):
            # Its moment has passed. Skipped for good, never sent late.
            continue
        candidates.append((due, mdb.coerce_int(step.get("step_index"), 0) or 0, step))
    if not candidates:
        return None
    candidates.sort(key=lambda item: (item[0], item[1]))
    return candidates[0][2]


def _channel_ready(
    campaign: Dict[str, Any], enrollment: Dict[str, Any], channel: str, now: datetime
) -> bool:
    column = "last_email_at" if channel == "email" else "last_sms_at"
    gap_key = "email_gap_hours" if channel == "email" else "sms_gap_hours"
    gap = mdb.coerce_int(campaign.get(gap_key), 24 if channel == "email" else 60) or 0
    last = mdb.parse_utc(enrollment.get(column))
    if last is None:
        return True
    return now - last >= timedelta(hours=max(0, gap))


def _next_evergreen_step(
    *,
    campaign: Dict[str, Any],
    steps: Sequence[Dict[str, Any]],
    enrollment: Dict[str, Any],
    contact: Dict[str, Any],
    history: Dict[str, List[datetime]],
    now: datetime,
) -> Optional[Dict[str, Any]]:
    """Pick the next angle to send this person.

    Rotation rule, in order: the message they have seen least often, then the
    heaviest weight, then step order. That keeps the pool circulating without
    randomness — the same inputs always produce the same next message, which is
    what makes a bad send reproducible instead of a ghost.
    """
    ranked: List[Tuple[int, int, int, Dict[str, Any]]] = []
    for step in steps:
        channel = str(step.get("channel") or "email")
        if not _channel_ready(campaign, enrollment, channel, now):
            continue
        if not audience_matches(
            step, enrollment=enrollment, contact=contact, campaign=campaign, now=now
        ):
            continue
        seen = history.get(str(step["id"]), [])
        cooldown = mdb.coerce_int(step.get("cooldown_days"), 45) or 0
        if seen and cooldown > 0:
            if now - max(seen) < timedelta(days=cooldown):
                continue
        weight = mdb.coerce_int(step.get("weight"), 1) or 0
        if weight <= 0:
            continue
        ranked.append(
            (len(seen), -weight, mdb.coerce_int(step.get("step_index"), 0) or 0, step)
        )
    if not ranked:
        return None
    ranked.sort(key=lambda item: item[:3])
    return ranked[0][3]


def select_next_step(
    *,
    campaign: Dict[str, Any],
    steps: Sequence[Dict[str, Any]],
    enrollment: Dict[str, Any],
    contact: Dict[str, Any],
    sent_step_ids: Set[str],
    history: Dict[str, List[datetime]],
    now: datetime,
) -> Optional[Dict[str, Any]]:
    """The step this contact should receive next, whatever the campaign shape."""
    enabled = _enabled_steps(steps)
    mode = schedule_mode(campaign)
    if mode == "event":
        return _next_event_step(
            campaign=campaign,
            steps=enabled,
            enrollment=enrollment,
            contact=contact,
            sent_step_ids=sent_step_ids,
            now=now,
        )
    if mode == "evergreen":
        return _next_evergreen_step(
            campaign=campaign,
            steps=enabled,
            enrollment=enrollment,
            contact=contact,
            history=history,
            now=now,
        )
    return next_step_for(enabled, mdb.coerce_int(enrollment.get("step_cursor"), 0) or 0)


def _evergreen_next_due(
    campaign: Dict[str, Any], enrollment: Dict[str, Any], tz: ZoneInfo, now: datetime
) -> datetime:
    """Earliest moment either channel frees up again."""
    readiness: List[datetime] = []
    for channel, column, gap_key, default in (
        ("email", "last_email_at", "email_gap_hours", 24),
        ("sms", "last_sms_at", "sms_gap_hours", 60),
    ):
        gap = mdb.coerce_int(campaign.get(gap_key), default) or 0
        last = mdb.parse_utc(enrollment.get(column))
        readiness.append(now if last is None else last + timedelta(hours=max(0, gap)))
    return shift_into_window(max(min(readiness), now), campaign, tz)


def _campaign_spend_today(campaign_id: str) -> float:
    """Estimated USD already spent by this campaign today."""
    today = mdb.utc_now().date().isoformat()
    rows = mdb.safe_page_rows(
        mdb.T_SENDS,
        "cost_usd",
        filters=[
            ("eq", "campaign_id", campaign_id),
            ("eq", "is_test", False),
            ("gte", "created_at", today),
        ],
        max_rows=100_000,
    )
    return round(sum(float(r.get("cost_usd") or 0) for r in rows), 5)


def sync_event_attendance(campaign: Dict[str, Any]) -> int:
    """Stamp attended_at from the linked live session, if there is one.

    Reads ``coaching_live_attendees`` rather than tracking attendance again —
    the webinar system already knows who turned up, and a second answer to that
    question is a second answer that can be wrong.
    """
    session_id = str(campaign.get("event_session_id") or "").strip()
    if not session_id:
        return 0
    try:
        rows = mdb.safe_page_rows(
            "coaching_live_attendees",
            "user_id",
            filters=[("eq", "session_id", session_id)],
        )
    except Exception:
        _LOG.warning("marketing: could not read attendance for session %s", session_id)
        return 0
    profile_ids = {str(r["user_id"]) for r in rows if r.get("user_id")}
    if not profile_ids:
        return 0

    enrollments = mdb.safe_page_rows(
        mdb.T_ENROLLMENTS,
        "id, contact_id, attended_at",
        filters=[("eq", "campaign_id", str(campaign["id"]))],
    )
    contacts = marketing_contacts.contacts_by_ids(
        [str(e["contact_id"]) for e in enrollments if e.get("contact_id")]
    )
    stamped = 0
    now = mdb.utc_now_iso()
    for enrollment in enrollments:
        if enrollment.get("attended_at"):
            continue
        contact = contacts.get(str(enrollment.get("contact_id") or ""))
        if not contact or str(contact.get("profile_id") or "") not in profile_ids:
            continue
        _set_enrollment(str(enrollment["id"]), {"attended_at": now})
        stamped += 1
    return stamped


# ---------------------------------------------------------------------------
# Enrollment
# ---------------------------------------------------------------------------

def enroll_contacts(
    campaign: Dict[str, Any],
    contact_ids: Sequence[str],
    *,
    source: str = "list",
    actor: Optional[str] = None,
) -> Dict[str, Any]:
    """Give contacts a starting position in a campaign.

    Skips anybody already enrolled, anybody suppressed on the campaign's
    channel, and — when ``exclude_customers`` is on — anybody who has ever been
    a customer.
    """
    if not contact_ids:
        return {"enrolled": 0, "skipped": 0}

    campaign_id = str(campaign["id"])
    steps = marketing_campaigns.list_steps(campaign_id)
    enabled = _enabled_steps(steps)
    if not enabled:
        return {"enrolled": 0, "skipped": len(contact_ids), "reason": "no enabled steps"}
    mode = schedule_mode(campaign)
    # Channels this campaign can actually reach somebody on. Enrolling a
    # phone-only contact into an email-only campaign just creates a row that
    # can never be sent to.
    campaign_channels = {str(s.get("channel") or "email") for s in enabled}

    existing = {
        str(r["contact_id"])
        for r in mdb.safe_page_rows(
            mdb.T_ENROLLMENTS, "contact_id", filters=[("eq", "campaign_id", campaign_id)]
        )
    }
    excluded_emails: Set[str] = set()
    if campaign.get("exclude_customers"):
        try:
            from app.services import coaching_lead_drip

            excluded_emails = coaching_lead_drip.ever_customer_emails()
        except Exception:
            _LOG.exception("marketing: customer exclusion unavailable, refusing to enroll")
            return {"enrolled": 0, "skipped": len(contact_ids), "reason": "exclusion_unavailable"}

    suppressed_emails = mdb.suppressed_emails()
    suppressed_phones = mdb.suppressed_phones()
    contacts = marketing_contacts.contacts_by_ids(contact_ids)

    now = mdb.utc_now()
    rows: List[Dict[str, Any]] = []
    skipped = 0
    for contact_id in contact_ids:
        key = str(contact_id)
        if key in existing:
            continue
        contact = contacts.get(key)
        if not contact:
            skipped += 1
            continue
        address = mdb.clean_email(contact.get("email"))
        phone = mdb.clean_phone(contact.get("phone"))
        if address and address in excluded_emails:
            skipped += 1
            continue
        if contact.get("converted_at") and campaign.get("stop_on_conversion"):
            skipped += 1
            continue

        email_ok = "email" in campaign_channels and bool(address) and address not in suppressed_emails
        sms_ok = "sms" in campaign_channels and bool(phone) and phone not in suppressed_phones
        if not email_ok and not sms_ok:
            skipped += 1
            continue

        tz = _contact_zone(campaign, contact)
        if mode == "event":
            # Due immediately, so the very next tick looks at this row and the
            # registration confirmation goes out at once.
            #
            # This deliberately does NOT try to precompute the first reminder's
            # time. The obvious version — seed next_due_at from the earliest
            # still-pending event step — silently drops the confirmation, whose
            # offset is NULL ("on registration") and therefore has no due time
            # until an enrollment row exists to anchor it. next_due_at would
            # then land on some later reminder, the tick would skip the row
            # until then, and a registrant who signed up three days out would
            # get their join link two days late.
            #
            # `_next_event_step` re-derives the correct next step from the real
            # enrollment on every tick, so this value only decides *when we
            # first look*, and the answer to that is always "now".
            due = now
        elif mode == "evergreen":
            due = now
        else:
            first_step = next_step_for(enabled, 0)
            due = compute_due_at(campaign=campaign, step=first_step, anchor=now, tz=tz)

        rows.append(
            {
                "campaign_id": campaign_id,
                "contact_id": key,
                "status": "active",
                "step_cursor": 0,
                "next_due_at": due.isoformat() if due else None,
                "enrolled_at": now.isoformat(),
                "registered_at": now.isoformat() if mode == "event" else None,
                "source": source,
            }
        )

    enrolled = 0
    supa = get_supabase()
    for chunk in mdb.chunks(rows, 200):
        try:
            supa.table(mdb.T_ENROLLMENTS).upsert(
                list(chunk), on_conflict="campaign_id,contact_id", ignore_duplicates=True
            ).execute()
            enrolled += len(chunk)
        except Exception:
            _LOG.warning("marketing: enrollment batch failed", exc_info=True)

    if enrolled:
        mdb.record_audit(
            actor=actor or "scheduler",
            action="campaign.enroll",
            entity_type="campaign",
            entity_id=campaign_id,
            summary=f"enrolled={enrolled} skipped={skipped} source={source}",
        )
    return {"enrolled": enrolled, "skipped": skipped}


def run_chaining(campaign: Dict[str, Any], *, limit: int = 500) -> Dict[str, Any]:
    """Hand finished contacts to the next campaign in the chain.

    The lead who reached day 31 without buying is the warmest lead we have;
    chaining is what stops them falling off the end of the sequence and being
    forgotten. ``chained_at`` is the guard — a completed enrollment is only
    ever handed over once, however many ticks re-read it.
    """
    target_id = str(campaign.get("on_complete_campaign_id") or "").strip()
    if not target_id:
        return {"chained": 0}

    target = marketing_campaigns.get_campaign(target_id)
    if not target:
        _LOG.warning(
            "marketing: campaign %s chains to a campaign that no longer exists",
            campaign.get("key"),
        )
        return {"chained": 0, "error": "target campaign missing"}

    statuses = [
        s for s in (campaign.get("chain_on_statuses") or ["completed"]) if str(s).strip()
    ] or ["completed"]

    finished = mdb.safe_page_rows(
        mdb.T_ENROLLMENTS,
        "id, contact_id, status",
        filters=[
            ("eq", "campaign_id", str(campaign["id"])),
            ("is_", "chained_at", "null"),
            ("in_", "status", statuses),
        ],
        max_rows=limit,
    )
    if not finished:
        return {"chained": 0}

    contact_ids = [str(r["contact_id"]) for r in finished if r.get("contact_id")]
    outcome = enroll_contacts(
        target,
        contact_ids,
        source=f"chain:{campaign.get('key')}",
        actor="scheduler",
    )

    supa = get_supabase()
    stamped = mdb.utc_now_iso()
    for row in finished:
        try:
            supa.table(mdb.T_ENROLLMENTS).update({"chained_at": stamped}).eq(
                "id", row["id"]
            ).execute()
        except Exception:
            _LOG.warning("marketing: could not stamp chained_at on %s", row.get("id"))

    # Record the provenance on the newly created rows so a chained enrollment
    # is traceable back to the campaign that produced it.
    try:
        for chunk in mdb.chunks(contact_ids, 100):
            supa.table(mdb.T_ENROLLMENTS).update(
                {"chained_from_campaign_id": str(campaign["id"])}
            ).eq("campaign_id", target_id).in_("contact_id", list(chunk)).is_(
                "chained_from_campaign_id", "null"
            ).execute()
    except Exception:
        _LOG.debug("marketing: could not stamp chain provenance", exc_info=True)

    _LOG.info(
        "marketing: chained %s contacts from %s to %s",
        outcome.get("enrolled", 0),
        campaign.get("key"),
        target.get("key"),
    )
    return {
        "chained": outcome.get("enrolled", 0),
        "skipped": outcome.get("skipped", 0),
        "considered": len(finished),
        "target": target.get("key"),
    }


def sync_and_enroll(campaign: Dict[str, Any], *, actor: Optional[str] = None) -> Dict[str, Any]:
    """Refresh a campaign's lists from their sources, then enroll new members."""
    campaign_id = str(campaign["id"])
    summary: Dict[str, Any] = {"synced": {}, "enrolled": 0, "skipped": 0}

    lists = marketing_contacts.list_lists(campaign_id=campaign_id)
    for lst in lists:
        sources = lst.get("auto_sources") or []
        if lst.get("segment_key") and campaign.get("auto_enroll"):
            try:
                summary["synced"][f"{lst['key']}:segment"] = marketing_contacts.sync_segment(
                    list_id=str(lst["id"]),
                    segment_key=str(lst["segment_key"]),
                    segment_spec=lst.get("segment_spec") or {},
                    channel=str(lst.get("segment_channel") or "email"),
                    actor=actor,
                )
            except Exception:
                _LOG.exception("marketing: segment sync failed for list %s", lst.get("key"))
        if sources and campaign.get("auto_enroll"):
            summary["synced"][lst["key"]] = marketing_contacts.sync_sources(
                list_id=str(lst["id"]),
                sources=sources,
                coach_id=campaign.get("coach_id"),
                exclude_customers=bool(campaign.get("exclude_customers")),
                actor=actor,
            )
        if campaign.get("auto_enroll"):
            member_ids = marketing_contacts.active_member_ids(str(lst["id"]))
            outcome = enroll_contacts(campaign, member_ids, source=f"list:{lst['key']}", actor=actor)
            summary["enrolled"] += outcome.get("enrolled", 0)
            summary["skipped"] += outcome.get("skipped", 0)
    return summary


# ---------------------------------------------------------------------------
# Rendering
# ---------------------------------------------------------------------------

def _coach_context(campaign: Dict[str, Any]) -> Dict[str, Any]:
    """Coach identity + list price for merge tags, off one query.

    ``{{coach_photo}}``/``{{price}}``/``{{discounted_price}}`` piggyback on the
    same ``coaching_coaches`` row this already read for ``{{coach_name}}``/
    ``{{brand_name}}`` rather than costing render_email a second query.
    """
    # Imported lazily, like the other coaching_lead_drip call sites in this
    # module — pulling it in at module import time risks a circular import
    # against the drip/marketing services that in turn touch this one.
    from app.services import coaching_lead_drip

    coach_id = str(campaign.get("coach_id") or "").strip()
    if not coach_id:
        # The platform-level Jacob & Nuno 2:1 funnel has no coaching_coaches
        # row, so there is no photo and no founder_price_cents to read here.
        # Falls back to the same constant coaching_lead_drip uses for the same
        # funnel — imported rather than copied so the two figures can never
        # drift apart.
        settings = campaign.get("settings") or {}
        return {
            "coach_name": str(settings.get("coach_name") or campaign.get("name") or "your coach"),
            "brand_name": str(settings.get("brand_name") or "FitFo"),
            "coach_photo": "",
            "price_cents": coaching_lead_drip._DEFAULT_PRICE_CENTS,
        }
    try:
        row = mdb.fetch_one(
            "coaching_coaches",
            "name, brand_name, handle, photo_url, founder_price_cents",
            filters=[("eq", "id", coach_id)],
        )
    except Exception:
        row = None
    row = row or {}
    return {
        "coach_name": str(row.get("name") or row.get("brand_name") or "your coach"),
        "brand_name": str(row.get("brand_name") or row.get("name") or "FitFo"),
        "coach_photo": str(row.get("photo_url") or ""),
        # founder_price_cents is nullable even on a real coach row, so this
        # falls back the same way the coach has no row at all.
        "price_cents": row.get("founder_price_cents") or coaching_lead_drip._DEFAULT_PRICE_CENTS,
    }


def _money(cents: Any) -> str:
    """Cents -> a display price like ``$124.99``. Empty when there is nothing to show.

    Never a literal "None" or an exception on bad input — a merge tag that
    fails to resolve is a blank line in an email, not a 500 mid-send.
    """
    value = mdb.coerce_int(cents)
    if not value:
        return ""
    return f"${value / 100:,.2f}"


def build_context(
    *,
    campaign: Dict[str, Any],
    step: Dict[str, Any],
    contact: Dict[str, Any],
    offer: Dict[str, Any],
    unsubscribe_token: Optional[str],
) -> Dict[str, Any]:
    """Merge-tag values for one rendered message."""
    coach = _coach_context(campaign)
    token = unsubscribe_token or ""

    # Same offer that resolves {{discount}}/{{promo_code}} above, so
    # {{discounted_price}} can never disagree with the step's own promo code —
    # both come from one call to marketing_promo.describe_offer/provision.
    discount_pct = mdb.coerce_int(offer.get("discount_percent"), 0) or 0
    price_cents = mdb.coerce_int(coach.get("price_cents"), 0) or 0
    discounted_cents = (
        round(price_cents * (100 - discount_pct) / 100) if discount_pct else price_cents
    )

    return {
        "first_name": contact.get("first_name") or None,
        "full_name": contact.get("full_name") or contact.get("first_name") or None,
        "email": contact.get("email") or "",
        "coach_name": coach["coach_name"],
        "brand_name": coach["brand_name"],
        "coach_photo": coach.get("coach_photo") or "",
        "campaign_name": campaign.get("name") or "",
        "step_number": step.get("step_index"),
        "promo_code": offer.get("code") or "",
        "discount": f"{offer.get('discount_percent')}%" if offer.get("discount_percent") else "",
        "trial_days": offer.get("trial_days") or "",
        "price": _money(price_cents),
        "discounted_price": _money(discounted_cents),
        "cta_url": offer.get("url") or "",
        "unsubscribe_url": marketing_tracking.unsubscribe_url(token) if token else "",
        "preferences_url": marketing_tracking.preferences_url(token) if token else "",
        "attributes": contact.get("attributes") or {},
    }


def render_email(
    *,
    campaign: Dict[str, Any],
    step: Dict[str, Any],
    contact: Dict[str, Any],
    context: Dict[str, Any],
    send_id: Optional[str],
    track: bool = True,
) -> Dict[str, str]:
    """Subject, HTML, and plain text for one email, tracking wired in."""
    settings = mdb.get_settings()
    theme = (step.get("settings") or {}).get("theme") or (campaign.get("settings") or {}).get("theme")

    subject = marketing_blocks.apply_merge_tags(step.get("subject") or "", context)
    override = str(step.get("html_override") or "").strip()

    if override:
        html = marketing_blocks.apply_merge_tags(override, context)
    else:
        footer = marketing_blocks.render_footer(
            theme=theme,
            unsubscribe_url=context.get("unsubscribe_url") or "",
            preferences_url=context.get("preferences_url") or None,
            sender_line=str(campaign.get("from_name") or context.get("brand_name") or "FitFo"),
            reason_line=str(
                (campaign.get("settings") or {}).get("footer_reason")
                or "You are receiving this because you asked us about coaching."
            ),
        )
        html = marketing_blocks.render_html(
            step.get("blocks") or [],
            theme=theme,
            context=context,
            preheader=step.get("preheader"),
            footer_html=footer,
        )

    text = str(step.get("text_override") or "").strip()
    if text:
        text = marketing_blocks.apply_merge_tags(text, context)
    else:
        text = marketing_blocks.render_text(step.get("blocks") or [], context=context)
        if context.get("unsubscribe_url"):
            text = f"{text}\n\n---\nUnsubscribe: {context['unsubscribe_url']}"

    if track and send_id:
        if settings.get("click_tracking_enabled"):
            mapping: Dict[str, str] = {}
            for url in marketing_blocks.extract_links(html):
                link_id = marketing_tracking.ensure_link(
                    campaign_id=str(campaign["id"]),
                    step_id=str(step["id"]),
                    url=url,
                )
                if link_id:
                    mapping[url] = marketing_tracking.click_url(send_id, link_id)
            html = marketing_blocks.rewrite_links(html, mapping)
        if settings.get("open_tracking_enabled"):
            html = marketing_blocks.inject_open_pixel(
                html, marketing_tracking.pixel_url(send_id)
            )

    return {"subject": subject, "html": html, "text": text}


def render_sms(
    *, step: Dict[str, Any], context: Dict[str, Any]
) -> str:
    return marketing_blocks.apply_merge_tags(step.get("sms_body") or "", context).strip()


def preview_step(
    *,
    campaign_id: str,
    step_id: Optional[str] = None,
    step_payload: Optional[Dict[str, Any]] = None,
    contact_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Render a step exactly as it would send, without sending anything.

    ``step_payload`` lets the editor preview unsaved edits — the dashboard's
    live preview posts the in-progress block document here rather than
    re-implementing the renderer in TypeScript.
    """
    campaign = marketing_campaigns.require_campaign(campaign_id)
    step = dict(marketing_campaigns.get_step(step_id) or {}) if step_id else {}
    if step_payload:
        step.update(step_payload)
    if not step:
        raise ValueError("Nothing to preview.")
    step.setdefault("id", step_id or "preview")
    step.setdefault("step_index", step_payload.get("step_index") if step_payload else 1)
    step.setdefault("channel", "email")

    contact = (
        marketing_contacts.get_contact(contact_id)
        if contact_id
        else {
            "first_name": "Alex",
            "full_name": "Alex Rivera",
            "email": "preview@fitfo.app",
            "attributes": {},
        }
    )
    offer = marketing_promo.describe_offer(campaign, step)
    offer["url"] = str(step.get("cta_url") or "") or "https://fitfo.app/coaching"

    context = build_context(
        campaign=campaign,
        step=step,
        contact=contact or {},
        offer=offer,
        unsubscribe_token="preview-token",
    )

    if str(step.get("channel")) == "sms":
        body = render_sms(step=step, context=context)
        return {
            "channel": "sms",
            "body": body,
            "message": marketing_pricing.describe_message(body),
            "offer": offer,
        }

    rendered = render_email(
        campaign=campaign, step=step, contact=contact or {}, context=context,
        send_id=None, track=False,
    )
    return {
        "channel": "email",
        "subject": rendered["subject"],
        "html": rendered["html"],
        "text": rendered["text"],
        "offer": offer,
        "links": marketing_blocks.extract_links(rendered["html"]),
    }


# ---------------------------------------------------------------------------
# Claim / deliver
# ---------------------------------------------------------------------------

def _claim(
    *,
    campaign: Dict[str, Any],
    step: Dict[str, Any],
    enrollment: Dict[str, Any],
    contact: Dict[str, Any],
    recipient: str,
) -> Optional[Dict[str, Any]]:
    """Reserve the (enrollment, step) slot. None means somebody else has it.

    A previously failed row is handed back for another attempt until
    ``_MAX_STEP_ATTEMPTS``; anything else already claimed or sent is left
    alone.
    """
    supa = get_supabase()
    row = {
        "campaign_id": str(campaign["id"]),
        "step_id": str(step["id"]),
        "enrollment_id": str(enrollment["id"]),
        "contact_id": str(contact["id"]),
        "step_index": mdb.coerce_int(step.get("step_index"), 0),
        "channel": str(step.get("channel") or "email"),
        "recipient": recipient,
        "status": "claimed",
        "claimed_at": mdb.utc_now_iso(),
    }
    try:
        created = supa.table(mdb.T_SENDS).insert(row).execute().data or []
        return created[0] if created else None
    except Exception as exc:
        if "duplicate key" not in str(exc).lower() and "23505" not in str(exc):
            _LOG.warning("marketing: claim failed for enrollment %s", enrollment.get("id"))
            return None

    existing = mdb.fetch_one(
        mdb.T_SENDS,
        "id, status, error",
        filters=[
            ("eq", "enrollment_id", str(enrollment["id"])),
            ("eq", "step_id", str(step["id"])),
            ("eq", "is_test", False),
        ],
    )
    if not existing or str(existing.get("status")) != "failed":
        return None
    if _attempt_count(existing.get("error")) >= _MAX_STEP_ATTEMPTS:
        return None
    supa.table(mdb.T_SENDS).update(
        {"status": "claimed", "claimed_at": mdb.utc_now_iso()}
    ).eq("id", existing["id"]).execute()
    return {**existing, "status": "claimed"}


def _attempt_count(error: Optional[str]) -> int:
    text = str(error or "")
    if text.startswith("attempt "):
        try:
            return int(text.split(" ", 2)[1].rstrip(":"))
        except (IndexError, ValueError):
            return 1
    return 1 if text else 0


def _fail_send(send_id: str, message: str, *, previous_error: Optional[str] = None) -> int:
    attempt = _attempt_count(previous_error) + 1
    get_supabase().table(mdb.T_SENDS).update(
        {
            "status": "failed",
            "error": mdb.truncate(f"attempt {attempt}: {message}", 500),
            "updated_at": mdb.utc_now_iso(),
        }
    ).eq("id", send_id).execute()
    return attempt


def _set_enrollment(
    enrollment_id: str,
    patch: Dict[str, Any],
) -> None:
    patch = {**patch, "updated_at": mdb.utc_now_iso()}
    get_supabase().table(mdb.T_ENROLLMENTS).update(patch).eq("id", enrollment_id).execute()


def _stop_enrollment(enrollment_id: str, *, status: str, reason: str) -> None:
    _set_enrollment(
        enrollment_id,
        {
            "status": status,
            "stopped_at": mdb.utc_now_iso(),
            "stop_reason": mdb.truncate(reason, 300),
            "next_due_at": None,
        },
    )


def deliver(
    *,
    campaign: Dict[str, Any],
    step: Dict[str, Any],
    enrollment: Dict[str, Any],
    contact: Dict[str, Any],
    send: Dict[str, Any],
    recipient: str,
) -> Dict[str, Any]:
    """Render and hand one message to the provider. Updates the send row."""
    channel = str(step.get("channel") or "email")
    send_id = str(send["id"])
    supa = get_supabase()

    offer = marketing_promo.provision(campaign, step)
    context = build_context(
        campaign=campaign,
        step=step,
        contact=contact,
        offer=offer,
        unsubscribe_token=str(enrollment.get("unsubscribe_token") or ""),
    )

    try:
        if channel == "sms":
            body = render_sms(step=step, context=context)
            if not body:
                raise ValueError("Step has no SMS body.")
            segments = marketing_pricing.estimate_segments(body)
            country = contact.get("country") or marketing_pricing.country_for_phone(recipient)
            # Price what we actually send, not what was requested. The step can
            # ask for RCS or MMS, but `telnyx_sms.send_sms` only speaks SMS —
            # sending one thing and billing the estimate for another is how a
            # cost report quietly stops matching the invoice. See
            # sms_message_type in 235_marketing_engine.sql for the plan to
            # honour the request once an RCS agent is provisioned.
            cost = segments * marketing_pricing.rate_for(country, message_type="sms")
            message = telnyx_sms.send_sms(to=recipient, body=body)
            provider_id = str(message.get("id") or "") or None
            supa.table(mdb.T_SENDS).update(
                {
                    "status": "sent",
                    "body_preview": mdb.truncate(body, 500),
                    "provider": "telnyx",
                    "provider_message_id": provider_id,
                    "segments": segments,
                    "cost_usd": round(cost, 5),
                    "country": country,
                    "sent_at": mdb.utc_now_iso(),
                    "updated_at": mdb.utc_now_iso(),
                }
            ).eq("id", send_id).execute()
            marketing_pricing.record_usage("sms", messages=1, segments=segments, cost_usd=cost)
        else:
            rendered = render_email(
                campaign=campaign, step=step, contact=contact, context=context, send_id=send_id
            )
            if not rendered["subject"]:
                raise ValueError("Step has no subject line.")
            result = email_send.send_email(
                to=recipient,
                subject=rendered["subject"],
                html=rendered["html"],
                text=rendered["text"],
                from_email=campaign.get("from_email") or None,
                reply_to=campaign.get("reply_to") or None,
                headers={
                    # RFC 8058 one-click unsubscribe. Mail clients surface this
                    # as a native "Unsubscribe" button; offering it measurably
                    # reduces spam complaints, which is what actually protects
                    # deliverability for every other campaign.
                    "List-Unsubscribe": f"<{context['unsubscribe_url']}>",
                    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
                }
                if context.get("unsubscribe_url")
                else None,
                tags={
                    "campaign": str(campaign.get("key") or campaign.get("id")),
                    "step": str(step.get("step_index") or 0),
                    "send": send_id,
                },
            )
            provider_id = str(result.get("id") or "") or None
            supa.table(mdb.T_SENDS).update(
                {
                    "status": "sent",
                    "subject": mdb.truncate(rendered["subject"], 300),
                    "body_preview": mdb.truncate(rendered["text"], 500),
                    "rendered_html": rendered["html"],
                    "provider": "resend",
                    "provider_message_id": provider_id,
                    "cost_usd": marketing_pricing.EMAIL_COST_USD,
                    "country": contact.get("country"),
                    "sent_at": mdb.utc_now_iso(),
                    "updated_at": mdb.utc_now_iso(),
                }
            ).eq("id", send_id).execute()
            marketing_pricing.record_usage(
                "email", messages=1, segments=1, cost_usd=marketing_pricing.EMAIL_COST_USD
            )
    except Exception as exc:
        attempt = _fail_send(send_id, str(exc), previous_error=send.get("error"))
        _LOG.warning(
            "marketing: send failed campaign=%s step=%s to=%s attempt=%s: %s",
            campaign.get("key"),
            step.get("step_index"),
            recipient,
            attempt,
            exc,
        )
        if attempt >= _MAX_STEP_ATTEMPTS:
            _stop_enrollment(
                str(enrollment["id"]),
                status="failed",
                reason=f"step {step.get('step_index')} failed {attempt} times: {exc}",
            )
        return {"ok": False, "error": str(exc), "attempt": attempt}

    marketing_tracking.record_event(
        send_id=send_id,
        event_type="sent",
        channel=channel,
        campaign_id=str(campaign["id"]),
        step_id=str(step["id"]),
        contact_id=str(contact["id"]),
    )
    _advance(campaign=campaign, enrollment=enrollment, contact=contact, sent_step=step)
    return {"ok": True, "send_id": send_id}


def _load_send_history(
    campaign_id: str, mode: str
) -> Tuple[Dict[str, Set[str]], Dict[str, Dict[str, List[datetime]]]]:
    """Per-enrollment send history for the whole campaign, in one read.

    Returns ``(step ids already sent, per-step send times)``. Only the modes
    that need it pay for it — a plain sequence campaign advances on its cursor
    and never asks.
    """
    if mode == "sequence":
        return {}, {}
    rows = mdb.safe_page_rows(
        mdb.T_SENDS,
        "enrollment_id, step_id, status, created_at",
        filters=[("eq", "campaign_id", campaign_id), ("eq", "is_test", False)],
        max_rows=200_000,
    )
    sent: Dict[str, Set[str]] = {}
    history: Dict[str, Dict[str, List[datetime]]] = {}
    for row in rows:
        enrollment_id = str(row.get("enrollment_id") or "")
        step_id = str(row.get("step_id") or "")
        if not enrollment_id or not step_id:
            continue
        # A failed attempt still counts as "this slot is taken" — retrying is
        # the claim row's job, not the selector's.
        sent.setdefault(enrollment_id, set()).add(step_id)
        stamp = mdb.parse_utc(row.get("created_at"))
        if stamp is not None:
            history.setdefault(enrollment_id, {}).setdefault(step_id, []).append(stamp)
    return sent, history


def _pending_event_steps(
    campaign: Dict[str, Any],
    steps: Sequence[Dict[str, Any]],
    enrollment: Dict[str, Any],
    contact: Dict[str, Any],
    sent_step_ids: Set[str],
    now: datetime,
) -> List[datetime]:
    """Future send times still ahead of this registrant, for re-aiming."""
    out: List[datetime] = []
    for step in _enabled_steps(steps):
        if str(step["id"]) in sent_step_ids:
            continue
        due = event_due_at(campaign, step, enrollment)
        if due is None or due <= now:
            continue
        # The no-show branch is only knowable after the event, so a registrant
        # with no attendance yet still counts it as pending.
        if str(step.get("audience_filter")) == "attended" and not enrollment.get("attended_at"):
            event_at = mdb.parse_utc(campaign.get("event_at"))
            if event_at is not None and now > event_at:
                continue
        out.append(due)
    _ = contact
    return out


def _advance(
    *,
    campaign: Dict[str, Any],
    enrollment: Dict[str, Any],
    contact: Dict[str, Any],
    sent_step: Dict[str, Any],
    mark_sent: bool = True,
) -> None:
    """Move the cursor past ``sent_step`` and schedule whatever comes next.

    ``mark_sent=False`` is the skip path (a step abandoned for being too late).
    The cursor still moves — otherwise the sequence would jam on it forever —
    but ``last_sent_at`` is left alone, because nothing was sent and that
    column is what the reporting reads.
    """
    steps = marketing_campaigns.list_steps(str(campaign["id"]))
    now = mdb.utc_now()
    tz = _contact_zone(campaign, contact)
    mode = schedule_mode(campaign)
    channel = str(sent_step.get("channel") or "email")

    patch: Dict[str, Any] = {}
    if mark_sent:
        patch["last_sent_at"] = now.isoformat()
        patch["last_email_at" if channel == "email" else "last_sms_at"] = now.isoformat()
        patch["messages_sent"] = (mdb.coerce_int(enrollment.get("messages_sent"), 0) or 0) + 1

    if mode == "evergreen":
        # No cursor and no end: an evergreen campaign runs until the person
        # converts, unsubscribes, or hits the message ceiling.
        patch["step_cursor"] = (mdb.coerce_int(enrollment.get("step_cursor"), 0) or 0) + 1
        merged = {**enrollment, **patch}
        patch["next_due_at"] = _evergreen_next_due(campaign, merged, tz, now).isoformat()
        _set_enrollment(str(enrollment["id"]), patch)
        return

    if mode == "event":
        patch["step_cursor"] = mdb.coerce_int(sent_step.get("step_index"), 0) or 0
        sent_ids = {str(sent_step["id"])}
        pending = _pending_event_steps(campaign, steps, enrollment, contact, sent_ids, now)
        if pending:
            # Re-aim at the next reminder that is still ahead. Anything already
            # in the past was either sent or has missed its window for good.
            patch["next_due_at"] = min(pending).isoformat()
        else:
            patch.update(
                {"status": "completed", "completed_at": now.isoformat(), "next_due_at": None}
            )
        _set_enrollment(str(enrollment["id"]), patch)
        return

    cursor = mdb.coerce_int(sent_step.get("step_index"), 0) or 0
    upcoming = next_step_for(steps, cursor)
    patch["step_cursor"] = cursor

    if upcoming is None:
        patch.update(
            {"status": "completed", "completed_at": now.isoformat(), "next_due_at": None}
        )
        _set_enrollment(str(enrollment["id"]), patch)
        return

    due = compute_due_at(campaign=campaign, step=upcoming, anchor=now, tz=tz)
    patch["next_due_at"] = due.isoformat() if due else None
    _set_enrollment(str(enrollment["id"]), patch)


# ---------------------------------------------------------------------------
# The tick
# ---------------------------------------------------------------------------

def _throttle_seconds(campaign: Dict[str, Any], channel: str) -> float:
    configured = float(campaign.get("throttle_per_sec") or 0)
    if configured > 0:
        return 1.0 / configured
    if channel == "sms":
        from app.services import sms_marketing

        return sms_marketing.send_delay_seconds()
    try:
        rate = float((os.environ.get("CAMPAIGN_EMAIL_RATE_PER_SEC") or "5").strip())
    except ValueError:
        rate = 5.0
    return 1.0 / rate if rate > 0 else 0.2


def run_campaign_tick(
    campaign: Dict[str, Any],
    *,
    limit: int = 200,
    dry_run: bool = False,
) -> Dict[str, Any]:
    """Send everything currently due for one campaign."""
    campaign_id = str(campaign["id"])
    steps = marketing_campaigns.list_steps(campaign_id)
    now = mdb.utc_now()

    summary: Dict[str, Any] = {
        "campaign_id": campaign_id,
        "campaign": campaign.get("key"),
        "considered": 0,
        "sent": 0,
        "failed": 0,
        "skipped_window": 0,
        "skipped_suppressed": 0,
        "skipped_converted": 0,
        "skipped_stale": 0,
        "completed": 0,
        "capped": False,
        "dry_run": dry_run,
        "would_send": 0,
    }
    if not steps:
        return summary

    mode = schedule_mode(campaign)
    summary["mode"] = mode

    # "Activate now, but hold the first send until Tuesday 9am." Without this
    # check, activating a campaign is the same act as sending it, and the only
    # way to schedule anything is for a person to be at a keyboard at the right
    # moment.
    scheduled_at = mdb.parse_utc(campaign.get("scheduled_at"))
    if scheduled_at is not None and now < scheduled_at:
        summary["scheduled_for"] = scheduled_at.isoformat()
        summary["waiting_to_start"] = True
        return summary
    if mode == "event":
        try:
            summary["attendance_stamped"] = sync_event_attendance(campaign)
        except Exception:
            _LOG.exception("marketing: attendance sync failed for %s", campaign.get("key"))

    due_rows = mdb.safe_page_rows(
        mdb.T_ENROLLMENTS,
        "id, contact_id, status, step_cursor, next_due_at, enrolled_at, unsubscribe_token, "
        "attended_at, last_email_at, last_sms_at, messages_sent",
        filters=[
            ("eq", "campaign_id", campaign_id),
            ("eq", "status", "active"),
            ("lte", "next_due_at", now.isoformat()),
        ],
        order="next_due_at",
        max_rows=max(limit * 4, 400),
    )
    if not due_rows:
        return summary

    contacts = marketing_contacts.contacts_by_ids([str(r["contact_id"]) for r in due_rows])
    # One history read for the whole campaign rather than one per contact: the
    # event branch needs "which steps has this person already had" and the
    # evergreen rotation needs "how often and how recently", and both would
    # otherwise be a query per enrollment per tick.
    sent_by_enrollment, history_by_enrollment = _load_send_history(campaign_id, mode)

    budget = float(campaign.get("daily_budget_usd") or 0)
    spent_today = _campaign_spend_today(campaign_id) if budget > 0 else 0.0
    max_messages = mdb.coerce_int(campaign.get("max_messages_per_contact"), 0) or 0
    suppressed_emails = mdb.suppressed_emails()
    suppressed_phones = mdb.suppressed_phones()
    converted_emails: Set[str] = set()
    if campaign.get("stop_on_conversion"):
        try:
            from app.services import coaching_lead_drip

            converted_emails = coaching_lead_drip.active_customer_emails()
        except Exception:
            _LOG.warning("marketing: conversion check unavailable this tick")

    processed = 0
    for enrollment in due_rows:
        if processed >= limit:
            break
        summary["considered"] += 1
        contact = contacts.get(str(enrollment["contact_id"]))
        if not contact:
            _stop_enrollment(str(enrollment["id"]), status="removed", reason="contact deleted")
            continue

        enrollment_id = str(enrollment["id"])
        tz = _contact_zone(campaign, contact)

        if max_messages and (mdb.coerce_int(enrollment.get("messages_sent"), 0) or 0) >= max_messages:
            _stop_enrollment(
                enrollment_id,
                status="completed",
                reason=f"reached the {max_messages}-message ceiling",
            )
            summary["completed"] += 1
            continue

        step = select_next_step(
            campaign=campaign,
            steps=steps,
            enrollment=enrollment,
            contact=contact,
            sent_step_ids=sent_by_enrollment.get(enrollment_id, set()),
            history=history_by_enrollment.get(enrollment_id, {}),
            now=now,
        )

        if step is None:
            if mode == "sequence":
                _set_enrollment(
                    enrollment_id,
                    {
                        "status": "completed",
                        "completed_at": mdb.utc_now_iso(),
                        "next_due_at": None,
                    },
                )
                summary["completed"] += 1
            elif mode == "evergreen":
                # Nothing eligible right now (every angle on cooldown, or the
                # channel gap has not elapsed). Re-aim rather than complete —
                # an evergreen campaign has no end.
                _set_enrollment(
                    enrollment_id,
                    {"next_due_at": _evergreen_next_due(campaign, enrollment, tz, now).isoformat()},
                )
                summary["skipped_not_due"] = summary.get("skipped_not_due", 0) + 1
            else:
                event_at = mdb.parse_utc(campaign.get("event_at"))
                remaining = _pending_event_steps(
                    campaign, steps, enrollment, contact, sent_by_enrollment.get(enrollment_id, set()), now
                )
                if not remaining:
                    _set_enrollment(
                        enrollment_id,
                        {
                            "status": "completed",
                            "completed_at": mdb.utc_now_iso(),
                            "next_due_at": None,
                        },
                    )
                    summary["completed"] += 1
                else:
                    _set_enrollment(enrollment_id, {"next_due_at": min(remaining).isoformat()})
                _ = event_at
            continue

        # Event reminders keep their exact moment — see event_due_at for why a
        # "15 minutes to go" text delivered an hour later is worse than none.
        if mode != "event" and not within_send_window(now, campaign, tz):
            summary["skipped_window"] += 1
            continue

        if mode == "sequence":
            due_at = mdb.parse_utc(enrollment.get("next_due_at"))
            if due_at and (now - due_at) > timedelta(hours=_MAX_LATENESS_HOURS):
                # Too late to be believable. Skip this step and re-aim at the
                # next one rather than delivering "day 4" a week after day 3.
                summary["skipped_stale"] += 1
                _advance(
                    campaign=campaign,
                    enrollment=enrollment,
                    contact=contact,
                    sent_step=step,
                    mark_sent=False,
                )
                continue

        channel = str(step.get("channel") or "email")
        address = mdb.clean_email(contact.get("email"))
        phone = mdb.clean_phone(contact.get("phone"))
        recipient = phone if channel == "sms" else address

        if not recipient:
            summary["skipped_suppressed"] += 1
            _stop_enrollment(
                str(enrollment["id"]),
                status="suppressed",
                reason=f"no {channel} address on this contact",
            )
            continue
        if channel == "email" and recipient in suppressed_emails:
            summary["skipped_suppressed"] += 1
            _stop_enrollment(str(enrollment["id"]), status="unsubscribed", reason="email opt-out")
            continue
        if channel == "sms" and recipient in suppressed_phones:
            summary["skipped_suppressed"] += 1
            _stop_enrollment(str(enrollment["id"]), status="unsubscribed", reason="sms opt-out")
            continue
        if address and address in converted_emails:
            summary["skipped_converted"] += 1
            _stop_enrollment(str(enrollment["id"]), status="converted", reason="active customer")
            marketing_contacts.mark_converted(str(contact["id"]), source="coaching_entitlement")
            continue

        segments = (
            marketing_pricing.estimate_segments(str(step.get("sms_body") or ""))
            if channel == "sms"
            else 1
        )
        if not marketing_pricing.has_capacity(channel, segments=segments):
            summary["capped"] = True
            _LOG.warning(
                "marketing: daily %s cap reached, stopping tick for campaign %s",
                channel,
                campaign.get("key"),
            )
            break

        if budget > 0:
            country = contact.get("country") or marketing_pricing.country_for_phone(recipient)
            projected = (
                segments * marketing_pricing.rate_for(country, message_type="sms")
                if channel == "sms"
                else marketing_pricing.EMAIL_COST_USD
            )
            if spent_today + projected > budget:
                # An evergreen campaign never finishes on its own, so the daily
                # budget is what bounds it. Stop the campaign for today rather
                # than skipping this one person and spending it on the next.
                summary["budget_exhausted"] = True
                summary["spent_today_usd"] = round(spent_today, 4)
                _LOG.info(
                    "marketing: campaign %s hit its $%.2f daily budget",
                    campaign.get("key"),
                    budget,
                )
                break
            spent_today += projected

        if dry_run:
            summary["would_send"] += 1
            processed += 1
            continue

        send = _claim(
            campaign=campaign, step=step, enrollment=enrollment, contact=contact, recipient=recipient
        )
        if send is None:
            continue

        outcome = deliver(
            campaign=campaign,
            step=step,
            enrollment=enrollment,
            contact=contact,
            send=send,
            recipient=recipient,
        )
        if outcome.get("ok"):
            summary["sent"] += 1
        else:
            summary["failed"] += 1
        processed += 1
        time.sleep(_throttle_seconds(campaign, channel))

    return summary


def run_tick(*, limit: int = 200, dry_run: bool = False) -> Dict[str, Any]:
    """Scheduler entry point: advance every active campaign.

    The master switch is checked here rather than per campaign, so turning the
    engine off is one click and takes effect on the next tick regardless of how
    many campaigns are active.
    """
    if not mdb.tables_ready():
        return {"ok": False, "reason": "marketing tables not deployed"}

    settings = mdb.get_settings()
    if not settings.get("engine_enabled") and not dry_run:
        return {"ok": True, "reason": "engine disabled", "campaigns": []}

    campaigns = marketing_campaigns.list_active_campaigns()
    results: List[Dict[str, Any]] = []
    budget = limit
    for campaign in campaigns:
        if budget <= 0:
            break
        try:
            sync_and_enroll(campaign, actor="scheduler")
        except Exception:
            _LOG.exception("marketing: sync failed for %s", campaign.get("key"))
        try:
            # Hand over anybody who finished since the last tick. Runs before
            # the send pass so a chained contact can receive their first
            # message in the same tick they were handed over.
            run_chaining(campaign)
        except Exception:
            _LOG.exception("marketing: chaining failed for %s", campaign.get("key"))
        try:
            result = run_campaign_tick(campaign, limit=budget, dry_run=dry_run)
        except Exception:
            _LOG.exception("marketing: tick failed for %s", campaign.get("key"))
            continue
        budget -= max(result.get("sent", 0) + result.get("failed", 0), result.get("would_send", 0))
        results.append(result)

    return {"ok": True, "campaigns": results, "dry_run": dry_run}


# ---------------------------------------------------------------------------
# Test sends
# ---------------------------------------------------------------------------

def send_test(
    *,
    campaign_id: str,
    step_id: str,
    to_email: Optional[str] = None,
    to_phone: Optional[str] = None,
    actor: Optional[str] = None,
) -> Dict[str, Any]:
    """Send one step to a tester, bypassing enrollment and suppression.

    Test sends are logged with ``is_test`` so they never appear in campaign
    analytics, never advance a cursor, and never consume an idempotency slot —
    but they DO count against the daily carrier cap, because the carrier counts
    them.
    """
    campaign = marketing_campaigns.require_campaign(campaign_id)
    step = marketing_campaigns.get_step(step_id)
    if not step:
        raise ValueError("Step not found.")

    channel = str(step.get("channel") or "email")
    recipient = mdb.clean_phone(to_phone) if channel == "sms" else mdb.clean_email(to_email)
    if not recipient:
        raise ValueError(
            "Enter a valid phone number for an SMS step."
            if channel == "sms"
            else "Enter a valid email address for an email step."
        )
    if not _is_allowed_tester(email=to_email, phone=to_phone):
        raise ValueError(
            "That address is not on the test-recipient allowlist. Add it under "
            "Settings → Test recipients first."
        )

    contact = marketing_contacts.find_contact(email=to_email, phone=to_phone) or {
        "id": None,
        "first_name": "Test",
        "full_name": "Test recipient",
        "email": mdb.clean_email(to_email),
        "phone": mdb.clean_phone(to_phone),
        "attributes": {},
    }

    created = (
        get_supabase()
        .table(mdb.T_SENDS)
        .insert(
            {
                "campaign_id": campaign_id,
                "step_id": step_id,
                "contact_id": contact.get("id"),
                "step_index": step.get("step_index"),
                "channel": channel,
                "recipient": recipient,
                "status": "claimed",
                "is_test": True,
            }
        )
        .execute()
        .data
        or []
    )
    if not created:
        raise RuntimeError("Could not record the test send.")
    send = created[0]
    send_id = str(send["id"])

    offer = marketing_promo.describe_offer(campaign, step)
    offer["url"] = str(step.get("cta_url") or "") or "https://fitfo.app/coaching"
    context = build_context(
        campaign=campaign, step=step, contact=contact, offer=offer, unsubscribe_token="test-token"
    )

    supa = get_supabase()
    try:
        if channel == "sms":
            body = render_sms(step=step, context=context)
            if not body:
                raise ValueError("Step has no SMS body.")
            segments = marketing_pricing.estimate_segments(body)
            message = telnyx_sms.send_sms(to=recipient, body=body)
            supa.table(mdb.T_SENDS).update(
                {
                    "status": "sent",
                    "body_preview": mdb.truncate(body, 500),
                    "provider": "telnyx",
                    "provider_message_id": str(message.get("id") or "") or None,
                    "segments": segments,
                    "sent_at": mdb.utc_now_iso(),
                }
            ).eq("id", send_id).execute()
            marketing_pricing.record_usage("sms", messages=1, segments=segments)
            preview = body
        else:
            rendered = render_email(
                campaign=campaign, step=step, contact=contact, context=context, send_id=send_id
            )
            result = email_send.send_email(
                to=recipient,
                subject=f"[TEST] {rendered['subject']}",
                html=rendered["html"],
                text=rendered["text"],
                from_email=campaign.get("from_email") or None,
                reply_to=campaign.get("reply_to") or None,
                tags={"campaign": str(campaign.get("key")), "test": "true"},
            )
            supa.table(mdb.T_SENDS).update(
                {
                    "status": "sent",
                    "subject": mdb.truncate(rendered["subject"], 300),
                    "provider": "resend",
                    "provider_message_id": str(result.get("id") or "") or None,
                    "sent_at": mdb.utc_now_iso(),
                }
            ).eq("id", send_id).execute()
            marketing_pricing.record_usage("email", messages=1)
            preview = rendered["subject"]
    except Exception as exc:
        _fail_send(send_id, str(exc))
        raise

    mdb.record_audit(
        actor=actor,
        action="campaign.test_send",
        entity_type="campaign",
        entity_id=campaign_id,
        summary=f"step {step.get('step_index')} -> {recipient}",
    )
    return {"sent": True, "send_id": send_id, "recipient": recipient, "preview": preview}


def _is_allowed_tester(*, email: Optional[str], phone: Optional[str]) -> bool:
    """Test sends bypass suppression, so the destination must be pre-declared.

    Without this, "send me a test" is an unmetered way to message any address
    on earth from FitFo's 10DLC number, opt-out list ignored.
    """
    address = mdb.clean_email(email)
    number = mdb.clean_phone(phone)
    rows = mdb.safe_page_rows(mdb.T_TEST_RECIPIENTS, "email, phone")
    for row in rows:
        if address and mdb.clean_email(row.get("email")) == address:
            return True
        if number and mdb.clean_phone(row.get("phone")) == number:
            return True
    return False


def list_test_recipients() -> List[Dict[str, Any]]:
    return (
        get_supabase()
        .table(mdb.T_TEST_RECIPIENTS)
        .select("id, label, email, phone, added_by, created_at")
        .order("created_at", desc=True)
        .execute()
        .data
        or []
    )


def add_test_recipient(
    *, label: str, email: Optional[str] = None, phone: Optional[str] = None, actor: Optional[str] = None
) -> Dict[str, Any]:
    address = mdb.clean_email(email)
    number = mdb.clean_phone(phone)
    if not address and not number:
        raise ValueError("Enter an email address or a phone number.")
    row = {
        "label": str(label or "Tester").strip()[:100],
        "email": address,
        "phone": number,
        "added_by": actor,
    }
    created = get_supabase().table(mdb.T_TEST_RECIPIENTS).insert(row).execute().data or []
    mdb.record_audit(
        actor=actor,
        action="test_recipient.add",
        entity_type="test_recipient",
        summary=f"{row['label']} {address or number}",
    )
    return created[0] if created else row


def remove_test_recipient(recipient_id: str, *, actor: Optional[str] = None) -> Dict[str, Any]:
    get_supabase().table(mdb.T_TEST_RECIPIENTS).delete().eq("id", recipient_id).execute()
    mdb.record_audit(
        actor=actor, action="test_recipient.remove", entity_type="test_recipient", entity_id=recipient_id
    )
    return {"removed": True, "id": recipient_id}


# ---------------------------------------------------------------------------
# Unsubscribe
# ---------------------------------------------------------------------------

def unsubscribe_by_token(token: str, *, all_campaigns: bool = True) -> Dict[str, Any]:
    """Honour an unsubscribe link. Idempotent, and never leaks the address."""
    row = mdb.fetch_one(
        mdb.T_ENROLLMENTS,
        "id, campaign_id, contact_id, status",
        filters=[("eq", "unsubscribe_token", token)],
    )
    if not row:
        return {"ok": False}

    contact = marketing_contacts.get_contact(str(row["contact_id"]))
    already = str(row.get("status")) == "unsubscribed"
    _stop_enrollment(str(row["id"]), status="unsubscribed", reason="unsubscribe link")

    if contact:
        campaign = marketing_campaigns.get_campaign(str(row["campaign_id"])) or {}
        channels = {
            str(s.get("channel"))
            for s in marketing_campaigns.list_steps(str(row["campaign_id"]))
        } or {"email"}
        for channel in channels:
            marketing_contacts.mark_unsubscribed(
                contact_id=str(contact["id"]), channel=channel, reason="unsubscribe link"
            )
        if all_campaigns:
            _stop_all_for_contact(str(contact["id"]), reason="unsubscribe link")
        _ = campaign

    marketing_tracking.record_event(
        send_id=None,
        event_type="unsubscribe",
        campaign_id=str(row["campaign_id"]),
        contact_id=str(row["contact_id"]),
    )
    email = str((contact or {}).get("email") or "")
    masked = f"{email[0]}***@{email.split('@')[-1]}" if "@" in email else None
    return {"ok": True, "already": already, "email": masked}


def _stop_all_for_contact(contact_id: str, *, reason: str) -> int:
    """One unsubscribe stops every sequence, not just the one they clicked.

    A person who says "stop emailing me" from Jesse's campaign has not opted
    into hearing from Gabe's the next morning.
    """
    rows = mdb.safe_page_rows(
        mdb.T_ENROLLMENTS,
        "id, status",
        filters=[("eq", "contact_id", contact_id), ("eq", "status", "active")],
    )
    for row in rows:
        _stop_enrollment(str(row["id"]), status="unsubscribed", reason=reason)
    return len(rows)


def enrollment_for_token(token: str) -> Optional[Dict[str, Any]]:
    return mdb.fetch_one(
        mdb.T_ENROLLMENTS,
        "id, campaign_id, contact_id, status",
        filters=[("eq", "unsubscribe_token", token)],
    )
