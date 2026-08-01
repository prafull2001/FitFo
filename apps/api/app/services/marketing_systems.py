"""Every automated thing that can send a message, and whether it is actually on.

WHY THIS EXISTS
---------------
FitFo accumulated several independent senders — a 31-day coaching lead drip, a
webinar follow-up, VC outreach, a win-back push, an SMS missed-day nudge — each
built at a different time, each with its own scheduler job and its own kill
switch, and **none of them visible anywhere in the dashboard**. The 31-day drip
in particular has a complete admin API (``/admin/lead-drip/*``) and no UI at
all, so "is the drip running?" was unanswerable without SSH.

That is how somebody ends up believing a system is live when it never shipped.
This module answers the question in one call: for each sender, what it does,
which scheduler job drives it, what would switch it off, and — where the data
is cheap to reach — how much it has actually sent.

Deliberately read-only and defensive. Every stat is wrapped: a sender whose
tables are missing reports "unknown", never breaks the page, and never blocks
the others from rendering.
"""

from __future__ import annotations

import logging
import os
from typing import Any, Dict, List, Optional

from app.services import marketing_db as mdb

_LOG = logging.getLogger(__name__)


def _flag(name: str) -> bool:
    return (os.environ.get(name) or "").strip().lower() in ("1", "true", "yes")


def _env_set(name: str) -> bool:
    return bool((os.environ.get(name) or "").strip())


def _count(table: str, filters: Optional[List[tuple]] = None) -> Optional[int]:
    """Row count, or None when the table is not deployed in this environment."""
    try:
        return mdb.count_rows(table, filters=filters)
    except Exception:
        return None


def _scheduler_running() -> bool:
    """Is the in-process scheduler even started on this instance?

    Only one replica runs it behind HAProxy, so a "no" here can be normal — but
    it is also the single most common reason an operator swears a campaign is
    on and nothing arrives.
    """
    return not _flag("DISABLE_NOTIFICATION_SCHEDULER")


def lead_drip_status() -> Dict[str, Any]:
    """The pre-existing 31-day coaching drip (services/coaching_lead_drip.py)."""
    counts: Dict[str, int] = {}
    total: Optional[int] = None
    try:
        rows = mdb.safe_page_rows("coaching_lead_drip_state", "status", max_rows=50_000)
        for row in rows:
            key = str(row.get("status") or "unknown")
            counts[key] = counts.get(key, 0) + 1
        total = len(rows)
    except Exception:
        _LOG.info("marketing_systems: lead drip state unreachable")

    sent = _count("coaching_lead_drip_log", [("eq", "status", "sent")])
    deployed = total is not None

    return {
        "key": "coaching_lead_drip",
        "name": "31-day coaching lead drip",
        "what": (
            "One email a day for 31 days to storefront leads who gave an email and "
            "never bought. Offer ladder tops out at 25% off the first month."
        ),
        "channel": "email",
        "scheduler_job": "lead_drip",
        "interval": "every 20 minutes",
        "kill_switch": "DISABLE_LEAD_DRIP=1",
        "migration": "232_coaching_lead_drip.sql",
        "tables_deployed": deployed,
        "enabled": deployed and not _flag("DISABLE_LEAD_DRIP") and _scheduler_running(),
        "blocked_by": _lead_drip_blockers(deployed),
        "stats": {
            "enrolled_total": total,
            "by_status": counts,
            "emails_sent": sent,
        },
        "admin_path": "/admin/lead-drip",
        "superseded_by": "marketing_engine",
        "note": (
            "Superseded by the campaigns engine. Once the per-creator campaigns here "
            "are active, set DISABLE_LEAD_DRIP=1 or the same leads are enrolled twice."
        ),
    }


def _lead_drip_blockers(deployed: bool) -> List[str]:
    blockers: List[str] = []
    if not deployed:
        blockers.append(
            "Migration 232_coaching_lead_drip.sql has not been applied — the drip's "
            "tables do not exist, so it has never sent anything."
        )
    if _flag("DISABLE_LEAD_DRIP"):
        blockers.append("DISABLE_LEAD_DRIP is set.")
    if not _env_set("RESEND_API_KEY"):
        blockers.append("RESEND_API_KEY is not set — the drip no-ops without it.")
    if not _scheduler_running():
        blockers.append("The notification scheduler is disabled on this instance.")
    return blockers


def marketing_engine_status() -> Dict[str, Any]:
    settings = mdb.get_settings()
    deployed = mdb.tables_ready()
    active = 0
    try:
        active = mdb.count_rows(mdb.T_CAMPAIGNS, filters=[("eq", "status", "active")])
    except Exception:
        active = 0

    blockers: List[str] = []
    if not deployed:
        blockers.append(
            f"Migrations not applied — run apps/api/sql/{mdb.MIGRATION_FILE}."
        )
    if not settings.get("engine_enabled"):
        blockers.append("The engine master switch is off (Settings → Marketing engine).")
    if not active:
        blockers.append("No campaign is active.")
    if _flag("DISABLE_MARKETING_ENGINE"):
        blockers.append("DISABLE_MARKETING_ENGINE is set.")
    if not _scheduler_running():
        blockers.append("The notification scheduler is disabled on this instance.")

    return {
        "key": "marketing_engine",
        "name": "Campaigns engine",
        "what": (
            "The per-creator sequences, the webinar funnel and the evergreen "
            "rotation — everything on this page."
        ),
        "channel": "email + sms",
        "scheduler_job": "marketing_engine",
        "interval": "every 10 minutes",
        "kill_switch": "DISABLE_MARKETING_ENGINE=1, or the master switch",
        "migration": mdb.MIGRATION_FILE,
        "tables_deployed": deployed,
        "enabled": deployed and bool(settings.get("engine_enabled")) and not blockers,
        "blocked_by": blockers,
        "stats": {
            "active_campaigns": active,
            "sends_total": _count(mdb.T_SENDS, [("eq", "is_test", False)]) if deployed else None,
        },
        "admin_path": "/admin/campaigns",
    }


# The remaining senders are declared rather than probed: each lives in its own
# module with its own storage, and reaching into all of them would make this
# endpoint as fragile as the least reliable one. What an operator needs here is
# "does this exist, what turns it off, where does it live" — the detail lives
# on each system's own page.
_DECLARED: tuple = (
    {
        "key": "webinar_followup",
        "name": "Webinar follow-up",
        "what": "Thank-you and no-show follow-up DMs after a coach's live session.",
        "channel": "dm",
        "scheduler_job": "coaching_stream_followup",
        "interval": "every 30 minutes",
        "kill_switch": "feature flag in services/webinar_followup.py",
        "admin_path": "/admin/coaching",
    },
    {
        "key": "vc_outreach",
        "name": "VC outreach autopilot",
        "what": "Investor outreach email sequence. Not customer marketing.",
        "channel": "email",
        "scheduler_job": "vc_outreach_autopilot",
        "interval": "every 30 minutes",
        "kill_switch": "see services/vc_outreach.py",
        "admin_path": "/admin/vc-outreach",
    },
    {
        "key": "sms_missed_day_nudge",
        "name": "SMS missed-day nudge",
        "what": "Transactional streak nudge to opted-in users. Not a campaign.",
        "channel": "sms",
        "scheduler_job": "sms_missed_day_nudge",
        "interval": "every 30 minutes",
        "kill_switch": "see services/sms_missed_day_nudge.py",
        "admin_path": None,
    },
    {
        "key": "engagement_reengagement",
        "name": "Engagement re-engagement pushes",
        "what": "Push notifications for dormant users. Push only, no email or SMS.",
        "channel": "push",
        "scheduler_job": "engagement_reengagement",
        "interval": "every 30 minutes",
        "kill_switch": "see services/engagement_scheduler.py",
        "admin_path": "/admin/notifications",
    },
    {
        "key": "coach_launch_calendar",
        "name": "Coach launch calendar",
        "what": "Scheduled launch-day sends for a specific coach campaign.",
        "channel": "email + sms",
        "scheduler_job": "coach_launch_calendar",
        "interval": "every 15 minutes",
        "kill_switch": "see services/coaching_launch_calendar.py",
        "admin_path": "/admin/coaching",
    },
)


def list_systems() -> Dict[str, Any]:
    """Every automated sender, newest architecture first."""
    systems: List[Dict[str, Any]] = [marketing_engine_status(), lead_drip_status()]
    for declared in _DECLARED:
        systems.append(
            {
                **declared,
                "tables_deployed": None,
                "enabled": None,
                "blocked_by": [],
                "stats": {},
                "note": "Status is not probed here — open its own page for detail.",
            }
        )

    live = [s for s in systems if s.get("enabled") is True]
    return {
        "systems": systems,
        "scheduler_running": _scheduler_running(),
        "summary": {
            "total": len(systems),
            "confirmed_sending": len(live),
            "confirmed_blocked": len([s for s in systems if s.get("enabled") is False]),
        },
        "note": (
            "Only the campaigns engine and the 31-day drip are probed directly. "
            "The rest are listed so nothing that can send is invisible."
        ),
    }
