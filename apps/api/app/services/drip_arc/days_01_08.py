"""Days 1-8 of the 31-day lead-nurture arc: the welcome and the case.

This stretch opens the sequence and does the heaviest argumentative lifting.
Day 1 is the handshake, zero pressure, just what coaching actually involves.
Day 2 names the real reason the reader's last program stalled (no
progression, no adjustment, written for nobody in particular) and lands the
thesis the rest of the arc leans on: the fix is a plan that changes as the
reader does. Day 3 removes the mystery of what happens after signup. Day 4
explains what the check-in cadence actually buys the reader. Day 5 sits at
the top of the offer ladder and makes the lowest-risk case for starting now.
Days 6 through 8 answer the three objections that actually stop people: not
enough time, life not cooperating, and "I could just do this myself."

These entries are a port of the old ``app/services/drip_days/day_01.py``
through ``day_08.py`` modules, not a rewrite. The copy, structure and order
of each argument are preserved wherever the two hard rules in
``app.services.drip_arc`` allow it: no "I"/"we" in the coach's voice (blocks
are static, so a fixed pronoun would be wrong for a solo coach or the Jacob &
Nuno duo), and no price or percentage named in prose (the offer ladder and
the funnel both vary, so the promo block states the terms, not the copy).
"""

from __future__ import annotations

from typing import Any, Dict, List

ENTRIES: List[Dict[str, Any]] = [
    {
        "day": 1,
        "subject": "here's what happens next",
        "preheader": "No pitch today. Just what coaching with {{coach_name}} looks like.",
        "headline": "You raised your hand. Here's what happens next.",
        "body": [
            "Hey {{first_name}}, you asked about coaching. Here's what happens from here, plainly.",
        ],
        "bullets": [
            "A training plan built around your goals, not a generic template.",
            "Regular check-ins, so the plan adjusts as your life does.",
            "Direct access to your coach when something needs to change.",
        ],
        "closing": [
            "You'll hear from {{brand_name}} every so often between now and whenever you're "
            "ready. No pressure, just a clearer picture of what training with {{coach_name}} "
            "actually looks like.",
        ],
        "cta": "Take a look",
    },
    {
        "day": 2,
        "subject": "why your last program stalled",
        "preheader": "It's not about willpower. It's about what the plan does after week one.",
        "headline": "Why your last program stopped working.",
        "body": [
            "Hey {{first_name}}, if a program stopped working before, it probably wasn't you.",
            "Most people who land in coaching have already run a plan on their own, from an "
            "app, or from something a friend swore by. It worked for a while. Then progress "
            "stopped, and nothing in the plan explained why.",
        ],
        "bullets": [
            "No progression built in. Week twelve looked exactly like week one.",
            "No adjustment when life changed. Travel, bad sleep, a rough stretch, the plan "
            "never knew.",
            "Written for a generic person, not the one actually doing the workouts.",
        ],
        "callout": {
            "title": "What actually works",
            "text": "The fix isn't more discipline. It's a plan that changes as you change.",
        },
        "closing": [
            "If you're ready to start now, {{discount}} comes off your first month below, "
            "no code to remember.",
        ],
        "cta": "See the plan",
    },
    {
        "day": 3,
        "subject": "what week one actually looks like",
        "preheader": "Sign up, intake, first plan, first session. No mystery, no guessing.",
        "headline": "What your first week actually looks like.",
        "body": [
            "Hey {{first_name}}, here's exactly what happens after you sign up.",
        ],
        "bullets": [
            "You sign up and share your schedule, training history, and what you're "
            "working with.",
            "{{coach_name}} builds your first training block, written for you specifically, "
            "not pulled from a template.",
            "You get the plan and a short walkthrough of how to log your sets so nothing "
            "gets lost.",
            "You train. {{coach_name}} watches how the numbers move, not just whether you "
            "showed up.",
            "At the end of week one, the plan changes based on what actually happened, not "
            "what was planned.",
        ],
        "closing": [
            "That's it for week one. No mystery, no guessing what happens next.",
            "The offer below is only live while you're deciding, it's yours whenever you "
            "start.",
        ],
        "cta": "Start this week",
    },
    {
        "day": 4,
        "subject": "who's actually watching your plan",
        "preheader": "Check-ins, logged workouts someone reads, adjustments when life gets in the way.",
        "headline": "Your coach is actually watching your week.",
        "body": [
            "Hey {{first_name}}, accountability sounds nice until you ask what it actually "
            "means.",
            "Nobody runs your training off a template built for a hundred other people. "
            "Your week gets looked at before the next one gets written.",
        ],
        "bullets": [
            "A real check-in every week, not an automated ping.",
            "Your coach reads your logs before writing the next block, not after you ask "
            "why nothing changed.",
            "The plan moves when your week does, less sleep, a missed session, a new PR, "
            "all of it gets factored in.",
        ],
        "closing": [
            "This isn't a check-in for the sake of a check-in. Someone is actually looking "
            "at your week.",
            "Start now and {{discount}} comes off your first month, details below.",
        ],
        "cta": "Meet your coach",
    },
    {
        "day": 5,
        "subject": "the version with nothing to lose",
        "preheader": "Five days of thinking it over. Here's the easiest way in.",
        "headline": "The lowest-risk way to start.",
        "body": [
            "Hey {{first_name}}, it's been five days since this landed in your inbox.",
            "There's no coupon that changes what this actually takes, which is showing up. "
            "What you get is the lowest-risk way to find out if it's worth it: cancel "
            "anytime, no contract, and a plan built around your week from day one.",
        ],
        "callout": {
            "title": "What you're risking",
            "text": "Nothing, really. You find out in a week whether this is worth "
            "continuing, and walking away costs you exactly what it costs you to walk "
            "away from anything you never signed a contract for.",
        },
        "cta": "Start risk-free",
    },
    {
        "day": 6,
        "subject": "you don't have time for a bad plan",
        "preheader": "The honest math on why a good plan takes less of your week.",
        "headline": "You don't have time for a bad plan.",
        "body": [
            "Hey {{first_name}}, \"I don't have time\" might be the most honest reason you "
            "haven't started. It's also worth taking seriously instead of talking you out "
            "of.",
            "Here's the part that doesn't get said enough: a good plan takes less time "
            "than a bad one. Not more. A bad plan has you guessing in the gym, redoing "
            "warmups because nobody told you what's next, training the wrong things and "
            "paying for it with soreness that eats into the rest of your week. Nothing "
            "there is wasted on purpose. It's just what happens without a plan built for "
            "the time you actually have.",
        ],
        "bullets": [
            "Three sessions, sized to whatever windows are actually open in your week, "
            "not to a template.",
            "Every minute in the gym already has a job. No wandering the floor deciding "
            "what's next.",
            "A rest day that's protected on the calendar, not just whatever time is left "
            "over.",
        ],
        "callout": {
            "title": "The honest version",
            "text": "The real cost of no time isn't the time. It's a plan that wastes the "
            "time you do give it.",
        },
        "closing": [
            "That's the minimum realistic week. Your coach would rather build you "
            "something small you'll actually keep than something ambitious you'll "
            "quietly stop doing in week two.",
        ],
        "cta": "See a real week",
    },
    {
        "day": 7,
        "subject": "when the week goes sideways",
        "preheader": "Travel, a rough week, getting sick. Here's what actually happens.",
        "headline": "One bad week doesn't end this.",
        "body": [
            "Hey {{first_name}}, at some point your week is going to stop cooperating. "
            "That's not a prediction, it's just what weeks do.",
        ],
        "bullets": [
            "Travelling? The plan adjusts around a hotel gym or bodyweight only, the same "
            "day you say so.",
            "Rough week at work? The plan flexes down instead of quitting on you.",
            "Sick? Rest gets programmed just like training does. You come back into a "
            "plan, not a blank page.",
            "Schedule changed on you? Message {{coach_name}} and the week gets rebuilt "
            "around it.",
        ],
        "callout": {
            "title": "Worth repeating",
            "text": "One bad week doesn't end this. It ends when you decide to stop, and "
            "not a day before that.",
        },
        "closing": [
            "That's the actual difference between a coach and a PDF someone sold you "
            "once. A PDF has no idea your flight moved or that you were up half the "
            "night with a sick kid. Your coach does, and can change the plan instead of "
            "leaving you to either force it or feel like you failed it.",
        ],
        "cta": "See how it adapts",
    },
    {
        "day": 8,
        "subject": "you could probably do this yourself",
        "preheader": "The honest case for having someone read your numbers.",
        "headline": "You could probably do this yourself.",
        "body": [
            "Hey {{first_name}}, you probably could do this yourself.",
            "Honestly. You can read. You can follow a program. Nothing about training "
            "requires {{brand_name}} specifically, and anyone who tells you otherwise is "
            "selling you something you don't need.",
        ],
        "callout": {
            "title": "The honest answer",
            "text": "What changes is that someone reads your numbers every week and says "
            "something before you notice it yourself. Not more information. Attention.",
        },
        "closing": [
            "That's usually the actual gap: not what you know, but the plateau in week "
            "three that nobody catches until week nine because nobody's looking. That's "
            "the whole pitch, said plainly.",
        ],
        "cta": "Take a look",
    },
]
