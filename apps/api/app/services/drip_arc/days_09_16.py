"""Days 9-16 of the 31-day lead-nurture arc: the teaching and objection-handling middle.

Ported from the hand-written modules in ``app/services/drip_days/day_09.py``
through ``day_16.py``. Days 1-8 introduce coaching and what is included; this
stretch is where the sequence slows down and does the actual convincing work:

* Day 9 kills the "this means a food scale forever" assumption about nutrition.
* Day 10 gets concrete with a checklist of what changes in the first two weeks.
* Day 11 answers "I'm not advanced enough for this" before it stops a beginner
  from ever replying.
* Day 12 is the one purely teaching email in the whole arc: progressive
  overload, explained with no pitch until the very end.
* Day 13 resets the reader's yardstick for progress before the scale
  disappoints them, two weeks in.
* Day 14 is the short, honest cost-of-waiting email: no countdown, no guilt,
  just what two weeks of thinking about it actually costs.
* Day 15 handles a bad experience with a previous coach head-on, by name
  (template plan, a coach who went quiet, an app with nobody behind it) rather
  than a vague "we're different."
* Day 16 is the product tour: what is actually inside the app, verified
  against the real mobile app rather than described in the abstract.

The old modules picked between a solo-coach voice and a Jacob & Nuno voice at
render time (``ctx.voice_i`` / ``ctx.voice_my`` / ``ctx.voice_me``). Blocks
here are static, so every sentence that used to branch on that has been
rewritten to avoid "I" and "we" entirely: second person, passive voice, or
``{{coach_name}}`` / ``{{brand_name}}`` used only where no subject-verb
agreement is required (a merge tag can't tell the renderer whether to write
"is" or "are"). The single exception is day 11's objection, which is the
reader's own voice ("I'm not advanced enough"), not the coach's, and is kept
as a quote for that reason.

Every day in this stretch sits at the arc's steady 25% first-month discount,
so none of the copy below states a number. The promo block that
``build_email_blocks`` appends states the actual terms.
"""

from __future__ import annotations

from typing import Any, Dict, List

ENTRIES: List[Dict[str, Any]] = [
    {
        "day": 9,
        "subject": "nutrition without weighing every gram",
        "preheader": "It's built around what you already eat, not a spreadsheet.",
        "headline": "You don't need a food scale for this.",
        "body": [
            "Hey {{first_name}}, the food scale isn't the point. What you already eat is.",
            "Picture nutrition coaching and you probably picture a rigid meal plan: "
            "exact grams, exact meals, no room to breathe, forever.",
            "That's not how it works here. It starts with what you eat this week, not "
            "some idealized version of your diet you'd only follow for three days. "
            "The plan is built around your life, not the other way around.",
        ],
        "bullets": [
            "A look at your normal week: what you eat, when, and why",
            "Small swaps and portion changes, not a brand new menu",
            "Adjustments as your training and your schedule change",
            "Check ins that keep it fitting your life, week after week",
        ],
        "closing": [
            "No scale required. No foods banned because a chart said so. Just your "
            "normal meals, tuned until they're working for you instead of against you.",
            "Getting started costs less this week. Details are below.",
        ],
        "cta": "See how it works",
    },
    {
        "day": 10,
        "subject": "what gets fixed in your first 14 days",
        "preheader": "Five things almost every new client is doing wrong on day one.",
        "headline": "What gets fixed in your first 14 days.",
        "body": [
            "Hey {{first_name}}, two weeks in, most of this is already different.",
            "You don't need to overhaul your whole life to see the difference "
            "coaching makes. Most of it comes from fixing the same handful of "
            "things, early, before they turn into habits.",
        ],
        "bullets": [
            "Which exercises actually fit your joints and your goals, not just the "
            "ones you already know",
            "How heavy you actually go, most people are leaving weight on the bar "
            "or grinding through reps that are too heavy",
            "The order you do things in, so your most important lifts don't happen "
            "after you're already fried",
            "How many days a week actually fit your schedule, instead of a plan "
            "you can't keep up with",
            "The basics of sleep and food that quietly decide whether any of the "
            "training pays off",
        ],
        "closing": [
            "It's not complicated. It's just easy to miss when you're programming "
            "for yourself and too close to it to see clearly.",
            "The sooner you start, the sooner this list stops applying to you.",
        ],
        "cta": "See the plan",
    },
    {
        "day": 11,
        "subject": "you don't need to be advanced for this",
        "preheader": "Coaching helps most before bad habits have time to set in.",
        "headline": "You don't need to be advanced for this.",
        "body": [
            "Hey {{first_name}}, the best time to get coaching isn't after you've "
            "made every mistake on your own.",
            "A lot of people wait to reach out because they think coaching is for "
            "people who are already serious. Already lifting for years. Already "
            "know their way around a gym.",
        ],
        "quote": {
            "text": "I'm not advanced enough for this yet.",
            "author": "the thing almost everyone thinks before they start",
        },
        "bullets": [
            "You build the right habits from day one instead of unlearning bad "
            "ones later",
            "You skip years of trial and error most people spend guessing",
            "You get a second set of eyes before small mistakes turn into patterns",
        ],
        "closing": [
            "It works the other way around. The earlier you get the fundamentals "
            "right, the less catching up there is to do later, undoing habits you "
            "didn't know were wrong.",
            "This isn't about being impressive on day one. Nobody expects that, "
            "least of all a coach. It's about not spending the next two years "
            "finding out the hard way what a second opinion could tell you now.",
            "Wherever you're starting from, that's exactly where the plan starts too.",
        ],
        "cta": "Get started",
    },
    {
        "day": 12,
        "subject": "progressive overload, explained properly",
        "preheader": "The one mechanism that makes training work, no jargon.",
        "headline": "Progressive overload, explained properly.",
        "body": [
            "Hey {{first_name}}, one idea makes training work. Almost nobody "
            "applies it correctly on their own.",
            "It's called progressive overload, and the name makes it sound more "
            "complicated than it is. It just means asking a little more of your "
            "body than it's used to, on purpose, over time.",
            "Not more pain. Not a harder workout for the sake of being harder. "
            "More demand: a bit more weight, a bit more reps, a bit more total "
            "work than last time, in a way your body actually notices.",
        ],
        "callout": {
            "title": "THE CORE IDEA",
            "text": "Your body only adapts to the exact amount of stress you give "
            "it, no more. If nothing about your training changes from week to "
            "week, neither will you.",
        },
        "closing": [
            "Almost nobody applies this well on their own, and it's usually one "
            "of two mistakes. Either the same workout gets repeated for months "
            "with nothing added, or weight gets added every single session until "
            "something starts to hurt. Both miss the point. Overload has to be "
            "gradual, and it has to be based on what you actually did last time, "
            "not a guess.",
            "You can absolutely do this yourself. Write down what you lift. Add "
            "a small amount when it starts to feel easy. Hold steady when it "
            "doesn't. That's the whole mechanism, and it works whether or not "
            "you ever hire a coach.",
            "What coaching actually adds is doing that tracking and adjusting "
            "for you, every week, so you're never guessing whether today is a "
            "day to push or a day to hold.",
        ],
        "cta": "Put it into practice",
    },
    {
        "day": 13,
        "subject": "how progress actually gets measured",
        "preheader": "The scale is the last thing to agree with you, not the first.",
        "headline": "Progress is more than a number on a scale",
        "body": [
            "Hey {{first_name}}, the scale is a bad single metric. It's just not "
            "the whole story.",
            "It moves with water, sodium, sleep, and where you are in the week "
            "before it moves with fat. Weigh in every day and you'll spend half "
            "the month convinced the plan isn't working, even on a week it is.",
        ],
        "callout": {
            "title": "WHAT ACTUALLY GETS TRACKED",
            "text": "Here's what actually gets watched with a client, week to week.",
        },
        "bullets": [
            "The lifts. Are the same reps getting easier, or is the weight going up.",
            "Photos, same light, same pose, every couple weeks. Your eyes lie to "
            "you in the mirror every day. They don't lie four weeks apart.",
            "How your clothes fit. The pair of jeans that were tight. The shirt "
            "that was tighter. This shows up before the scale agrees.",
            "Energy. Are you tired at 3pm every day, or are you not.",
            "Consistency rate. Not perfection, whether the plan actually got "
            "done most days most weeks.",
        ],
        "closing": [
            "Not one of those moves in a straight line either. But watch all "
            "five together and you can tell the difference between 'this isn't "
            "working' and 'this is week two.'",
            "Here's the honest version of month one: it feels slower than you "
            "want. The lifts move first, usually inside two or three weeks. The "
            "mirror and the scale are the last things to agree with you, not "
            "the first. That's normal. That's not the plan failing.",
            "If you're still deciding whether to start, this is the part worth "
            "knowing going in, so the first slow weeks don't talk you out of "
            "the thing that was about to work.",
        ],
        "cta": "See how it works",
    },
    {
        "day": 14,
        "subject": "two weeks of thinking about it",
        "preheader": "Not a countdown. Just what two weeks actually costs.",
        "headline": "Another year of guessing, or not",
        "body": [
            "Hey {{first_name}}, it's been two weeks since you first looked at this.",
            "Two weeks is not a long time. But it's also exactly how long a "
            "training block takes to start showing you something, if you'd "
            "started it.",
        ],
        "callout": {
            "title": "THE HONEST VERSION",
            "text": "Nothing has to change today. But the plan you haven't "
            "started yet is the same plan it was two weeks ago, and it still "
            "isn't written.",
        },
        "closing": [
            "That's really the whole email. Not a countdown, not a guilt trip. "
            "Just a fact: the version of this year where you're already two "
            "weeks into a real plan is still available. It just starts on "
            "whatever day you start it.",
        ],
        "cta": "Start the plan",
    },
    {
        "day": 15,
        "subject": "if your last coach didn't work out",
        "preheader": "Template plan, went quiet, or handed off to an app. Here's the fix.",
        "headline": "You've tried coaching before",
        "body": [
            "Hey {{first_name}}, maybe you've done coaching before, and it "
            "didn't stick.",
            "That's not a reason to write off coaching. It's usually a reason "
            "to write off the specific coach. A few things tend to go wrong, "
            "and it's worth being specific about which one happened to you.",
        ],
        "bullets": [
            "A template plan. Same spreadsheet as everyone else, your name "
            "pasted at the top.",
            "A coach who checked in for the first two weeks and then went quiet.",
            "Paying for coaching and getting handed off to an app, with no one "
            "actually looking at what you logged.",
        ],
        "closing": [
            "Here's what's specifically different here. Your plan is built "
            "from your intake, not pulled off a shelf, that's what "
            "personalized actually means in practice. Your plan stays with "
            "{{coach_name}} throughout, not handed to a rotating assistant. "
            "And there's no contract keeping you in it if it stops working "
            "for you, cancel anytime, no lock-in.",
            "100+ athletes have been coached this way already, not because "
            "the last coach was a bad person, but because a plan that isn't "
            "built for you and isn't watched by anyone doesn't hold up past "
            "week three.",
        ],
        "cta": "See how this works",
    },
    {
        "day": 16,
        "subject": "what's actually in the app",
        "preheader": "Plan, logging, check-ins, messaging, and your progress history.",
        "headline": "What's actually in the app",
        "body": [
            "Hey {{first_name}}, you've heard the pitch. Here's what's "
            "actually in the app.",
            "No abstractions, just the five things you'd open on day one.",
        ],
        "bullets": [
            "Your plan. Training and nutrition built from your intake, and it "
            "adjusts to your week as your check-ins come in, not a static PDF.",
            "Logging. Set-by-set tracking that shows your last numbers as you "
            "train, food and cardio in one place, so you're not juggling three "
            "apps.",
            "The check-in loop. Quick daily check-ins and a weekly check-in "
            "that actually feeds back into your plan, not a box you check and "
            "forget.",
            "Messaging {{coach_name}}. Direct messages and a coach inbox in "
            "the app, so a question doesn't have to wait for the next call.",
            "Progress history. Weight over time and progress photos in one "
            "place, so you can see the month instead of guessing at it.",
        ],
        "closing": [
            "That's the whole product. No dashboard you'll never open, no "
            "seventeen tabs. Just the plan, the logging, and a coach who can "
            "see both.",
        ],
        "cta": "Take a look",
    },
]
