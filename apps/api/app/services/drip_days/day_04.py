"""Day 4 of 31 — how the accountability actually works.

Argument: "accountability" is a word every fitness product uses and almost
none of them define. This day defines it: a real check-in, a person who
reads your logs, a plan that gets adjusted instead of repeated. For the JN
2:1 duo that's naturally "two coaches, one plan"; for a solo coach the same
mechanism is "one coach who actually looks at your week," so the headline,
the checklist copy, and the stat row all branch on ``ctx.is_jn_duo`` rather
than force one framing onto both funnels. The offer is still on the 25%
ceiling from day 3, so it's mentioned in a single line and gated behind
``ctx.offer.has_offer`` like every other day.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"

    if ctx.is_jn_duo:
        headline = "Two coaches, one plan."
        watch_line = (
            f"{ctx.coach_name} split the work so two sets of eyes are on your "
            f"training every week, not one coach stretched across a hundred plans."
        )
        cta_label = "Meet your coaches"
        stats = [
            ("2", "Coaches on your plan"),
            ("100+", "Athletes coached"),
            ("100%", "Personalized"),
        ]
    else:
        headline = "One coach who actually looks at your week."
        watch_line = (
            f"{ctx.coach_first_name} isn't running a hundred plans off one "
            f"template. Your week gets looked at before the next one is written."
        )
        cta_label = f"Start with {ctx.coach_first_name}"
        stats = [
            ("100+", "Athletes coached"),
            ("100%", "Personalized"),
        ]

    emphasis_fragment = ds.esc("This isn't a check-in for the sake of a check-in. ") + ds.accent(
        "Someone is actually looking at your week."
    )

    offer_paragraph = ""
    offer_line = ""
    if ctx.offer.has_offer:
        offer_line = "Start now and your first month is discounted, details below."
        offer_paragraph = ds.paragraph(offer_line)

    body_html = "".join(
        [
            ds.lead(
                f"{greeting} accountability sounds nice until you ask what it actually means."
            ),
            ds.paragraph(watch_line),
            ds.checklist(
                [
                    "A real check-in every week, not an automated ping.",
                    f"{ctx.voice_i.capitalize()} read your logs before writing "
                    f"the next block, not after you ask why nothing changed.",
                    "The plan moves when your week does, less sleep, a missed "
                    "session, a new PR, all of it gets factored in.",
                ]
            ),
            ds.paragraph_html(emphasis_fragment),
            ds.stat_row(stats),
            offer_paragraph,
            ds.offer_card(ctx),
            ds.signature(ctx),
        ]
    )

    html = ds.render(
        ctx,
        eyebrow="How it works",
        headline=headline,
        body_html=body_html,
        cta_label=cta_label,
        preheader=(
            "Check-ins, logged workouts someone reads, adjustments when life "
            "gets in the way."
        ),
    )

    paragraphs = [
        greeting,
        "Accountability sounds nice until you ask what it actually means.",
        watch_line,
        "A real check-in every week, not an automated ping.",
        f"{ctx.voice_i.capitalize()} read your logs before writing the next "
        f"block, not after you ask why nothing changed.",
        "The plan moves when your week does, less sleep, a missed session, a "
        "new PR, all of it gets factored in.",
        "This isn't a check-in for the sake of a check-in. Someone is actually "
        "looking at your week.",
    ]
    if ctx.offer.has_offer:
        paragraphs.append(offer_line)

    text = ds.plain_text(
        ctx,
        headline=headline,
        paragraphs=paragraphs,
        cta_label=cta_label,
    )

    return RenderedEmail(
        day=4,
        subject="who's actually watching your plan",
        preheader=(
            "Check-ins, logged workouts someone reads, adjustments when life "
            "gets in the way."
        ),
        html=html,
        text=text,
    )
