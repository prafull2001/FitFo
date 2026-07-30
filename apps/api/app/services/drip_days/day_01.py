"""Day 1 of 31 — the welcome.

Argument: you asked, here is what that actually means. This is the only day
in the ladder with zero sales pressure by design (``offer_for_day(1)`` always
returns no discount): the goal is not to close anything today, it is to make
the first email feel like a person replying to a person, not a funnel firing.
We say plainly what coaching with this coach involves and set the expectation
that more mail is coming. ``ctx.show_hero`` is true for day 1 in previews, so
the coach photo does the emotional work up top and the body stays short and
does not compete with it.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"

    body_html = "".join(
        [
            ds.lead(
                f"{greeting} you asked about coaching. Here's what happens from here, plainly."
            ),
            ds.checklist(
                [
                    "A training plan built around your goals, not a generic template.",
                    "Regular check-ins, so the plan adjusts as your life does.",
                    "Direct access to your coach when something needs to change.",
                ]
            ),
            ds.paragraph(
                f"You'll hear from {ctx.brand_name} every so often between now and "
                f"whenever you're ready. No pressure, just a clearer picture of what "
                f"training with {ctx.coach_name} actually looks like."
            ),
            ds.signature(ctx, sign_off="Talk soon,"),
        ]
    )

    html = ds.render(
        ctx,
        eyebrow="Welcome",
        headline="You raised your hand. Here's what happens next.",
        body_html=body_html,
        cta_label="Take a look",
        preheader=(
            f"No pitch today. Just what coaching with {ctx.coach_first_name} looks like."
        ),
    )

    text = ds.plain_text(
        ctx,
        headline="You raised your hand. Here's what happens next.",
        paragraphs=[
            greeting,
            "You asked about coaching. Here's what happens from here, plainly.",
            "A training plan built around your goals, not a generic template.",
            "Regular check-ins, so the plan adjusts as your life does.",
            "Direct access to your coach when something needs to change.",
            f"You'll hear from {ctx.brand_name} every so often between now and "
            f"whenever you're ready. No pressure, just a clearer picture of what "
            f"training with {ctx.coach_name} actually looks like.",
        ],
        cta_label="Take a look",
        sign_off="Talk soon,",
    )

    return RenderedEmail(
        day=1,
        subject="here's what happens next",
        preheader=f"No pitch today. Just what coaching with {ctx.coach_first_name} looks like.",
        html=html,
        text=text,
    )
