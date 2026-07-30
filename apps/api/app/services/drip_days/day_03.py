"""Day 3 of 31 — the operational email.

Argument: remove the mystery. By now the reader has been told what coaching
is (day 1) and why their last attempt stalled (day 2); day 3 answers the
question they're actually sitting on, which is "what happens if I say yes."
It walks the literal sequence from sign-up to first session with
``ds.numbered``. The ladder also hits its ceiling today (25% off, the same
rate held for the rest of the campaign), so this is the first day where the
offer card can carry real weight, but it still has to read as the natural
end of an explanation, not the reason the email exists. Gate everything
about the offer behind ``ctx.offer.has_offer`` so the walkthrough stands on
its own with no discount at all.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"

    closing_fragment = ds.esc("That's it for week one. ") + ds.strong(
        "No mystery, no guessing what happens next."
    )

    offer_paragraph = ""
    offer_line = ""
    if ctx.offer.has_offer:
        offer_line = "The offer below is only live while you're deciding, it's yours whenever you start."
        offer_paragraph = ds.paragraph(offer_line)

    body_html = "".join(
        [
            ds.lead(f"{greeting} here's exactly what happens after you sign up."),
            ds.numbered(
                [
                    f"You sign up and tell {ctx.voice_me} about your schedule, "
                    f"training history, and what you're working with.",
                    f"{ctx.coach_name} builds your first training block, written "
                    f"for you specifically, not pulled from a template.",
                    "You get the plan and a short walkthrough of how to log your "
                    "sets so nothing gets lost.",
                    f"You train. {ctx.coach_name} watches how the numbers move, "
                    f"not just whether you showed up.",
                    "At the end of week one, the plan changes based on what "
                    "actually happened, not what was planned.",
                ]
            ),
            ds.paragraph_html(closing_fragment),
            offer_paragraph,
            ds.offer_card(ctx),
            ds.signature(ctx),
        ]
    )

    html = ds.render(
        ctx,
        eyebrow="Week one",
        headline="What your first week actually looks like.",
        body_html=body_html,
        cta_label="Start this week",
        preheader="Sign up, intake, first plan, first session. No mystery, no guessing.",
    )

    paragraphs = [
        greeting,
        "Here's exactly what happens after you sign up.",
        f"You sign up and tell {ctx.voice_me} about your schedule, training "
        f"history, and what you're working with.",
        f"{ctx.coach_name} builds your first training block, written for you "
        f"specifically, not pulled from a template.",
        "You get the plan and a short walkthrough of how to log your sets so "
        "nothing gets lost.",
        f"You train. {ctx.coach_name} watches how the numbers move, not just "
        f"whether you showed up.",
        "At the end of week one, the plan changes based on what actually "
        "happened, not what was planned.",
        "That's it for week one. No mystery, no guessing what happens next.",
    ]
    if ctx.offer.has_offer:
        paragraphs.append(offer_line)

    text = ds.plain_text(
        ctx,
        headline="What your first week actually looks like.",
        paragraphs=paragraphs,
        cta_label="Start this week",
    )

    return RenderedEmail(
        day=3,
        subject="what week one actually looks like",
        preheader="Sign up, intake, first plan, first session. No mystery, no guessing.",
        html=html,
        text=text,
    )
