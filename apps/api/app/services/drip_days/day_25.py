"""Day 25 — "A PDF can't see you."

The case against static programming: a downloaded plan, a template, or an
AI-generated split is fixed the moment it's produced. It cannot ask how your
shoulder feels, notice the gym you drove to has no bar past 45s, or account for
the four hours of sleep you got before this session. This sits late in the
sequence, after days that have made the "coaching adapts" claim in passing, to
give it one email of its own with no discount talk mixed in early: the offer
only shows up after the argument is made on its own terms.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail


def build(ctx: DripContext) -> RenderedEmail:
    name = ctx.greeting_name
    greeting = f"Hey {name}," if name else "Hey,"
    i_do = ctx.voice_i.capitalize()

    body_html = "".join(
        [
            ds.lead(
                f"{greeting} a program on a page can only ever describe last week. "
                "It has no idea what today looks like."
            ),
            ds.paragraph(
                "You've probably downloaded one before. A PDF, a spreadsheet, a split "
                "an app generated for you in ten seconds. It reads the same on week one "
                "and week twelve, whether you slept eight hours or three, whether your "
                "knee is fine or you tweaked it Tuesday running for a bus."
            ),
            ds.bullets(
                [
                    "It doesn't know your gym only has dumbbells up to 50s, so it keeps writing sets you can't load.",
                    "It doesn't know you've been favoring your right side since an old ankle sprain.",
                    "It doesn't know you slept four hours last night and today is not a day to chase a new max.",
                    "It doesn't know you missed two sessions, so it just keeps assuming you didn't.",
                ],
                marker="•",
            ),
            ds.callout(
                f"{i_do} read what actually happened last week before {ctx.voice_i} write what happens "
                f"this week. A plan with a person behind it changes because you do. That's the entire job.",
                label="THE DIFFERENCE",
            ),
            ds.paragraph_html(
                f"This isn't a knock on discipline. Plenty of people who fail on a static plan "
                f"would do fine with one that {ds.strong('adjusted to them')} instead of asking them "
                f"to adjust to it. {ds.accent('That is the whole pitch.')}"
            ),
            (
                ds.paragraph_html(
                    "If you've been sitting on this, here's a nudge to stop reading plans that can't "
                    "see you and start working with one that can."
                )
                if ctx.offer.has_offer
                else ""
            ),
            ds.offer_card(ctx),
            ds.signature(ctx),
        ]
    )

    html = ds.render(
        ctx,
        eyebrow="DAY 25",
        headline="A PDF can't see you.",
        body_html=body_html,
        cta_label="See how it adapts",
        preheader="It doesn't know your gym, your sleep, or what happened Tuesday.",
    )
    text = ds.plain_text(
        ctx,
        headline="A PDF can't see you.",
        paragraphs=[
            f"{greeting} a program on a page can only ever describe last week. It has no idea "
            "what today looks like.",
            "You've probably downloaded one before. It reads the same on week one and week "
            "twelve, whether you slept eight hours or three, whether your knee is fine or you "
            "tweaked it Tuesday running for a bus.",
            "It doesn't know your gym's equipment, an old injury you're favoring, a bad night's "
            "sleep, or the two sessions you missed. It just keeps assuming last week went to plan.",
            f"{i_do} read what actually happened before {ctx.voice_i} write what happens next. A "
            "plan with a person behind it changes because you do. That's the entire job.",
        ],
        cta_label="See how it adapts",
    )
    return RenderedEmail(
        day=25,
        subject="a PDF can't see you",
        preheader="It doesn't know your gym, your sleep, or what happened Tuesday.",
        html=html,
        text=text,
    )
