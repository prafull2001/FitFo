"""Day 13 — "How we measure progress."

Two weeks in, a lead has almost certainly weighed themselves and been
disappointed by the number, or is bracing to be. This day argues against the
scale as a single metric and lays out what a coach actually watches: the
lifts, the photos, how clothes fit, energy, and whether the weeks add up. It
closes by setting an honest expectation for what month one feels like, so the
next few days of the sequence land on a reader who is not measuring
themselves against the wrong yardstick.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail

DAY = 13


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"

    body = "".join(
        [
            ds.lead("The scale is a bad single metric. It's just not the whole story."),
            ds.paragraph(
                "It moves with water, sodium, sleep, and where you are in the week before "
                "it moves with fat. Weigh in every day and you'll spend half the month "
                "convinced the plan isn't working, even on a week it is."
            ),
            ds.callout(
                f"Here's what {ctx.voice_i} actually {'watch' if ctx.is_jn_duo else 'watches'} "
                "with a client.",
                label="What actually gets tracked",
            ),
            ds.numbered(
                [
                    "The lifts. Are the same reps getting easier, or is the weight going up.",
                    "Photos, same light, same pose, every couple weeks. Your eyes lie to you in "
                    "the mirror every day. They don't lie four weeks apart.",
                    "How your clothes fit. The pair of jeans that were tight. The shirt that "
                    "was tighter. This shows up before the scale agrees.",
                    "Energy. Are you tired at 3pm every day, or are you not.",
                    "Consistency rate. Not perfection, whether the plan actually got done most "
                    "days most weeks.",
                ]
            ),
            ds.paragraph(
                "Not one of those moves in a straight line either. But watch all five together "
                "and you can tell the difference between 'this isn't working' and 'this is week two.'"
            ),
            ds.eyebrow_rule(),
            ds.paragraph_html(
                f"Here's the honest version of month one: {ds.strong('it feels slower than you want.')} "
                "The lifts move first, usually inside two or three weeks. The mirror and the "
                "scale are the last things to agree with you, not the first. That's normal. "
                "That's not the plan failing."
            ),
            ds.paragraph(
                "If you're still deciding whether to start, this is the part worth knowing "
                "going in, so the first slow weeks don't talk you out of the thing that "
                "was about to work."
            ),
            ds.offer_card(ctx),
            ds.signature(ctx),
        ]
    )

    return RenderedEmail(
        day=DAY,
        subject="how we actually measure progress",
        preheader="The scale is the last thing to agree with you, not the first.",
        html=ds.render(
            ctx,
            eyebrow="DAY 13",
            headline="Progress is more than a number on a scale",
            body_html=body,
            cta_label="See how it works",
            preheader="The scale is the last thing to agree with you, not the first.",
        ),
        text=ds.plain_text(
            ctx,
            headline="Progress is more than a number on a scale",
            paragraphs=[
                greeting,
                "The scale is a bad single metric. It moves with water, sodium, and sleep "
                "before it moves with fat.",
                f"What {ctx.voice_i} actually {'watch' if ctx.is_jn_duo else 'watches'}: the "
                "lifts going up, photos every couple weeks, how your clothes fit, your energy, "
                "and whether the plan actually got done most days.",
                "Month one is honest, not fast. The lifts move first. The mirror and the scale "
                "are the last things to agree with you.",
                "If you're still deciding, that's worth knowing going in, so the first slow "
                "weeks don't talk you out of something that was about to work.",
            ],
            cta_label="See how it works",
        ),
    )
