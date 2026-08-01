"""Days 25 through 31 of the lead-nurture arc: the close of the sequence.

This is the last stretch, ported from the seven hand-written modules that used
to live at ``app/services/drip_days/day_25.py`` through ``day_31.py``. Each of
those modules built its HTML with an ``if ctx.is_jn_duo`` branch so the copy
could say "I" for a solo coach or "we" for the Jacob & Nuno duo. Blocks here
are static data with no branch to take, so every sentence that used to flip on
``ctx.voice_i`` / ``ctx.voice_me`` is rewritten around ``{{coach_name}}``,
``{{brand_name}}``, or second person instead. See the two hard rules in
``app/services/drip_arc/__init__.py``.

The arc closes in seven moves:

* **Day 25** argues against static plans on their own terms: a downloaded PDF
  or app-generated split can only ever describe last week, and has no way to
  know about today's sleep, today's gym, or today's tweaked knee.
* **Day 26** narrows that into one concrete failure mode of training alone,
  bad form compounding silently for months, and answers it with the actual
  mechanics of the weekly check-in loop rather than the word "accountability."
* **Day 27** is the aesthetics-versus-strength email: the training that
  changes how you look and the training that makes you stronger share almost
  the same foundation, and the real differences are a short, specific list.
* **Day 28** is the most concrete email in the stretch on purpose: five
  ordinary mistakes fixed in nearly every new athlete's first week, useful
  even to a reader who never buys.
* **Day 29** makes the case that structure, not motivation, is what carries
  someone through the weeks they do not feel like training, since waiting to
  feel ready was never going to work on its own.
* **Day 30** drops the angle entirely: a plain, checklist-style statement of
  what coaching includes, what happens on day one, and how someone would
  cancel, with every number left to the promo block so the email never states
  a figure the checkout might not honour.
* **Day 31** says outright that it is the last email, thanks the reader for
  getting this far, and leaves the offer open with no expiry and no
  last-chance pressure, because this is the email that decides how someone
  remembers FitFo.
"""

from __future__ import annotations

from typing import Any, Dict, List

ENTRIES: List[Dict[str, Any]] = [
    {
        "day": 25,
        "subject": "a PDF can't see you",
        "preheader": "It doesn't know your gym, your sleep, or what happened Tuesday.",
        "headline": "A PDF can't see you.",
        "body": [
            "Hey {{first_name}}, a program on a page can only ever describe last week. It has "
            "no idea what today looks like.",
            "You've probably downloaded one before. A PDF, a spreadsheet, a split an app "
            "generated for you in ten seconds. It reads the same on week one and week twelve, "
            "whether you slept eight hours or three, whether your knee is fine or you tweaked "
            "it Tuesday running for a bus.",
        ],
        "bullets": [
            "It doesn't know your gym only has dumbbells up to 50s, so it keeps writing sets "
            "you can't load.",
            "It doesn't know you've been favoring your right side since an old ankle sprain.",
            "It doesn't know you slept four hours last night and today is not a day to chase a "
            "new max.",
            "It doesn't know you missed two sessions, so it just keeps assuming you didn't.",
        ],
        "callout": {
            "title": "THE DIFFERENCE",
            "text": "{{coach_name}} reads what actually happened last week before writing what "
            "happens this week. A plan with a person behind it changes because you do. That's "
            "the entire job.",
        },
        "closing": [
            "This isn't a knock on discipline. Plenty of people who fail on a static plan would "
            "do fine with one that adjusted to them instead of asking them to adjust to it. "
            "That is the whole pitch.",
            "If you've been sitting on this, here's a nudge to stop reading plans that can't "
            "see you and start working with one that can.",
        ],
        "cta": "See how it adapts",
    },
    {
        "day": 26,
        "subject": "nobody's watching your form",
        "preheader": "Here's how the weekly check-in actually catches it.",
        "headline": "Nobody's watching your form.",
        "body": [
            "Hey {{first_name}}, you can lift the same way, wrong, for a year before it costs "
            "you anything.",
            "Bad form usually doesn't hurt right away. It quietly overloads the wrong joint, "
            "set after set, until one day it does hurt and you can't point to why. The gym "
            "mirror won't catch it. Neither will you, most of the time, because mid-set you're "
            "thinking about the rep, not your elbow position.",
        ],
        "callout": {
            "title": "THE PATTERN",
            "text": "Small technique errors don't show up as pain. They show up months later as "
            "an injury that looks like it came out of nowhere.",
        },
        "bullets": [
            "You record one working set on your phone, no special setup.",
            "It gets watched before your next session, not sometime next month.",
            "You get one specific fix, not a redesign of your whole technique.",
            "You send the same lift again next week so the fix actually sticks.",
        ],
        "closing": [
            "Here's what changes when someone is actually watching: it happens every week, not "
            "once at intake.",
            "That loop is the whole point. Not one form check at the start, a running one, so "
            "the thing that would have become an injury gets caught while it's still just a "
            "habit.",
            "If your form hasn't been looked at yet, this is the week to start.",
        ],
        "cta": "Get your form checked",
    },
    {
        "day": 27,
        "subject": "looking good and being strong overlap",
        "preheader": "Most people want both and quietly train for neither.",
        "headline": "Looking good and being strong are the same project.",
        "body": [
            "Hey {{first_name}}, most people who want to look better train like they're "
            "chasing a number on the bar, and most people who want to lift more train like "
            "they're chasing a mirror. Both end up disappointed.",
        ],
        "callout": {
            "title": "THE OVERLAP",
            "text": "The training that makes you look better and the training that makes you "
            "stronger overlap almost completely. Progressive overload, enough volume, "
            "consistent protein, real sleep. That's the engine room, whichever result you're "
            "actually after.",
        },
        "bullets": [
            "How close to failure you train the last set or two of an exercise.",
            "Rep ranges on the isolation work at the end of a session.",
            "How precisely you track calories week to week.",
            "Whether the number on the bar or the fit of your shirt is the metric you check "
            "first.",
        ],
        "closing": [
            "That's not a slogan, it's just how muscle works. Tissue that gets stronger is "
            "tissue that grows, and tissue that grows is tissue that changes how you look. You "
            "don't get to pick one without doing most of the work for the other.",
            "What actually differs is smaller than people think, and it's the list above. Layer "
            "those in on top of the foundation, not instead of it. A plan built for one goal "
            "that ignores the other is leaving the easier half of the result on the table.",
        ],
        "cta": "Build both at once",
    },
    {
        "day": 28,
        "subject": "five things to fix in week one",
        "preheader": "Ordinary mistakes, not exotic ones, and all five are fixable fast.",
        "headline": "Five things to fix in week one.",
        "body": [
            "Hey {{first_name}}, after coaching 100+ athletes, {{coach_name}} keeps finding the "
            "same five things in someone's training in week one.",
            "Not one of these is exotic. They're not about a secret exercise or a better "
            "supplement. They're the ordinary stuff that quietly caps how much progress a "
            "program can produce, no matter how hard you're working inside it.",
        ],
        "bullets": [
            "Too many exercises and not enough sets on the ones that matter. Five sets of one "
            "row does more than one set each of five.",
            "Going to failure on almost every set. It feels productive and leaves nothing to "
            "add next week, so progress stalls instead of building.",
            "No progression rule. Same weight for months because nothing on the page says when "
            "to add more.",
            "Random session order. The lifts that need the most energy get trained last, on "
            "whatever is left over after the warm-up exercises.",
            "Eating a lot less protein than you think you are. Most people underestimate by "
            "more than they'd guess, and training can only build on what you actually eat.",
        ],
        "callout": {
            "title": "THE FIX",
            "text": "Not one of these requires a new plan. {{coach_name}} usually just needs to "
            "fix these five inside the one you already have.",
        },
        "closing": [
            "Worth checking your own training against this list even if you never send a set "
            "in.",
        ],
        "cta": "Start week one",
    },
    {
        "day": 29,
        "subject": "motivation was never the problem",
        "preheader": "structure carries you through the weeks you don't feel like it",
        "headline": "Motivation was never the problem.",
        "body": [
            "Hey {{first_name}}, motivation was never the problem.",
            "You were waiting to feel ready before you started. Four weeks of emails later, "
            "that feeling still has not shown up, and that is not a coincidence. It was never "
            "going to show up on its own.",
        ],
        "callout": {
            "title": "What actually changes things",
            "text": "Nobody feels like training every single day, not even people who have "
            "been doing this for ten years. The people who keep showing up are not more "
            "motivated than you are. They just stopped needing to feel like it, because "
            "something outside their own willpower was doing the deciding for them.",
        },
        "closing": [
            "That is what a real plan does. It tells you what to do on a Tuesday when you are "
            "tired and do not want to think about it. It removes the decision, not the "
            "difficulty. You still have to do the work. You just stop needing to talk yourself "
            "into it every day before you can start.",
            "That is the only thing {{brand_name}} actually sells: structure that holds "
            "regardless of how you feel that morning. {{coach_name}} builds the plan and "
            "adjusts it as you change, and you stop having to be your own motivation.",
            "If you're ready to stop waiting for the feeling and put the structure in place "
            "instead, here's where that starts.",
        ],
        "cta": "Build the structure",
    },
    {
        "day": 30,
        "subject": "straight talk",
        "preheader": "what you get, what it costs, and how you'd cancel it",
        "headline": "Here's exactly what this is.",
        "body": [
            "Hey {{first_name}}, here is the straight version, no angle this time.",
            "Thirty days of emails is enough trying to be interesting. Here is plainly what "
            "this is.",
        ],
        "bullets": [
            "A training plan built and adjusted by {{coach_name}}, not a template.",
            "Direct coaching support when something needs to change.",
            "Cancel anytime. No contract, no lock-in.",
        ],
        "closing": [
            "Here's what happens on day one: you sign up, answer a few questions about your "
            "training and your schedule, and {{coach_name}} builds your first week around "
            "that. No generic plan waiting for you, no weeks-long onboarding. You start "
            "training almost right away.",
            "And here's how you cancel: from your account, whenever you want, no call and no "
            "one trying to talk you out of it.",
        ],
        "cta": "See the details",
    },
    {
        "day": 31,
        "subject": "the last email from {{brand_name}}",
        "preheader": "There's no more after this one. The door stays open.",
        "headline": "This is the last one.",
        "body": [
            "Hey {{first_name}}, this is the last one.",
            "You've heard from {{brand_name}} most days for a month, and that stops after "
            "this. This is the last email in this sequence.",
            "If none of this was ever going to be for you, that's fine, and thank you for "
            "reading this far. If you do want to start, nothing about the offer changes and "
            "nothing disappears at midnight. It's just there whenever you are.",
            "You can also just hit reply to this one. It reaches {{coach_name}} directly, and "
            "if you ever want to pick this up, that's all it takes.",
        ],
        "cta": "Start whenever",
    },
]
