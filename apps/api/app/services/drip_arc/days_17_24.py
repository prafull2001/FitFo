"""Days 17-24 of the 31-day lead-nurture arc, as editable content.

This stretch is the middle of the sequence, where the easy arguments are
already spent and the emails have to do harder, more specific work. It opens
with the objection that kills a fixed program outright, a travel week or a
disrupted schedule that a downloaded PDF has no answer for (day 17), then
goes straight at the money question instead of dancing around it (day 18).
From there it turns inward: why soreness is not the scorecard and recovery
is where the adaptation actually happens (day 19), then a deliberate change
of pace where the pitch flips and states plainly what coaching needs from
the client rather than what it gives them (day 20). The back half names the
plateau that shows up right around week three and explains the mechanism
instead of just promising to fix it (day 21), makes the case for
consistency over intensity with a plain piece of arithmetic (day 22),
answers the real, quiet objection under all the others, the fear of paying
for something that does not work (day 23), and closes the stretch by making
the whole idea concrete: a coached week, walked through day by day,
including the days with no training in them (day 24).

Ported from the old ``app/services/drip_days/day_17.py`` through
``day_24.py`` modules. Copy, structure and voice are preserved wherever the
two hard rules in ``app.services.drip_arc`` allow it; see the per-day notes
below for what had to change and why.

Day 18 (price) and day 23 (risk) were originally written to render cleanly
with or without an offer, gated behind ``ctx.offer.has_offer`` in the old
Python. Blocks cannot branch, so that property is preserved here by keeping
every sentence offer-agnostic; the promo block itself is what appears or
does not appear, per the campaign's discount ladder.
"""

from __future__ import annotations

from typing import Any, Dict, List

ENTRIES: List[Dict[str, Any]] = [
    {
        # Day 17 was fine as written: "Your program doesn't travel. Your
        # coach does." leans on {{coach_name}} naturally once ctx.voice_i /
        # ctx.voice_me are swapped for second person and merge tags.
        "day": 17,
        "subject": "what travel does to your program",
        "preheader": "What happens to your week when the gym you planned for isn't there.",
        "headline": "Your program doesn't travel. Your coach does.",
        "body": [
            "Hey {{first_name}}, the plan you wrote yourself does not survive a hotel room, a canceled flight, or a week of double shifts.",
            "It was built for a normal week. The first time your week stops being normal, it has nothing to say back. So you skip the session, tell yourself you'll make it up, and the week after that gets skipped too.",
            "That's the difference between a program and a coach. A program is fixed. {{coach_name}} can change your week the same day the ground changes under you.",
        ],
        "bullets": [
            "No gym, just a hotel room and a floor: the session becomes tempo work and carries, not a rest day.",
            "Long shift or a bad night's sleep: the session gets shorter and lighter, not skipped.",
            "Only a hotel gym with a treadmill and dumbbells: you get a real session built from exactly that, sent to you before you land.",
        ],
        "closing": [
            "You don't have to plan for any of that ahead of time. Send {{coach_name}} where you are and what you've got, and the session for that day gets rebuilt around it.",
        ],
        "cta": "Train on the road",
    },
    {
        # Day 18: the price email. Rule 2 is the whole assignment here.
        # Every dollar comparison and the closing "honest math" line got
        # rewritten to reference the offer only through {{discount}} /
        # {{price}} / {{discounted_price}}, so the paragraph still argues
        # value without ever naming a figure itself; the promo block
        # supplies the real numbers when the funnel has one.
        "day": 18,
        "subject": "let's talk about the price",
        "preheader": "The honest math on what coaching actually costs you.",
        "headline": "Let's talk about the price.",
        "body": [
            "Hey {{first_name}}, you've been thinking about it. Not the workouts, the number. That's normal, and it's not a reason to feel bad about where you're at.",
            "So let's just say it plainly instead of talking around it.",
        ],
        "bullets": [
            "A coffee habit you don't think twice about.",
            "A streaming stack you half use and never cancel.",
            "A delivery order on a night you didn't feel like cooking.",
        ],
        "callout": {
            "title": "What the price actually buys",
            "text": (
                "What you're paying for isn't a workout list, you can get that "
                "free. It's someone who looks at your week, adjusts the plan "
                "when your week doesn't cooperate, and answers the question "
                "you didn't know to ask. That's what most people who train "
                "alone never get, and it's the whole reason they stall out."
            ),
        },
        "closing": [
            "Not one of those changes how you look, move, or feel a year from now. This is the one that does.",
            "This is not a sales pitch dressed up as honesty. It's the honest math: {{price}} a month for real coaching is less than most of what's already leaving your account on autopilot, and it's the only one of those charges built to change your body.",
        ],
        "cta": "See what's included",
    },
    {
        # Day 19: pure teaching day, the pronoun swap is a light touch here.
        "day": 19,
        "subject": "why you're always sore",
        "preheader": "Soreness isn't the scorecard. Here's what actually drives progress.",
        "headline": "Why you're always sore.",
        "body": [
            "Hey {{first_name}}, if you can barely walk down stairs two days after a session, that is not proof it worked. It's often proof you didn't recover from the one before it.",
            "Most people training on their own only have one dial: harder. Sore means it worked, not sore means it didn't, so every session gets pushed until the whole week feels the same shade of gray. Nothing is truly easy, nothing is truly hard, and the body never gets a clean signal to adapt to.",
        ],
        "callout": {
            "title": "The reframe",
            "text": (
                "Soreness is not the scorecard. The workout is the stimulus, "
                "recovery is where the adaptation actually happens. Skip the "
                "recovery and you're just accumulating fatigue, not fitness."
            ),
        },
        "bullets": [
            "Easy days are easy on purpose, not a lesser version of a hard day.",
            "Sleep and protein do more for your next session than anything you do in the gym today.",
            "A plan that adjusts down on a bad week beats one that just keeps pushing through it.",
        ],
        "closing": [
            "{{coach_name}}'s job isn't just writing the hard days. It's making sure the easy days stay genuinely easy, so the hard days can be hard enough to matter.",
            "That's the part a fixed program can't do. It doesn't know which week you're in. A coach reads it and moves the dial for you, in both directions.",
        ],
        "cta": "Fix the recovery gap",
    },
    {
        # Day 20: the hardest edit in this stretch. The old title and lede
        # were built entirely around "what we ask of you" / "what I need
        # from you", which rule 1 forbids outright. Reframed as a two-sided
        # deal stated in second person and {{brand_name}}, keeping the same
        # plain, understated register and the same three asks, unchanged.
        "day": 20,
        "subject": "the deal, both sides of it",
        "preheader": "Coaching works both ways. Here's the honest list of what's on you.",
        "headline": "The deal, both sides of it.",
        "body": [
            "Hey {{first_name}}, every email so far has been about what you get. This one's about what {{brand_name}} needs from you.",
            "Coaching isn't a program you receive and a result that happens to you. It only works if both sides show up. Here's the honest list of what that looks like on yours.",
        ],
        "bullets": [
            "Log your sessions. Not perfectly, just log them, so the plan is built on what actually happened, not what was supposed to happen.",
            "Reply to check-ins. A short answer is enough. Silence is the only thing {{coach_name}} can't work with.",
            "Be honest about the week, especially the bad ones. A rough week tells your coach more than a perfect one, but only if it gets heard.",
        ],
        "closing": [
            "That's it. {{coach_name}} handles the programming, the adjustments, and the plan. You handle showing up and telling the truth.",
            "If that sounds fair, this is a good fit. If you're looking for a plan you never have to talk to anyone about, it probably isn't, and that's alright too.",
        ],
        "cta": "See if this fits",
    },
    {
        "day": 21,
        "subject": "the plateau isn't about effort",
        "preheader": "Why three weeks in is exactly when progress stalls, and what actually restarts it.",
        "headline": "Why progress stops at exactly this point.",
        "body": [
            "Three weeks of the same workout stops working around week three. That's not bad luck.",
            "Hey {{first_name}}, if the weights on the bar haven't moved lately, here's what's actually happening.",
            "Your body adapts to a specific stress, fast. The first few sessions of any new program feel hard because everything is new: the exercises, the order, the volume. By session ten, none of that is new anymore. The stimulus is the same, so the response is the same. Nothing left to adapt to.",
        ],
        "callout": {
            "title": "What's actually happening",
            "text": (
                "A plateau isn't a sign you're not working hard enough. It's a "
                "sign the plan stopped asking anything new of you."
            ),
        },
        "closing": [
            "Pushing harder inside the same plan doesn't fix this. More effort on a stimulus your body already handles just gets you tired, not better. What breaks a plateau is a planned change: different volume, a different exercise variation, a different rep range, timed on purpose instead of stumbled into after eight weeks of stalling.",
            "That's the part that's hard to do alone. Knowing when to change something and knowing what to change it to is most of what coaching is: {{coach_name}} watches what's actually happening in your training and changes the plan before you've spent three more weeks stalled on it.",
        ],
        "cta": "Break the plateau",
    },
    {
        "day": 22,
        "subject": "consistency beats intensity, every time",
        "preheader": "The math on why fewer sessions for longer beats more sessions for a month.",
        "headline": "The case for showing up over going hard.",
        "body": [
            "Three sessions a week for a year beats six a week for five weeks.",
            "Hey {{first_name}}, do the math for a second.",
            "Six sessions a week for five weeks is thirty sessions, if the person doesn't burn out first, which they usually do. Three sessions a week for a year is a hundred and fifty six. It isn't close. The person who trained less per week, but kept training, did five times the work.",
        ],
        "closing": [
            "Intensity feels like progress in the moment. Consistency is what progress is actually made of. A body needs an uninterrupted stretch of training to adapt, recover, and adapt again. A program that's too hard to sustain never gives it that stretch, it gives it five good weeks and then nothing.",
            "This is the part {{coach_name}} spends most of the time on with clients, and it isn't writing a harder workout. It's the check-in that happens whether or not you feel like training that week. Coaching is an adherence tool before it is anything else. The plan matters. Whether you actually do the plan on week forty matters more.",
        ],
        "cta": "Build something that lasts",
    },
    {
        # Day 23: risk-reversal email, also written to work with or
        # without an offer (rule 2: no promo language stated as fact).
        # "we ask" the reader's own imagined question is a quoted
        # first-person line the reader is thinking, not the coach's
        # voice, so it stays as written; see the verification note below.
        "day": 23,
        "subject": "what if it doesn't work for me",
        "preheader": "Cancel anytime, no contract, and a plan that changes if it isn't working.",
        "headline": "What if it doesn't work for me?",
        "body": [
            "“What if I pay for this and it doesn't work for me?”",
            "Hey {{first_name}}, that's probably closer to the real question than price or time. So let's answer it straight.",
        ],
        "callout": {
            "title": "The honest answer",
            "text": (
                "There's no contract. You can cancel anytime, from your phone, "
                "in one tap. Nobody has to talk you out of leaving."
            ),
        },
        "closing": [
            "No promises about your results. Anyone who tells you exactly what will happen in your body by a specific date is guessing. What {{coach_name}} can tell you is what actually happens on the other side: you don't get a plan on day one and get left with it.",
            "If a lift stalls, if your schedule changes, if something isn't sitting right, that gets flagged and changed. That's the actual difference between a program you download once and coaching: one of them adjusts when reality doesn't match the plan, the other one doesn't know reality changed.",
            "So the honest version of the risk is small. Try it. If it isn't right, you leave, no hoops.",
        ],
        "cta": "Try it, low risk",
    },
    {
        "day": 24,
        "subject": "a normal week, hour by hour",
        "preheader": "What a coached week actually looks like, including the days you don't train.",
        "headline": "What a coached week actually contains.",
        "body": [
            "Here's an actual coached week, not the idea of one.",
            "Hey {{first_name}}, it's easier to picture what you'd actually be signing up for than to take anyone's word for it. So here's a normal week.",
        ],
        "bullets": [
            "Monday. A training session built around what you did last week, not a generic plan. Weight, reps, and how it felt get logged in under a minute.",
            "Tuesday. Another session, or a rest day if that's where you are in the plan. Either way, you know which one it is before you wake up.",
            "Wednesday. A short check-in if something's off, a sore joint, a bad night's sleep, a schedule change. Takes thirty seconds to flag, gets a real answer the same day.",
            "Thursday. Training session. This is usually the one where you notice something's actually easier than it was three weeks ago.",
            "Friday. Training session, or programmed rest, depending on how the week's gone. Recovery is part of the plan, not a gap in it.",
            "Saturday. Off. Genuinely off, not ‘off but you should still feel bad about it.’",
            "Sunday. A look at the week ahead. If anything needs adjusting before it starts, that's when it happens, not after you've already struggled through it.",
        ],
        "closing": [
            "Two or three of those days have no workout in them at all. That's not a gap in the coaching, that's the coaching working: rest that's planned on purpose instead of guilt you talk yourself out of.",
        ],
        "cta": "See a real week",
    },
]
