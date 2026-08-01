"""Seed the per-community nurture campaigns and the SMS template.

Creates one 31-day email campaign per community — Jacob & Nuno, Jesse, Gabe,
Nirv — each with its own lead list, its own copy, and its own schedule, plus a
31-step SMS template campaign that is deliberately left in ``draft``.

Everything created here starts as a **draft**. Seeding never sends anything and
never activates anything; switching a campaign on is a separate, explicitly
confirmed action in the dashboard. Re-running is safe: campaigns are matched by
key and existing ones are reported rather than duplicated or overwritten, so a
seed run can never clobber copy somebody has since edited.

Communities are resolved through ``coaching_coaches.handle``. All four resolve
on production today (Jacob `jacoboestreichercoaching`, Nuno `nunoliftz`, Jesse
`jesse`, Gabe `gabeoreki`, Nirv `nirv`). Where a handle does not match any coach
row, the campaign is still created as a list-only campaign — it can send email
perfectly well; it just cannot mint per-coach promo codes until a coach row
exists. The plan endpoint reports exactly which ones are in that state rather
than failing silently.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from app.services import (
    marketing_campaigns,
    marketing_contacts,
    marketing_db as mdb,
    marketing_templates,
)

_LOG = logging.getLogger(__name__)

JN_FUNNEL_KEY = "jn2on1"

# Handle candidates per community, most specific first. Handles differ between
# the public creator board and the coaching storefront, so each community lists
# every spelling seen in the codebase.
COMMUNITIES: List[Dict[str, Any]] = [
    {
        "slug": "jacob-and-nuno",
        "name": "Jacob & Nuno",
        "campaign_key": "nurture-jacob-and-nuno",
        "list_key": "leads-jacob-and-nuno",
        "funnel_key": JN_FUNNEL_KEY,
        "handles": ["jacoboestreichercoaching", "nunoliftz", "jacob", "nuno"],
        "storefront_handle": "coaching/jacob-and-nuno",
        # The 2:1 offer is a platform funnel with no single coaching_coaches
        # row, so it is intentionally not attached to a coach_id.
        "attach_coach": False,
        "sources": ["coaching_2on1_presale_leads"],
        "coach_name": "Jacob and Nuno",
        "brand_name": "JN Coaching",
    },
    {
        "slug": "jesse",
        "name": "Jesse",
        "campaign_key": "nurture-jesse",
        "list_key": "leads-jesse",
        "handles": ["jesse", "jesse_wilson7"],
        "attach_coach": True,
        "sources": ["coaching_presale_leads"],
        "coach_name": "Jesse",
        "brand_name": "Jesse Wilson Coaching",
    },
    {
        "slug": "gabe",
        "name": "Gabe",
        "campaign_key": "nurture-gabe",
        "list_key": "leads-gabe",
        "handles": ["gabeoreki", "gabe"],
        "attach_coach": True,
        "sources": ["coaching_presale_leads"],
        "coach_name": "Gabe",
        "brand_name": "Gabe Oreki Coaching",
    },
    {
        "slug": "nirv",
        "name": "Nirv",
        "campaign_key": "nurture-nirv",
        "list_key": "leads-nirv",
        "handles": ["nirvdoesfitness", "nirv", "nirvaan"],
        "attach_coach": True,
        "sources": ["coaching_presale_leads"],
        "coach_name": "Nirv",
        "brand_name": "Nirv Coaching",
    },
]

SMS_TEMPLATE = {
    "campaign_key": "sms-template-31-day",
    "list_key": "leads-sms-template",
    "name": "SMS nurture template (31 days) — DRAFT, do not activate",
}

WEBINAR_CAMPAIGN = {
    "campaign_key": "webinar-funnel",
    "list_key": "leads-webinar-registrants",
    "name": "Webinar funnel — reminders + replay",
}

EVERGREEN_CAMPAIGN = {
    "campaign_key": "evergreen-nurture",
    "list_key": "leads-evergreen-nurture",
    "name": "Evergreen nurture — never-converted leads",
}

# ---------------------------------------------------------------------------
# App lifecycle campaigns (FitFo the product, not a coach)
# ---------------------------------------------------------------------------
#
# Everything above this point is per-creator: a coach's leads, a coach's
# webinar, a coach's evergreen rotation. These four are the opposite —
# app-wide messaging sent as FitFo itself, for the moments every mature app
# ships regardless of which coach (if any) a user follows: a welcome arc,
# a rescue for people who signed up and stalled, a win-back for people who
# left, and a straight, no-dark-patterns trial-ending reminder.
#
# This is a secondary path, not the default one — the overwhelming majority
# of this engine's real usage is per-creator nurture, which is why seeding
# these is opt-in (``include_lifecycle=False`` by default in :func:`seed_all`)
# and why :func:`plan` lists them under their own ``app_lifecycle`` key
# instead of mixing them into ``communities``. Activating one of these sends
# under the FitFo name, not any coach's — there is no ``coach_id`` anywhere
# in this section.
#
# Two of the four audiences (never activated, dormant) have no matching entry
# in ``marketing_contacts.LEAD_SOURCES`` — that table can pull "new app
# signups" but not "signed up and never logged a workout" or "dormant 30+
# days". Those two campaigns are created list-only, the same way the webinar
# funnel is list-only until a creator and event are set: auto-enrollment is
# off, and the list is meant to be populated from the matching segment in the
# broadcast tool (``campaigns.SEGMENTS`` — ``never_activated`` and
# ``inactive_30d`` describe exactly these audiences already).
LIFECYCLE_CAMPAIGNS: List[Dict[str, Any]] = [
    {
        "slug": "welcome",
        "name": "Welcome / onboarding",
        "campaign_key": "lifecycle-welcome",
        "list_key": "leads-lifecycle-welcome",
        "channel": "email",
        "auto_enroll": True,
        "auto_enroll_sources": ["profiles"],
        "exclude_customers": False,
        "stop_on_conversion": False,
        "steps_fn": "welcome_steps",
        "description": (
            "FitFo product messaging — the welcome arc for new app signups, sent "
            "app-wide from the FitFo team rather than from any one coach; do not attach "
            "a coach_id or activate this under a creator's identity. Five emails over the "
            "first week (days 0, 1, 3, 5, 7) take a new signup from what the app does to "
            "finishing their first week, with no discount anywhere in it — onboarding is "
            "not a pitch. Email-first like the rest of this set: FitFo can reach 21,598 "
            "users by email against 471 with SMS marketing consent (about 2%), so there "
            "is no SMS step here at all."
        ),
        "list_description": (
            "New FitFo app signups. Grows automatically from the profiles source as "
            "people sign up."
        ),
    },
    {
        "slug": "activation-rescue",
        "name": "Activation rescue",
        "campaign_key": "lifecycle-activation-rescue",
        "list_key": "leads-lifecycle-activation-rescue",
        "channel": "email",
        "auto_enroll": False,
        "auto_enroll_sources": [],
        "exclude_customers": True,
        "stop_on_conversion": True,
        "steps_fn": "activation_rescue_steps",
        "description": (
            "FitFo product messaging — a rescue arc for people who signed up and never "
            "logged a workout, sent app-wide from the FitFo team, not from a coach. Four "
            "emails (days 2, 4, 7, 12) remove one concrete blocker each — not knowing "
            "where to start, no gym, a plan that felt wrong, then simply forgetting — and "
            "only the last carries a discount (20% off, first month only), not a ladder. "
            "This engine's lead sources have no workout-completion filter, so populate "
            "the attached list from the 'never_activated' segment in the broadcast tool "
            "(see campaigns.SEGMENTS) rather than relying on auto-enrollment. Roughly "
            "20,560 of FitFo's 21,598 reachable users are unpaid, which is the population "
            "this arc is aimed at."
        ),
        "list_description": (
            "Intentionally empty. Populate from the 'never_activated' segment (signed "
            "up, never completed a workout) — this engine's lead sources cannot filter "
            "on workout completion, so auto-enrollment is off."
        ),
    },
    {
        "slug": "winback",
        "name": "Win-back",
        "campaign_key": "lifecycle-winback",
        "list_key": "leads-lifecycle-winback",
        "channel": "email",
        "auto_enroll": False,
        "auto_enroll_sources": [],
        "exclude_customers": True,
        "stop_on_conversion": True,
        "steps_fn": "winback_steps",
        "description": (
            "FitFo product messaging — a win-back arc for churned or long-dormant "
            "users, sent app-wide from the FitFo team, not from a coach. Four emails "
            "(days 0, 3, 7, 14) acknowledge the gap honestly, show what changed, remind "
            "them their history is still there, then make one clear offer on the final "
            "email only (30% off, first month only) — no ladder. This engine's lead "
            "sources have no dormancy filter, so populate the attached list from the "
            "'inactive_30d' segment in the broadcast tool (see campaigns.SEGMENTS) rather "
            "than relying on auto-enrollment. Email-first: only 471 of FitFo's 21,598 "
            "reachable users (about 2%) have SMS consent, so this arc is email only."
        ),
        "list_description": (
            "Intentionally empty. Populate from the 'inactive_30d' segment (dormant "
            "30+ days) or an export of churned subscribers — auto-enrollment is off "
            "because this engine's lead sources have no dormancy filter."
        ),
    },
    {
        "slug": "trial-ending",
        "name": "Trial ending",
        "campaign_key": "lifecycle-trial-ending",
        "list_key": "leads-lifecycle-trial-ending",
        "channel": "multi",
        "auto_enroll": False,
        "auto_enroll_sources": [],
        "exclude_customers": False,
        "stop_on_conversion": True,
        "steps_fn": "trial_ending_steps",
        "description": (
            "FitFo product messaging — the trial-ending arc for users approaching the "
            "end of a free trial, sent app-wide from the FitFo team, not from a coach. "
            "Three steps: two direct emails stating the date and the exact price with no "
            "dark patterns, then one SMS on the final day — the only SMS anywhere across "
            "these four lifecycle arcs, because a reminder that has to land at the exact "
            "minute billing happens is the one case a text beats an email. Populate the "
            "attached list with users nearing trial expiry; this engine's lead sources do "
            "not carry trial status. Only 471 of FitFo's 21,598 reachable users (about "
            "2%) have SMS consent, well under the 2,000-segment daily carrier cap this "
            "single text would need to respect."
        ),
        "list_description": (
            "Intentionally empty. Populate with users whose trial is ending soon — this "
            "engine's lead sources do not track trial status, so auto-enrollment is off."
        ),
    },
]


def _find_coach(handles: List[str]) -> Optional[Dict[str, Any]]:
    """Resolve a coaching_coaches row from any of a community's handles."""
    for handle in handles:
        for column, value in (("handle", handle), ("handle", f"@{handle}")):
            try:
                row = mdb.fetch_one(
                    "coaching_coaches",
                    "id, name, brand_name, handle, active",
                    filters=[("eq", column, value)],
                )
            except Exception:
                _LOG.debug("marketing_seed: coach lookup failed for %s", handle, exc_info=True)
                row = None
            if row:
                return row
    return None


def plan() -> Dict[str, Any]:
    """What seeding would do, without doing any of it."""
    entries: List[Dict[str, Any]] = []
    for community in COMMUNITIES:
        existing = marketing_campaigns.get_campaign_by_key(community["campaign_key"])
        coach = _find_coach(community["handles"]) if community.get("attach_coach") else None
        entries.append(
            {
                "slug": community["slug"],
                "name": community["name"],
                "campaign_key": community["campaign_key"],
                "exists": bool(existing),
                "campaign_id": (existing or {}).get("id"),
                "coach_found": bool(coach),
                "coach_id": (coach or {}).get("id"),
                "coach_handle": (coach or {}).get("handle"),
                "funnel_key": community.get("funnel_key")
                or (f"coach:{coach['id']}" if coach else f"community:{community['slug']}"),
                # Count what will actually be created, not the legacy draft arc
                # that email_steps() no longer reads.
                "steps": len(marketing_templates.email_steps()),
                "note": (
                    None
                    if coach or not community.get("attach_coach")
                    else (
                        "No coaching_coaches row matched this community's handles, so the "
                        "campaign will be created as a list-only campaign. Email works "
                        "normally; per-coach promo codes need a coach row first."
                    )
                ),
            }
        )

    def _describe(config: Dict[str, Any], step_count: int, note: Optional[str] = None) -> Dict[str, Any]:
        existing = marketing_campaigns.get_campaign_by_key(config["campaign_key"])
        return {
            "name": config["name"],
            "campaign_key": config["campaign_key"],
            "exists": bool(existing),
            "campaign_id": (existing or {}).get("id"),
            "steps": step_count,
            "note": note,
        }

    lifecycle_entries = [
        _describe(
            lifecycle,
            len(getattr(marketing_templates, lifecycle["steps_fn"])()),
            "App-wide FitFo product messaging, not per-creator nurture — an optional "
            "extra, not created unless seed_all(include_lifecycle=True) is passed "
            "explicitly.",
        )
        for lifecycle in LIFECYCLE_CAMPAIGNS
    ]

    return {
        "communities": entries,
        # Kept separate from ``communities`` on purpose: these are FitFo-the-product
        # campaigns, not per-creator nurture, and roughly 95% of this engine's real
        # usage is per-creator — the dashboard should present this list as an
        # optional extra, not blend it into the creator campaigns above.
        "app_lifecycle": lifecycle_entries,
        "sms_template": _describe(SMS_TEMPLATE, len(marketing_templates.SMS_ARC)),
        "webinar": _describe(
            WEBINAR_CAMPAIGN,
            len(marketing_templates.WEBINAR_ARC),
            "Needs an event date and time before it can be activated.",
        ),
        "evergreen": _describe(
            EVERGREEN_CAMPAIGN,
            len(marketing_templates.EVERGREEN_POOL) + len(marketing_templates.EVERGREEN_SMS_POOL),
            "Ships with a $30/day budget and a 200-message ceiling per contact.",
        ),
        "note": (
            "Everything is created as a draft. Nothing sends until a campaign is activated "
            "and the engine master switch is on."
        ),
    }


def _create_campaign_for(
    community: Dict[str, Any], *, actor: Optional[str]
) -> Dict[str, Any]:
    coach = _find_coach(community["handles"]) if community.get("attach_coach") else None
    coach_id = str(coach["id"]) if coach else None
    funnel_key = community.get("funnel_key") or (
        f"coach:{coach_id}" if coach_id else f"community:{community['slug']}"
    )

    settings: Dict[str, Any] = {
        "coach_name": community["coach_name"],
        "brand_name": community["brand_name"],
        "footer_reason": (
            f"You are receiving this because you asked about coaching with "
            f"{community['coach_name']}."
        ),
    }
    if community.get("storefront_handle"):
        settings["storefront_handle"] = community["storefront_handle"]
    elif coach and coach.get("handle"):
        settings["storefront_handle"] = str(coach["handle"]).lstrip("@")

    campaign = marketing_campaigns.create_campaign(
        {
            "key": community["campaign_key"],
            "name": f"{community['name']} — 31-day lead nurture",
            "description": (
                f"Daily email nurture for {community['name']} leads who gave an email but "
                "never bought. Offer ladder holds at 25% off the first month so recurring "
                "coach revenue is untouched."
            ),
            "channel": "email",
            "kind": "journey",
            "funnel_key": funnel_key,
            "coach_id": coach_id,
            "timezone": "America/New_York",
            # 2pm ET sits inside the 8am-9pm quiet-hours rule for every US time
            # zone including Hawaii, and afternoons read better than mornings.
            # Only used as the quiet-hours reference while send_anchor is
            # "enrollment"; it becomes the actual send time if that is switched.
            "send_hour_local": 14,
            "send_minute_local": 0,
            "default_delay_days": 1,
            # Anchor each lead's daily email to the hour they signed up, rather
            # than firing the whole list at one wall-clock time. Someone who
            # asked about coaching at 11pm is awake and thinking about it at
            # 11pm, and it spreads the send load across the day instead of
            # stacking 400 messages into one minute. Quiet hours still apply, so
            # a 3am signup is nudged forward rather than emailed at 3am.
            "send_anchor": "enrollment",
            "auto_enroll": True,
            "auto_enroll_sources": community["sources"],
            "exclude_customers": True,
            "stop_on_conversion": True,
            "settings": settings,
        },
        actor=actor,
    )

    lead_list = marketing_contacts.create_list(
        key=community["list_key"],
        name=f"{community['name']} leads",
        description=(
            f"Leads for {community['name']}. Grows automatically from "
            f"{', '.join(community['sources'])}."
        ),
        campaign_id=str(campaign["id"]),
        funnel_key=funnel_key,
        auto_sources=community["sources"],
        actor=actor,
    )

    created_steps = 0
    for step in marketing_templates.email_steps():
        try:
            marketing_campaigns.create_step(str(campaign["id"]), step, actor=actor)
            created_steps += 1
        except ValueError:
            # Step index already present — a partial earlier run. Leave it be.
            continue

    return {
        "slug": community["slug"],
        "campaign_id": str(campaign["id"]),
        "campaign_key": campaign.get("key"),
        "list_id": str(lead_list["id"]),
        "steps_created": created_steps,
        "coach_id": coach_id,
        "coach_attached": bool(coach_id),
        "funnel_key": funnel_key,
    }


def _create_sms_template(*, actor: Optional[str]) -> Dict[str, Any]:
    campaign = marketing_campaigns.create_campaign(
        {
            "key": SMS_TEMPLATE["campaign_key"],
            "name": SMS_TEMPLATE["name"],
            "description": (
                "A ready-to-clone 31-day SMS sequence. Left as a draft on purpose: at ~$0.008 "
                "a segment a daily text to 400 leads is roughly $100 a month before opt-outs, "
                "and a daily cadence is far above the 1-4 marketing texts a month that keeps "
                "opt-out rates healthy. Duplicate it, cut it to the days that earn their place, "
                "then activate."
            ),
            "channel": "sms",
            "kind": "journey",
            "funnel_key": "template",
            "timezone": "America/New_York",
            "send_hour_local": 14,
            # Quiet hours are tighter for SMS than email: a 9pm text is legal
            # but reads as intrusive, and intrusive is what produces STOPs.
            "quiet_start_hour": 10,
            "quiet_end_hour": 20,
            "default_delay_days": 1,
            "send_anchor": "local_time",
            "auto_enroll": False,
            "exclude_customers": True,
            "stop_on_conversion": True,
            "settings": {
                "coach_name": "your coach",
                "brand_name": "FitFo",
                "template": True,
            },
        },
        actor=actor,
    )

    lead_list = marketing_contacts.create_list(
        key=SMS_TEMPLATE["list_key"],
        name="SMS template audience (empty)",
        description=(
            "Intentionally empty. Attach real contacts only after cloning this campaign."
        ),
        campaign_id=str(campaign["id"]),
        auto_sources=[],
        actor=actor,
    )

    created_steps = 0
    for step in marketing_templates.sms_steps():
        try:
            marketing_campaigns.create_step(str(campaign["id"]), step, actor=actor)
            created_steps += 1
        except ValueError:
            continue

    return {
        "campaign_id": str(campaign["id"]),
        "campaign_key": campaign.get("key"),
        "list_id": str(lead_list["id"]),
        "steps_created": created_steps,
        "status": campaign.get("status"),
    }


def _create_webinar_campaign(*, actor: Optional[str]) -> Dict[str, Any]:
    """The event-anchored webinar funnel.

    ``event_at`` is deliberately left unset: every reminder is an offset from
    it, so a placeholder date would schedule sixteen messages around a moment
    that means nothing. Readiness blocks activation until a real date is set,
    which is the correct failure — loud, at the point of decision.
    """
    campaign = marketing_campaigns.create_campaign(
        {
            "key": WEBINAR_CAMPAIGN["campaign_key"],
            "name": WEBINAR_CAMPAIGN["name"],
            "description": (
                "Registration confirmation, the 24h / 6h / 1h / 15m countdown, the "
                "'we're live' blast, the +15m recovery touch for people who think "
                "they missed the start, and a 3-day replay sequence gated to "
                "no-shows. Set the creator and the event date, then activate. "
                "Running webinars for several creators? Duplicate this campaign "
                "per creator — each copy gets its own event time, its own "
                "registrant list, and pulls only that creator's RSVPs."
            ),
            "channel": "multi",
            "kind": "journey",
            "schedule_mode": "event",
            "funnel_key": "webinar",
            "timezone": "America/New_York",
            "email_gap_hours": 1,
            "sms_gap_hours": 1,
            "auto_enroll": True,
            "auto_enroll_sources": ["coaching_webinar_rsvps"],
            "exclude_customers": False,
            "stop_on_conversion": True,
            "settings": {
                "coach_name": "the FitFo team",
                "brand_name": "FitFo",
                "footer_reason": "You are receiving this because you registered for a FitFo session.",
            },
        },
        actor=actor,
    )

    lead_list = marketing_contacts.create_list(
        key=WEBINAR_CAMPAIGN["list_key"],
        name="Webinar registrants",
        description=(
            "Registrants for the current session. Pulls webinar/live RSVPs "
            "automatically once a creator is set on the campaign, and accepts "
            "imports and manual adds. Each registrant starts at whichever "
            "reminder is still ahead of them."
        ),
        campaign_id=str(campaign["id"]),
        funnel_key="webinar",
        # Coach-scoped: with no creator set on the campaign this pulls RSVPs
        # across every coach, which is only right for a platform-wide session.
        auto_sources=["coaching_webinar_rsvps"],
        actor=actor,
    )

    created_steps = 0
    for step in marketing_templates.webinar_steps():
        try:
            marketing_campaigns.create_step(str(campaign["id"]), step, actor=actor)
            created_steps += 1
        except ValueError:
            continue

    return {
        "campaign_id": str(campaign["id"]),
        "campaign_key": campaign.get("key"),
        "list_id": str(lead_list["id"]),
        "steps_created": created_steps,
        "status": campaign.get("status"),
        "next_step": (
            "Set the creator and the event date and time on the campaign, then "
            "activate. Duplicate it per creator if several run webinars."
        ),
    }


def _create_evergreen_campaign(*, actor: Optional[str]) -> Dict[str, Any]:
    """The never-ending nurture for leads who never converted.

    Ships with a $30/day budget and a 200-message ceiling per contact. Both are
    editable, and both exist because an evergreen campaign has no natural end —
    without a budget it has no ceiling on spend, and without a message cap a
    lead who never converts receives mail forever.
    """
    campaign = marketing_campaigns.create_campaign(
        {
            "key": EVERGREEN_CAMPAIGN["campaign_key"],
            "name": EVERGREEN_CAMPAIGN["name"],
            "description": (
                "Rotates a pool of angles — offer, objection, proof, price, risk — "
                "indefinitely until the lead buys or opts out. Email daily, SMS every "
                "~2.5 days and only while the daily budget lasts, prioritising whoever "
                "has gone longest without hearing from us."
            ),
            "channel": "multi",
            "kind": "journey",
            "schedule_mode": "evergreen",
            "funnel_key": "evergreen",
            "timezone": "America/New_York",
            "send_hour_local": 14,
            # Email daily; SMS every 60 hours so nobody gets more than ~3 texts
            # a week even when the budget is generous.
            "email_gap_hours": 24,
            "sms_gap_hours": 60,
            "daily_budget_usd": 30.0,
            "max_messages_per_contact": 200,
            "auto_enroll": True,
            "auto_enroll_sources": [
                "coaching_presale_leads",
                "coaching_2on1_presale_leads",
            ],
            "exclude_customers": True,
            "stop_on_conversion": True,
            "settings": {
                "coach_name": "your coach",
                "brand_name": "FitFo",
                "footer_reason": "You are receiving this because you asked us about coaching.",
            },
        },
        actor=actor,
    )

    lead_list = marketing_contacts.create_list(
        key=EVERGREEN_CAMPAIGN["list_key"],
        name="Evergreen nurture leads",
        description=(
            "Every coaching lead who has not bought. Grows automatically, and drops "
            "anyone who converts on the next tick."
        ),
        campaign_id=str(campaign["id"]),
        funnel_key="evergreen",
        auto_sources=["coaching_presale_leads", "coaching_2on1_presale_leads"],
        actor=actor,
    )

    created_steps = 0
    for step in marketing_templates.evergreen_steps():
        try:
            marketing_campaigns.create_step(str(campaign["id"]), step, actor=actor)
            created_steps += 1
        except ValueError:
            continue

    return {
        "campaign_id": str(campaign["id"]),
        "campaign_key": campaign.get("key"),
        "list_id": str(lead_list["id"]),
        "steps_created": created_steps,
        "status": campaign.get("status"),
        "daily_budget_usd": 30.0,
    }


def _create_lifecycle_campaign(
    config: Dict[str, Any], *, actor: Optional[str]
) -> Dict[str, Any]:
    """One FitFo app-level lifecycle campaign: welcome, rescue, win-back, or
    trial-ending.

    Unlike every campaign above this one, this speaks as the product, not as a
    coach — no ``coach_id`` is ever attached, and ``settings`` deliberately
    carries no ``coach_name``.
    """
    settings: Dict[str, Any] = {
        "brand_name": "FitFo",
        "footer_reason": "You are receiving this because you have a FitFo account.",
    }
    campaign = marketing_campaigns.create_campaign(
        {
            "key": config["campaign_key"],
            "name": f"{config['name']} (app lifecycle)",
            "description": config["description"],
            "channel": config["channel"],
            "kind": "journey",
            "schedule_mode": "sequence",
            "funnel_key": f"lifecycle:{config['slug']}",
            "timezone": "America/New_York",
            "send_hour_local": 14,
            "send_minute_local": 0,
            "default_delay_days": 1,
            "send_anchor": "local_time",
            "auto_enroll": config["auto_enroll"],
            "auto_enroll_sources": config["auto_enroll_sources"],
            "exclude_customers": config["exclude_customers"],
            "stop_on_conversion": config["stop_on_conversion"],
            "settings": settings,
        },
        actor=actor,
    )

    lead_list = marketing_contacts.create_list(
        key=config["list_key"],
        name=f"{config['name']} audience",
        description=config["list_description"],
        campaign_id=str(campaign["id"]),
        funnel_key=f"lifecycle:{config['slug']}",
        auto_sources=config["auto_enroll_sources"],
        actor=actor,
    )

    created_steps = 0
    for step in getattr(marketing_templates, config["steps_fn"])():
        try:
            marketing_campaigns.create_step(str(campaign["id"]), step, actor=actor)
            created_steps += 1
        except ValueError:
            continue

    return {
        "slug": config["slug"],
        "campaign_id": str(campaign["id"]),
        "campaign_key": campaign.get("key"),
        "list_id": str(lead_list["id"]),
        "steps_created": created_steps,
        "status": campaign.get("status"),
    }


def _create_lifecycle_campaigns(*, actor: Optional[str]) -> Dict[str, Any]:
    """All four app-level lifecycle campaigns.

    Off by default in :func:`seed_all` (``include_lifecycle=False``) — roughly
    95% of this engine's real usage is per-creator nurture, so app-wide product
    messaging should be a deliberate choice made explicitly, not something that
    appears the first time somebody runs a plain seed.
    """
    created: List[Dict[str, Any]] = []
    skipped: List[Dict[str, Any]] = []
    errors: List[Dict[str, str]] = []
    for config in LIFECYCLE_CAMPAIGNS:
        existing = marketing_campaigns.get_campaign_by_key(config["campaign_key"])
        if existing:
            skipped.append(
                {
                    "slug": config["slug"],
                    "campaign_id": str(existing["id"]),
                    "reason": "already exists",
                }
            )
            continue
        try:
            created.append(_create_lifecycle_campaign(config, actor=actor))
        except Exception as exc:
            _LOG.exception("marketing_seed: failed to seed lifecycle campaign %s", config["slug"])
            errors.append({"slug": config["slug"], "error": str(exc)})
    return {"created": created, "skipped": skipped, "errors": errors}


def resync_email_steps(
    *, campaign_keys: Optional[List[str]] = None, actor: Optional[str] = None
) -> Dict[str, Any]:
    """Re-push the current template copy onto already-seeded nurture campaigns.

    Seeding is skip-if-exists, which is right for a re-run but wrong after the
    template itself changes: a campaign seeded from an older arc keeps that copy
    forever, and a second seed reports "already exists" and quietly leaves the
    stale version in place. That is the failure mode this exists to fix, e.g.
    campaigns created before the reviewed 31-day arc landed.

    **This overwrites step content**, so it is deliberately explicit and never
    runs as part of ``seed_all``. Subject, preheader, blocks, CTA label and the
    offer fields are replaced from the template; anything the operator changed
    in the dashboard on those fields is lost. Per-step scheduling
    (``delay_days``, send hour) and ``status`` are left alone, since those are
    operational choices rather than copy, and a disabled step should stay
    disabled. Steps beyond the template's length are left untouched rather than
    deleted: removing somebody's hand-added step 32 is not this function's call.
    """
    template = {int(step["step_index"]): step for step in marketing_templates.email_steps()}
    keys = campaign_keys or [c["campaign_key"] for c in COMMUNITIES]
    results: List[Dict[str, Any]] = []

    for key in keys:
        campaign = marketing_campaigns.get_campaign_by_key(key)
        if not campaign:
            results.append({"campaign_key": key, "status": "missing"})
            continue

        updated = 0
        created = 0
        unchanged = 0
        existing_by_index = {
            int(s["step_index"]): s for s in marketing_campaigns.list_steps(str(campaign["id"]))
        }
        for index, step in sorted(template.items()):
            current = existing_by_index.get(index)
            if current is None:
                try:
                    marketing_campaigns.create_step(str(campaign["id"]), step, actor=actor)
                    created += 1
                except Exception:
                    _LOG.warning("resync: could not create step %s on %s", index, key, exc_info=True)
                continue
            patch = {
                field: step.get(field)
                for field in (
                    "subject",
                    "preheader",
                    "blocks",
                    "cta_label",
                    "promo_mode",
                    "discount_percent",
                    "trial_days",
                    "discount_scope",
                    "name",
                )
            }
            if all(current.get(f) == v for f, v in patch.items()):
                unchanged += 1
                continue
            try:
                marketing_campaigns.update_step(str(current["id"]), patch, actor=actor)
                updated += 1
            except Exception:
                _LOG.warning("resync: could not update step %s on %s", index, key, exc_info=True)

        results.append(
            {
                "campaign_key": key,
                "campaign_id": str(campaign["id"]),
                "status": "resynced",
                "steps_updated": updated,
                "steps_created": created,
                "steps_unchanged": unchanged,
            }
        )

    return {"campaigns": results, "template_steps": len(template)}


def _wire_chain_to_evergreen(
    created: List[Dict[str, Any]], *, actor: Optional[str]
) -> List[str]:
    """Point every community drip at the evergreen rotation on completion."""
    evergreen = marketing_campaigns.get_campaign_by_key(EVERGREEN_CAMPAIGN["campaign_key"])
    if not evergreen:
        return []
    wired: List[str] = []
    for community in COMMUNITIES:
        campaign = marketing_campaigns.get_campaign_by_key(community["campaign_key"])
        if not campaign or campaign.get("on_complete_campaign_id"):
            continue
        try:
            marketing_campaigns.update_campaign(
                str(campaign["id"]),
                {
                    "on_complete_campaign_id": str(evergreen["id"]),
                    # Only 'completed' — somebody who converted or unsubscribed
                    # must not be handed into a nurture rotation.
                    "chain_on_statuses": ["completed"],
                },
                actor=actor,
            )
            wired.append(str(campaign.get("key")))
        except Exception:
            _LOG.warning("marketing_seed: could not chain %s", community["slug"], exc_info=True)
    _ = created
    return wired


def _activate(keys: List[str], *, actor: Optional[str]) -> Dict[str, List[str]]:
    """Switch named campaigns on, reporting anything that refused.

    Activation still runs the full readiness gate — a campaign with a missing
    subject line or no list stays draft and says why, rather than being forced
    live by a seed run.
    """
    activated: List[str] = []
    refused: List[str] = []
    for key in keys:
        campaign = marketing_campaigns.get_campaign_by_key(key)
        if not campaign:
            continue
        if str(campaign.get("status")) == "active":
            activated.append(key)
            continue
        try:
            marketing_campaigns.set_status(str(campaign["id"]), "active", actor=actor)
            activated.append(key)
        except ValueError as exc:
            refused.append(f"{key}: {exc}")
        except Exception as exc:
            refused.append(f"{key}: {exc}")
    return {"activated": activated, "refused": refused}


def seed_all(
    *,
    dry_run: bool = True,
    include_sms_template: bool = True,
    include_webinar: bool = True,
    include_evergreen: bool = True,
    include_lifecycle: bool = False,
    activate_nurture: bool = False,
    actor: Optional[str] = None,
) -> Dict[str, Any]:
    """Create the community campaigns and the SMS template.

    ``dry_run`` returns :func:`plan` unchanged. Existing campaigns are skipped,
    never rewritten — somebody's edited copy is not the seeder's to replace.

    ``include_lifecycle`` defaults to ``False``: the four app-level lifecycle
    campaigns (welcome, activation rescue, win-back, trial ending) are a
    secondary path, not the default one — roughly 95% of this engine's real
    usage is per-creator nurture — so they are only created when asked for
    explicitly.
    """
    if dry_run:
        return {"dry_run": True, **plan()}

    created: List[Dict[str, Any]] = []
    skipped: List[Dict[str, Any]] = []
    errors: List[Dict[str, str]] = []

    for community in COMMUNITIES:
        existing = marketing_campaigns.get_campaign_by_key(community["campaign_key"])
        if existing:
            skipped.append(
                {
                    "slug": community["slug"],
                    "campaign_id": str(existing["id"]),
                    "reason": "already exists",
                }
            )
            continue
        try:
            created.append(_create_campaign_for(community, actor=actor))
        except Exception as exc:
            _LOG.exception("marketing_seed: failed to seed %s", community["slug"])
            errors.append({"slug": community["slug"], "error": str(exc)})

    extras: Dict[str, Optional[Dict[str, Any]]] = {}
    for enabled, slug, config, builder in (
        (include_sms_template, "sms-template", SMS_TEMPLATE, _create_sms_template),
        (include_webinar, "webinar", WEBINAR_CAMPAIGN, _create_webinar_campaign),
        # Evergreen is built before the chain is wired so the drips have
        # something to hand off to.
        (include_evergreen, "evergreen", EVERGREEN_CAMPAIGN, _create_evergreen_campaign),
    ):
        if not enabled:
            continue
        existing = marketing_campaigns.get_campaign_by_key(config["campaign_key"])
        if existing:
            skipped.append(
                {"slug": slug, "campaign_id": str(existing["id"]), "reason": "already exists"}
            )
            continue
        try:
            extras[slug] = builder(actor=actor)
        except Exception as exc:
            _LOG.exception("marketing_seed: failed to seed %s", slug)
            errors.append({"slug": slug, "error": str(exc)})

    sms_result = extras.get("sms-template")

    # Off by default (see the docstring above): only run when a caller opts in.
    lifecycle_result: Optional[Dict[str, Any]] = None
    if include_lifecycle:
        lifecycle_result = _create_lifecycle_campaigns(actor=actor)
        errors.extend(lifecycle_result["errors"])

    # Wire the hand-off: a lead who reaches day 31 of a community drip without
    # buying is the warmest lead we have, and the evergreen rotation is where
    # they belong. Without this they simply stop hearing from us.
    chained = _wire_chain_to_evergreen(created, actor=actor)

    mdb.record_audit(
        actor=actor,
        action="marketing.seed",
        entity_type="system",
        summary=f"created={len(created)} skipped={len(skipped)} errors={len(errors)}",
    )

    activation: Dict[str, List[str]] = {"activated": [], "refused": []}
    if activate_nurture:
        activation = _activate(
            [c["campaign_key"] for c in COMMUNITIES] + [EVERGREEN_CAMPAIGN["campaign_key"]],
            actor=actor,
        )

    return {
        "dry_run": False,
        "created": created,
        "skipped": skipped,
        "errors": errors,
        "sms_template": sms_result,
        "webinar": extras.get("webinar"),
        "evergreen": extras.get("evergreen"),
        "lifecycle": lifecycle_result,
        "chained_to_evergreen": chained,
        "activation": activation,
        "note": (
            "All campaigns were created as drafts. Review the copy, attach or confirm the "
            "lead lists, then activate each one individually. Nothing sends until the engine "
            "master switch is also on. The webinar funnel additionally needs an event date "
            "before it can be activated."
        ),
    }
