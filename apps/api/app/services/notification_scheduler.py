"""Periodic scheduler that fires trial-lifecycle push notifications.

Runs in-process via APScheduler (started in app/main.py lifespan). Two ticks:

* every 15 minutes — pre-charge reminder 48h before trial ends
* every 5 minutes  — conversion confirmation right after first paid renewal

Both ticks are idempotent thanks to the unique key on notification_log
(user_id, kind, subscription_state_id), so multiple workers / restarts won't
double-send.

Copy is dynamic — plan price comes from subscription_state.next_charge_amount_*
which is populated by the RC webhook. Personalized stats come from
services.user_activity. Nothing here is hardcoded.
"""

from __future__ import annotations

import logging
import os
from datetime import datetime, timezone
from typing import Any, Dict, Mapping, Optional

from app.services import coaching_plan_delivery, expo_push, subscription_state, user_activity
from app.services.coaching_launch_calendar import fire_launch_calendar_reminders
from app.services.engagement_scheduler import fire_engagement_notifications
from app.services.push_send_window import is_local_daytime
from app.services.coaching_stream_funnel import fire_coaching_stream_followups
from app.services.coaching_next_task_nudge import fire_next_task_reminders
from app.services.sms_missed_day_nudge import fire_sms_engagement_notifications
from app.services.streak_risk import fire_streak_risk_pushes
from app.services.supabase_db import get_profile_timezone, list_expo_push_tokens_for_user_delivery

_LOG = logging.getLogger(__name__)


# Deep link the pre-charge reminder taps into. App.tsx maps this to the RC
# customer center (or the Apple subscription URL fallback in dev/Expo Go).
DEEP_LINK_MANAGE_SUBSCRIPTION = "fitfo://manage-subscription"


def _format_money(amount_micros: Optional[int], currency: Optional[str]) -> Optional[str]:
    if amount_micros is None:
        return None
    amount = float(amount_micros) / 1_000_000.0
    code = (currency or "").upper().strip() or "USD"
    # Cheap currency formatter — avoids pulling babel for one symbol.
    if code == "USD":
        return f"${amount:,.2f}"
    if code == "EUR":
        return f"\u20ac{amount:,.2f}"
    if code == "GBP":
        return f"\u00a3{amount:,.2f}"
    return f"{amount:,.2f} {code}"


def _format_charge_date(trial_end_iso: Optional[str]) -> Optional[str]:
    if not trial_end_iso:
        return None
    try:
        dt = datetime.fromisoformat(trial_end_iso.replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    # Cross-platform-safe day-of-month ("Aug 5", not "Aug 05").
    month = dt.strftime("%b")
    return f"{month} {dt.day}"


def _build_pre_charge_copy(state_row: Mapping[str, Any]) -> tuple[str, str]:
    user_id = str(state_row.get("user_id"))
    trial_start_iso = state_row.get("trial_start_at")
    trial_start_dt: Optional[datetime] = None
    if isinstance(trial_start_iso, str):
        try:
            trial_start_dt = datetime.fromisoformat(trial_start_iso.replace("Z", "+00:00"))
        except ValueError:
            trial_start_dt = None

    saved_count = user_activity.count_saved_workouts_since(user_id, trial_start_dt)
    completed_count = user_activity.count_completed_workouts_since(user_id, trial_start_dt)

    price_str = _format_money(
        state_row.get("next_charge_amount_micros"),
        state_row.get("next_charge_currency"),
    )
    charge_date = _format_charge_date(state_row.get("trial_end_at"))

    title = "Your free trial ends in 2 days"
    pieces: list[str] = []
    if price_str and charge_date:
        pieces.append(f"We'll charge {price_str} on {charge_date} unless you cancel.")
    elif price_str:
        pieces.append(f"We'll charge {price_str} unless you cancel.")
    else:
        pieces.append("Apple will renew your subscription unless you cancel.")

    if saved_count > 0 or completed_count > 0:
        # Only include the personalized line when the user has actually used
        # the app — empty stats sound condescending in copy.
        bits: list[str] = []
        if saved_count > 0:
            noun = "workout" if saved_count == 1 else "workouts"
            bits.append(f"{saved_count} {noun} imported")
        if completed_count > 0:
            noun = "session" if completed_count == 1 else "sessions"
            bits.append(f"{completed_count} {noun} logged")
        if bits:
            pieces.append("So far: " + ", ".join(bits) + ".")

    return title, " ".join(pieces)


def _build_converted_copy() -> tuple[str, str]:
    return "You're in.", "Welcome to Fitfo Premium."


def fire_trial_pre_charge_reminders() -> int:
    """Send the 48h pre-charge push to every eligible trial. Returns count sent."""
    sent = 0
    try:
        candidates = subscription_state.list_trials_in_pre_charge_window()
    except Exception as exc:
        _LOG.warning("notification_scheduler: pre_charge query failed: %s", exc)
        return 0

    for row in candidates:
        user_id = str(row.get("user_id") or "").strip()
        state_id = row.get("id")
        if not user_id or not state_id:
            continue
        if subscription_state.has_notification_log(
            user_id=user_id,
            kind=expo_push.TRIAL_PRE_CHARGE_KIND,
            subscription_state_id=state_id,
        ):
            continue

        profile_tz = get_profile_timezone(user_id)
        if not is_local_daytime(
            moment=datetime.now(timezone.utc),
            timezone_name=profile_tz,
        ):
            continue

        tokens = list_expo_push_tokens_for_user_delivery(user_id)
        if not tokens:
            _LOG.info("pre_charge skip user=%s — no push tokens", user_id)
            # Still log so we don't reconsider this trial repeatedly with no tokens.
            subscription_state.insert_notification_log(
                user_id=user_id,
                kind=expo_push.TRIAL_PRE_CHARGE_KIND,
                subscription_state_id=state_id,
                sent_payload={"skipped": "no_push_tokens"},
                expo_response=None,
            )
            continue

        title, body = _build_pre_charge_copy(row)
        data: Dict[str, Any] = {
            "kind": expo_push.TRIAL_PRE_CHARGE_KIND,
            "deepLink": DEEP_LINK_MANAGE_SUBSCRIPTION,
            "subscriptionStateId": state_id,
        }
        expo_response = expo_push.send_push(
            expo_push_tokens=tokens,
            title=title,
            body=body,
            data=data,
            log_label=f"trial-48h:user_id={user_id}",
        )
        subscription_state.insert_notification_log(
            user_id=user_id,
            kind=expo_push.TRIAL_PRE_CHARGE_KIND,
            subscription_state_id=state_id,
            sent_payload={"title": title, "body": body, "data": data},
            expo_response=expo_response,
        )
        sent += 1

    if sent:
        _LOG.info("pre_charge tick: sent=%s candidates=%s", sent, len(candidates))
    return sent


def fire_trial_converted_confirmations() -> int:
    """Send the welcome push for trials that just renewed into a paid period."""
    sent = 0
    try:
        candidates = subscription_state.list_just_converted_trials()
    except Exception as exc:
        _LOG.warning("notification_scheduler: converted query failed: %s", exc)
        return 0

    for row in candidates:
        user_id = str(row.get("user_id") or "").strip()
        state_id = row.get("id")
        if not user_id or not state_id:
            continue
        if subscription_state.has_notification_log(
            user_id=user_id,
            kind=expo_push.TRIAL_CONVERTED_KIND,
            subscription_state_id=state_id,
        ):
            continue

        tokens = list_expo_push_tokens_for_user_delivery(user_id)
        if not tokens:
            subscription_state.insert_notification_log(
                user_id=user_id,
                kind=expo_push.TRIAL_CONVERTED_KIND,
                subscription_state_id=state_id,
                sent_payload={"skipped": "no_push_tokens"},
                expo_response=None,
            )
            continue

        title, body = _build_converted_copy()
        data: Dict[str, Any] = {
            "kind": expo_push.TRIAL_CONVERTED_KIND,
            "subscriptionStateId": state_id,
        }
        expo_response = expo_push.send_push(
            expo_push_tokens=tokens,
            title=title,
            body=body,
            data=data,
            log_label=f"trial-converted:user_id={user_id}",
        )
        subscription_state.insert_notification_log(
            user_id=user_id,
            kind=expo_push.TRIAL_CONVERTED_KIND,
            subscription_state_id=state_id,
            sent_payload={"title": title, "body": body, "data": data},
            expo_response=expo_response,
        )
        sent += 1

    if sent:
        _LOG.info("trial_converted tick: sent=%s candidates=%s", sent, len(candidates))
    return sent


# ---------------------------------------------------------------------------
# Scheduler wiring (APScheduler) — see app/main.py for start/stop hooks.

_scheduler: Any = None  # type: BackgroundScheduler | None


def _vc_outreach_autopilot_tick() -> None:
    try:
        from app.services.vc_outreach import autopilot_tick

        autopilot_tick()
    except Exception:
        _LOG.exception("VC outreach autopilot tick failed")


def _coaching_escrow_release_tick() -> None:
    """Transfer coach earnings whose escrow window (default 8 days) has passed."""
    try:
        from app.services import coaching_payouts

        coaching_payouts.release_due_escrow()
    except Exception:
        _LOG.exception("coaching escrow release tick failed")


def _coaching_next_task_tick() -> None:
    """Daily 'do your next task' push for active coaching clients."""
    try:
        fire_next_task_reminders()
    except Exception:
        _LOG.exception("coaching next-task reminder tick failed")


def _coaching_call_reminder_tick() -> None:
    """Heads-up to both sides shortly before a booked 1:1 starts."""
    try:
        from app.services import coaching_scheduled_calls

        coaching_scheduled_calls.send_due_reminders()
    except Exception:
        _LOG.exception("coaching call reminder tick failed")


def _creator_brain_sync_tick() -> None:
    try:
        from app.services import coaching_creator_brain

        coaching_creator_brain.process_due_brain_syncs()
    except Exception:
        _LOG.exception("creator brain sync tick failed")


def _creator_brain_data_tick() -> None:
    """VC-style 100/day TikTok scrape cron (URL history + resume cursor)."""
    try:
        from app.services import creator_brain_data

        creator_brain_data.data_cron_tick()
    except Exception:
        _LOG.exception("creator brain data cron tick failed")


def _admin_board_warm_tick() -> None:
    """Optionally keep light admin board sections warm (30d only).

    Off by default: the previous always-on warm (including all-time + heavy
    retention/screens/engagement/reliability RPCs) timed out under Postgres
    statement_timeout and starved the PostgREST pool for the whole app.

    Set ENABLE_ADMIN_BOARD_WARM=1 to opt in. DISABLE_ADMIN_BOARD_WARM=1 still
    forces off if both are somehow set.
    """
    import os

    if os.environ.get("DISABLE_ADMIN_BOARD_WARM") == "1":
        return
    if os.environ.get("ENABLE_ADMIN_BOARD_WARM") != "1":
        return
    try:
        from app.routers.admin_board import warm_board_cache

        ran = warm_board_cache()
        if ran:
            _LOG.info("admin board cache warm: recomputed %s section-windows", ran)
    except Exception:
        _LOG.exception("admin board warm tick failed")


def _discord_announcements_tick() -> None:
    """Discord stats bot (FITFO-679): morning/midday/evening posts.

    The service itself decides which slot (if any) is due for the current
    UTC day and dedupes via discord_announcement_log, so this tick is just
    a frequent, cheap poke. No-ops instantly unless DISCORD_WEBHOOK_URL is
    set; DISABLE_DISCORD_ANNOUNCEMENTS=1 turns it off.
    """
    try:
        from app.services import discord_announcements

        discord_announcements.run_announcements_tick()
    except Exception:
        _LOG.exception("discord announcements tick failed")


def _lead_drip_tick() -> None:
    """31-day lead-nurture drip for coaching leads who never purchased.

    Two phases, both cheap and idempotent: enroll any new lead that has an email
    and no purchase, then send whatever is due. Each lead's daily email is
    anchored to the hour they originally signed up, so a 20 minute tick is
    frequent enough to hit everyone's window without ever double-sending (the
    unique (state_id, day) claim in coaching_lead_drip_log is the real guard).

    DISABLE_LEAD_DRIP=1 turns it off. It also no-ops without a Resend key.
    """
    if (os.environ.get("DISABLE_LEAD_DRIP") or "").strip().lower() in ("1", "true", "yes"):
        return
    try:
        from app.services import coaching_lead_drip

        coaching_lead_drip.enroll_pending_leads()
        coaching_lead_drip.run_drip_tick()
    except Exception:
        _LOG.exception("lead drip tick failed")


def _marketing_tick() -> None:
    """Advance every active campaign in the marketing engine.

    Three phases per tick: refresh each campaign's lead lists from their source
    tables, enroll anybody new, then send whatever is due. All three are
    idempotent — the unique (enrollment_id, step_id) claim on marketing_sends is
    the real guard against a double send, not the tick interval.

    The engine has its own master switch in marketing_settings; this job is a
    no-op while that is off, so a running scheduler never starts sending
    because somebody deployed. DISABLE_MARKETING_ENGINE=1 turns the job off
    entirely.
    """
    if (os.environ.get("DISABLE_MARKETING_ENGINE") or "").strip().lower() in (
        "1",
        "true",
        "yes",
    ):
        return
    try:
        from app.services import marketing_engine

        marketing_engine.run_tick()
    except Exception:
        _LOG.exception("marketing engine tick failed")


def _marketing_inbound_tick() -> None:
    """Forward inbound marketing replies to the support inbox.

    Separate from the send tick and much more frequent: a reply is the highest
    intent signal the system produces, and it is worthless if it sits unread.
    """
    try:
        from app.services import marketing_inbound

        marketing_inbound.forward_pending()
    except Exception:
        _LOG.exception("marketing inbound forward failed")


def _marketing_suppression_tick() -> None:
    """Re-mirror the shared opt-out lists onto marketing contacts.

    Somebody can be suppressed by a path that never touches the marketing
    tables — a STOP reply landing on the Telnyx webhook, an unsubscribe from a
    legacy blast. Sends already respect those lists; this only keeps the
    dashboard from showing a suppressed person as subscribed.
    """
    try:
        from app.services import marketing_contacts, marketing_db

        if marketing_db.tables_ready():
            marketing_contacts.refresh_suppression_status()
    except Exception:
        _LOG.exception("marketing suppression sync failed")


def start_scheduler() -> None:
    """Start the APScheduler background scheduler. Idempotent."""
    global _scheduler
    if _scheduler is not None:
        return
    try:
        from apscheduler.schedulers.background import BackgroundScheduler  # type: ignore
    except ImportError:
        _LOG.warning(
            "apscheduler not installed — trial notification scheduler disabled. "
            "Add `apscheduler>=3.10.0` to requirements.txt and restart the API."
        )
        return

    sched = BackgroundScheduler(timezone="UTC", daemon=True)
    sched.add_job(
        fire_trial_pre_charge_reminders,
        trigger="interval",
        minutes=15,
        id="trial_pre_charge",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=300,
    )
    sched.add_job(
        fire_trial_converted_confirmations,
        trigger="interval",
        minutes=5,
        id="trial_converted",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=300,
    )
    sched.add_job(
        coaching_plan_delivery.process_due_plan_jobs,
        trigger="interval",
        minutes=5,
        id="automated_coaching_plans",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=600,
    )
    sched.add_job(
        fire_engagement_notifications,
        trigger="interval",
        minutes=30,
        id="engagement_reengagement",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=600,
    )
    if (os.environ.get("COACHING_STREAM_FUNNEL_AUTO") or "").strip().lower() in (
        "1",
        "true",
        "yes",
    ):
        sched.add_job(
            fire_coaching_stream_followups,
            trigger="interval",
            minutes=30,
            id="coaching_stream_followup",
            max_instances=1,
            coalesce=True,
            misfire_grace_time=600,
        )
    sched.add_job(
        fire_sms_engagement_notifications,
        trigger="interval",
        minutes=30,
        id="sms_missed_day_nudge",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=600,
    )
    sched.add_job(
        fire_launch_calendar_reminders,
        trigger="interval",
        minutes=15,
        id="coach_launch_calendar",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=300,
    )
    # Every 15 minutes rather than a single daily UTC job: with users spread
    # across every timezone, one daily tick can't land at 18:00 local for all
    # of them. Ticking every 15 minutes lets the per-user local-hour window
    # check (is_local_streak_risk_window) gate who actually gets a push on
    # any given run, so everyone's evening window gets covered as UTC rolls
    # through the day.
    sched.add_job(
        fire_streak_risk_pushes,
        trigger="interval",
        minutes=15,
        id="streak_risk_pushes",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=300,
    )
    sched.add_job(
        _coaching_next_task_tick,
        trigger="interval",
        minutes=30,
        id="coaching_next_task",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=600,
    )
    # Every 5 minutes: the reminder claims a 15-minute lead, so a coarser tick
    # would push "starting in 15 minutes" well after the call had begun.
    sched.add_job(
        _coaching_call_reminder_tick,
        trigger="interval",
        minutes=5,
        id="coaching_call_reminders",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=300,
    )
    sched.add_job(
        _vc_outreach_autopilot_tick,
        trigger="interval",
        minutes=30,
        id="vc_outreach_autopilot",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=600,
    )
    sched.add_job(
        _creator_brain_sync_tick,
        trigger="interval",
        hours=6,
        id="creator_brain_sync",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=900,
    )
    sched.add_job(
        _creator_brain_data_tick,
        trigger="interval",
        minutes=30,
        id="creator_brain_data",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=600,
    )
    sched.add_job(
        _coaching_escrow_release_tick,
        trigger="interval",
        hours=1,
        id="coaching_escrow_release",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=900,
    )
    sched.add_job(
        _admin_board_warm_tick,
        trigger="interval",
        minutes=10,
        id="admin_board_cache_warm",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=600,
    )
    sched.add_job(
        _discord_announcements_tick,
        trigger="interval",
        minutes=10,
        id="discord_announcements",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=600,
    )
    sched.add_job(
        _lead_drip_tick,
        trigger="interval",
        minutes=20,
        id="lead_drip",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=1800,
    )
    sched.add_job(
        _marketing_tick,
        trigger="interval",
        minutes=10,
        id="marketing_engine",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=1800,
    )
    sched.add_job(
        _marketing_inbound_tick,
        trigger="interval",
        minutes=5,
        id="marketing_inbound",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=600,
    )
    sched.add_job(
        _marketing_suppression_tick,
        trigger="interval",
        hours=6,
        id="marketing_suppression",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=3600,
    )
    sched.start()
    _scheduler = sched
    _LOG.info(
        "notification scheduler started "
        "(pre_charge=15m, converted=5m, plans=5m, engagement=30m, "
        "coaching_stream_followup=30m, sms_nudge=30m, launch_calendar=15m, "
        "coaching_next_task=30m, vc_outreach_autopilot=30m, "
        "creator_brain_sync=6h, creator_brain_data=30m, escrow_release=1h, "
        "streak_risk_pushes=15m, discord_announcements=10m, lead_drip=20m, "
        "marketing_engine=10m, marketing_inbound=5m, marketing_suppression=6h)"
    )


def shutdown_scheduler() -> None:
    """Stop the scheduler if running."""
    global _scheduler
    if _scheduler is None:
        return
    try:
        _scheduler.shutdown(wait=False)
    except Exception as exc:
        _LOG.warning("notification scheduler shutdown error: %s", exc)
    _scheduler = None
