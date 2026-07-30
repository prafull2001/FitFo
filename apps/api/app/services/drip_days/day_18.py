"""Day 18 — "let's talk about the price."

The money objection, taken head on instead of danced around. Eighteen days in,
the lead has read a lot of value-argument emails and is still sitting on the
fence for one reason: cost. The move here is not to apologize for the price or
bury it in value language, it's to put it next to the spending a person
already does without a second thought and let the comparison do the work.

Per the brief: no number, price, or discount ever appears in this file's
prose. The only place a price can show up is ``ds.offer_card(ctx)``, which
renders nothing when the funnel has no offer, and every offer-specific
sentence is gated behind ``ctx.offer.has_offer`` / ``ctx.offer.trial_days`` so
the email reads cleanly with or without one. The dollar comparisons in the
bullets are deliberately description-only (a coffee habit, a streaming
stack, a delivery order) rather than invented figures, so nothing here needs
a citation either.

Callout carries the single argument instead of a numbered list or stat row,
keeping this day visually distinct from 17 and 19.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail

_GREETING_FALLBACK = "Hey,"


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else _GREETING_FALLBACK
    headline = "Let's talk about the price."

    p1 = (
        "You've been thinking about it. Not the workouts, the number. That's "
        "normal, and it's not a reason to feel bad about where you're at."
    )
    p2 = (
        "So let's just say it plainly instead of talking around it."
    )

    body_html = "".join(
        [
            ds.paragraph(greeting),
            ds.lead(p1),
            ds.paragraph(p2),
            ds.bullets(
                [
                    "A coffee habit you don't think twice about.",
                    "A streaming stack you half use and never cancel.",
                    "A delivery order on a night you didn't feel like cooking.",
                ],
                marker="•",
            ),
            ds.paragraph(
                "Not one of those changes how you look, move, or feel a year "
                "from now. This is the one that does."
            ),
            ds.callout(
                (
                    f"What you're paying for isn't a workout list, you can get "
                    f"that free. It's someone who looks at your week, adjusts "
                    f"the plan when your week doesn't cooperate, and answers "
                    f"the question you didn't know to ask. That's what most "
                    f"people who train alone never get, and it's the whole "
                    f"reason they stall out."
                ),
                label="What the price actually buys",
            ),
            ds.paragraph_html(
                f"{ds.strong('This is not a sales pitch dressed up as honesty.')} "
                f"It's the honest math: a month of real coaching costs less than "
                f"most of what's already leaving your account on autopilot, and "
                f"it's the only one of those charges built to change your body."
            ),
            ds.offer_card(ctx),
            ds.signature(ctx, sign_off="No pressure, just the truth,"),
        ]
    )

    html = ds.render(
        ctx,
        eyebrow="DAY 18",
        headline=headline,
        body_html=body_html,
        cta_label="See what's included",
        preheader="The honest math on what coaching actually costs you.",
    )

    text = ds.plain_text(
        ctx,
        headline=headline,
        paragraphs=[
            greeting,
            p1,
            p2,
            "A coffee habit you don't think twice about.",
            "A streaming stack you half use and never cancel.",
            "A delivery order on a night you didn't feel like cooking.",
            "Not one of those changes how you look, move, or feel a year from now. This is the one that does.",
            (
                "What you're paying for isn't a workout list, you can get that free. "
                "It's someone who looks at your week, adjusts the plan when your "
                "week doesn't cooperate, and answers the question you didn't know "
                "to ask. That's what most people who train alone never get, and "
                "it's the whole reason they stall out."
            ),
            (
                "This is not a sales pitch dressed up as honesty. It's the honest "
                "math: a month of real coaching costs less than most of what's "
                "already leaving your account on autopilot, and it's the only one "
                "of those charges built to change your body."
            ),
        ],
        cta_label="See what's included",
        sign_off="No pressure, just the truth,",
    )

    return RenderedEmail(
        day=18,
        subject="let's talk about the price",
        preheader="The honest math on what coaching actually costs you.",
        html=html,
        text=text,
    )
