"""Seed the per-community nurture campaigns and the SMS template.

Creates one 31-day email campaign per community — Jacob & Nuno, Jesse, Gabe,
Nirv — each with its own lead list, its own copy, and its own schedule, plus a
31-step SMS template campaign that is deliberately left in ``draft``.

Everything created here starts as a **draft**. Seeding never sends anything and
never activates anything; switching a campaign on is a separate, explicitly
confirmed action in the dashboard. Re-running is safe: campaigns are matched by
key and existing ones are reported rather than duplicated or overwritten, so a
seed run can never clobber copy somebody has since edited.

Communities are resolved through ``coaching_coaches.handle``. Where no coach row
exists (Nirv has a creator handle but no coaching storefront at time of
writing), the campaign is still created as a list-only campaign — it can send
email perfectly well; it just cannot mint per-coach promo codes until a coach
row exists. The plan endpoint reports exactly which ones are in that state
rather than failing silently.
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
                "steps": len(marketing_templates.EMAIL_ARC),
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

    return {
        "communities": entries,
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
            "send_hour_local": 14,
            "send_minute_local": 0,
            "default_delay_days": 1,
            "send_anchor": "local_time",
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


def seed_all(
    *,
    dry_run: bool = True,
    include_sms_template: bool = True,
    include_webinar: bool = True,
    include_evergreen: bool = True,
    actor: Optional[str] = None,
) -> Dict[str, Any]:
    """Create the community campaigns and the SMS template.

    ``dry_run`` returns :func:`plan` unchanged. Existing campaigns are skipped,
    never rewritten — somebody's edited copy is not the seeder's to replace.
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

    mdb.record_audit(
        actor=actor,
        action="marketing.seed",
        entity_type="system",
        summary=f"created={len(created)} skipped={len(skipped)} errors={len(errors)}",
    )

    return {
        "dry_run": False,
        "created": created,
        "skipped": skipped,
        "errors": errors,
        "sms_template": sms_result,
        "webinar": extras.get("webinar"),
        "evergreen": extras.get("evergreen"),
        "note": (
            "All campaigns were created as drafts. Review the copy, attach or confirm the "
            "lead lists, then activate each one individually. Nothing sends until the engine "
            "master switch is also on. The webinar funnel additionally needs an event date "
            "before it can be activated."
        ),
    }
