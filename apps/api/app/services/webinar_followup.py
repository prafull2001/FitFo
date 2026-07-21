"""Automated webinar follow-up DMs (coaching dashboard → Outreach).

After a coach ends a live session, this module creates a campaign and sends a
coach-initiated thank-you / feedback DM to every eligible attendee, with two
structured response buttons ("I'm interested" / "Not right now"). Button taps
record interested / not_interested; a free-text reply in the same DM marks the
recipient as replied (still upgradeable by a later button tap). Surfaced in the
coach's Outreach tab, with offer-click + conversion attribution.

Reuses the existing DM system:
  * ``coaching_chat_store.insert_message(..., metadata=...)`` sends the DM.
  * ``coaching_client_chat.get_or_create_direct_room()`` reuses/creates the
    coach-initiated thread. Because ``direct`` messages require a
    ``coaching_clients`` row, a non-client attendee gets a lead client
    (``status='waitlist'``, ``source='webinar_followup'``) — the in-architecture
    way to open a coach-initiated thread.

Idempotency comes from DB constraints (unique campaign per session, unique
recipient per campaign+client, unique initial message id), not in-memory locks,
so the job is safe to retry and duplicate triggers cannot double-send.
"""

from __future__ import annotations

import logging
import os
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Sequence, Set

from app.services import coaching_db

logger = logging.getLogger(__name__)

# Attendee rows with these roles are staff, not prospects.
EXCLUDED_ROLES = {"host", "co_host", "cohost", "co-host", "moderator", "staff", "coach"}
# Keep the editable copy within a sane DM length.
MESSAGE_MAX_LEN = 2000
# Send in batches so one large webinar doesn't hold a single transaction open.
SEND_BATCH_SIZE = 50

RESPONSE_INTERESTED = "interested"
RESPONSE_NOT_INTERESTED = "not_interested"
RESPONSE_REPLIED = "replied"
_VALID_RESPONSES = {RESPONSE_INTERESTED, RESPONSE_NOT_INTERESTED}
_STRUCTURED_RESPONSES = {RESPONSE_INTERESTED, RESPONSE_NOT_INTERESTED}

_INTERESTED_LABEL = "I’m interested"
_NOT_INTERESTED_LABEL = "Not right now"
_VIEW_COACHING_LABEL = "View coaching"

_INTERESTED_FOLLOWUP = "Awesome — you can learn more and join here."
_NOT_INTERESTED_ACK = "No worries — thanks for joining!"


class WebinarFollowupError(RuntimeError):
    pass


# ── feature flag ─────────────────────────────────────────────────────────────

def is_feature_enabled() -> bool:
    """Always on — campaigns still require per-session config (enabled + offer)."""
    return True


# ── small helpers ────────────────────────────────────────────────────────────

def _supa():
    return coaching_db.get_coaching_supabase()


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


AUDIENCE_ATTENDED = "attended"
AUDIENCE_NO_SHOW = "no_show"

STOREFRONT_ORIGIN = "https://fitfo.app"


def _coach_first_name(coach_name: str = "") -> str:
    first = (coach_name or "").strip().split()[0] if (coach_name or "").strip() else ""
    return first or "your coach"


def _coach_handle(coach_id: str) -> str:
    row = _first_row(
        _supa()
        .table("coaching_coaches")
        .select("handle")
        .eq("id", coach_id)
        .limit(1)
        .execute()
    )
    return str((row or {}).get("handle") or "").strip().lstrip("@").lower()


def _default_join_url(*, handle: str = "", discount_url: Optional[str] = None) -> str:
    explicit = (discount_url or "").strip()
    if explicit:
        return explicit
    clean = (handle or "").strip().lstrip("@").lower()
    if clean:
        return f"{STOREFRONT_ORIGIN}/{clean}?discount=WEEK1"
    return "{discount_url}"


def default_join_message(
    *,
    coach_name: str = "",
    handle: str = "",
    discount_url: Optional[str] = None,
) -> str:
    """Post-call / no-show join CTA for this coach (not a hard-coded page)."""
    label = _coach_first_name(coach_name)
    link = _default_join_url(handle=handle, discount_url=discount_url)
    return (
        f"hey {{name}},\n"
        f"\n"
        f"join {label}'s community on FitFo:\n"
        f"\n"
        f"{link}\n"
        f"\n"
        f"only 1 dollar"
    )


# Backward-compatible constants (generic tokens — prefer default_join_message).
DEFAULT_POST_CALL_MESSAGE = default_join_message()
DEFAULT_NO_SHOW_MESSAGE = default_join_message()


def default_message_copy(
    session_title: str = "",
    coach_name: str = "",
    *,
    handle: str = "",
    discount_url: Optional[str] = None,
) -> str:
    """Default DM copy for people who joined the live."""
    _ = session_title
    return default_join_message(
        coach_name=coach_name, handle=handle, discount_url=discount_url
    )


def default_no_show_message_copy(
    coach_name: str = "",
    *,
    handle: str = "",
    discount_url: Optional[str] = None,
) -> str:
    """Default DM copy for RSVP no-shows."""
    return default_join_message(
        coach_name=coach_name, handle=handle, discount_url=discount_url
    )


def _first_name(full_name: Optional[str]) -> str:
    first = (full_name or "").strip().split()[0] if (full_name or "").strip() else ""
    return first or "bro"


def render_message_copy(
    template: str,
    *,
    full_name: Optional[str] = None,
    discount_url: Optional[str] = None,
    discount_code: Optional[str] = None,
) -> str:
    """Fill ``{name}`` (and optional discount tokens) in campaign copy."""
    name = _first_name(full_name)
    out = (template or "").strip() or DEFAULT_POST_CALL_MESSAGE
    for token in ("{name}", "{Name}", "{{name}}", "{{Name}}"):
        out = out.replace(token, name)
    if discount_url:
        for token in ("{discount_url}", "{link}", "{{discount_url}}"):
            out = out.replace(token, discount_url)
    if discount_code:
        for token in ("{code}", "{discount_code}", "{{code}}"):
            out = out.replace(token, discount_code)
    return out


def _coach_display_name(coach_id: str) -> str:
    from app.services import coaching_chat_store

    try:
        return coaching_chat_store.coach_display_name(coach_id)
    except Exception:  # noqa: BLE001
        return "your coach"


def _first_row(result) -> Optional[Dict[str, Any]]:
    rows = getattr(result, "data", None) or []
    return rows[0] if rows else None


def get_session(session_id: str) -> Optional[Dict[str, Any]]:
    return _first_row(
        _supa()
        .table("coaching_live_sessions")
        .select("id, coach_id, offer_id, title, status, scheduled_start_at, ended_at")
        .eq("id", session_id)
        .limit(1)
        .execute()
    )


def list_active_offers(coach_id: str) -> List[Dict[str, Any]]:
    """Billable, active offers owned by this coach (candidates for the CTA)."""
    rows = (
        _supa()
        .table("coaching_offers")
        .select("id, slug, name, offer_type, amount_cents, currency, sort_order, active")
        .eq("coach_id", coach_id)
        .eq("active", True)
        .order("sort_order", desc=False)
        .execute()
        .data
        or []
    )
    return [
        r
        for r in rows
        if (r.get("amount_cents") or 0) > 0 or r.get("offer_type") == "application"
    ]


def _offer_belongs_to_coach(coach_id: str, offer_id: str) -> Optional[Dict[str, Any]]:
    for offer in list_active_offers(coach_id):
        if str(offer.get("id")) == str(offer_id):
            return offer
    return None


# ── config ───────────────────────────────────────────────────────────────────

def get_config(session_id: str) -> Optional[Dict[str, Any]]:
    return _first_row(
        _supa()
        .table("webinar_followup_configs")
        .select(
            "live_session_id, enabled, coaching_offer_id, message_copy, "
            "no_show_message_copy, updated_at"
        )
        .eq("live_session_id", session_id)
        .limit(1)
        .execute()
    )


def default_config_for_session(session: Dict[str, Any]) -> Dict[str, Any]:
    """Sensible defaults a coach sees before saving: enabled if they have an
    active offer, primary active offer preselected, default copy."""
    coach_id = str(session["coach_id"])
    offers = list_active_offers(coach_id)
    primary = offers[0] if offers else None
    coach_name = _coach_display_name(coach_id)
    handle = _coach_handle(coach_id)
    join = default_join_message(coach_name=coach_name, handle=handle)
    return {
        "live_session_id": str(session["id"]),
        "enabled": bool(primary),
        "coaching_offer_id": str(primary["id"]) if primary else None,
        "message_copy": join,
        "no_show_message_copy": join,
        "has_active_offer": bool(primary),
    }


def upsert_config(
    coach_id: str,
    session_id: str,
    *,
    enabled: bool,
    coaching_offer_id: Optional[str],
    message_copy: Optional[str],
    no_show_message_copy: Optional[str] = None,
) -> Dict[str, Any]:
    """Validate + persist a session's follow-up config. Raises WebinarFollowupError
    (with a machine code) on validation failure."""
    session = get_session(session_id)
    if not session or str(session.get("coach_id")) != str(coach_id):
        raise WebinarFollowupError("session_not_found")

    copy = (message_copy or "").strip()
    no_show_copy = (no_show_message_copy or "").strip()
    if len(copy) > MESSAGE_MAX_LEN or len(no_show_copy) > MESSAGE_MAX_LEN:
        raise WebinarFollowupError("message_too_long")

    offer_id: Optional[str] = None
    if enabled:
        # Cannot enable without a valid, active offer that belongs to this coach.
        if not coaching_offer_id:
            raise WebinarFollowupError("offer_required")
        offer = _offer_belongs_to_coach(coach_id, coaching_offer_id)
        if not offer:
            raise WebinarFollowupError("invalid_offer")
        offer_id = str(offer["id"])
        if not copy or not no_show_copy:
            join = default_join_message(
                coach_name=_coach_display_name(coach_id),
                handle=_coach_handle(coach_id),
            )
            if not copy:
                copy = join
            if not no_show_copy:
                no_show_copy = join
    elif coaching_offer_id:
        # Persist the selection even when disabled, but only if it's really theirs.
        offer = _offer_belongs_to_coach(coach_id, coaching_offer_id)
        offer_id = str(offer["id"]) if offer else None

    payload = {
        "live_session_id": session_id,
        "enabled": bool(enabled),
        "coaching_offer_id": offer_id,
        "message_copy": copy or None,
        "no_show_message_copy": no_show_copy or None,
        "updated_at": _now_iso(),
    }
    row = _first_row(
        _supa()
        .table("webinar_followup_configs")
        .upsert(payload, on_conflict="live_session_id")
        .execute()
    )
    _emit_analytics("webinar_followup_configured", coach_id=coach_id, live_session_id=session_id)
    return row or payload


# ── eligibility (isolated + reusable) ────────────────────────────────────────

def _messaging_allowed(coach_id: str, profile_id: str) -> bool:
    """Hook for block-lists / comms preferences. No such system exists today, so
    everyone is allowed; isolated here so it can be tightened later."""
    return True


def eligible_attendee_profile_ids(session: Dict[str, Any]) -> List[str]:
    """Unique FitFo profile ids eligible for the follow-up.

    Rules (all isolated here so they can change): actually attended (a
    ``coaching_live_attendees`` row with a real ``user_id`` — no formal duration
    threshold, so a joined record counts), not a guest, role not staff/host,
    not the coach, deduped, not already an *active* coaching client of this
    coach, and messaging-allowed.
    """
    session_id = str(session["id"])
    coach_id = str(session["coach_id"])

    rows = (
        _supa()
        .table("coaching_live_attendees")
        .select("user_id, guest_id, role")
        .eq("session_id", session_id)
        .execute()
        .data
        or []
    )
    candidates: Set[str] = set()
    for row in rows:
        user_id = row.get("user_id")
        if not user_id or row.get("guest_id"):
            continue
        role = str(row.get("role") or "").strip().lower()
        if role in EXCLUDED_ROLES:
            continue
        candidates.add(str(user_id))

    if not candidates:
        return []

    # Exclude active coaching clients of this coach.
    active_rows = (
        _supa()
        .table("coaching_clients")
        .select("profile_id, status")
        .eq("coach_id", coach_id)
        .in_("profile_id", sorted(candidates))
        .eq("status", "active")
        .execute()
        .data
        or []
    )
    active_profiles = {str(r["profile_id"]) for r in active_rows if r.get("profile_id")}

    return [
        pid
        for pid in sorted(candidates)
        if pid not in active_profiles and _messaging_allowed(coach_id, pid)
    ]


def _exclude_active_clients(coach_id: str, profile_ids: Sequence[str]) -> List[str]:
    ids = [str(p) for p in profile_ids if p]
    if not ids:
        return []
    active_rows = (
        _supa()
        .table("coaching_clients")
        .select("profile_id")
        .eq("coach_id", coach_id)
        .in_("profile_id", sorted(set(ids)))
        .eq("status", "active")
        .execute()
        .data
        or []
    )
    active = {str(r["profile_id"]) for r in active_rows if r.get("profile_id")}
    return [
        pid
        for pid in sorted(set(ids))
        if pid not in active and _messaging_allowed(coach_id, pid)
    ]


def eligible_no_show_profile_ids(session: Dict[str, Any]) -> List[str]:
    """RSVP/live signups who did not join this session (matched to a FitFo profile).

    Reuses the webinar funnel (presale lead phone → profile vs live attendees).
    Excludes active coaching clients. Guests / unmatched phones are not DM'd.
    """
    from app.services.coaching_webinar_funnel import build_webinar_funnel

    coach_id = str(session["coach_id"])
    session_id = str(session["id"])
    try:
        funnel = build_webinar_funnel(coach_id=coach_id, session_id=session_id)
    except Exception:  # noqa: BLE001
        logger.exception("no-show eligibility funnel failed session=%s", session_id)
        return []

    profile_ids = [
        str(row.get("profile_id") or "").strip()
        for row in (funnel.get("no_show") or [])
        if row.get("profile_id")
    ]
    return _exclude_active_clients(coach_id, profile_ids)


# ── campaign lifecycle ───────────────────────────────────────────────────────

def get_campaign_by_session(session_id: str) -> Optional[Dict[str, Any]]:
    return _first_row(
        _supa()
        .table("webinar_followup_campaigns")
        .select("*")
        .eq("live_session_id", session_id)
        .limit(1)
        .execute()
    )


def get_campaign(campaign_id: str) -> Optional[Dict[str, Any]]:
    return _first_row(
        _supa()
        .table("webinar_followup_campaigns")
        .select("*")
        .eq("id", campaign_id)
        .limit(1)
        .execute()
    )


def _ensure_followup_config(session: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Return an enabled config for this session.

    If the coach never configured follow-up, auto-enable with the default
    post-call thank-you copy + primary offer so Outreach runs after the live.
    Respects an explicit ``enabled=false`` row.
    """
    session_id = str(session["id"])
    coach_id = str(session["coach_id"])
    config = get_config(session_id)
    if config is not None:
        return config if config.get("enabled") else None

    defaults = default_config_for_session(session)
    offer_id = defaults.get("coaching_offer_id")
    if not offer_id:
        return None
    try:
        return upsert_config(
            coach_id,
            session_id,
            enabled=True,
            coaching_offer_id=str(offer_id),
            message_copy=str(defaults.get("message_copy") or DEFAULT_POST_CALL_MESSAGE),
            no_show_message_copy=str(
                defaults.get("no_show_message_copy") or DEFAULT_NO_SHOW_MESSAGE
            ),
        )
    except WebinarFollowupError:
        logger.exception("auto followup config failed session=%s", session_id)
        return None


def create_or_get_campaign(session_id: str) -> Optional[Dict[str, Any]]:
    """Idempotently create the single campaign for a session from its config.

    Returns the existing campaign if one exists (unique ``live_session_id``),
    else creates one when the config is enabled + valid. Returns None when the
    follow-up is disabled/unconfigured.
    """
    existing = get_campaign_by_session(session_id)
    if existing:
        if not (existing.get("no_show_message_copy") or "").strip():
            coach_id = str(existing.get("coach_id") or "")
            copy = default_join_message(
                coach_name=_coach_display_name(coach_id) if coach_id else "",
                handle=_coach_handle(coach_id) if coach_id else "",
            )
            _update_campaign(str(existing["id"]), {"no_show_message_copy": copy})
            existing = {**existing, "no_show_message_copy": copy}
        return existing

    session = get_session(session_id)
    if not session:
        return None
    config = _ensure_followup_config(session)
    if not config:
        return None
    offer_id = config.get("coaching_offer_id")
    coach_id = str(session["coach_id"])
    if not offer_id or not _offer_belongs_to_coach(coach_id, str(offer_id)):
        # Config enabled but the offer is gone/invalid — don't send.
        return None

    join = default_join_message(
        coach_name=_coach_display_name(coach_id),
        handle=_coach_handle(coach_id),
    )
    copy = (config.get("message_copy") or "").strip() or join
    no_show_copy = (config.get("no_show_message_copy") or "").strip() or join
    payload = {
        "live_session_id": session_id,
        "coach_id": coach_id,
        "coaching_offer_id": str(offer_id),
        "message_copy": copy,
        "no_show_message_copy": no_show_copy,
        "status": "scheduled",
        "scheduled_at": _now_iso(),
    }
    try:
        row = _first_row(
            _supa()
            .table("webinar_followup_campaigns")
            .insert(payload)
            .execute()
        )
    except Exception:  # noqa: BLE001 - unique(live_session_id) race → fetch winner
        return get_campaign_by_session(session_id)
    if row:
        _emit_analytics(
            "webinar_followup_campaign_created",
            campaign_id=row.get("id"),
            coach_id=coach_id,
            live_session_id=session_id,
        )
    return row or get_campaign_by_session(session_id)


def _update_campaign(campaign_id: str, patch: Dict[str, Any]) -> None:
    patch = {**patch, "updated_at": _now_iso()}
    _supa().table("webinar_followup_campaigns").update(patch).eq("id", campaign_id).execute()


def _recompute_campaign_counts(campaign_id: str) -> Dict[str, Any]:
    """Recompute rollup counts from recipient rows (idempotent, no double-count)."""
    rows = (
        _supa()
        .table("webinar_followup_recipients")
        .select("delivery_status, response, offer_clicked_at, converted_at, audience")
        .eq("campaign_id", campaign_id)
        .execute()
        .data
        or []
    )
    counts = {
        "eligible_count": len(rows),
        "sent_count": sum(1 for r in rows if r.get("delivery_status") == "sent"),
        "failed_count": sum(1 for r in rows if r.get("delivery_status") == "failed"),
        "interested_count": sum(1 for r in rows if r.get("response") == RESPONSE_INTERESTED),
        "not_interested_count": sum(
            1 for r in rows if r.get("response") == RESPONSE_NOT_INTERESTED
        ),
        "replied_count": sum(1 for r in rows if r.get("response") == RESPONSE_REPLIED),
        "offer_click_count": sum(1 for r in rows if r.get("offer_clicked_at")),
        "conversion_count": sum(1 for r in rows if r.get("converted_at")),
        "attended_count": sum(
            1 for r in rows if (r.get("audience") or AUDIENCE_ATTENDED) == AUDIENCE_ATTENDED
        ),
        "no_show_count": sum(1 for r in rows if r.get("audience") == AUDIENCE_NO_SHOW),
    }
    _update_campaign(campaign_id, counts)
    return counts


# ── sending ──────────────────────────────────────────────────────────────────

def _ensure_lead_client(coach_id: str, profile_id: str) -> Optional[str]:
    """Return the coaching_clients id for (coach, profile), creating a lead
    (status='waitlist', source='webinar_followup') if none exists. This is what
    lets a coach open a coach-initiated DM thread to a non-client attendee."""
    existing = _first_row(
        _supa()
        .table("coaching_clients")
        .select("id, status")
        .eq("coach_id", coach_id)
        .eq("profile_id", profile_id)
        .limit(1)
        .execute()
    )
    if existing:
        return str(existing["id"])

    from app.services import supabase_db

    profile = supabase_db.get_profile_by_id(profile_id) or {}
    email = (profile.get("email") or "").strip() or f"{profile_id}@fitfo.local"
    name = (profile.get("full_name") or profile.get("username") or "").strip() or None
    payload = {
        "coach_id": coach_id,
        "profile_id": profile_id,
        "email": email,
        "name": name,
        "status": "waitlist",
        "source": "webinar_followup",
        "linked_at": _now_iso(),
    }
    try:
        row = _first_row(
            _supa().table("coaching_clients").insert(payload).execute()
        )
        return str(row["id"]) if row else None
    except Exception:  # noqa: BLE001 - unique(coach_id,email) race → refetch
        again = _first_row(
            _supa()
            .table("coaching_clients")
            .select("id")
            .eq("coach_id", coach_id)
            .eq("profile_id", profile_id)
            .limit(1)
            .execute()
        )
        return str(again["id"]) if again else None


def _initial_metadata(campaign: Dict[str, Any], recipient_id: str) -> Dict[str, Any]:
    return {
        "type": "webinar_followup",
        "campaign_id": str(campaign["id"]),
        "recipient_id": str(recipient_id),
        "live_session_id": str(campaign["live_session_id"]),
        "state": "awaiting_response",
        "actions": [
            {"id": RESPONSE_INTERESTED, "label": _INTERESTED_LABEL},
            {"id": RESPONSE_NOT_INTERESTED, "label": _NOT_INTERESTED_LABEL},
        ],
    }


def _get_recipient(recipient_id: str) -> Optional[Dict[str, Any]]:
    return _first_row(
        _supa()
        .table("webinar_followup_recipients")
        .select("*")
        .eq("id", recipient_id)
        .limit(1)
        .execute()
    )


def _upsert_recipient_row(
    campaign_id: str,
    profile_id: str,
    *,
    audience: str = AUDIENCE_ATTENDED,
) -> Dict[str, Any]:
    """Create the recipient row if missing (unique campaign+client), else return
    the existing one. Never resets a recipient that already progressed."""
    existing = _first_row(
        _supa()
        .table("webinar_followup_recipients")
        .select("*")
        .eq("campaign_id", campaign_id)
        .eq("client_user_id", profile_id)
        .limit(1)
        .execute()
    )
    if existing:
        return existing
    seg = audience if audience in (AUDIENCE_ATTENDED, AUDIENCE_NO_SHOW) else AUDIENCE_ATTENDED
    payload = {
        "campaign_id": campaign_id,
        "client_user_id": profile_id,
        "audience": seg,
        "delivery_status": "pending",
    }
    try:
        row = _first_row(
            _supa().table("webinar_followup_recipients").insert(payload).execute()
        )
        return row or payload
    except Exception:  # noqa: BLE001 - unique race → refetch winner
        return _first_row(
            _supa()
            .table("webinar_followup_recipients")
            .select("*")
            .eq("campaign_id", campaign_id)
            .eq("client_user_id", profile_id)
            .limit(1)
            .execute()
        ) or payload


def _send_one(campaign: Dict[str, Any], recipient: Dict[str, Any]) -> bool:
    """Send (or re-send after failure) the initial DM to one recipient.

    Returns True on success. Never re-sends when an initial message already
    exists (send-once), so retries only touch failed/pending rows.
    """
    from app.services import coaching_chat_store, coaching_client_chat

    coach_id = str(campaign["coach_id"])
    profile_id = str(recipient["client_user_id"])
    recipient_id = str(recipient["id"])

    if recipient.get("initial_dm_message_id") and recipient.get("delivery_status") == "sent":
        return True  # already delivered — idempotent no-op

    from app.services import coaching_nightly_outreach

    if coaching_nightly_outreach.has_thankyou_tonight(profile_id, coach_id):
        _supa().table("webinar_followup_recipients").update(
            {
                "delivery_status": "sent",
                "error_code": "deduped_nightly_thankyou",
                "error_details": "already_thanked_tonight",
                "updated_at": _now_iso(),
            }
        ).eq("id", recipient_id).execute()
        return True

    try:
        from app.services import supabase_db

        client_id = _ensure_lead_client(coach_id, profile_id)
        if not client_id:
            raise WebinarFollowupError("client_link_failed")
        room = coaching_client_chat.get_or_create_direct_room(coach_id, client_id)
        thread_id = str(room.get("id") or "")

        profile = supabase_db.get_profile_by_id(profile_id) or {}
        audience = str(recipient.get("audience") or AUDIENCE_ATTENDED)
        fallback = default_join_message(
            coach_name=_coach_display_name(coach_id),
            handle=_coach_handle(coach_id),
        )
        if audience == AUDIENCE_NO_SHOW:
            template = (
                (campaign.get("no_show_message_copy") or "").strip() or fallback
            )
        else:
            template = (campaign.get("message_copy") or "").strip() or fallback
        content = render_message_copy(
            template,
            full_name=profile.get("full_name") or profile.get("username"),
        )

        message = coaching_chat_store.insert_message(
            coach_id=coach_id,
            kind="direct",
            client_id=client_id,
            sender_is_coach=True,
            content=content,
            metadata=_initial_metadata(campaign, recipient_id),
        )
        message_id = str(message.get("id") or "")
    except Exception as exc:  # noqa: BLE001 - isolate per-recipient failure
        logger.exception("webinar followup send failed campaign=%s profile=%s", campaign["id"], profile_id)
        _supa().table("webinar_followup_recipients").update(
            {
                "delivery_status": "failed",
                "error_code": type(exc).__name__,
                "error_details": str(exc)[:500],
                "updated_at": _now_iso(),
            }
        ).eq("id", recipient_id).execute()
        _emit_analytics(
            "webinar_followup_dm_failed",
            campaign_id=campaign["id"],
            client_user_id=profile_id,
        )
        return False

    _supa().table("webinar_followup_recipients").update(
        {
            "delivery_status": "sent",
            "dm_thread_id": thread_id or None,
            "coaching_client_id": client_id,
            "initial_dm_message_id": message_id or None,
            "error_code": None,
            "error_details": None,
            "updated_at": _now_iso(),
        }
    ).eq("id", recipient_id).execute()

    _notify_dm(
        coach_id=coach_id,
        client_id=client_id,
        content=content,
        message_id=message_id,
    )
    coaching_nightly_outreach.record_thankyou(
        profile_id,
        coach_id,
        session_id=str(campaign.get("live_session_id") or ""),
        campaign_id=str(campaign["id"]),
        message_id=message_id,
        content=content,
    )
    _emit_analytics(
        "webinar_followup_dm_sent",
        campaign_id=campaign["id"],
        client_user_id=profile_id,
        dm_thread_id=thread_id,
        dm_message_id=message_id,
    )
    return True


def run_campaign(campaign_id: str, *, only_failed: bool = False) -> Dict[str, Any]:
    """Send DMs for a campaign. Idempotent + retry-safe.

    ``only_failed`` reprocesses just the failed recipients (successful ones are
    never messaged again). Continues past individual failures.
    """
    campaign = get_campaign(campaign_id)
    if not campaign:
        raise WebinarFollowupError("campaign_not_found")

    _update_campaign(campaign_id, {"status": "preparing", "started_at": campaign.get("started_at") or _now_iso()})

    if only_failed:
        recipients = (
            _supa()
            .table("webinar_followup_recipients")
            .select("*")
            .eq("campaign_id", campaign_id)
            .eq("delivery_status", "failed")
            .execute()
            .data
            or []
        )
    else:
        session = get_session(str(campaign["live_session_id"]))
        attended = eligible_attendee_profile_ids(session) if session else []
        no_shows = eligible_no_show_profile_ids(session) if session else []
        # Prefer attended if somehow in both (shouldn't happen via funnel).
        no_shows = [pid for pid in no_shows if pid not in set(attended)]
        recipients = [
            *[_upsert_recipient_row(campaign_id, pid, audience=AUDIENCE_ATTENDED) for pid in attended],
            *[_upsert_recipient_row(campaign_id, pid, audience=AUDIENCE_NO_SHOW) for pid in no_shows],
        ]
        # Only (re)send to rows that haven't been delivered yet.
        recipients = [r for r in recipients if r.get("delivery_status") != "sent"]

    _update_campaign(campaign_id, {"status": "sending"})

    ok = 0
    for i in range(0, len(recipients), SEND_BATCH_SIZE):
        for recipient in recipients[i : i + SEND_BATCH_SIZE]:
            if _send_one(campaign, recipient):
                ok += 1

    counts = _recompute_campaign_counts(campaign_id)
    status = "completed" if counts["failed_count"] == 0 else "partially_failed"
    if counts["sent_count"] == 0 and counts["failed_count"] > 0:
        status = "failed"
    _update_campaign(campaign_id, {"status": status, "completed_at": _now_iso()})
    logger.info(
        "webinar followup campaign=%s done sent=%s failed=%s eligible=%s",
        campaign_id, counts["sent_count"], counts["failed_count"], counts["eligible_count"],
    )
    return {"campaign_id": campaign_id, "status": status, **counts}


def process_session_completion(session_id: str) -> Optional[Dict[str, Any]]:
    """Entry point called when a session ends. Respects the feature flag, creates
    the campaign idempotently, and sends. Returns the run summary or None."""
    if not is_feature_enabled():
        return None
    campaign = create_or_get_campaign(session_id)
    if not campaign:
        return None
    return run_campaign(str(campaign["id"]))


# ── responses (client) ───────────────────────────────────────────────────────

def _interested_metadata(campaign: Dict[str, Any], recipient_id: str) -> Dict[str, Any]:
    return {
        "type": "webinar_followup",
        "campaign_id": str(campaign["id"]),
        "recipient_id": str(recipient_id),
        "live_session_id": str(campaign["live_session_id"]),
        "state": "interested",
        "offer_action": {"id": "view_coaching", "label": _VIEW_COACHING_LABEL},
    }


def _not_interested_metadata(campaign: Dict[str, Any], recipient_id: str) -> Dict[str, Any]:
    return {
        "type": "webinar_followup",
        "campaign_id": str(campaign["id"]),
        "recipient_id": str(recipient_id),
        "live_session_id": str(campaign["live_session_id"]),
        "state": "not_interested",
    }


def submit_response(profile_id: str, recipient_id: str, response: str) -> Dict[str, Any]:
    """Record a structured button response. Idempotent + first structured wins.

    Authorization: the caller's profile must own the recipient record. Free-text
    DM replies use :func:`mark_client_dm_reply` instead (``replied``), and a later
    button tap can still upgrade ``replied`` → interested / not_interested.
    """
    if response not in _VALID_RESPONSES:
        raise WebinarFollowupError("invalid_response")

    recipient = _get_recipient(recipient_id)
    if not recipient:
        raise WebinarFollowupError("recipient_not_found")
    if str(recipient.get("client_user_id")) != str(profile_id):
        raise WebinarFollowupError("forbidden")

    campaign = get_campaign(str(recipient["campaign_id"]))
    if not campaign:
        raise WebinarFollowupError("campaign_not_found")

    existing = recipient.get("response")
    # Structured answer already locked in — keep the first button tap.
    if existing in _STRUCTURED_RESPONSES:
        return {"recipient": recipient, "already_responded": True}

    # Atomically claim: null (awaiting) or replied (free-text) can still upgrade.
    query = (
        _supa()
        .table("webinar_followup_recipients")
        .update({"response": response, "responded_at": _now_iso(), "updated_at": _now_iso()})
        .eq("id", recipient_id)
    )
    if existing == RESPONSE_REPLIED:
        query = query.eq("response", RESPONSE_REPLIED)
    else:
        query = query.is_("response", "null")
    updated = query.execute().data or []
    if not updated:
        # Lost the race — someone set a structured answer first.
        return {"recipient": _get_recipient(recipient_id), "already_responded": True}

    _append_response_messages(campaign, recipient, response)
    _recompute_campaign_counts(str(campaign["id"]))
    _emit_analytics(
        f"webinar_followup_{response}",
        campaign_id=campaign["id"],
        client_user_id=profile_id,
        coaching_offer_id=campaign.get("coaching_offer_id"),
    )
    return {"recipient": _get_recipient(recipient_id), "already_responded": False}


def mark_client_dm_reply(coaching_client_id: str) -> int:
    """Mark awaiting Outreach recipients as ``replied`` after a free-text DM.

    Called when the client sends a Direct message. Does not overwrite structured
    interested / not_interested answers. Returns how many recipient rows updated.
    """
    client_id = str(coaching_client_id or "").strip()
    if not client_id:
        return 0
    try:
        rows = (
            _supa()
            .table("webinar_followup_recipients")
            .select("id, campaign_id")
            .eq("coaching_client_id", client_id)
            .eq("delivery_status", "sent")
            .is_("response", "null")
            .execute()
            .data
            or []
        )
    except Exception:  # noqa: BLE001 — never fail chat send
        logger.exception("webinar_followup mark_client_dm_reply lookup failed")
        return 0

    if not rows:
        return 0

    now = _now_iso()
    campaign_ids: Set[str] = set()
    updated = 0
    for row in rows:
        rid = str(row.get("id") or "")
        if not rid:
            continue
        try:
            claimed = (
                _supa()
                .table("webinar_followup_recipients")
                .update(
                    {
                        "response": RESPONSE_REPLIED,
                        "responded_at": now,
                        "updated_at": now,
                    }
                )
                .eq("id", rid)
                .is_("response", "null")
                .execute()
                .data
                or []
            )
        except Exception:  # noqa: BLE001
            logger.exception("webinar_followup mark_client_dm_reply update failed")
            continue
        if claimed:
            updated += 1
            cid = str(row.get("campaign_id") or "")
            if cid:
                campaign_ids.add(cid)

    for campaign_id in campaign_ids:
        try:
            _recompute_campaign_counts(campaign_id)
        except Exception:  # noqa: BLE001
            logger.exception("webinar_followup recompute after reply failed")
    return updated


def _append_response_messages(
    campaign: Dict[str, Any], recipient: Dict[str, Any], response: str
) -> None:
    """Post the client's response bubble + the automated coach follow-up into the
    same thread. Never creates a new thread."""
    from app.services import coaching_chat_store

    coach_id = str(campaign["coach_id"])
    client_id = recipient.get("coaching_client_id")
    if not client_id:
        return
    recipient_id = str(recipient["id"])
    label = _INTERESTED_LABEL if response == RESPONSE_INTERESTED else _NOT_INTERESTED_LABEL

    # Client's structured response, shown as a client-sent message.
    coaching_chat_store.insert_message(
        coach_id=coach_id,
        kind="direct",
        client_id=str(client_id),
        sender_is_coach=False,
        sender_client_id=str(client_id),
        content=label,
    )

    if response == RESPONSE_INTERESTED:
        followup = coaching_chat_store.insert_message(
            coach_id=coach_id,
            kind="direct",
            client_id=str(client_id),
            sender_is_coach=True,
            content=_INTERESTED_FOLLOWUP,
            metadata=_interested_metadata(campaign, recipient_id),
        )
    else:
        followup = coaching_chat_store.insert_message(
            coach_id=coach_id,
            kind="direct",
            client_id=str(client_id),
            sender_is_coach=True,
            content=_NOT_INTERESTED_ACK,
            metadata=_not_interested_metadata(campaign, recipient_id),
        )
    _supa().table("webinar_followup_recipients").update(
        {"automated_followup_message_id": str(followup.get("id") or "") or None, "updated_at": _now_iso()}
    ).eq("id", recipient_id).execute()


def record_offer_click(profile_id: str, recipient_id: str) -> Dict[str, Any]:
    """Stamp the offer click + return the server-resolved offer for the CTA.

    The client never supplies a URL — the offer/destination is resolved from the
    campaign. Repeated taps update analytics but never corrupt state.
    """
    recipient = _get_recipient(recipient_id)
    if not recipient:
        raise WebinarFollowupError("recipient_not_found")
    if str(recipient.get("client_user_id")) != str(profile_id):
        raise WebinarFollowupError("forbidden")
    campaign = get_campaign(str(recipient["campaign_id"]))
    if not campaign:
        raise WebinarFollowupError("campaign_not_found")

    if not recipient.get("offer_clicked_at"):
        _supa().table("webinar_followup_recipients").update(
            {"offer_clicked_at": _now_iso(), "updated_at": _now_iso()}
        ).eq("id", recipient_id).is_("offer_clicked_at", "null").execute()
        _recompute_campaign_counts(str(campaign["id"]))

    _emit_analytics(
        "webinar_followup_offer_clicked",
        campaign_id=campaign["id"],
        client_user_id=profile_id,
        coaching_offer_id=campaign.get("coaching_offer_id"),
    )
    offer = _resolve_offer(str(campaign["coach_id"]), campaign.get("coaching_offer_id"))
    return {
        "offer": offer,
        "attribution": {
            "campaign_id": str(campaign["id"]),
            "live_session_id": str(campaign["live_session_id"]),
            "coach_id": str(campaign["coach_id"]),
            "client_user_id": str(profile_id),
            "coaching_offer_id": campaign.get("coaching_offer_id"),
        },
    }


def _resolve_offer(coach_id: str, offer_id: Optional[str]) -> Optional[Dict[str, Any]]:
    if not offer_id:
        return None
    row = _first_row(
        _supa()
        .table("coaching_offers")
        .select("id, slug, name, offer_type, amount_cents, currency, coach_id")
        .eq("id", offer_id)
        .limit(1)
        .execute()
    )
    if not row or str(row.get("coach_id")) != str(coach_id):
        return None
    # Deep link into the coach storefront offer; the app/web resolves checkout.
    handle = _coach_handle(coach_id)
    row["deeplink"] = (
        f"fitfo://coaching/{handle}?offer={row.get('slug')}" if handle else None
    )
    return row


def _coach_handle(coach_id: str) -> Optional[str]:
    row = _first_row(
        _supa()
        .table("coaching_coaches")
        .select("handle")
        .eq("id", coach_id)
        .limit(1)
        .execute()
    )
    return (row or {}).get("handle") if row else None


# ── conversion attribution ───────────────────────────────────────────────────

def mark_converted(
    *, campaign_id: str, client_user_id: str, coaching_membership_id: Optional[str]
) -> bool:
    """Mark a recipient converted after a confirmed coaching purchase. Called from
    the coaching Stripe webhook with attribution metadata. Idempotent."""
    recipient = _first_row(
        _supa()
        .table("webinar_followup_recipients")
        .select("id, converted_at")
        .eq("campaign_id", campaign_id)
        .eq("client_user_id", client_user_id)
        .limit(1)
        .execute()
    )
    if not recipient:
        return False
    if recipient.get("converted_at"):
        return True  # already recorded
    _supa().table("webinar_followup_recipients").update(
        {
            "converted_at": _now_iso(),
            "coaching_membership_id": coaching_membership_id,
            "updated_at": _now_iso(),
        }
    ).eq("id", recipient["id"]).execute()
    _recompute_campaign_counts(campaign_id)
    _emit_analytics(
        "webinar_followup_converted",
        campaign_id=campaign_id,
        client_user_id=client_user_id,
        coaching_membership_id=coaching_membership_id,
    )
    return True


def attribute_conversion_for_purchase(
    *,
    coach_id: Optional[str],
    offer_id: Optional[str],
    profile_id: Optional[str],
    membership_id: Optional[str],
) -> bool:
    """Best-effort conversion attribution from the coaching Stripe webhook.

    Derived entirely from persisted server state — a recipient of a campaign for
    this same coach (+ offer) who clicked the "View coaching" CTA and hasn't
    converted. The client never supplies these ids, so a conversion cannot be
    forged. No match → no-op.
    """
    if not coach_id or not profile_id:
        return False
    campaigns = (
        _supa()
        .table("webinar_followup_campaigns")
        .select("id, coaching_offer_id")
        .eq("coach_id", coach_id)
        .execute()
        .data
        or []
    )
    campaign_ids = [
        str(c["id"])
        for c in campaigns
        if not offer_id or str(c.get("coaching_offer_id")) == str(offer_id)
    ]
    if not campaign_ids:
        return False
    recipients = (
        _supa()
        .table("webinar_followup_recipients")
        .select("campaign_id, client_user_id, offer_clicked_at, converted_at")
        .in_("campaign_id", campaign_ids)
        .eq("client_user_id", profile_id)
        .execute()
        .data
        or []
    )
    # Attribute the purchase to a not-yet-converted recipient who clicked the CTA.
    candidates = [
        r for r in recipients if r.get("offer_clicked_at") and not r.get("converted_at")
    ]
    if not candidates:
        return False
    candidates.sort(key=lambda r: r.get("offer_clicked_at") or "", reverse=True)
    winner = candidates[0]
    return mark_converted(
        campaign_id=str(winner["campaign_id"]),
        client_user_id=str(profile_id),
        coaching_membership_id=membership_id,
    )


# ── dashboard (coach) ────────────────────────────────────────────────────────

def _rate(numerator: int, denominator: int) -> float:
    return round(numerator / denominator, 4) if denominator else 0.0


def _campaign_summary(row: Dict[str, Any], session: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    sent = int(row.get("sent_count") or 0)
    interested = int(row.get("interested_count") or 0)
    clicks = int(row.get("offer_click_count") or 0)
    return {
        "id": str(row["id"]),
        "live_session_id": str(row["live_session_id"]),
        "webinar_title": (session or {}).get("title"),
        "webinar_date": (session or {}).get("ended_at") or (session or {}).get("scheduled_start_at"),
        "status": row.get("status"),
        "message_copy": (row.get("message_copy") or "").strip() or None,
        "no_show_message_copy": (row.get("no_show_message_copy") or "").strip() or None,
        "eligible_count": int(row.get("eligible_count") or 0),
        "sent_count": sent,
        "failed_count": int(row.get("failed_count") or 0),
        "attended_count": int(row.get("attended_count") or 0),
        "no_show_count": int(row.get("no_show_count") or 0),
        "awaiting_response_count": max(
            sent
            - interested
            - int(row.get("not_interested_count") or 0)
            - int(row.get("replied_count") or 0),
            0,
        ),
        "interested_count": interested,
        "not_interested_count": int(row.get("not_interested_count") or 0),
        "replied_count": int(row.get("replied_count") or 0),
        "offer_click_count": clicks,
        "conversion_count": int(row.get("conversion_count") or 0),
        "interest_rate": _rate(interested, sent),
        "click_through_rate": _rate(clicks, interested),
        "conversion_rate": _rate(int(row.get("conversion_count") or 0), interested),
    }


def update_campaign_messages(
    coach_id: str,
    campaign_id: str,
    *,
    message_copy: Optional[str] = None,
    no_show_message_copy: Optional[str] = None,
) -> Dict[str, Any]:
    """Let the coach rewrite join CTAs on an Outreach campaign (and its config)."""
    campaign = get_campaign(campaign_id)
    if not campaign or str(campaign.get("coach_id")) != str(coach_id):
        raise WebinarFollowupError("forbidden")

    attended = (
        message_copy
        if message_copy is not None
        else (campaign.get("message_copy") or "")
    )
    no_show = (
        no_show_message_copy
        if no_show_message_copy is not None
        else (campaign.get("no_show_message_copy") or "")
    )
    attended = (attended or "").strip()
    no_show = (no_show or "").strip()
    if not attended and not no_show:
        raise WebinarFollowupError("message_required")
    if len(attended) > MESSAGE_MAX_LEN or len(no_show) > MESSAGE_MAX_LEN:
        raise WebinarFollowupError("message_too_long")

    patch: Dict[str, Any] = {"updated_at": _now_iso()}
    if message_copy is not None:
        patch["message_copy"] = attended or None
    if no_show_message_copy is not None:
        patch["no_show_message_copy"] = no_show or None
    _update_campaign(campaign_id, patch)

    session_id = str(campaign.get("live_session_id") or "")
    config = get_config(session_id) if session_id else None
    if config is not None:
        try:
            upsert_config(
                coach_id,
                session_id,
                enabled=bool(config.get("enabled")),
                coaching_offer_id=config.get("coaching_offer_id"),
                message_copy=attended if message_copy is not None else config.get("message_copy"),
                no_show_message_copy=(
                    no_show
                    if no_show_message_copy is not None
                    else config.get("no_show_message_copy")
                ),
            )
        except WebinarFollowupError:
            logger.exception(
                "sync followup config after campaign copy update failed campaign=%s",
                campaign_id,
            )

    updated = get_campaign(campaign_id) or {**campaign, **patch}
    return _campaign_summary(updated, get_session(session_id) if session_id else None)


def campaign_summaries(coach_id: str) -> List[Dict[str, Any]]:
    rows = (
        _supa()
        .table("webinar_followup_campaigns")
        .select("*")
        .eq("coach_id", coach_id)
        .order("created_at", desc=True)
        .execute()
        .data
        or []
    )
    sessions = {
        str(s["id"]): s
        for s in (
            _supa()
            .table("coaching_live_sessions")
            .select("id, title, scheduled_start_at, ended_at")
            .in_("id", [str(r["live_session_id"]) for r in rows])
            .execute()
            .data
            or []
        )
    } if rows else {}
    return [_campaign_summary(r, sessions.get(str(r["live_session_id"]))) for r in rows]


_RECIPIENT_FILTERS = {
    "all",
    "attended",
    "no_show",
    "awaiting_response",
    "interested",
    "not_interested",
    "replied",
    "clicked_offer",
    "converted",
    "failed_delivery",
}


def campaign_recipients(
    coach_id: str,
    campaign_id: str,
    *,
    filter_key: str = "all",
    limit: int = 50,
    offset: int = 0,
) -> Dict[str, Any]:
    """Paginated + filtered recipient rows for a campaign the coach owns."""
    campaign = get_campaign(campaign_id)
    if not campaign or str(campaign.get("coach_id")) != str(coach_id):
        raise WebinarFollowupError("forbidden")
    if filter_key not in _RECIPIENT_FILTERS:
        filter_key = "all"

    query = _apply_recipient_filter(
        _supa()
        .table("webinar_followup_recipients")
        .select("*")
        .eq("campaign_id", campaign_id),
        filter_key,
    )

    rows = (
        query.order("created_at", desc=True)
        .range(offset, offset + limit - 1)
        .execute()
        .data
        or []
    )
    return {"campaign": _campaign_summary(campaign, get_session(str(campaign["live_session_id"]))),
            "recipients": [_recipient_view(r) for r in rows]}


def _recipient_phone(profile: Dict[str, Any], coaching_client_id: Any) -> Optional[str]:
    """Best phone for coach SMS — profile first, then coaching_clients row."""
    phone = str(profile.get("phone") or "").strip()
    if phone:
        return phone
    cid = str(coaching_client_id or "").strip()
    if not cid:
        return None
    try:
        rows = (
            _supa()
            .table("coaching_clients")
            .select("phone")
            .eq("id", cid)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:  # noqa: BLE001
        return None
    if not rows:
        return None
    client_phone = str(rows[0].get("phone") or "").strip()
    return client_phone or None


def _recipient_view(row: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import supabase_db

    profile = supabase_db.get_profile_by_id(str(row.get("client_user_id"))) or {}
    if row.get("delivery_status") == "sent" and not row.get("response"):
        response_status = "awaiting_response"
    else:
        response_status = row.get("response") or "awaiting_response"
    coaching_client_id = row.get("coaching_client_id")
    return {
        "id": str(row["id"]),
        "client_user_id": str(row.get("client_user_id")),
        "client_name": profile.get("full_name") or profile.get("username") or "Member",
        "client_avatar_url": profile.get("avatar_url"),
        "client_phone": _recipient_phone(profile, coaching_client_id),
        "audience": row.get("audience") or AUDIENCE_ATTENDED,
        "dm_thread_id": row.get("dm_thread_id"),
        "coaching_client_id": str(coaching_client_id) if coaching_client_id else None,
        "delivery_status": row.get("delivery_status"),
        "response_status": response_status,
        "responded_at": row.get("responded_at"),
        "offer_clicked": bool(row.get("offer_clicked_at")),
        "offer_clicked_at": row.get("offer_clicked_at"),
        "converted": bool(row.get("converted_at")),
        "converted_at": row.get("converted_at"),
        "error_code": row.get("error_code"),
        "error_details": row.get("error_details"),
    }


def retry_failed_deliveries(coach_id: str, campaign_id: str) -> Dict[str, Any]:
    campaign = get_campaign(campaign_id)
    if not campaign or str(campaign.get("coach_id")) != str(coach_id):
        raise WebinarFollowupError("forbidden")
    return run_campaign(campaign_id, only_failed=True)


def _apply_recipient_filter(query: Any, filter_key: str) -> Any:
    if filter_key == "attended":
        return query.eq("audience", AUDIENCE_ATTENDED)
    if filter_key == "no_show":
        return query.eq("audience", AUDIENCE_NO_SHOW)
    if filter_key == "awaiting_response":
        return query.eq("delivery_status", "sent").is_("response", "null")
    if filter_key == "interested":
        return query.eq("response", RESPONSE_INTERESTED)
    if filter_key == "not_interested":
        return query.eq("response", RESPONSE_NOT_INTERESTED)
    if filter_key == "replied":
        return query.eq("response", RESPONSE_REPLIED)
    if filter_key == "clicked_offer":
        return query.not_.is_("offer_clicked_at", "null")
    if filter_key == "converted":
        return query.not_.is_("converted_at", "null")
    if filter_key == "failed_delivery":
        return query.eq("delivery_status", "failed")
    return query


def _load_recipient_rows_for_filter(
    campaign_id: str, filter_key: str, *, limit: int = 500
) -> List[Dict[str, Any]]:
    query = (
        _supa()
        .table("webinar_followup_recipients")
        .select("*")
        .eq("campaign_id", campaign_id)
    )
    query = _apply_recipient_filter(query, filter_key)
    return (
        query.order("created_at", desc=True)
        .limit(max(1, min(limit, 500)))
        .execute()
        .data
        or []
    )


def blast_followup_message(
    coach_id: str,
    campaign_id: str,
    *,
    filter_key: str = "all",
    message_template: str,
) -> Dict[str, Any]:
    """Send a coach follow-up DM to every recipient matching ``filter_key``.

    Separate from the one-shot initial campaign DM — does not touch
    ``initial_dm_message_id`` / delivery_status. Supports ``{name}`` and
    optional ``{discount_url}`` / ``{code}`` if those tokens appear (leave
    URLs inline otherwise).
    """
    from app.services import coaching_chat_store, coaching_client_chat, supabase_db

    campaign = get_campaign(campaign_id)
    if not campaign or str(campaign.get("coach_id")) != str(coach_id):
        raise WebinarFollowupError("forbidden")

    template = (message_template or "").strip()
    if not template:
        raise WebinarFollowupError("message_required")
    if len(template) > MESSAGE_MAX_LEN:
        raise WebinarFollowupError("message_too_long")

    key = filter_key if filter_key in _RECIPIENT_FILTERS else "all"
    rows = _load_recipient_rows_for_filter(campaign_id, key)
    sent = 0
    failed = 0
    skipped = 0

    for recipient in rows:
        profile_id = str(recipient.get("client_user_id") or "").strip()
        if not profile_id:
            skipped += 1
            continue
        try:
            client_id = str(recipient.get("coaching_client_id") or "").strip()
            if not client_id:
                client_id = _ensure_lead_client(coach_id, profile_id) or ""
            if not client_id:
                failed += 1
                continue
            coaching_client_chat.get_or_create_direct_room(coach_id, client_id)
            profile = supabase_db.get_profile_by_id(profile_id) or {}
            content = render_message_copy(
                template,
                full_name=profile.get("full_name") or profile.get("username"),
            )
            message = coaching_chat_store.insert_message(
                coach_id=coach_id,
                kind="direct",
                client_id=client_id,
                sender_is_coach=True,
                content=content,
                metadata={
                    "webinar_followup": True,
                    "campaign_id": campaign_id,
                    "recipient_id": str(recipient.get("id") or ""),
                    "kind": "coach_blast",
                },
            )
            message_id = str(message.get("id") or "")
            if not recipient.get("coaching_client_id"):
                _supa().table("webinar_followup_recipients").update(
                    {
                        "coaching_client_id": client_id,
                        "updated_at": _now_iso(),
                    }
                ).eq("id", str(recipient["id"])).execute()
            _notify_dm(
                coach_id=coach_id,
                client_id=client_id,
                content=content,
                message_id=message_id,
            )
            sent += 1
        except Exception:  # noqa: BLE001 — continue past individual failures
            logger.exception(
                "webinar blast failed campaign=%s profile=%s",
                campaign_id,
                profile_id,
            )
            failed += 1

    _emit_analytics(
        "webinar_followup_blast_sent",
        campaign_id=campaign_id,
        filter=key,
        sent=sent,
        failed=failed,
        skipped=skipped,
    )
    return {
        "filter": key,
        "total": len(rows),
        "sent": sent,
        "failed": failed,
        "skipped": skipped,
    }


def add_recipient_by_username(
    coach_id: str,
    campaign_id: str,
    username: str,
    *,
    audience: str = AUDIENCE_ATTENDED,
) -> Dict[str, Any]:
    """Manually add a FitFo user to an Outreach campaign and send the DM.

    Looks up ``@username``, upserts a recipient row, and sends once (idempotent
    if they were already messaged for this campaign).
    """
    campaign = get_campaign(campaign_id)
    if not campaign or str(campaign.get("coach_id")) != str(coach_id):
        raise WebinarFollowupError("forbidden")

    clean = (username or "").strip().lstrip("@").lower()
    if not clean or len(clean) > 40:
        raise WebinarFollowupError("invalid_username")

    from app.services.supabase_db import get_profile_by_username

    profile = get_profile_by_username(clean)
    if not profile or not profile.get("id"):
        raise WebinarFollowupError("user_not_found")

    profile_id = str(profile["id"])
    seg = audience if audience in (AUDIENCE_ATTENDED, AUDIENCE_NO_SHOW) else AUDIENCE_ATTENDED

    recipient = _upsert_recipient_row(campaign_id, profile_id, audience=seg)
    recipient_id = str(recipient.get("id") or "")
    if not recipient_id:
        raise WebinarFollowupError("recipient_not_found")

    # Allow switching segment for not-yet-sent manual adds.
    if (
        recipient.get("delivery_status") != "sent"
        and str(recipient.get("audience") or "") != seg
    ):
        _supa().table("webinar_followup_recipients").update(
            {"audience": seg, "updated_at": _now_iso()}
        ).eq("id", recipient_id).execute()
        recipient = {**recipient, "audience": seg}

    already_sent = recipient.get("delivery_status") == "sent" and bool(
        recipient.get("initial_dm_message_id")
    )

    if not already_sent:
        ok = _send_one(campaign, recipient)
        recipient = _get_recipient(recipient_id) or recipient
        if not ok and recipient.get("delivery_status") == "failed":
            raise WebinarFollowupError("send_failed")
        _recompute_campaign_counts(campaign_id)
        campaign = get_campaign(campaign_id) or campaign

    session = get_session(str(campaign["live_session_id"]))
    return {
        "recipient": _recipient_view(recipient),
        "already_sent": already_sent,
        "campaign": _campaign_summary(campaign, session),
    }


# ── notifications + analytics ────────────────────────────────────────────────

def _notify_dm(
    *, coach_id: str, client_id: str, content: str, message_id: str
) -> None:
    """Reuse the existing DM push (no separate marketing notification is sent)."""
    try:
        from app.services import coaching_chat_notifications

        coaching_chat_notifications.notify_new_chat_message(
            coach_id=coach_id,
            chat_kind="direct",
            author_name=_coach_display_name(coach_id),
            content=content,
            message_id=message_id or None,
            sender_is_coach=True,
            client_id=client_id,
        )
    except Exception:  # noqa: BLE001 - a push failure must not fail the send
        logger.debug("webinar followup: DM push skipped", exc_info=True)


def _emit_analytics(event: str, **properties: Any) -> None:
    """Record an analytics event (no message content, ids only)."""
    props = {k: (str(v) if v is not None else None) for k, v in properties.items()}
    try:
        from app.services import coaching_analytics

        emit = getattr(coaching_analytics, "emit_event", None)
        if callable(emit):
            emit(event, props)
            return
    except Exception:  # noqa: BLE001
        pass
    logger.info("analytics %s %s", event, props)
