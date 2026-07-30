"""Day 24 — "A week, hour by hour."

Makes coaching concrete instead of abstract by walking through what an actual
coached week contains, day by day, including the days with no training in
them. Most drip copy up to this point has argued a case; this one just shows
the thing. Uses `ds.numbered` for the seven days so it reads like a real
week and not a sales pitch, and keeps the language calm and specific on
purpose, the goal is "this looks doable" rather than "this looks intense".
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"

    body = "".join(
        [
            ds.lead("Here's an actual coached week, not the idea of one."),
            ds.paragraph(
                f"{greeting} it's easier to picture what you'd actually be signing up "
                "for than to take our word for it. So here's a normal week."
            ),
            ds.numbered(
                [
                    "Monday. A training session built around what you did last week, "
                    "not a generic plan. Weight, reps, and how it felt get logged in "
                    "under a minute.",
                    "Tuesday. Another session, or a rest day if that's where you are "
                    "in the plan. Either way, you know which one it is before you wake up.",
                    "Wednesday. A short check-in if something's off, a sore joint, a bad "
                    "night's sleep, a schedule change. Takes thirty seconds to flag, "
                    "gets a real answer the same day.",
                    "Thursday. Training session. This is usually the one where you "
                    "notice something's actually easier than it was three weeks ago.",
                    "Friday. Training session, or programmed rest, depending on how "
                    "the week's gone. Recovery is part of the plan, not a gap in it.",
                    "Saturday. Off. Genuinely off, not "
                    "'off but you should still feel bad about it.'",
                    "Sunday. A look at the week ahead. If anything needs adjusting "
                    "before it starts, that's when it happens, not after you've already "
                    "struggled through it.",
                ]
            ),
            ds.paragraph(
                "Two or three of those days have no workout in them at all. That's not "
                "a gap in the coaching, that's the coaching working: rest that's planned "
                "on purpose instead of guilt you talk yourself out of."
            ),
        ]
    )

    if ctx.offer.has_offer:
        body += ds.offer_card(ctx)
    body += ds.signature(ctx, sign_off="See you Monday,")

    subject = "a normal week, hour by hour"
    preheader = "What a coached week actually looks like, including the days you don't train."

    text = ds.plain_text(
        ctx,
        headline="A normal week, hour by hour.",
        paragraphs=[
            f"{greeting} here's an actual coached week, not the idea of one.",
            "Monday: a session built around last week, logged in under a minute.",
            "Tuesday: another session, or a rest day, and you know which before you wake up.",
            "Wednesday: a short check-in if something's off. Thirty seconds to flag, "
            "a real answer the same day.",
            "Thursday: training. Usually the day something feels easier than it did "
            "three weeks ago.",
            "Friday: training, or programmed rest, depending how the week's gone.",
            "Saturday: off. Genuinely off.",
            "Sunday: a look at next week, adjusted before it starts if it needs it.",
            "Two or three of those days have no workout at all. That's not a gap, "
            "that's the coaching working.",
        ],
        cta_label="See a real week",
        sign_off="See you Monday,",
    )

    return RenderedEmail(
        day=24,
        subject=subject,
        preheader=preheader,
        html=ds.render(
            ctx,
            eyebrow="DAY 24",
            headline="What a coached week actually contains.",
            body_html=body,
            cta_label="See a real week",
            preheader=preheader,
        ),
        text=text,
    )
