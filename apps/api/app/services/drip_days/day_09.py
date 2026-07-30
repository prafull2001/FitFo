"""Day 9 of the 31-day lead-nurture drip: "Nutrition without weighing every gram."

The lead has now seen a handful of training-focused emails. This is the first
one to talk about food, and it exists to kill a single assumption before it
becomes the reason someone never replies: that nutrition coaching means a food
scale, a spreadsheet, and a meal plan you have to follow forever. It doesn't.
This email explains what nutrition coaching actually looks like week to week,
built around what the person already eats rather than around a new diet they
have to adopt.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail

_DAY = 9


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"
    voice_i = ctx.voice_i
    voice_i_cap = voice_i[0].upper() + voice_i[1:]

    lead_line = f"{greeting} the food scale isn't the point. What you already eat is."

    body_parts = [
        ds.lead(lead_line),
        ds.paragraph(
            "Picture nutrition coaching and you probably picture a rigid meal plan: "
            "exact grams, exact meals, no room to breathe, forever."
        ),
        ds.paragraph_html(
            f"That's not how {voice_i} run it. {voice_i_cap} start with what you eat "
            f"this week, not some idealized version of your diet you'd only follow "
            f"for three days. {ds.accent('The plan is built around your life,')} "
            "not the other way around."
        ),
        ds.bullets(
            [
                "A look at your normal week: what you eat, when, and why",
                "Small swaps and portion changes, not a brand new menu",
                "Adjustments as your training and your schedule change",
                "Check ins that keep it fitting your life, week after week",
            ],
            marker="•",
        ),
        ds.paragraph(
            "No scale required. No foods banned because a chart said so. Just your "
            "normal meals, tuned until they're working for you instead of against you."
        ),
    ]

    if ctx.offer.has_offer:
        body_parts.append(
            ds.paragraph_html(
                f"{ds.strong('Getting started costs less this week too.')} Details below."
            )
        )

    body_parts.append(ds.offer_card(ctx))
    body_parts.append(ds.signature(ctx))

    html = ds.render(
        ctx,
        eyebrow="NUTRITION",
        headline="You don't need a food scale for this.",
        body_html="".join(body_parts),
        cta_label="See how it works",
        preheader="It's built around what you already eat, not a spreadsheet.",
    )

    text_paragraphs = [
        lead_line,
        "Picture nutrition coaching and you probably picture a rigid meal plan: "
        "exact grams, exact meals, no room to breathe, forever.",
        f"That's not how {voice_i} run it. {voice_i_cap} start with what you eat this "
        "week, not some idealized version of your diet. The plan is built around "
        "your life, not the other way around.",
        "What it actually looks like:\n"
        "- A look at your normal week: what you eat, when, and why\n"
        "- Small swaps and portion changes, not a brand new menu\n"
        "- Adjustments as your training and your schedule change\n"
        "- Check ins that keep it fitting your life, week after week",
        "No scale required. No foods banned because a chart said so. Just your "
        "normal meals, tuned until they're working for you instead of against you.",
    ]
    if ctx.offer.has_offer:
        text_paragraphs.append("Getting started costs less this week too. Details below.")

    text = ds.plain_text(
        ctx,
        headline="You don't need a food scale for this.",
        paragraphs=text_paragraphs,
        cta_label="See how it works",
    )

    return RenderedEmail(
        day=_DAY,
        subject="nutrition without weighing every gram",
        preheader="It's built around what you already eat, not a spreadsheet.",
        html=html,
        text=text,
    )
