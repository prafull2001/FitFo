"""Day 12 of the 31-day lead-nurture drip: "Progressive overload, explained properly."

The one teaching email in this stretch of the sequence. It explains the single
mechanism that makes training work, in plain language, with no jargon, and
names the two most common ways people get it wrong on their own. The point is
to give something genuinely useful even to a reader who never buys. The pitch,
when it shows up at all, is soft: the tracking and adjusting this requires is
exactly the part coaching removes from the reader's plate.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail

_DAY = 12


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"
    voice_my = ctx.voice_my

    lead_line = (
        f"{greeting} one idea makes training work. Almost nobody applies it "
        "correctly on their own."
    )

    callout_text = (
        "Your body only adapts to the exact amount of stress you give it, no "
        "more. If nothing about your training changes from week to week, "
        "neither will you."
    )

    body_parts = [
        ds.lead(lead_line),
        ds.paragraph(
            "It's called progressive overload, and the name makes it sound more "
            "complicated than it is. It just means asking a little more of your "
            "body than it's used to, on purpose, over time."
        ),
        ds.paragraph(
            "Not more pain. Not a harder workout for the sake of being harder. "
            "More demand: a bit more weight, a bit more reps, a bit more total "
            "work than last time, in a way your body actually notices."
        ),
        ds.callout(callout_text, label="THE CORE IDEA"),
        ds.paragraph(
            "Almost nobody applies this well on their own, and it's usually one "
            "of two mistakes. Either the same workout gets repeated for months "
            "with nothing added, or weight gets added every single session "
            "until something starts to hurt. Both miss the point. Overload has "
            "to be gradual, and it has to be based on what you actually did "
            "last time, not a guess."
        ),
        ds.paragraph(
            "You can absolutely do this yourself. Write down what you lift. Add "
            "a small amount when it starts to feel easy. Hold steady when it "
            "doesn't. That's the whole mechanism, and it works whether or not "
            "you ever hire a coach."
        ),
    ]

    if ctx.offer.has_offer:
        body_parts.append(
            ds.paragraph_html(
                f"{ds.strong(f'What {voice_my} coaching actually adds')} is doing that "
                f"tracking and adjusting for you, every week, so you're never "
                "guessing whether today is a day to push or a day to hold."
            )
        )

    body_parts.append(ds.offer_card(ctx))
    body_parts.append(ds.signature(ctx))

    html = ds.render(
        ctx,
        eyebrow="THE ONE PRINCIPLE",
        headline="Progressive overload, explained properly.",
        body_html="".join(body_parts),
        cta_label="Put it into practice",
        preheader="The one mechanism that makes training work, no jargon.",
    )

    text_paragraphs = [
        lead_line,
        "It's called progressive overload, and the name makes it sound more "
        "complicated than it is. It just means asking a little more of your "
        "body than it's used to, on purpose, over time.",
        "Not more pain. Not a harder workout for the sake of being harder. More "
        "demand: a bit more weight, a bit more reps, a bit more total work "
        "than last time, in a way your body actually notices.",
        "The core idea: " + callout_text,
        "Almost nobody applies this well on their own, and it's usually one of "
        "two mistakes. Either the same workout gets repeated for months with "
        "nothing added, or weight gets added every single session until "
        "something starts to hurt. Both miss the point. Overload has to be "
        "gradual, and it has to be based on what you actually did last time, "
        "not a guess.",
        "You can absolutely do this yourself. Write down what you lift. Add a "
        "small amount when it starts to feel easy. Hold steady when it "
        "doesn't. That's the whole mechanism, and it works whether or not you "
        "ever hire a coach.",
    ]
    if ctx.offer.has_offer:
        text_paragraphs.append(
            f"What {voice_my} coaching actually adds is doing that tracking and "
            "adjusting for you, every week, so you're never guessing whether "
            "today is a day to push or a day to hold."
        )

    text = ds.plain_text(
        ctx,
        headline="Progressive overload, explained properly.",
        paragraphs=text_paragraphs,
        cta_label="Put it into practice",
    )

    return RenderedEmail(
        day=_DAY,
        subject="progressive overload, explained properly",
        preheader="The one mechanism that makes training work, no jargon.",
        html=html,
        text=text,
    )
