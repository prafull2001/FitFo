"""Day 11 of the 31-day lead-nurture drip: "You don't need to be advanced for this."

The most common reason a beginner talks themselves out of coaching: the belief
that coaching is for people who are already serious, already know what they're
doing, and just need fine tuning. This email argues the opposite, warmly and
without condescension. The earlier someone gets the fundamentals right, the
less they have to unlearn later. It should read like a coach reassuring a
hesitant beginner, not selling to one.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail

_DAY = 11


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"
    voice_i = ctx.voice_i

    lead_line = (
        f"{greeting} the best time to get coaching isn't after you've made "
        "every mistake on your own."
    )

    reasons = [
        "You build the right habits from day one instead of unlearning bad ones later",
        "You skip years of trial and error most people spend guessing",
        "You get a second set of eyes before small mistakes turn into patterns",
    ]

    body_parts = [
        ds.lead(lead_line),
        ds.paragraph(
            "A lot of people wait to reach out because they think coaching is for "
            "people who are already serious. Already lifting for years. Already "
            "know their way around a gym."
        ),
        ds.paragraph_html(
            f"{ds.strong('It works the other way around.')} The earlier you get the "
            f"fundamentals right, the less {ctx.voice_i} have to spend later undoing "
            "habits you didn't know were wrong."
        ),
        ds.numbered(reasons),
        ds.paragraph(
            "This isn't about being impressive on day one. Nobody expects that, "
            "least of all a coach. It's about not spending the next two years "
            "finding out the hard way what a second opinion could tell you now."
        ),
    ]

    if ctx.offer.has_offer:
        body_parts.append(
            ds.paragraph_html(
                f"Wherever you're starting from, {ds.accent('that is exactly where we start too.')}"
            )
        )

    body_parts.append(ds.offer_card(ctx))
    body_parts.append(ds.signature(ctx))

    html = ds.render(
        ctx,
        eyebrow="GETTING STARTED",
        headline="You don't need to be advanced for this.",
        body_html="".join(body_parts),
        cta_label="Get started",
        preheader="Coaching helps most before bad habits have time to set in.",
    )

    text_paragraphs = [
        lead_line,
        "A lot of people wait to reach out because they think coaching is for "
        "people who are already serious. Already lifting for years. Already "
        "know their way around a gym.",
        f"It works the other way around. The earlier you get the fundamentals "
        f"right, the less {voice_i} have to spend later undoing habits you "
        "didn't know were wrong.",
        "Why it helps to start now, not later:\n"
        + "\n".join(f"{i}. {item}" for i, item in enumerate(reasons, start=1)),
        "This isn't about being impressive on day one. Nobody expects that, "
        "least of all a coach. It's about not spending the next two years "
        "finding out the hard way what a second opinion could tell you now.",
    ]
    if ctx.offer.has_offer:
        text_paragraphs.append("Wherever you're starting from, that's exactly where we start too.")

    text = ds.plain_text(
        ctx,
        headline="You don't need to be advanced for this.",
        paragraphs=text_paragraphs,
        cta_label="Get started",
    )

    return RenderedEmail(
        day=_DAY,
        subject="you don't need to be advanced for this",
        preheader="Coaching helps most before bad habits have time to set in.",
        html=html,
        text=text,
    )
