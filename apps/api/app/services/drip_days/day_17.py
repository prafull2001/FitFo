"""Day 17 — "Training on the road."

By day 17 the lead has almost certainly hit the objection that kills a fixed
program: a trip, a shift change, a week where the gym they planned around is
not the gym they get. A downloaded PDF has no answer for that; it just gets
skipped, and a skipped week turns into a skipped month. This email's one job
is to name that failure mode and show what a coach does differently: swap the
session for what is actually available (hotel room, no equipment, a bad
night's sleep) instead of leaving a blank box on the calendar.

Numbered list carries the argument (three concrete swaps). No callout, no
stat row, keeps the day visually distinct from its neighbors. Offer stays
gated as always.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail

_GREETING_FALLBACK = "Hey,"


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else _GREETING_FALLBACK
    headline = "Your program doesn't travel. Your coach does."

    p1 = (
        "The plan you wrote yourself does not survive a hotel room, a canceled "
        "flight, or a week of double shifts."
    )
    p2 = (
        "It was built for a normal week. The first time your week stops being "
        "normal, it has nothing to say back. So you skip the session, tell "
        "yourself you'll make it up, and the week after that gets skipped too."
    )

    body_html = "".join(
        [
            ds.paragraph(greeting),
            ds.lead(p1),
            ds.paragraph(p2),
            ds.paragraph_html(
                f"That's the difference between a program and a coach. A "
                f"program is fixed. When {ctx.voice_i} write your week, "
                f"{ctx.voice_i} can {ds.strong('change it the same day')} the "
                f"ground changes under you."
            ),
            ds.numbered(
                [
                    "No gym, just a hotel room and a floor: the session becomes tempo work and carries, not a rest day.",
                    "Long shift or a bad night's sleep: the session gets shorter and lighter, not skipped.",
                    "Only a hotel gym with a treadmill and dumbbells: you get a real session built from exactly that, sent to you before you land.",
                ]
            ),
            ds.paragraph(
                "You don't have to plan for any of that ahead of time. Tell "
                f"{ctx.voice_me} where you are and what you've got, and the "
                "session for that day gets rebuilt around it."
            ),
            ds.offer_card(ctx),
            ds.signature(ctx, sign_off="See you wherever you are,"),
        ]
    )

    html = ds.render(
        ctx,
        eyebrow="DAY 17",
        headline=headline,
        body_html=body_html,
        cta_label="Train on the road",
        preheader="What happens to your week when the gym you planned for isn't there.",
    )

    text = ds.plain_text(
        ctx,
        headline=headline,
        paragraphs=[
            greeting,
            p1,
            p2,
            (
                f"That's the difference between a program and a coach. A program is "
                f"fixed. When {ctx.voice_i} write your week, {ctx.voice_i} can change "
                f"it the same day the ground changes under you."
            ),
            "No gym, just a hotel room and a floor: the session becomes tempo work and carries, not a rest day.",
            "Long shift or a bad night's sleep: the session gets shorter and lighter, not skipped.",
            "Only a hotel gym with a treadmill and dumbbells: you get a real session built from exactly that, sent to you before you land.",
            (
                f"You don't have to plan for any of that ahead of time. Tell "
                f"{ctx.voice_me} where you are and what you've got, and the "
                "session for that day gets rebuilt around it."
            ),
        ],
        cta_label="Train on the road",
        sign_off="See you wherever you are,",
    )

    return RenderedEmail(
        day=17,
        subject="what travel does to your program",
        preheader="What happens to your week when the gym you planned for isn't there.",
        html=html,
        text=text,
    )
