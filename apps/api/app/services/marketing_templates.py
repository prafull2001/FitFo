"""Seed content for the community nurture campaigns.

One 31-day arc, expressed as data rather than as 31 Python modules. The old
drip put each day in ``services/drip_days/day_NN.py``, which meant editing a
subject line was a deploy and there was exactly one sequence for everybody.
Here the same arc is a list of dictionaries that the seeder turns into editable
block documents — one copy per community, each independently editable in the
dashboard afterwards.

Copy is written against merge tags (``{{coach_name}}``, ``{{brand_name}}``,
``{{first_name}}``) so the same arc reads correctly for a solo coach and for
the Jacob & Nuno duo. The offer ladder matches
``coaching_drip_offers._offer``: nothing on day 1, 10% on day 2, 25% from day 3,
a trial added on day 5, then a steady 25% — always first month only, so a
coach's recurring revenue is never discounted.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

# (discount_percent, trial_days) per day. Index 0 is day 1.
OFFER_LADDER: Tuple[Tuple[int, int], ...] = (
    (0, 0),    # day 1  — welcome, no pitch
    (10, 0),   # day 2
    (25, 0),   # day 3
    (25, 0),   # day 4
    (25, 3),   # day 5  — trial added
) + tuple((25, 0) for _ in range(26))  # days 6-31 hold at 25%


def offer_for_day(day: int) -> Tuple[int, int]:
    index = max(1, min(int(day), len(OFFER_LADDER))) - 1
    return OFFER_LADDER[index]


# Each entry becomes one step. ``bullets`` renders as a checklist, ``quote``
# as a pull quote, ``callout`` as a boxed note. Anything omitted is skipped.
EMAIL_ARC: Tuple[Dict[str, Any], ...] = (
    {
        "day": 1,
        "subject": "here's what happens next",
        "preheader": "No pitch today. Just what coaching with {{coach_name}} actually looks like.",
        "headline": "You raised your hand. Here's what happens next.",
        "body": [
            "Hey {{first_name}}, you asked about coaching. Here is what happens from here, plainly.",
        ],
        "bullets": [
            "A training plan built around your goals, not a generic template.",
            "Regular check-ins, so the plan adjusts as your life does.",
            "Direct access to your coach when something needs to change.",
        ],
        "closing": [
            "You will hear from {{brand_name}} every so often between now and whenever you are "
            "ready. No pressure — just a clearer picture of what training with {{coach_name}} "
            "is actually like.",
        ],
        "cta": "Take a look",
    },
    {
        "day": 2,
        "subject": "what you actually get",
        "preheader": "The full list, no marketing language.",
        "headline": "What is actually included",
        "body": ["Not a PDF. Not a spreadsheet somebody sold to a thousand people."],
        "bullets": [
            "A programme written for your schedule, equipment and injury history.",
            "Weekly adjustments based on what you actually lifted.",
            "Nutrition targets you can hit on a normal week.",
            "Video form review whenever you want it.",
            "Your coach in your pocket, not a chatbot.",
        ],
        "cta": "See the full breakdown",
    },
    {
        "day": 3,
        "subject": "why the last plan stopped working",
        "preheader": "It probably was not discipline.",
        "headline": "The plan did not fail because you did",
        "body": [
            "Most programmes are written once and never touched again. They cannot know that "
            "you slept four hours, that your shoulder is complaining, or that week three was a "
            "work trip.",
            "So they carry on prescribing the same thing, and eventually you stop — and blame "
            "yourself for something the plan did.",
        ],
        "callout": {
            "title": "The difference",
            "text": "A coached plan changes every week based on what actually happened last week.",
        },
        "cta": "See how it adjusts",
    },
    {
        "day": 4,
        "subject": "how {{coach_name}} builds your first block",
        "preheader": "Goals, schedule, equipment, history — in that order.",
        "headline": "How your first training block gets built",
        "body": ["Before anything is written, four things get established:"],
        "bullets": [
            "What you actually want — a number, a look, a lift, or all three.",
            "How many days you can genuinely train, not how many you wish you could.",
            "What equipment you have on a bad week, not a good one.",
            "Every injury and every movement that has ever hurt.",
        ],
        "closing": [
            "Then the block gets written. Not before.",
        ],
        "cta": "Start yours",
    },
    {
        "day": 5,
        "subject": "try it for three days",
        "preheader": "A trial, so you do not have to take our word for it.",
        "headline": "Do not take our word for it",
        "body": [
            "There is a three-day trial on the link below. Real plan, real coach, real check-in "
            "— not a demo.",
            "If it is not for you, nothing happens. If it is, the discount below carries over.",
        ],
        "cta": "Start the trial",
    },
    {
        "day": 6,
        "subject": "the first 30 days",
        "preheader": "What month one usually looks like.",
        "headline": "What the first month usually looks like",
        "body": ["Week by week, for most people:"],
        "bullets": [
            "Week 1 — learn the movements, set honest starting weights.",
            "Week 2 — the sessions start feeling like yours.",
            "Week 3 — first real progression, and the first plan adjustment.",
            "Week 4 — a check-in with numbers you can actually see move.",
        ],
        "cta": "See the plan",
    },
    {
        "day": 7,
        "subject": "three days a week is enough",
        "preheader": "If you have three hours, you have enough.",
        "headline": "You do not need six days a week",
        "body": [
            "The single most common reason people put this off is time. Three focused sessions "
            "a week, done properly, beat six rushed ones — and they survive contact with a real "
            "calendar.",
            "Tell us the days you actually have. The plan is written around those.",
        ],
        "cta": "Build it around my week",
    },
    {
        "day": 8,
        "subject": "nutrition without weighing everything",
        "preheader": "Targets you can hit on a Tuesday.",
        "headline": "Nutrition that survives a normal week",
        "body": [
            "Nobody weighs rice forever. The targets you get are ones you can hit at a "
            "restaurant, on a work trip, and at your mum's house.",
        ],
        "bullets": [
            "Protein and calorie targets, not a rigid meal plan.",
            "Swaps for the meals you already eat.",
            "A plan for the weekend, not a rule you will break.",
        ],
        "cta": "See how it works",
    },
    {
        "day": 9,
        "subject": "what a check-in is",
        "preheader": "Fifteen minutes that changes the next week.",
        "headline": "What actually happens in a check-in",
        "body": [
            "You send what happened: the lifts, the weight, the sleep, the week you had. "
            "{{coach_name}} reads it and changes next week accordingly.",
            "That is the whole loop, and it is the part a PDF cannot do.",
        ],
        "cta": "See a real check-in",
    },
    {
        "day": 10,
        "subject": "progress is not a straight line",
        "preheader": "And a plan that expects it to be will break.",
        "headline": "Progress is not linear, and the plan should know that",
        "body": [
            "Some weeks nothing moves. That is normal, and it is information — not a reason to "
            "start over with a different programme.",
            "What changes is the next block, based on the evidence.",
        ],
        "quote": {
            "text": "I stopped restarting every six weeks. That was the whole difference.",
            "author": "A {{brand_name}} client",
        },
        "cta": "See the approach",
    },
    {
        "day": 11,
        "subject": "the app and the coach",
        "preheader": "One does the tracking. One does the thinking.",
        "headline": "The app tracks. The coach decides.",
        "body": [
            "Your sessions, lifts and progress live in the FitFo app, so nothing has to be "
            "remembered or retyped.",
            "{{coach_name}} sees all of it, and uses it to write the next block. The software "
            "does the admin so the coaching can be coaching.",
        ],
        "cta": "See it in the app",
    },
    {
        "day": 12,
        "subject": "you are not too out of shape for this",
        "preheader": "Everybody starts from where they are.",
        "headline": "There is no minimum standard to start",
        "body": [
            "The plan starts where you are, not where you think you should be. That is the "
            "entire point of it being written for you.",
            "Nobody is judging the starting weights. They are just the first data point.",
        ],
        "cta": "Start where you are",
    },
    {
        "day": 13,
        "subject": "week one, hour by hour",
        "preheader": "Exactly what the first seven days involve.",
        "headline": "Your first week, in detail",
        "body": ["From signing up to your first check-in:"],
        "bullets": [
            "Day 1 — a short intake: goals, schedule, equipment, injuries.",
            "Day 2 — your plan lands in the app.",
            "Day 3 — first session, with video demos for anything new.",
            "Day 7 — first check-in, first adjustment.",
        ],
        "cta": "Start week one",
    },
    {
        "day": 14,
        "subject": "two weeks in",
        "preheader": "What people say at the fourteen-day mark.",
        "headline": "What two weeks in usually feels like",
        "body": [
            "The novelty is gone and the habit has not fully formed. This is the week most "
            "solo plans get abandoned — and the week having a coach matters most.",
            "It is also the week the first real progression usually shows up.",
        ],
        "cta": "See what changes",
    },
    {
        "day": 15,
        "subject": "if you have tried coaching before",
        "preheader": "And it did not work.",
        "headline": "You have tried coaching before",
        "body": ["If it did not work last time, it was probably one of these:"],
        "bullets": [
            "The plan was a template with your name at the top.",
            "The coach went quiet after week two.",
            "You were handed an app and left to it.",
        ],
        "closing": [
            "Those are fair reasons to be sceptical. Ask about any of them directly — a straight "
            "answer is the least you should get before paying for anything.",
        ],
        "cta": "Ask {{coach_name}} directly",
    },
    {
        "day": 16,
        "subject": "what this costs, honestly",
        "preheader": "Compared with what you are probably already spending.",
        "headline": "What it costs, next to what you already spend",
        "body": [
            "A personal trainer is typically £50-£80 an hour, and you get an hour. A gym "
            "membership is cheap and comes with no plan at all.",
            "Coaching sits in between: the thinking of a trainer, spread across every session "
            "you do, for a fraction of the hourly rate.",
        ],
        "cta": "See the pricing",
    },
    {
        "day": 17,
        "subject": "training around an injury",
        "preheader": "Working around it, not through it.",
        "headline": "An injury is not a reason to wait",
        "body": [
            "Almost everybody has something — a shoulder, a lower back, a knee. The plan is "
            "written around it from day one, and the substitutions are chosen deliberately.",
            "Waiting until you are pain-free usually means waiting forever.",
        ],
        "cta": "Tell us about it",
    },
    {
        "day": 18,
        "subject": "how your split gets chosen",
        "preheader": "Upper/lower, push/pull, full body — and why.",
        "headline": "Why you get the split you get",
        "body": [
            "Three days usually means full body. Four means upper/lower. Five or six opens up "
            "push/pull/legs.",
            "The split follows the schedule, not the other way round — a great split you cannot "
            "attend is worse than a decent one you can.",
        ],
        "cta": "See your split",
    },
    {
        "day": 19,
        "subject": "what gets measured",
        "preheader": "And what deliberately does not.",
        "headline": "What we track, and what we ignore",
        "body": [
            "Lifts, bodyweight trend, sleep, and how the sessions felt. That is enough to make "
            "good decisions.",
            "Daily weight fluctuation, single bad sessions and scale numbers in isolation get "
            "deliberately ignored — reacting to noise is how plans get wrecked.",
        ],
        "cta": "See the numbers",
    },
    {
        "day": 20,
        "subject": "programme hopping",
        "preheader": "The most expensive habit in training.",
        "headline": "The most expensive habit in training",
        "body": [
            "Six weeks on one programme, then a new one because progress slowed. Then another.",
            "Nothing gets a chance to work. The fix is not a better programme — it is somebody "
            "watching the data and changing one variable at a time.",
        ],
        "cta": "Stop starting over",
    },
    {
        "day": 21,
        "subject": "a realistic day of eating",
        "preheader": "Not chicken and broccoli.",
        "headline": "What a day actually looks like",
        "body": [
            "Normal food, in amounts that hit your targets. Coffee, a real lunch, dinner with "
            "whoever you eat dinner with.",
            "If a plan requires a different life to follow, it is the wrong plan.",
        ],
        "cta": "See the targets",
    },
    {
        "day": 22,
        "subject": "travel and holidays",
        "preheader": "The plan comes with you.",
        "headline": "Travel does not have to reset anything",
        "body": [
            "Hotel gym, no gym, a week away — there is a version of the week for each. You tell "
            "{{coach_name}} in advance and the week gets rewritten.",
            "Consistency is not perfection. It is having a plan for the imperfect weeks.",
        ],
        "cta": "See how it flexes",
    },
    {
        "day": 23,
        "subject": "sleep is part of the plan",
        "preheader": "The cheapest performance upgrade there is.",
        "headline": "Sleep does more than another set will",
        "body": [
            "Recovery is where training turns into results. Short sleep shows up as stalled "
            "lifts long before it shows up as tiredness.",
            "It gets tracked alongside the lifts for exactly that reason.",
        ],
        "cta": "See the whole picture",
    },
    {
        "day": 24,
        "subject": "where you would actually land",
        "preheader": "Strength standards, without the ego.",
        "headline": "Where you would land in six months",
        "body": [
            "Given your starting point and a realistic number of sessions a week, the range is "
            "predictable. Not guaranteed — predictable.",
            "Ask for the honest version. You will get it.",
        ],
        "cta": "Get the honest version",
    },
    {
        "day": 25,
        "subject": "the five questions we get most",
        "preheader": "Answered plainly.",
        "headline": "The five questions everybody asks",
        "body": ["Short answers:"],
        "bullets": [
            "Do I need a gym? No, but the plan is better with one.",
            "How long until I see something? Four to six weeks, usually.",
            "Can I cancel? Yes, any time.",
            "Do I have to track food? No, but the results come faster if you do at first.",
            "Will it be too hard? It starts where you are.",
        ],
        "cta": "Ask a sixth",
    },
    {
        "day": 26,
        "subject": "if it is not working",
        "preheader": "What happens then.",
        "headline": "What happens if it is not working",
        "body": [
            "You say so, and the plan changes. That is the whole answer.",
            "Nothing here requires you to stay in something that is not producing anything. "
            "Cancel whenever you like.",
        ],
        "cta": "See the terms",
    },
    {
        "day": 27,
        "subject": "six months later",
        "preheader": "What sticking with one plan does.",
        "headline": "Six months of one plan",
        "body": [
            "Not six months of six plans. One plan, adjusted twenty-six times.",
            "That is what the people with results actually did, and it is much less dramatic "
            "than it sounds.",
        ],
        "quote": {
            "text": "It was boring, honestly. It just kept working.",
            "author": "A {{brand_name}} client",
        },
        "cta": "Start the six months",
    },
    {
        "day": 28,
        "subject": "another year the same",
        "preheader": "The actual alternative.",
        "headline": "The cost of another year like the last one",
        "body": [
            "Doing nothing is a decision with a price too. It is just paid in twelve months "
            "rather than up front.",
            "Whenever you are ready, the plan is written the same day.",
        ],
        "cta": "Start now",
    },
    {
        "day": 29,
        "subject": "everything included, one more time",
        "preheader": "The full list, in one place.",
        "headline": "Everything included",
        "body": ["In one place, so nothing is a surprise:"],
        "bullets": [
            "A plan written for you and rewritten every week.",
            "Nutrition targets that fit a normal week.",
            "Check-ins with a human who read your data.",
            "Form review whenever you want it.",
            "Everything tracked in the FitFo app.",
            "Cancel any time.",
        ],
        "cta": "Get started",
    },
    {
        "day": 30,
        "subject": "timing",
        "preheader": "About starting now rather than in January.",
        "headline": "There is no better month than this one",
        "body": [
            "Every start date that is not today has the same problem: it is not today.",
            "The plan takes a day to write. The first session is the day after that.",
        ],
        "cta": "Start this week",
    },
    {
        "day": 31,
        "subject": "last one from us",
        "preheader": "The door stays open.",
        "headline": "Last note from us",
        "body": [
            "This is the final email in this sequence — you will not hear from us daily after "
            "today.",
            "If the timing was wrong, that is genuinely fine. The link below works whenever you "
            "want it, and {{coach_name}} will answer a straight question any time.",
        ],
        "cta": "Whenever you are ready",
    },
)


# 31 SMS messages, all plain ASCII and sized to stay inside one 160-character
# GSM-7 segment *after* merge tags expand — the budget assumes the longest real
# link this system produces (the Jacob & Nuno storefront path plus a 10-char
# promo code, ~61 characters). Carriers bill per segment, so a message that
# quietly becomes two costs double for the life of the campaign.
#
# The brand name leads, per carrier rules, and message 1 carries the opt-out
# disclosure. Kept deliberately shorter than the email arc: a text is an
# interruption, an email is an invitation.
SMS_ARC: Tuple[Dict[str, Any], ...] = (
    {"day": 1, "body": "FitFo: Thanks for asking about coaching. Here is what it looks like: {{cta_url}} Reply STOP to opt out."},
    {"day": 2, "body": "FitFo: Your plan would be written around your schedule, not a template. Details: {{cta_url}}"},
    {"day": 3, "body": "FitFo: Most plans fail because they never change. Yours would change weekly. {{cta_url}}"},
    {"day": 4, "body": "FitFo: Goals, schedule, equipment, injuries. That is what {{coach_name}} needs first. {{cta_url}}"},
    {"day": 5, "body": "FitFo: 3-day trial is open, real plan and a real coach. {{cta_url}}"},
    {"day": 6, "body": "FitFo: Week 1 you learn the lifts. Week 4 you see the numbers move. {{cta_url}}"},
    {"day": 7, "body": "FitFo: Three sessions a week is enough if they are the right three. {{cta_url}}"},
    {"day": 8, "body": "FitFo: Nutrition targets you can hit at a restaurant, not a meal plan. {{cta_url}}"},
    {"day": 9, "body": "FitFo: A check-in is 15 minutes and it changes your whole next week. {{cta_url}}"},
    {"day": 10, "body": "FitFo: Flat weeks are normal. They are data, not a reason to start over. {{cta_url}}"},
    {"day": 11, "body": "FitFo: The app does the tracking so {{coach_name}} can do the coaching. {{cta_url}}"},
    {"day": 12, "body": "FitFo: There is no minimum fitness level to start. The plan starts where you are. {{cta_url}}"},
    {"day": 13, "body": "FitFo: Sign up today, plan tomorrow, first session the day after. {{cta_url}}"},
    {"day": 14, "body": "FitFo: Week two is where solo plans get dropped. That is where a coach earns it. {{cta_url}}"},
    {"day": 15, "body": "FitFo: Tried coaching before and got a template? Ask {{coach_name}} directly. {{cta_url}}"},
    {"day": 16, "body": "FitFo: Cheaper than a trainer, and you get the thinking on every session. {{cta_url}}"},
    {"day": 17, "body": "FitFo: Got a dodgy shoulder or knee? The plan is built around it from day one. {{cta_url}}"},
    {"day": 18, "body": "FitFo: Your split follows your schedule, not the other way round. {{cta_url}}"},
    {"day": 19, "body": "FitFo: We track lifts, weight trend and sleep. We ignore the daily noise. {{cta_url}}"},
    {"day": 20, "body": "FitFo: Programme hopping is the most expensive habit in training. {{cta_url}}"},
    {"day": 21, "body": "FitFo: Normal food, in amounts that hit your targets. That is the plan. {{cta_url}}"},
    {"day": 22, "body": "FitFo: Travelling next week? Tell us and the week gets rewritten. {{cta_url}}"},
    {"day": 23, "body": "FitFo: Short sleep stalls lifts before it makes you tired. We track it. {{cta_url}}"},
    {"day": 24, "body": "FitFo: Want an honest six-month projection from your starting point? Ask. {{cta_url}}"},
    {"day": 25, "body": "FitFo: Need a gym? No. Can you cancel? Yes, any time. More: {{cta_url}}"},
    {"day": 26, "body": "FitFo: If it is not working you say so and the plan changes. That is it. {{cta_url}}"},
    {"day": 27, "body": "FitFo: One plan adjusted 26 times beats six plans abandoned. {{cta_url}}"},
    {"day": 28, "body": "FitFo: Another year the same costs more than this does. {{cta_url}}"},
    {"day": 29, "body": "FitFo: Plan, nutrition, check-ins, form review, cancel any time. {{cta_url}}"},
    {"day": 30, "body": "FitFo: The plan takes a day to write. There is no better month than this one. {{cta_url}}"},
    {"day": 31, "body": "FitFo: Last text from us. The door stays open whenever you are ready. {{cta_url}}"},
)


def build_email_blocks(entry: Dict[str, Any], *, include_offer: bool) -> List[Dict[str, Any]]:
    """Turn one arc entry into a block document the visual editor can open."""
    blocks: List[Dict[str, Any]] = [
        {"type": "heading", "text": entry["headline"], "level": 2},
    ]
    for paragraph in entry.get("body") or []:
        blocks.append({"type": "text", "text": paragraph})
    if entry.get("bullets"):
        blocks.append({"type": "list", "style": "check", "items": list(entry["bullets"])})
    if entry.get("callout"):
        blocks.append(
            {
                "type": "callout",
                "title": entry["callout"].get("title"),
                "text": entry["callout"].get("text"),
            }
        )
    if entry.get("quote"):
        blocks.append(
            {
                "type": "quote",
                "text": entry["quote"].get("text"),
                "author": entry["quote"].get("author"),
            }
        )
    for paragraph in entry.get("closing") or []:
        blocks.append({"type": "text", "text": paragraph})
    if include_offer:
        blocks.append(
            {
                "type": "promo",
                "headline": "{{discount}} off your first month",
                "code": "{{promo_code}}",
                "terms": "First month only. Applied automatically with the link below.",
                # Show the full price struck through next to the discounted one,
                # the way the old drip's offer card did. The two price fields are
                # authored as merge tags for the same reason `code` is: the block
                # is per-campaign but the numbers are per-coach, so they have to
                # resolve at send time rather than be baked in at seed time.
                "show_price": True,
                "price": "{{price}}",
                "discounted_price": "{{discounted_price}}",
            }
        )
    blocks.append({"type": "button", "label": entry.get("cta") or "See coaching", "url": "{{cta_url}}"})
    return blocks


def email_steps() -> List[Dict[str, Any]]:
    """The 31 email steps, ready to insert.

    Content comes from :mod:`app.services.drip_arc`, which is the reviewed and
    approved copy ported out of the old ``services/drip_days/`` modules.
    ``EMAIL_ARC`` below is the earlier draft arc; it is kept only because the
    SMS template and the existing tests still reference it, and it is no longer
    what gets seeded. Having two 31-email sets seeded from one function is
    exactly the confusion this indirection exists to prevent.
    """
    from app.services.drip_arc import DRIP_ARC

    steps: List[Dict[str, Any]] = []
    for entry in DRIP_ARC:
        day = int(entry["day"])
        discount, trial = offer_for_day(day)
        steps.append(
            {
                "step_index": day,
                "channel": "email",
                "name": f"Day {day}",
                "delay_days": 1,
                "subject": entry["subject"],
                "preheader": entry.get("preheader"),
                "blocks": build_email_blocks(entry, include_offer=discount > 0),
                "promo_mode": "derived" if discount > 0 else "none",
                "discount_percent": discount or None,
                "trial_days": trial or None,
                "discount_scope": "first_month",
                "cta_label": entry.get("cta"),
                "status": "enabled",
            }
        )
    return steps


def sms_steps() -> List[Dict[str, Any]]:
    """The 31 SMS steps for the template campaign."""
    steps: List[Dict[str, Any]] = []
    for entry in SMS_ARC:
        day = int(entry["day"])
        discount, trial = offer_for_day(day)
        steps.append(
            {
                "step_index": day,
                "channel": "sms",
                "name": f"Day {day}",
                "delay_days": 1,
                "sms_body": entry["body"],
                "sms_message_type": "auto",
                "promo_mode": "derived" if discount > 0 else "none",
                "discount_percent": discount or None,
                "trial_days": trial or None,
                "discount_scope": "first_month",
                "status": "enabled",
            }
        )
    return steps


# ---------------------------------------------------------------------------
# Webinar funnel (event mode)
# ---------------------------------------------------------------------------
#
# Offsets are minutes relative to the event. The shape is the one every
# high-converting webinar back-end converges on, and each touch earns its place:
#
#   0        instant double-touch — confirms both channels work while intent is
#            at its peak. A registration that never gets a confirmation is a
#            registration you cannot reach later.
#   -1440    24-hour reminder. Deliberately sells nothing: it re-states the
#            problem they registered to solve. Pitching here suppresses show-up.
#   -360     morning-of, while the day is still being planned.
#   -60/-15  the countdown. Short, one job: open the link.
#   0        "we're live".
#   +15      the recovery touch. People who miss the start assume the boat has
#            sailed; this is the single highest-yield message in the funnel.
#   +1d/+2d/+3d  the replay sequence, gated to no-shows. Most of the revenue in
#            a webinar funnel comes from people who never attended live.

WEBINAR_ARC: Tuple[Dict[str, Any], ...] = (
    {
        "offset_minutes": None,
        "name": "Instant confirmation",
        "channel": "email",
        "audience_filter": "all",
        "subject": "You're in — here's your link",
        "preheader": "Save this email. Everything you need is in it.",
        "headline": "You're registered",
        "body": [
            "Hey {{first_name}}, you're in. The session is "
            "\"From Saved Reels to Real Gains: how to turn any social media workout "
            "into a structured training plan\".",
            "One thing that will make the session far more useful: download FitFo "
            "before we start, so you can follow along on your own saved workouts "
            "instead of watching someone else's.",
        ],
        "bullets": [
            "Your join link is the button below — it works on phone or laptop.",
            "Bring two or three workouts you have saved and never done.",
            "Turn up on time; the first ten minutes are the part people quote.",
        ],
        "cta": "Save your join link",
    },
    {
        "offset_minutes": None,
        "name": "Instant confirmation (SMS)",
        "channel": "sms",
        "audience_filter": "all",
        "sms": "FitFo: You're registered. Save this link: {{cta_url}} Tip: get the app before we start. Reply STOP to opt out.",
    },
    {
        "offset_minutes": -1440,
        "name": "24 hours — why you signed up",
        "channel": "email",
        "audience_filter": "all",
        "subject": "tomorrow — and why you signed up",
        "preheader": "No pitch. Just the problem you registered to fix.",
        "headline": "Tomorrow. Here's the problem we're solving.",
        "body": [
            "You have saved workouts you have never done. Everybody has. They sit "
            "in a folder, and at the gym you do the same three things you always do.",
            "That gap — between the training you collect and the training you "
            "actually run — is the whole session. Nothing is for sale in it.",
        ],
        "cta": "Add it to your calendar",
    },
    {
        "offset_minutes": -1440,
        "name": "24 hours (SMS)",
        "channel": "sms",
        "audience_filter": "all",
        "sms": "FitFo: Tomorrow we turn your saved workouts into a real plan. Your link: {{cta_url}}",
    },
    {
        "offset_minutes": -360,
        "name": "Morning of",
        "channel": "email",
        "audience_filter": "all",
        "subject": "today — here's what it looks like",
        "preheader": "A messy saved clip, turned into a set-and-rep plan.",
        "headline": "Today. Here is the before and after.",
        "body": [
            "This is what we are doing live: a workout clip with no sets, no reps "
            "and no order goes in; a structured, logged session comes out.",
            "Bring the worst-organised workout you have saved. That is the one we "
            "want.",
        ],
        "cta": "Join later today",
    },
    {
        "offset_minutes": -60,
        "name": "One hour",
        "channel": "sms",
        "audience_filter": "all",
        "sms": "FitFo: We go live in 60 minutes. Grab your saved workouts. {{cta_url}}",
    },
    {
        "offset_minutes": -15,
        "name": "Fifteen minutes",
        "channel": "sms",
        "audience_filter": "all",
        "sms": "FitFo: 15 minutes. Opening the room now: {{cta_url}}",
    },
    {
        "offset_minutes": 0,
        "name": "We're live",
        "channel": "sms",
        "audience_filter": "all",
        "sms": "FitFo: We're live. Come in: {{cta_url}}",
    },
    {
        "offset_minutes": 0,
        "name": "We're live (email)",
        "channel": "email",
        "audience_filter": "all",
        "subject": "we're live now",
        "preheader": "Room is open.",
        "headline": "We're live",
        "body": ["The room is open. Come in — we start with the saved-workout breakdown."],
        "cta": "Join now",
    },
    {
        "offset_minutes": 15,
        "name": "Recovery — just started",
        "channel": "sms",
        "audience_filter": "no_show",
        "sms": "FitFo: We just started the breakdown - you have not missed it. Hop in: {{cta_url}}",
    },
    {
        "offset_minutes": 20,
        "name": "Recovery — just started (email)",
        "channel": "email",
        "audience_filter": "no_show",
        "subject": "you haven't missed it",
        "preheader": "We're 20 minutes in and the main part is still ahead.",
        "headline": "You have not missed it",
        "body": [
            "We are twenty minutes in and the part you registered for — turning a "
            "saved clip into a structured plan — is still ahead.",
            "People skip the whole thing because they think being late means being "
            "locked out. It does not. Come in.",
        ],
        "cta": "Join in progress",
    },
    {
        "offset_minutes": 1440,
        "name": "Replay 1 — the recording",
        "channel": "email",
        "audience_filter": "no_show",
        "subject": "the replay (48 hours)",
        "preheader": "You registered and could not make it. Here it is.",
        "headline": "Here's the replay",
        "body": [
            "You registered and could not make it — that is most people, and it is "
            "fine. The recording is below for the next 48 hours.",
            "The part worth your time starts about eleven minutes in.",
        ],
        "cta": "Watch the replay",
    },
    {
        "offset_minutes": 1440,
        "name": "Replay 1 (SMS)",
        "channel": "sms",
        "audience_filter": "no_show",
        "sms": "FitFo: Missed it? The replay is up for 48h: {{cta_url}}",
    },
    {
        "offset_minutes": 2880,
        "name": "Replay 2 — what it actually does",
        "channel": "email",
        "audience_filter": "no_show",
        "subject": "the three things we showed",
        "preheader": "Exercise parsing, set and rep tracking, and the coaching layer.",
        "headline": "The three things we showed",
        "body": ["If you only take one thing from the session, take these:"],
        "bullets": [
            "Any saved workout clip becomes a structured, ordered session.",
            "Sets, reps and weights get logged without typing them out.",
            "The plan adjusts around what you actually lifted.",
        ],
        "cta": "See it on your own workouts",
    },
    {
        "offset_minutes": 4320,
        "name": "Replay 3 — final call",
        "channel": "email",
        "audience_filter": "no_show",
        "subject": "last call on the webinar offer",
        "preheader": "The registrant offer closes tonight.",
        "headline": "Last call",
        "body": [
            "The offer we made on the session closes tonight. After that it goes "
            "back to standard pricing, and the replay comes down.",
            "If the timing is wrong, that is genuinely fine — but this is the last "
            "email about it.",
        ],
        "cta": "Take the offer",
    },
    {
        "offset_minutes": 4320,
        "name": "Replay 3 — final call (SMS)",
        "channel": "sms",
        "audience_filter": "no_show",
        "sms": "FitFo: Last call - the webinar offer and replay both close tonight. {{cta_url}}",
    },
)


def webinar_steps() -> List[Dict[str, Any]]:
    """The webinar funnel as event-mode steps, ordered by offset."""
    # NULL offset = "on registration", which is always the first thing that
    # happens, so it sorts ahead of every event-relative touch.
    ordered = sorted(
        WEBINAR_ARC,
        key=lambda entry: (
            entry["offset_minutes"] if entry["offset_minutes"] is not None else -10**9,
            entry["name"],
        ),
    )
    steps: List[Dict[str, Any]] = []
    for index, entry in enumerate(ordered, start=1):
        # Only the replay sequence carries an offer. Reminders that sell
        # suppress show-up rate, which is the entire point of the reminders.
        is_replay = (entry["offset_minutes"] or 0) >= 1440
        step: Dict[str, Any] = {
            "step_index": index,
            "name": entry["name"],
            "channel": entry["channel"],
            "offset_minutes": entry["offset_minutes"],
            "audience_filter": entry["audience_filter"],
            "promo_mode": "derived" if is_replay else "none",
            "discount_percent": 25 if is_replay else None,
            "discount_scope": "first_month",
            "status": "enabled",
        }
        if entry["channel"] == "sms":
            step["sms_body"] = entry["sms"]
            step["sms_message_type"] = "auto"
        else:
            step["subject"] = entry["subject"]
            step["preheader"] = entry.get("preheader")
            step["blocks"] = build_email_blocks(
                {
                    "headline": entry["headline"],
                    "body": entry.get("body") or [],
                    "bullets": entry.get("bullets"),
                    "cta": entry.get("cta"),
                },
                include_offer=is_replay,
            )
            step["cta_label"] = entry.get("cta")
        steps.append(step)
    return steps


# ---------------------------------------------------------------------------
# Evergreen nurture (evergreen mode)
# ---------------------------------------------------------------------------
#
# A rotating pool rather than an ordered sequence: a lead who has not converted
# after the 31-day drip keeps hearing from us, but never in the same order and
# never the same message twice inside its cooldown. `angle` labels what each
# message argues so the reporting can answer "which *kind* of message converts",
# not just "which subject line did".
#
# Email carries the volume because it is effectively free (~$0.0004). SMS is
# rationed by the campaign's daily budget and a much wider gap, because at
# ~$0.008 a segment it is 20x the price and 100x the irritation.

EVERGREEN_POOL: Tuple[Dict[str, Any], ...] = (
    {
        "key": "proof-numbers",
        "angle": "social_proof",
        "weight": 5,
        "subject": "what six months actually looks like",
        "headline": "Six months, one plan",
        "body": [
            "Not six programmes. One, adjusted every week for twenty-six weeks.",
            "That is what the people with results actually did, and it is far less "
            "dramatic than it sounds.",
        ],
        "discount": 25,
        "cta": "See the plan",
    },
    {
        "key": "objection-time",
        "angle": "objection",
        "weight": 5,
        "subject": "three days a week is enough",
        "headline": "You do not need six days a week",
        "body": [
            "Three focused sessions beat six rushed ones, and they survive contact "
            "with a real calendar.",
            "Tell us the days you actually have. The plan is written around those.",
        ],
        "discount": 25,
        "cta": "Build it around my week",
    },
    {
        "key": "objection-level",
        "angle": "objection",
        "weight": 4,
        "subject": "there's no minimum to start",
        "headline": "You are not too out of shape for this",
        "body": [
            "The plan starts where you are, not where you think you should be. "
            "That is the entire point of it being written for you.",
            "The starting weights are just the first data point.",
        ],
        "discount": 25,
        "cta": "Start where you are",
    },
    {
        "key": "offer-first-month",
        "angle": "offer",
        "weight": 6,
        "subject": "{{discount}} off your first month",
        "headline": "Your first month, {{discount}} off",
        "body": [
            "The code below takes {{discount}} off your first month. It applies "
            "automatically with the link — nothing to type in.",
            "First month only, so your coach's rate is untouched after that.",
        ],
        "discount": 25,
        "cta": "Use the code",
    },
    {
        "key": "offer-trial",
        "angle": "offer",
        "weight": 4,
        "subject": "try it for three days",
        "headline": "Three days, then decide",
        "body": [
            "Real plan, real coach, real check-in — not a demo.",
            "If it is not for you, nothing happens.",
        ],
        "discount": 25,
        "trial": 3,
        "cta": "Start the trial",
    },
    {
        "key": "value-checkin",
        "angle": "value",
        "weight": 4,
        "subject": "what a check-in actually is",
        "headline": "Fifteen minutes that changes the week",
        "body": [
            "You send what happened — the lifts, the weight, the sleep, the week "
            "you had. Your coach reads it and changes next week accordingly.",
            "That loop is the part a PDF cannot do.",
        ],
        "discount": 25,
        "cta": "See a real check-in",
    },
    {
        "key": "value-nutrition",
        "angle": "value",
        "weight": 3,
        "subject": "nutrition without weighing rice",
        "headline": "Targets you can hit on a Tuesday",
        "body": [
            "Protein and calorie targets, not a rigid meal plan. Numbers you can "
            "hit at a restaurant and at your mum's house.",
        ],
        "discount": 25,
        "cta": "See how it works",
    },
    {
        "key": "cost-compare",
        "angle": "price",
        "weight": 4,
        "subject": "cheaper than one session with a trainer",
        "headline": "What it costs, next to what you already spend",
        "body": [
            "A trainer is an hour of attention for an hour's money. A gym "
            "membership is cheap and comes with no plan at all.",
            "Coaching is the thinking of a trainer spread across every session you "
            "do, for a fraction of the hourly rate.",
        ],
        "discount": 25,
        "cta": "See the pricing",
    },
    {
        "key": "cost-inaction",
        "angle": "urgency",
        "weight": 3,
        "subject": "another year the same",
        "headline": "Doing nothing has a price too",
        "body": [
            "It is just paid in twelve months rather than up front.",
            "Whenever you are ready, the plan is written the same day.",
        ],
        "discount": 25,
        "cta": "Start now",
    },
    {
        "key": "risk-cancel",
        "angle": "risk",
        "weight": 3,
        "subject": "cancel any time",
        "headline": "If it is not working, you say so",
        "body": [
            "And the plan changes. That is the whole answer.",
            "Nothing here requires you to stay in something that is not producing "
            "anything.",
        ],
        "discount": 25,
        "cta": "See the terms",
    },
    {
        "key": "hop-programme",
        "angle": "insight",
        "weight": 3,
        "subject": "the most expensive habit in training",
        "headline": "Programme hopping",
        "body": [
            "Six weeks on one plan, then a new one because progress slowed. Then "
            "another. Nothing gets a chance to work.",
            "The fix is not a better programme. It is somebody watching the data "
            "and changing one variable at a time.",
        ],
        "discount": 25,
        "cta": "Stop starting over",
    },
    {
        "key": "injury",
        "angle": "objection",
        "weight": 3,
        "subject": "training around a bad shoulder",
        "headline": "An injury is not a reason to wait",
        "body": [
            "Almost everybody has something. The plan is written around it from "
            "day one, and the substitutions are chosen deliberately.",
            "Waiting until you are pain-free usually means waiting forever.",
        ],
        "discount": 25,
        "cta": "Tell us about it",
    },
)

# SMS variants are separate and far fewer: every one costs money, so the pool is
# only the arguments that survive being cut to 160 characters.
EVERGREEN_SMS_POOL: Tuple[Dict[str, Any], ...] = (
    {
        "key": "sms-offer",
        "angle": "offer",
        "weight": 5,
        "sms": "FitFo: {{discount}} off your first month of coaching, applied automatically: {{cta_url}}",
        "discount": 25,
    },
    {
        "key": "sms-time",
        "angle": "objection",
        "weight": 4,
        "sms": "FitFo: Three sessions a week is enough if they are the right three. {{cta_url}}",
        "discount": 25,
    },
    {
        "key": "sms-trial",
        "angle": "offer",
        "weight": 3,
        "sms": "FitFo: Try coaching for 3 days - real plan, real coach. {{cta_url}}",
        "discount": 25,
        "trial": 3,
    },
    {
        "key": "sms-cancel",
        "angle": "risk",
        "weight": 3,
        "sms": "FitFo: Coaching, cancel any time. If it is not working the plan changes. {{cta_url}}",
        "discount": 25,
    },
    {
        "key": "sms-price",
        "angle": "price",
        "weight": 3,
        "sms": "FitFo: Cheaper than one session with a trainer, and it covers every session. {{cta_url}}",
        "discount": 25,
    },
)


def evergreen_steps() -> List[Dict[str, Any]]:
    """The evergreen pool as rotation steps (email first, then SMS)."""
    steps: List[Dict[str, Any]] = []
    index = 0
    for entry in EVERGREEN_POOL:
        index += 1
        steps.append(
            {
                "step_index": index,
                "name": entry["key"],
                "channel": "email",
                "angle": entry["angle"],
                "weight": entry["weight"],
                "cooldown_days": 45,
                "subject": entry["subject"],
                "preheader": entry["body"][0][:120] if entry.get("body") else None,
                "blocks": build_email_blocks(
                    {
                        "headline": entry["headline"],
                        "body": entry.get("body") or [],
                        "bullets": entry.get("bullets"),
                        "cta": entry.get("cta"),
                    },
                    include_offer=bool(entry.get("discount")),
                ),
                "promo_mode": "derived" if entry.get("discount") else "none",
                "discount_percent": entry.get("discount"),
                "trial_days": entry.get("trial"),
                "discount_scope": "first_month",
                "cta_label": entry.get("cta"),
                "audience_filter": "not_converted",
                "status": "enabled",
            }
        )
    for entry in EVERGREEN_SMS_POOL:
        index += 1
        steps.append(
            {
                "step_index": index,
                "name": entry["key"],
                "channel": "sms",
                "angle": entry["angle"],
                "weight": entry["weight"],
                "cooldown_days": 60,
                "sms_body": entry["sms"],
                "sms_message_type": "auto",
                "promo_mode": "derived" if entry.get("discount") else "none",
                "discount_percent": entry.get("discount"),
                "trial_days": entry.get("trial"),
                "discount_scope": "first_month",
                "audience_filter": "not_converted",
                "status": "enabled",
            }
        )
    return steps


# ---------------------------------------------------------------------------
# App lifecycle campaigns (product messaging, not creator/coach nurture)
# ---------------------------------------------------------------------------
#
# Every mature product ships four of these regardless of vertical: a welcome
# arc for people who just signed up, a rescue arc for people who signed up and
# then did nothing, a win-back arc for people who used to open the app and
# stopped, and a trial-ending arc for people about to be charged. All four
# speak as FitFo the product, not as a coach — none of them uses
# ``{{coach_name}}``, and the seeder never attaches a ``coach_id`` to any of
# them.
#
# Email-first by construction: of the roughly 21,598 users FitFo can reach by
# email, only 471 (about 2%) have SMS marketing consent, and the unverified
# carrier cap is 2,000 segments a day shared across every campaign in the
# system. A daily text to anything like the whole base would blow that cap on
# its own. So SMS appears exactly once across all four arcs — the
# trial-ending finale, the one message where landing at the exact minute
# matters more than living in an inbox for a few hours.

# Single, flat discounts rather than a ladder — "one clear offer", not an
# escalating one. First month only, same as every other discount this engine
# hands out, so a converted user's ongoing subscription price is never touched.
ACTIVATION_RESCUE_DISCOUNT_PERCENT = 20
WINBACK_DISCOUNT_PERCENT = 30


def _delay_from_days(days: List[int]) -> List[int]:
    """Per-step ``delay_days`` from a list of enrollment-relative day numbers.

    :func:`marketing_engine.compute_due_at` anchors step 1 on enrollment and
    every later step on the *previous send*, so what gets stored is the gap
    since the previous step, not the day number itself — a step written for
    "day 7" after a "day 3" step needs ``delay_days=4``, not ``7``.
    """
    out: List[int] = []
    previous = 0
    for day in days:
        out.append(max(0, int(day) - previous))
        previous = int(day)
    return out


# 5-step welcome / onboarding arc. Goal is one completed workout, not a sale —
# there is no discount anywhere in this arc, on purpose.
WELCOME_ARC: Tuple[Dict[str, Any], ...] = (
    {
        "day": 0,
        "subject": "here's what fitfo actually does",
        "preheader": "One saved workout in, one real plan out. No pitch, just the app.",
        "headline": "Here's what FitFo actually does",
        "body": [
            "Hey {{first_name}}, welcome to {{brand_name}}. Here is the short version of "
            "what this app is for.",
            "You have workouts saved somewhere — a clip, a screenshot, a mate's programme "
            "— that you have never actually done. FitFo turns one of those into a real "
            "session: sets, reps and order, filled in for you.",
        ],
        "bullets": [
            "Import a saved workout and FitFo reads the sets and reps out of it.",
            "Log what you actually did in seconds, not on a spreadsheet.",
            "The plan adjusts around what you log, automatically.",
        ],
        "cta": "Import your first workout",
    },
    {
        "day": 1,
        "subject": "how to import your first workout",
        "preheader": "A clip, a screenshot, or a plan someone sent you. Any of it works.",
        "headline": "Importing your first workout",
        "body": [
            "Open FitFo, tap import, and paste in whatever you already have saved — a "
            "saved Reel, a TikTok, a PDF from a mate, or a photo of a whiteboard.",
            "FitFo reads the exercises, sets and reps out of it and turns it into a "
            "session you can actually follow at the gym.",
        ],
        "bullets": [
            "Works from a link, a screenshot, or typed-in notes.",
            "Exercises get matched to the ones already in FitFo, with video demos.",
            "Anything it cannot read, you fix in seconds before your first session.",
        ],
        "cta": "Import a workout now",
    },
    {
        "day": 3,
        "subject": "how logging actually works",
        "preheader": "Tap the set, enter the weight, done.",
        "headline": "Logging takes seconds, not a spreadsheet",
        "body": [
            "During a session, each exercise shows the sets you planned. Tap one, enter "
            "the weight and reps, and it is logged.",
            "Rest timers start automatically between sets, so you are not doing "
            "arithmetic mid-workout or guessing how long you have been resting.",
        ],
        "bullets": [
            "Weights, reps and rest all tracked without leaving the workout screen.",
            "Your history is there next time, so you know what to beat.",
            "Skip a planned set and it is just skipped — nothing to explain.",
        ],
        "cta": "Log your next session",
    },
    {
        "day": 5,
        "subject": "the plan changes based on what you log",
        "preheader": "Not a template. Adjusted from your own numbers each week.",
        "headline": "The plan adjusts to what you actually did",
        "body": [
            "Every session you log feeds back into the plan. Lift more than expected and "
            "the next one asks for more. Miss a session and the plan just continues from "
            "where you actually are.",
            "That is the difference between FitFo and a PDF: the PDF cannot see what "
            "happened last week.",
        ],
        "callout": {
            "title": "How it works",
            "text": (
                "Next week's plan is written from the sets you actually logged this week, "
                "not the ones you were supposed to do."
            ),
        },
        "cta": "See your plan",
    },
    {
        "day": 7,
        "subject": "one week in",
        "preheader": "Most people are one or two sessions from finishing week one.",
        "headline": "You're close to finishing week one",
        "body": [
            "Whatever you have logged so far, you are further along than the version of "
            "you that only saved the workout and never did it.",
            "One more session finishes week one — usually the point this starts feeling "
            "automatic rather than effortful.",
        ],
        "cta": "Finish week one",
    },
)


def welcome_steps() -> List[Dict[str, Any]]:
    """The 5-step welcome/onboarding arc. Goal: one completed workout."""
    delays = _delay_from_days([e["day"] for e in WELCOME_ARC])
    steps: List[Dict[str, Any]] = []
    for index, (entry, delay) in enumerate(zip(WELCOME_ARC, delays), start=1):
        steps.append(
            {
                "step_index": index,
                "channel": "email",
                "name": f"Day {entry['day']}",
                "delay_days": delay,
                "subject": entry["subject"],
                "preheader": entry.get("preheader"),
                "blocks": build_email_blocks(entry, include_offer=False),
                "promo_mode": "none",
                "discount_percent": None,
                "trial_days": None,
                "discount_scope": "first_month",
                "cta_label": entry.get("cta"),
                "status": "enabled",
            }
        )
    return steps


# 4-step activation-rescue arc for signups who never logged a workout. Each
# step removes one concrete blocker; only the last carries an offer, because
# the first three are a friction problem, not a price problem.
ACTIVATION_RESCUE_ARC: Tuple[Dict[str, Any], ...] = (
    {
        "day": 2,
        "subject": "not sure where to start",
        "preheader": "Pick one goal. FitFo builds the first block.",
        "headline": "Not sure where to start? Start here",
        "body": [
            "You signed up and have not logged a session yet. That is usually not "
            "laziness — it is not knowing which of a hundred options to pick first.",
            "You do not need a plan of your own. Pick one goal in the app and FitFo "
            "builds the first block for you, written for whatever days and equipment "
            "you actually have.",
        ],
        "cta": "Get your first plan",
    },
    {
        "day": 4,
        "subject": "no gym? that's not the blocker",
        "preheader": "There is a version of the plan for wherever you train.",
        "headline": "No gym is not a reason to wait",
        "body": [
            "A missing gym membership stops a lot of people before they start. It should "
            "not — FitFo builds the same structure around whatever you actually have: a "
            "gym, a set of dumbbells, or just the floor.",
            "Tell the app what equipment you have and the plan is written around it, not "
            "the other way round.",
        ],
        "cta": "See the home version",
    },
    {
        "day": 7,
        "subject": "if the first plan didn't fit",
        "preheader": "Goal, days, equipment — change any of them in a minute.",
        "headline": "A plan that does not fit is fixable, not final",
        "body": [
            "If the plan you got did not match your goal, your schedule, or what you "
            "actually have to train with, that is not a reason to give up on it. It is a "
            "setting.",
            "Change the goal, the number of days, or the equipment, and the plan gets "
            "rewritten around the new answer immediately.",
        ],
        "cta": "Adjust your plan",
    },
    {
        "day": 12,
        "subject": "your plan is still there",
        "preheader": "Nothing was deleted. Here is a reason to open it today.",
        "headline": "Nothing has been deleted",
        "body": [
            "Life gets in the way and FitFo gets forgotten. That is normal, and your plan "
            "is exactly where you left it.",
            "To make today the day you actually start, {{discount}} off your first month "
            "is on us if you begin this week.",
        ],
        "cta": "Start this week",
    },
)


def activation_rescue_steps() -> List[Dict[str, Any]]:
    """The 4-step rescue arc. Goal: remove the specific blocker, one per step."""
    delays = _delay_from_days([e["day"] for e in ACTIVATION_RESCUE_ARC])
    last_index = len(ACTIVATION_RESCUE_ARC)
    steps: List[Dict[str, Any]] = []
    for index, (entry, delay) in enumerate(zip(ACTIVATION_RESCUE_ARC, delays), start=1):
        is_offer = index == last_index
        steps.append(
            {
                "step_index": index,
                "channel": "email",
                "name": f"Day {entry['day']}",
                "delay_days": delay,
                "subject": entry["subject"],
                "preheader": entry.get("preheader"),
                "blocks": build_email_blocks(entry, include_offer=is_offer),
                "promo_mode": "derived" if is_offer else "none",
                "discount_percent": ACTIVATION_RESCUE_DISCOUNT_PERCENT if is_offer else None,
                "trial_days": None,
                "discount_scope": "first_month",
                "cta_label": entry.get("cta"),
                "status": "enabled",
            }
        )
    return steps


# 4-step win-back arc for churned or long-dormant users. Acknowledge the gap,
# show what changed, remind them their history survived, then one offer.
WINBACK_ARC: Tuple[Dict[str, Any], ...] = (
    {
        "day": 0,
        "subject": "it's been a while",
        "preheader": "No guilt trip. Just where things stand.",
        "headline": "It has been a while",
        "body": [
            "You have not opened {{brand_name}} in some time. That is not something you "
            "need to explain to us — it is just where things are, and this is us saying "
            "so plainly rather than pretending we did not notice.",
            "If you are done with it, ignore this. If you are not, the next few emails "
            "cover what has actually changed since you left.",
        ],
        "cta": "See what's new",
    },
    {
        "day": 3,
        "subject": "what's changed since you left",
        "preheader": "Logging, imports and the plan itself all work differently now.",
        "headline": "What has actually changed",
        "body": [
            "Importing a workout is faster and reads more clips correctly than it used "
            "to. Logging a set now takes one tap instead of several.",
            "The plan itself changed too: it now adjusts week to week from what you log, "
            "rather than staying fixed until you pick a new one.",
        ],
        "bullets": [
            "Faster, more accurate workout import.",
            "One-tap logging during a session.",
            "A plan that adjusts weekly instead of staying static.",
        ],
        "cta": "See it now",
    },
    {
        "day": 7,
        "subject": "your history is still there",
        "preheader": "Every session you ever logged, exactly where you left it.",
        "headline": "Everything you logged is still there",
        "body": [
            "Nothing was cleared while you were away. Your workout history, your logged "
            "lifts, your old plan — all of it is still in your account.",
            "Picking back up does not mean starting from nothing. It means starting from "
            "your own numbers.",
        ],
        "cta": "Pick up where you left off",
    },
    {
        "day": 14,
        "subject": "{{discount}} off, if you come back this week",
        "preheader": "One offer, no ladder, no catch.",
        "headline": "One offer to come back",
        "body": [
            "This is the last email in this sequence, and the only one with anything "
            "attached to it: {{discount}} off your first month if you restart this week.",
            "No ladder that climbs the longer you wait. Just the one offer, available "
            "now.",
        ],
        "cta": "Use the code",
    },
)


def winback_steps() -> List[Dict[str, Any]]:
    """The 4-step win-back arc. Goal: return, on the strength of one offer."""
    delays = _delay_from_days([e["day"] for e in WINBACK_ARC])
    last_index = len(WINBACK_ARC)
    steps: List[Dict[str, Any]] = []
    for index, (entry, delay) in enumerate(zip(WINBACK_ARC, delays), start=1):
        is_offer = index == last_index
        steps.append(
            {
                "step_index": index,
                "channel": "email",
                "name": f"Day {entry['day']}",
                "delay_days": delay,
                "subject": entry["subject"],
                "preheader": entry.get("preheader"),
                "blocks": build_email_blocks(entry, include_offer=is_offer),
                "promo_mode": "derived" if is_offer else "none",
                "discount_percent": WINBACK_DISCOUNT_PERCENT if is_offer else None,
                "trial_days": None,
                "discount_scope": "first_month",
                "cta_label": entry.get("cta"),
                "status": "enabled",
            }
        )
    return steps


# 3-step trial-ending arc: two direct emails, then one SMS on the final day —
# the only SMS in the whole lifecycle set, because a reminder that has to land
# at the exact minute billing happens is the one case a text beats an email.
# No discount anywhere: converting on the strength of an honest date and price
# is the point, not a last-second incentive.
TRIAL_ENDING_ARC: Tuple[Dict[str, Any], ...] = (
    {
        "day": 0,
        "channel": "email",
        "subject": "your trial ends soon",
        "preheader": "The plan and price are exactly what you saw when you signed up.",
        "headline": "Your trial ends soon",
        "body": [
            "Hey {{first_name}}, your {{trial_days}}-day trial with {{brand_name}} is "
            "coming to an end. After that, your card is charged automatically at the "
            "price you saw when you started it — nothing new, nothing hidden.",
            "If you want to keep the plan that has been adjusting to you, there is "
            "nothing to do. If you do not, cancelling takes one tap in your account "
            "settings.",
        ],
        "cta": "Review your plan",
    },
    {
        "day": 2,
        "channel": "email",
        "subject": "what happens when the trial ends",
        "preheader": "The exact mechanism, no surprise step.",
        "headline": "What happens when the trial ends",
        "body": [
            "On the day your trial ends, your card is charged automatically at the "
            "price you agreed to when you signed up. That is the entire mechanism — no "
            "extra confirmation step, no upgrade you did not ask for.",
            "If that is not what you want, cancel before the date shown in your account. "
            "It takes one tap and nothing is charged.",
        ],
        "bullets": [
            "The price is the one you saw at sign-up. It does not change.",
            "Cancelling stops the charge completely. No fee, no retention call.",
            "Everything you have logged stays in your account either way.",
        ],
        "cta": "See your trial end date",
    },
    {
        "day": 4,
        "channel": "sms",
        "sms": (
            "FitFo: Trial ends today, card charges at signup price unless you cancel: "
            "{{cta_url}} Reply STOP to opt out."
        ),
    },
)


def trial_ending_steps() -> List[Dict[str, Any]]:
    """The 3-step trial-ending arc: two emails, then one SMS on the final day."""
    delays = _delay_from_days([e["day"] for e in TRIAL_ENDING_ARC])
    steps: List[Dict[str, Any]] = []
    for index, (entry, delay) in enumerate(zip(TRIAL_ENDING_ARC, delays), start=1):
        step: Dict[str, Any] = {
            "step_index": index,
            "channel": entry["channel"],
            "name": f"Day {entry['day']}",
            "delay_days": delay,
            "promo_mode": "none",
            "discount_percent": None,
            "trial_days": None,
            "discount_scope": "first_month",
            "status": "enabled",
        }
        if entry["channel"] == "sms":
            step["sms_body"] = entry["sms"]
            step["sms_message_type"] = "auto"
        else:
            step["subject"] = entry["subject"]
            step["preheader"] = entry.get("preheader")
            step["blocks"] = build_email_blocks(entry, include_offer=False)
            step["cta_label"] = entry.get("cta")
        steps.append(step)
    return steps
