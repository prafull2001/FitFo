"""31-day coaching lead-nurture email drip (migration 232).

A coaching storefront collects an email (coaching_presale_leads for a
specific coach, coaching_2on1_presale_leads for the platform-level
"jacob-and-nuno" 2:1 offer) but the visitor never buys a subscription. This
module enrolls that address into a daily nurture sequence and drives it for
up to ``DRIP_TOTAL_DAYS`` days, then stops.

Two tables (232_coaching_lead_drip.sql):

  * ``coaching_lead_drip_state`` — one row per (email, funnel). funnel_key is
    ``coach:<uuid>`` for a coach's storefront or ``jn2on1`` for the platform
    2:1 offer (coach_id is NULL there). ``day_cursor`` is the highest day
    already sent; ``status`` stops the row the moment it should no longer
    receive mail.
  * ``coaching_lead_drip_log`` — one row per email actually attempted.
    ``unique (state_id, day)`` is the idempotency lock, in the same
    claim-before-send spirit as ``discord_announcements._claim_slot``: the
    engine inserts a ``claimed`` row BEFORE rendering or sending, so two
    workers racing the same tick can't both send day N, and a crash mid-send
    leaves a recoverable row rather than a silent gap or a double send. The
    ``error`` column also carries an ``"attempt N: ..."`` prefix so a failed
    day can be retried in place (same log row, re-claimed) without violating
    the one-row-per-day unique index; after ``_MAX_DAY_FAILURES`` attempts on
    one day the whole state is marked ``failed`` and stops.

Rendering is delegated to two sibling modules another agent owns:
``coaching_drip_emails`` (subject/HTML/text for a given day) and
``coaching_drip_offers`` (which discount/trial applies on which day, and the
CTA link + promo code for it). Those imports are lazy (inside the functions
that need them) so importing THIS module never fails even before the sibling
modules exist.

Suppression is re-checked on every send, not just at enrollment, because
people convert or unsubscribe mid-sequence: an address in the shared
``email_opt_outs`` table (231_campaigns.sql) is stopped as 'unsubscribed', and
an address with an active ``coaching_entitlements`` row is stopped as
'converted'.

Send-time anchoring: each day is due at ``enrolled_at + day_cursor days`` —
the same hour-of-day the lead originally signed up at — not "N hours since
the last send". Chaining off the last actual send time would drift: a tick
that fires a few minutes late every day walks the send time later and later
across 31 days until it no longer looks like a daily cadence at all.
Anchoring off the one fixed ``enrolled_at`` timestamp means every day targets
the same wall-clock moment regardless of how punctual any single tick was.
``DRIP_ANCHOR_TOLERANCE_MINUTES`` opens a small grace window before that exact
target so the periodic tick (run every 10-30 minutes) doesn't have to land on
the target minute precisely to catch it. A separate, much smaller floor
(``_DUE_MIN_GAP_HOURS``) guards the opposite failure: if a tick was down for
a long stretch and comes back to find several days anchor-due at once, the
floor still limits sends to one day per lead per tick pass (only one day
advances the day_cursor, and the newly-updated last_sent_at keeps the floor
from letting another day fire within the same visit), and stops two
back-to-back ticks (e.g. an hour apart) from both firing.

Config:
  DRIP_EMAIL_DELAY_SECONDS         seconds slept between sends inside one
                                    tick. Default 0.25.
  DRIP_ANCHOR_TOLERANCE_MINUTES    grace window before a day's exact anchor
                                    time that still counts as due. Default 90.

Public entry points other code depends on: ``enroll_pending_leads``,
``run_drip_tick``, ``unsubscribe_by_token``, ``stop_for_email``,
``drip_status``, ``preview_day``, ``send_test_series``.
"""

from __future__ import annotations

import logging
import os
import re
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Set, Tuple

from app.services import email_send
from app.services.coaching_db import fetch_all_rows, get_coaching_supabase

_LOG = logging.getLogger(__name__)

DRIP_TOTAL_DAYS = 31

_STATE_TABLE = "coaching_lead_drip_state"
_LOG_TABLE = "coaching_lead_drip_log"

# funnel_key for the platform-level "jacob-and-nuno" (JN Coaching) 2:1 offer,
# which has no coaching_coaches row (coach_id stays NULL).
JN_FUNNEL_KEY = "jn2on1"
_JN_HANDLE = "coaching/jacob-and-nuno"

# Backstop floor, independent of the enrolled_at anchor: never let two sends
# for the same lead fire within this many hours of each other, even if a long
# outage left several days anchor-due at once when the tick finally runs
# again. Deliberately much smaller than the ~24h cadence — it exists to catch
# "two ticks an hour apart", not to pace the sequence (the anchor does that).
_DUE_MIN_GAP_HOURS = 6

# Default grace window before a day's exact enrolled_at-anchored target time
# that still counts as due — see the anchoring note in the module docstring.
_DEFAULT_ANCHOR_TOLERANCE_MINUTES = 90

# A (state, day) that has failed this many times gets the whole state marked
# 'failed' instead of retrying forever.
_MAX_DAY_FAILURES = 3

# coaching_entitlements.status values that count as "already has access"
# alongside access_active=true (mirrors the coach_paying segment logic in
# campaigns.py's _coach_client_profile_ids).
_ACTIVE_ENTITLEMENT_STATUSES = ("active", "past_due")

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_ATTEMPT_RE = re.compile(r"^attempt (\d+):")


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------
def _now() -> datetime:
    return datetime.now(timezone.utc)


def _now_iso() -> str:
    return _now().isoformat()


def _clean_email(raw: Any) -> Optional[str]:
    value = str(raw or "").strip().lower()
    return value if value and _EMAIL_RE.match(value) else None


def _first_name(raw: Optional[str]) -> Optional[str]:
    name = (raw or "").strip()
    return name.split(" ")[0] if name else None


def _funnel_key(coach_id: Optional[str]) -> str:
    return f"coach:{coach_id}" if coach_id else JN_FUNNEL_KEY


def _is_unique_violation(exc: Exception) -> bool:
    text = str(exc).lower()
    return "duplicate key" in text or "23505" in text


def _send_delay_seconds() -> float:
    try:
        return max(float((os.environ.get("DRIP_EMAIL_DELAY_SECONDS") or "0.25").strip()), 0.0)
    except ValueError:
        return 0.25


def _parse_ts(value: Any) -> Optional[datetime]:
    if not value:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    text = str(value).strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _anchor_tolerance() -> timedelta:
    try:
        minutes = float(
            (os.environ.get("DRIP_ANCHOR_TOLERANCE_MINUTES") or str(_DEFAULT_ANCHOR_TOLERANCE_MINUTES)).strip()
        )
    except ValueError:
        minutes = float(_DEFAULT_ANCHOR_TOLERANCE_MINUTES)
    return timedelta(minutes=max(minutes, 0))


def _is_due(state: Dict[str, Any]) -> bool:
    """Day 1 (last_sent_at null) is due immediately — that IS the signup
    moment. Every later day is anchored to enrolled_at + day_cursor days (the
    same hour-of-day the lead signed up), open ``_anchor_tolerance()`` early
    so a periodic tick doesn't have to land on the exact minute, and gated by
    a ``_DUE_MIN_GAP_HOURS`` floor off the last actual send so a delayed tick
    that finds multiple days anchor-due at once still only fires one, and two
    ticks close together never both fire.
    """
    last_sent = _parse_ts(state.get("last_sent_at"))
    if last_sent is None:
        return True

    now = _now()
    if (now - last_sent) < timedelta(hours=_DUE_MIN_GAP_HOURS):
        return False

    enrolled_at = _parse_ts(state.get("enrolled_at"))
    if enrolled_at is None:
        # No anchor to work from (shouldn't happen for a real row) — fall
        # back to "the floor already cleared, so it's due".
        return True

    day_cursor = int(state.get("day_cursor") or 0)
    target = enrolled_at + timedelta(days=day_cursor)
    return now >= target - _anchor_tolerance()


def _parse_attempt(error: Optional[str]) -> int:
    if not error:
        return 0
    m = _ATTEMPT_RE.match(error)
    return int(m.group(1)) if m else 0


# ---------------------------------------------------------------------------
# Suppression sets (mirrors campaigns.py's page-the-whole-table approach)
# ---------------------------------------------------------------------------
def _opted_out_emails(supa) -> Set[str]:
    rows = fetch_all_rows(lambda: supa.table("email_opt_outs").select("email"))
    return {e for e in (_clean_email(r.get("email")) for r in rows) if e}


def _active_entitlement_emails(supa) -> Set[str]:
    """Addresses with access_active=true OR a still-billing status."""
    rows = fetch_all_rows(
        lambda: supa.table("coaching_entitlements").select("email, access_active, status")
    )
    out: Set[str] = set()
    for row in rows:
        email = _clean_email(row.get("email"))
        if not email:
            continue
        if bool(row.get("access_active")) or str(row.get("status") or "") in _ACTIVE_ENTITLEMENT_STATUSES:
            out.add(email)
    return out


def _ever_customer_emails(supa) -> Set[str]:
    """Addresses that have ever been a paying or onboarded customer.

    Deliberately wider than :func:`_active_entitlement_emails`, and used only to
    decide who may be *enrolled*. Someone who subscribed and then cancelled is
    not a cold lead: pitching them "25% off your first month" as if we had never
    met is the single worst thing this campaign could do. The same goes for
    anyone already on a coach's roster.

    Three sources, because a purchase can be recorded in any of them:
      * coaching_entitlements — ANY row, any status, including 'cancelled' and
        'reserved' (the active-only check is what stops a live sequence; this
        one stops enrollment ever happening)
      * coaching_clients — the coach-side roster
      * coaching_2on1_presale_leads.launch_paid_at / code_redeemed_at — the JN
        funnel stamps these on the lead row itself when someone converts
    """
    out: Set[str] = set()

    for table, select in (
        ("coaching_entitlements", "email"),
        ("coaching_clients", "email"),
    ):
        try:
            rows = fetch_all_rows(lambda t=table, s=select: supa.table(t).select(s))
        except Exception:
            # A missing/renamed table must fail closed for enrollment rather
            # than silently widening the audience.
            _LOG.exception("coaching_lead_drip: could not read %s for suppression", table)
            raise
        out.update(e for e in (_clean_email(r.get("email")) for r in rows) if e)

    try:
        rows = fetch_all_rows(
            lambda: supa.table("coaching_2on1_presale_leads").select(
                "email, launch_paid_at, code_redeemed_at"
            )
        )
        for row in rows:
            email = _clean_email(row.get("email"))
            if email and (row.get("launch_paid_at") or row.get("code_redeemed_at")):
                out.add(email)
    except Exception:
        _LOG.exception("coaching_lead_drip: could not read 2on1 paid markers")
        raise

    return out


# ---------------------------------------------------------------------------
# Public seams for the marketing engine
# ---------------------------------------------------------------------------
# The generalised engine (services/marketing_*) runs the same "who must never
# be cold-pitched" rules. It calls these rather than reimplementing them: two
# copies of this logic means two chances to email a paying customer a
# first-month discount, and the wide/narrow distinction below is subtle enough
# that a copy would drift within a release.

def ever_customer_emails() -> Set[str]:
    """Addresses that have ever been a customer — the *enrollment* gate."""
    return _ever_customer_emails(get_coaching_supabase())


def active_customer_emails() -> Set[str]:
    """Addresses with live access — the narrower *mid-sequence* stop."""
    return _active_entitlement_emails(get_coaching_supabase())


def funnels_owned_by_the_engine() -> Set[str]:
    """Funnel keys already covered by an ACTIVE marketing-engine campaign.

    This drip and the campaigns engine read the same two lead tables. If both
    are live at once the same person is enrolled twice and receives two
    different 31-day sequences from the same brand, which is the single worst
    failure this system can produce and is invisible until someone complains.

    So the engine wins wherever it is switched on: a funnel it actively owns is
    skipped here. Draft and paused campaigns do not count, because they are not
    sending, and treating them as owners would silently stop the drip while
    nothing replaced it. Best-effort: if the engine's tables cannot be read we
    return an empty set and the drip proceeds, since a missing engine is not a
    reason to stop mailing.
    """
    try:
        from app.services import marketing_campaigns

        return {
            str(c.get("funnel_key")).strip()
            for c in marketing_campaigns.list_campaigns()
            if str(c.get("status") or "") == "active" and str(c.get("funnel_key") or "").strip()
        }
    except Exception:
        _LOG.info("coaching_lead_drip: could not read engine campaigns; not deferring")
        return set()


def _existing_funnel_keys(supa) -> Set[Tuple[str, str]]:
    rows = fetch_all_rows(lambda: supa.table(_STATE_TABLE).select("email, funnel_key"))
    out: Set[Tuple[str, str]] = set()
    for row in rows:
        email = _clean_email(row.get("email"))
        funnel_key = str(row.get("funnel_key") or "")
        if email and funnel_key:
            out.add((email, funnel_key))
    return out


def _record_email_opt_out(email: str, *, reason: str) -> None:
    """Suppress an address platform-wide, reusing campaigns.py's canonical
    email_opt_outs writer so a drip unsubscribe also blocks marketing
    campaigns and future re-enrollment, not just this drip."""
    from app.services import campaigns  # local import: avoids a hard, always-on

    try:
        campaigns.record_email_opt_out(email, source="unsubscribe", reason=reason)
    except Exception:
        _LOG.warning("coaching_lead_drip: could not record email opt-out for %s", email, exc_info=True)


# ---------------------------------------------------------------------------
# Enrollment
# ---------------------------------------------------------------------------
def enroll_pending_leads(*, limit: int = 500) -> Dict[str, Any]:
    """Scan the lead tables and insert new coaching_lead_drip_state rows.

    Skips an address when: the email is blank/invalid, it's opted out, it has
    EVER been a customer (see :func:`_ever_customer_emails` — active, cancelled,
    or on a coach's roster), or a state row already exists for that
    (email, funnel_key). ``limit`` caps how many NEW rows get inserted in one
    call — the lead tables themselves are still scanned in full so a lead near
    the end of a big table isn't perpetually starved.

    Enrollment uses the wide "ever a customer" test rather than the narrow
    "currently has access" one on purpose. Someone who subscribed and cancelled
    is a past customer with an opinion, not a cold lead, and cold-pitching them
    a first-month discount reads as though we have no idea who they are. The
    narrow active-access test still runs before every individual send, to catch
    anyone who converts partway through the sequence.

    Any funnel already owned by an active campaigns-engine campaign is skipped
    outright — see :func:`funnels_owned_by_the_engine`.
    """
    supa = get_coaching_supabase()
    opted_out = _opted_out_emails(supa)
    purchased = _ever_customer_emails(supa)
    existing = _existing_funnel_keys(supa)
    engine_funnels = funnels_owned_by_the_engine()

    summary: Dict[str, Any] = {
        "candidates": 0,
        "enrolled": 0,
        "skipped_engine_owns_funnel": 0,
        "skipped_existing": 0,
        "skipped_suppressed": 0,
        "skipped_purchased": 0,
        "skipped_invalid": 0,
        "errors": 0,
    }
    now_iso = _now_iso()

    def _consider(email_raw: Any, coach_id: Optional[str], name: Any, source: Any, source_table: str) -> None:
        summary["candidates"] += 1
        email = _clean_email(email_raw)
        if not email:
            summary["skipped_invalid"] += 1
            return
        funnel_key = _funnel_key(coach_id)
        if funnel_key in engine_funnels:
            summary["skipped_engine_owns_funnel"] += 1
            return
        key = (email, funnel_key)
        if key in existing:
            summary["skipped_existing"] += 1
            return
        if email in opted_out:
            summary["skipped_suppressed"] += 1
            return
        if email in purchased:
            summary["skipped_purchased"] += 1
            return
        try:
            supa.table(_STATE_TABLE).insert(
                {
                    "email": email,
                    "coach_id": coach_id,
                    "funnel_key": funnel_key,
                    "name": name,
                    "source": source,
                    "source_table": source_table,
                    "status": "active",
                    "day_cursor": 0,
                    "enrolled_at": now_iso,
                }
            ).execute()
            existing.add(key)
            summary["enrolled"] += 1
        except Exception as exc:
            if _is_unique_violation(exc):
                existing.add(key)
                summary["skipped_existing"] += 1
            else:
                _LOG.warning(
                    "coaching_lead_drip: enroll insert failed email=%s funnel=%s: %s",
                    email,
                    funnel_key,
                    exc,
                )
                summary["errors"] += 1

    for row in fetch_all_rows(
        lambda: supa.table("coaching_presale_leads").select("email, coach_id, name, source")
    ):
        if summary["enrolled"] >= limit:
            break
        _consider(row.get("email"), row.get("coach_id"), row.get("name"), row.get("source"), "coaching_presale_leads")

    for row in fetch_all_rows(
        lambda: supa.table("coaching_2on1_presale_leads").select("email, name, source")
    ):
        if summary["enrolled"] >= limit:
            break
        _consider(row.get("email"), None, row.get("name"), row.get("source"), "coaching_2on1_presale_leads")

    return summary


# ---------------------------------------------------------------------------
# Coach / offer context for rendering
# ---------------------------------------------------------------------------
def _load_coach(supa, coach_id: str) -> Dict[str, Any]:
    rows = (
        supa.table("coaching_coaches")
        .select("id, name, brand_name, handle, photo_url, pitch, proof_line, founder_price_cents")
        .eq("id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else {}


#: There is no coaching_coaches row for the JN 2:1 funnel, so it has no
#: founder_price_cents to read; a real coach row can also have that column
#: null. DripContext.price_cents is a required int (coaching_drip_shell does
#: `ctx.price_cents * (100 - discount) / 100`), so it can't be left None —
#: this mirrors the default coaching_drip_emails' own sample_context() uses
#: for the JN funnel.
_DEFAULT_PRICE_CENTS = 12499


def _jn_context() -> Dict[str, Any]:
    return {
        "coach_id": None,
        "brand_name": "JN Coaching",
        "coach_name": "Jacob & Nuno",
        # Not a real "first name" for a duo, but DripContext wants one for
        # copy like "it's {coach_first_name}" — Jacob stands in as the voice.
        "coach_first_name": "Jacob",
        "handle": _JN_HANDLE,
        "coach_photo_url": None,
        "pitch": None,
        "proof_line": None,
        "price_cents": _DEFAULT_PRICE_CENTS,
        "is_jn_duo": True,
    }


def _coach_context_for_coach_id(supa, coach_id: Optional[str]) -> Dict[str, Any]:
    if not coach_id:
        return _jn_context()
    coach = _load_coach(supa, coach_id)
    coach_name = coach.get("name") or coach.get("brand_name") or "Coach"
    return {
        "coach_id": coach_id,
        "brand_name": coach.get("brand_name") or coach_name,
        "coach_name": coach_name,
        "coach_first_name": _first_name(coach_name) or coach_name,
        "handle": coach.get("handle") or "",
        "coach_photo_url": coach.get("photo_url"),
        "pitch": coach.get("pitch"),
        "proof_line": coach.get("proof_line"),
        # founder_price_cents defaults to 6700 in the schema but is nullable;
        # fall back rather than hand DripContext.price_cents (a required int)
        # a None.
        "price_cents": coach.get("founder_price_cents") or _DEFAULT_PRICE_CENTS,
        "is_jn_duo": False,
    }


def _coach_context_for_handle(supa, coach_handle: Optional[str]) -> Dict[str, Any]:
    handle = (coach_handle or "").strip().lstrip("/")
    if not handle or handle in (_JN_HANDLE, "jacob-and-nuno"):
        return _jn_context()
    rows = (
        supa.table("coaching_coaches")
        .select("id, name, brand_name, handle, photo_url, pitch, proof_line, founder_price_cents")
        .eq("handle", handle)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise ValueError(f"No coach with handle {coach_handle!r}")
    coach = rows[0]
    coach_name = coach.get("name") or coach.get("brand_name") or "Coach"
    return {
        "coach_id": coach.get("id"),
        "brand_name": coach.get("brand_name") or coach_name,
        "coach_name": coach_name,
        "coach_first_name": _first_name(coach_name) or coach_name,
        "handle": coach.get("handle") or handle,
        "coach_photo_url": coach.get("photo_url"),
        "pitch": coach.get("pitch"),
        "proof_line": coach.get("proof_line"),
        "price_cents": coach.get("founder_price_cents") or _DEFAULT_PRICE_CENTS,
        "is_jn_duo": False,
    }


def _unsubscribe_url(token: Any) -> str:
    from app.services import stripe_billing

    return f"{stripe_billing.public_web_url().rstrip('/')}/unsubscribe?t={token}"


def _build_context(
    coach_ctx: Dict[str, Any],
    *,
    day: int,
    first_name: Optional[str],
    offer: Any,
    promo_code: Optional[str],
    cta_url: str,
    unsubscribe_url: str,
):
    from app.services.coaching_drip_emails import DripContext

    return DripContext(
        day=day,
        first_name=first_name,
        coach_name=coach_ctx["coach_name"],
        coach_first_name=coach_ctx["coach_first_name"],
        brand_name=coach_ctx["brand_name"],
        handle=coach_ctx["handle"],
        coach_photo_url=coach_ctx["coach_photo_url"],
        pitch=coach_ctx["pitch"],
        proof_line=coach_ctx["proof_line"],
        price_cents=coach_ctx["price_cents"],
        currency="usd",
        offer=offer,
        promo_code=promo_code,
        cta_url=cta_url,
        unsubscribe_url=unsubscribe_url,
        is_jn_duo=coach_ctx["is_jn_duo"],
    )


def _render_for_state(supa, state: Dict[str, Any], day: int) -> Tuple[Any, str]:
    """Render day N's email for an enrolled lead. Returns (RenderedEmail, unsub_url)."""
    from app.services.coaching_drip_emails import build_drip_email
    from app.services.coaching_drip_offers import drip_offer_for, resolve_offer_cta

    coach_ctx = _coach_context_for_coach_id(supa, state.get("coach_id"))
    offer = drip_offer_for(day, is_jn_duo=coach_ctx["is_jn_duo"])
    cta_url, promo_code = resolve_offer_cta(
        offer, coach_id=coach_ctx["coach_id"], handle=coach_ctx["handle"], ensure_code=True
    )
    unsub_url = _unsubscribe_url(state.get("unsubscribe_token"))
    ctx = _build_context(
        coach_ctx,
        day=day,
        first_name=_first_name(state.get("name")),
        offer=offer,
        promo_code=promo_code,
        cta_url=cta_url,
        unsubscribe_url=unsub_url,
    )
    return build_drip_email(ctx), unsub_url


# ---------------------------------------------------------------------------
# Claim-then-send for one (state, day)
# ---------------------------------------------------------------------------
def _claim_day(supa, state_id: str, day: int, email: str, funnel_key: str) -> Optional[Dict[str, Any]]:
    """Reserve the (state, day) slot before rendering/sending.

    Returns {"log_id", "attempt"} on success, or None when the slot is
    already spoken for (claimed by a concurrent worker, or already
    sent/skipped — nothing to retry there).

    A fresh day inserts a new 'claimed' row; the unique (state_id, day) index
    makes a second insert fail, which is how a racing worker is detected. A
    day that failed on a PRIOR tick already has a row (status='failed') —
    that row is re-claimed in place (not re-inserted, which would violate the
    unique index) so the retry keeps the same log entry and its attempt count
    (carried in the `error` prefix, see _parse_attempt).
    """
    try:
        result = (
            supa.table(_LOG_TABLE)
            .insert(
                {
                    "state_id": state_id,
                    "day": day,
                    "email": email,
                    "funnel_key": funnel_key,
                    "status": "claimed",
                }
            )
            .execute()
        )
        rows = result.data or []
        return {"log_id": rows[0]["id"] if rows else None, "attempt": 1}
    except Exception as exc:
        if not _is_unique_violation(exc):
            _LOG.warning(
                "coaching_lead_drip: claim insert failed state=%s day=%s: %s", state_id, day, exc
            )
            return None

    existing = (
        supa.table(_LOG_TABLE)
        .select("id, status, error")
        .eq("state_id", state_id)
        .eq("day", day)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not existing or existing[0].get("status") != "failed":
        return None  # claimed/sent/skipped elsewhere — nothing to retry

    log_id = existing[0]["id"]
    attempt = _parse_attempt(existing[0].get("error")) + 1
    supa.table(_LOG_TABLE).update({"status": "claimed", "claimed_at": _now_iso()}).eq("id", log_id).execute()
    return {"log_id": log_id, "attempt": attempt}


def _mark_state(supa, state_id: str, *, status: str, stop_reason: str) -> None:
    now_iso = _now_iso()
    supa.table(_STATE_TABLE).update(
        {"status": status, "stopped_at": now_iso, "stop_reason": stop_reason, "updated_at": now_iso}
    ).eq("id", state_id).execute()


def _advance_state(supa, state_id: str, day: int) -> None:
    now_iso = _now_iso()
    supa.table(_STATE_TABLE).update(
        {"day_cursor": day, "last_sent_at": now_iso, "updated_at": now_iso}
    ).eq("id", state_id).execute()


def _record_failure(
    supa, state: Dict[str, Any], log_id: Optional[Any], day: int, attempt: int, *, error: str, subject: Optional[str] = None
) -> str:
    """Log a send/render failure. day_cursor is left untouched so this day
    retries on the next tick; after _MAX_DAY_FAILURES the state stops."""
    error_text = f"attempt {attempt}: {error}"[:500]
    if log_id is not None:
        payload: Dict[str, Any] = {"status": "failed", "error": error_text}
        if subject:
            payload["subject"] = subject
        supa.table(_LOG_TABLE).update(payload).eq("id", log_id).execute()
    if attempt >= _MAX_DAY_FAILURES:
        _mark_state(supa, state["id"], status="failed", stop_reason=f"day {day} failed {attempt} times")
        return "state_failed"
    return "failed"


def _send_one_day(supa, state: Dict[str, Any], day: int) -> str:
    """Claim, render, and send one day for one enrolled lead.

    Returns "sent" | "failed" | "state_failed" | "skipped" (slot already
    claimed elsewhere).
    """
    state_id = state["id"]
    email = state["email"]
    funnel_key = state["funnel_key"]

    claim = _claim_day(supa, state_id, day, email, funnel_key)
    if claim is None:
        return "skipped"
    log_id = claim["log_id"]
    attempt = claim["attempt"]

    try:
        rendered, unsub_url = _render_for_state(supa, state, day)
    except Exception as exc:
        _LOG.exception("coaching_lead_drip: render failed state=%s day=%s", state_id, day)
        return _record_failure(supa, state, log_id, day, attempt, error=f"render: {exc}")

    try:
        sent = email_send.send_email(
            to=email,
            subject=rendered.subject,
            html=rendered.html,
            text=getattr(rendered, "text", None),
            headers={
                "List-Unsubscribe": f"<{unsub_url}>",
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
        )
    except Exception as exc:
        _LOG.warning("coaching_lead_drip: send failed state=%s day=%s: %s", state_id, day, exc)
        return _record_failure(supa, state, log_id, day, attempt, error=str(exc), subject=rendered.subject)

    if log_id is not None:
        supa.table(_LOG_TABLE).update(
            {
                "status": "sent",
                "subject": rendered.subject,
                "provider_message_id": str(sent.get("id") or "") or None,
                "sent_at": _now_iso(),
            }
        ).eq("id", log_id).execute()
    _advance_state(supa, state_id, day)
    return "sent"


# ---------------------------------------------------------------------------
# The tick
# ---------------------------------------------------------------------------
# How many active rows to pull per tick relative to `limit`, so that rows not
# yet due (most of them, on any given tick) don't starve out the ones that
# are — the query can't filter "due" server-side (that math lives in Python),
# so it overfetches active rows ordered oldest-send-first instead.
_TICK_OVERFETCH = 4
_TICK_FETCH_FLOOR = 100


def _fetch_active_states(supa, *, cap: int) -> List[Dict[str, Any]]:
    return (
        supa.table(_STATE_TABLE)
        .select("*")
        .eq("status", "active")
        .order("last_sent_at", desc=False, nullsfirst=True)
        .limit(cap)
        .execute()
        .data
        or []
    )


def run_drip_tick(*, limit: int = 200, dry_run: bool = False) -> Dict[str, Any]:
    """Send every due day across every active lead, up to `limit` actions.

    Re-checks suppression (opt-out, active entitlement) against a fresh read
    of the shared tables at the START of this tick — that's what "before
    EVERY send" means in practice, since a stale in-memory set from an
    earlier tick could no longer reflect someone who just unsubscribed or
    just bought. `dry_run` resolves what WOULD happen without writing
    anything or sending any mail.
    """
    supa = get_coaching_supabase()
    opted_out = _opted_out_emails(supa)
    purchased = _active_entitlement_emails(supa)

    cap = max(limit * _TICK_OVERFETCH, _TICK_FETCH_FLOOR)
    candidates = _fetch_active_states(supa, cap=cap)

    summary: Dict[str, Any] = {
        "considered": 0,
        "sent": 0,
        "failed": 0,
        "would_send": 0,
        "skipped_not_due": 0,
        "skipped_claimed_elsewhere": 0,
        "unsubscribed": 0,
        "converted": 0,
        "completed": 0,
        "state_failed": 0,
        "errors": 0,
        "dry_run": dry_run,
    }
    delay = _send_delay_seconds()
    processed = 0

    for state in candidates:
        if processed >= limit:
            break
        try:
            day_cursor = int(state.get("day_cursor") or 0)

            if day_cursor >= DRIP_TOTAL_DAYS:
                if not dry_run:
                    _mark_state(supa, state["id"], status="complete", stop_reason="sequence_complete")
                summary["completed"] += 1
                processed += 1
                continue

            if not _is_due(state):
                summary["skipped_not_due"] += 1
                continue

            summary["considered"] += 1
            email = state["email"]

            if email in opted_out:
                if not dry_run:
                    _mark_state(supa, state["id"], status="unsubscribed", stop_reason="opted_out")
                summary["unsubscribed"] += 1
                processed += 1
                continue

            if email in purchased:
                if not dry_run:
                    _mark_state(supa, state["id"], status="converted", stop_reason="purchased")
                summary["converted"] += 1
                processed += 1
                continue

            day = day_cursor + 1

            if dry_run:
                summary["would_send"] += 1
                processed += 1
                continue

            outcome = _send_one_day(supa, state, day)
            if outcome == "sent":
                summary["sent"] += 1
            elif outcome == "state_failed":
                summary["failed"] += 1
                summary["state_failed"] += 1
            elif outcome == "failed":
                summary["failed"] += 1
            else:  # "skipped" — claimed elsewhere
                summary["skipped_claimed_elsewhere"] += 1
            processed += 1
            time.sleep(delay)
        except Exception:
            _LOG.exception("coaching_lead_drip: tick processing failed for state=%s", state.get("id"))
            summary["errors"] += 1
            processed += 1

    return summary


# ---------------------------------------------------------------------------
# Unsubscribe / manual stop / status
# ---------------------------------------------------------------------------
def unsubscribe_by_token(token: str) -> Optional[Dict[str, Any]]:
    """Mark the funnel behind this token unsubscribed. Returns None for an
    unknown token, else {"email":..., "already": bool}.

    Also stops every OTHER funnel for the same address and adds it to the
    shared email_opt_outs table (231_campaigns.sql) — an unsubscribe click is
    an address-wide signal, not a single-funnel one, and re-uses the
    suppression list every other email surface already reads.
    """
    token = (token or "").strip()
    if not token:
        return None

    supa = get_coaching_supabase()
    rows = (
        supa.table(_STATE_TABLE)
        .select("id, email, status")
        .eq("unsubscribe_token", token)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        return None

    state = rows[0]
    email = state["email"]
    already = state.get("status") == "unsubscribed"
    if not already:
        _mark_state(supa, state["id"], status="unsubscribed", stop_reason="unsubscribe_link")

    stop_for_email(email, reason="unsubscribe_link")
    _record_email_opt_out(email, reason="Coaching lead drip unsubscribe link")
    return {"email": email, "already": already}


def stop_for_email(email: str, *, reason: str) -> int:
    """Stop every active funnel for an address. Returns how many were stopped."""
    address = _clean_email(email)
    if not address:
        return 0
    supa = get_coaching_supabase()
    rows = (
        supa.table(_STATE_TABLE)
        .select("id")
        .ilike("email", address)
        .eq("status", "active")
        .execute()
        .data
        or []
    )
    ids = [r["id"] for r in rows if r.get("id")]
    if not ids:
        return 0
    now_iso = _now_iso()
    supa.table(_STATE_TABLE).update(
        {"status": "unsubscribed", "stopped_at": now_iso, "stop_reason": reason[:200], "updated_at": now_iso}
    ).in_("id", ids).execute()
    return len(ids)


def drip_status(*, email: Optional[str] = None) -> Dict[str, Any]:
    """Counts by status, or (with `email`) the funnels enrolled for one address."""
    supa = get_coaching_supabase()
    if email:
        address = _clean_email(email)
        if not address:
            return {"email": email, "found": False, "funnels": []}
        rows = (
            supa.table(_STATE_TABLE)
            .select(
                "id, funnel_key, coach_id, status, day_cursor, enrolled_at, last_sent_at, "
                "stopped_at, stop_reason, unsubscribe_token"
            )
            .ilike("email", address)
            .execute()
            .data
            or []
        )
        return {"email": address, "found": bool(rows), "funnels": rows}

    counts: Dict[str, int] = {}
    try:
        for row in fetch_all_rows(lambda: supa.table(_STATE_TABLE).select("status")):
            status = str(row.get("status") or "unknown")
            counts[status] = counts.get(status, 0) + 1
    except Exception as exc:
        # Almost always "migration 232 has not been applied yet". Report that as
        # a state rather than a 500: the admin Systems tab exists precisely to
        # answer "is this running?", and an error toast answers it far worse
        # than an explicit "not deployed" does.
        _LOG.info("coaching_lead_drip: state table unreadable (%s)", exc)
        return {
            "total": 0,
            "by_status": {},
            "deployed": False,
            "detail": (
                "coaching_lead_drip_state is missing. Apply migration "
                "232_coaching_lead_drip.sql, then reload."
            ),
        }
    return {"total": sum(counts.values()), "by_status": counts, "deployed": True, "detail": None}


# ---------------------------------------------------------------------------
# Preview / internal test send
# ---------------------------------------------------------------------------
def preview_day(day: int, *, coach_handle: Optional[str] = None, name: Optional[str] = None) -> Dict[str, Any]:
    """Render one day's email for a synthetic recipient. No sending, no DB writes."""
    if day < 1 or day > DRIP_TOTAL_DAYS:
        raise ValueError(f"day must be between 1 and {DRIP_TOTAL_DAYS}")

    from app.services.coaching_drip_emails import build_drip_email
    from app.services.coaching_drip_offers import drip_offer_for, resolve_offer_cta

    supa = get_coaching_supabase()
    coach_ctx = _coach_context_for_handle(supa, coach_handle)
    offer = drip_offer_for(day, is_jn_duo=coach_ctx["is_jn_duo"])
    # ensure_code=False: a preview must not mint a real promo code.
    cta_url, promo_code = resolve_offer_cta(
        offer, coach_id=coach_ctx["coach_id"], handle=coach_ctx["handle"], ensure_code=False
    )
    unsub_url = _unsubscribe_url(uuid.uuid4())
    ctx = _build_context(
        coach_ctx,
        day=day,
        first_name=_first_name(name) or "there",
        offer=offer,
        promo_code=promo_code,
        cta_url=cta_url,
        unsubscribe_url=unsub_url,
    )
    rendered = build_drip_email(ctx)
    return {
        "subject": rendered.subject,
        "html": rendered.html,
        "text": rendered.text,
        "offer": {
            "day": offer.day,
            "discount_pct": offer.discount_pct,
            "trial_days": offer.trial_days,
            "code_suffix": offer.code_suffix,
            "badge": offer.badge,
        },
    }


def send_test_series(
    *,
    to: str,
    coach_handle: Optional[str] = None,
    days: Optional[List[int]] = None,
    name: Optional[str] = None,
    delay_seconds: float = 1.0,
) -> Dict[str, Any]:
    """Actually send the given days (default: all 31) to one address, for
    internal approval before a funnel goes live."""
    address = _clean_email(to)
    if not address:
        raise ValueError("Enter a valid email address")

    from app.services.coaching_drip_emails import build_drip_email
    from app.services.coaching_drip_offers import drip_offer_for, resolve_offer_cta

    supa = get_coaching_supabase()
    coach_ctx = _coach_context_for_handle(supa, coach_handle)
    day_list = list(days) if days else list(range(1, DRIP_TOTAL_DAYS + 1))

    results: List[Dict[str, Any]] = []
    for day in day_list:
        if day < 1 or day > DRIP_TOTAL_DAYS:
            results.append({"day": day, "status": "failed", "error": f"day must be between 1 and {DRIP_TOTAL_DAYS}"})
            continue
        try:
            offer = drip_offer_for(day, is_jn_duo=coach_ctx["is_jn_duo"])
            cta_url, promo_code = resolve_offer_cta(
                offer, coach_id=coach_ctx["coach_id"], handle=coach_ctx["handle"], ensure_code=True
            )
            unsub_url = _unsubscribe_url(uuid.uuid4())
            ctx = _build_context(
                coach_ctx,
                day=day,
                first_name=_first_name(name) or "there",
                offer=offer,
                promo_code=promo_code,
                cta_url=cta_url,
                unsubscribe_url=unsub_url,
            )
            rendered = build_drip_email(ctx)
            sent = email_send.send_email(
                to=address,
                subject=rendered.subject,
                html=rendered.html,
                text=getattr(rendered, "text", None),
                headers={
                    "List-Unsubscribe": f"<{unsub_url}>",
                    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
                },
            )
            results.append({"day": day, "status": "sent", "provider_message_id": sent.get("id")})
        except Exception as exc:
            _LOG.warning("coaching_lead_drip: test send failed to=%s day=%s: %s", address, day, exc)
            results.append({"day": day, "status": "failed", "error": str(exc)[:300]})
        time.sleep(max(delay_seconds, 0))

    return {
        "to": address,
        "days": day_list,
        "sent": sum(1 for r in results if r["status"] == "sent"),
        "failed": sum(1 for r in results if r["status"] == "failed"),
        "results": results,
    }
