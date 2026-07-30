"""Day 19 — "why you're always sore."

The recovery and sleep email. Most self-coached people run one dial: harder.
Sore means it worked, not sore means it didn't, so every session gets pushed
until the whole week is gray, nothing is easy and nothing is truly hard, and
progress stalls without an obvious cause. The teaching point here is a
reframe, not a scare: soreness is not the scorecard, the adaptation happens in
the recovery after the session, and most people train too hard on the days
that should be easy and not hard enough on the days that should be hard.

A callout carries the reframe (the one idea this day exists to land), and a
checklist replaces the numbered/bulleted comparison pattern used on 17 and 18
so three emails in a row don't share a shape. No offer language is load
bearing here, this is a pure teaching day that happens to end the same way
every day does.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail

_GREETING_FALLBACK = "Hey,"


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else _GREETING_FALLBACK
    headline = "Why you're always sore."

    p1 = (
        "If you can barely walk down stairs two days after a session, that is "
        "not proof it worked. It's often proof you didn't recover from the one "
        "before it."
    )

    body_html = "".join(
        [
            ds.paragraph(greeting),
            ds.lead(p1),
            ds.paragraph(
                "Most people training on their own only have one dial: harder. "
                "Sore means it worked, not sore means it didn't, so every "
                "session gets pushed until the whole week feels the same shade "
                "of gray. Nothing is truly easy, nothing is truly hard, and the "
                "body never gets a clean signal to adapt to."
            ),
            ds.callout(
                "Soreness is not the scorecard. The workout is the stimulus, "
                "recovery is where the adaptation actually happens. Skip the "
                "recovery and you're just accumulating fatigue, not fitness.",
                label="The reframe",
            ),
            ds.paragraph_html(
                f"So {ctx.voice_my} job isn't just writing the hard days. It's "
                f"making sure the easy days stay {ds.accent('genuinely easy')}, "
                f"so the hard days can be hard enough to matter."
            ),
            ds.checklist(
                [
                    "Easy days are easy on purpose, not a lesser version of a hard day.",
                    "Sleep and protein do more for your next session than anything you do in the gym today.",
                    "A plan that adjusts down on a bad week beats one that just keeps pushing through it.",
                ]
            ),
            ds.paragraph(
                "That's the part a fixed program can't do. It doesn't know "
                "which week you're in. A coach reads it and moves the dial for "
                "you, in both directions."
            ),
            ds.offer_card(ctx),
            ds.signature(ctx, sign_off="Rest up,"),
        ]
    )

    html = ds.render(
        ctx,
        eyebrow="DAY 19",
        headline=headline,
        body_html=body_html,
        cta_label="Fix the recovery gap",
        preheader="Soreness isn't the scorecard. Here's what actually drives progress.",
    )

    text = ds.plain_text(
        ctx,
        headline=headline,
        paragraphs=[
            greeting,
            p1,
            (
                "Most people training on their own only have one dial: harder. "
                "Sore means it worked, not sore means it didn't, so every session "
                "gets pushed until the whole week feels the same shade of gray. "
                "Nothing is truly easy, nothing is truly hard, and the body never "
                "gets a clean signal to adapt to."
            ),
            (
                "Soreness is not the scorecard. The workout is the stimulus, "
                "recovery is where the adaptation actually happens. Skip the "
                "recovery and you're just accumulating fatigue, not fitness."
            ),
            (
                f"So {ctx.voice_my} job isn't just writing the hard days. It's "
                "making sure the easy days stay genuinely easy, so the hard days "
                "can be hard enough to matter."
            ),
            "Easy days are easy on purpose, not a lesser version of a hard day.",
            "Sleep and protein do more for your next session than anything you do in the gym today.",
            "A plan that adjusts down on a bad week beats one that just keeps pushing through it.",
            (
                "That's the part a fixed program can't do. It doesn't know which "
                "week you're in. A coach reads it and moves the dial for you, in "
                "both directions."
            ),
        ],
        cta_label="Fix the recovery gap",
        sign_off="Rest up,",
    )

    return RenderedEmail(
        day=19,
        subject="why you're always sore",
        preheader="Soreness isn't the scorecard. Here's what actually drives progress.",
        html=html,
        text=text,
    )
