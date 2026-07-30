"""Day 30 of the lead-nurture drip: "Straight talk."

After 29 emails trying to be interesting, this one deliberately is not. No
angle, no teaching, no story: just what coaching includes, what it costs, what
happens the day someone signs up, and how they would cancel if it is not for
them. The price and any discount are stated exactly once, entirely through
``ds.offer_card(ctx)`` so the copy never states a number the checkout might
not honour. The email reads fine with no offer at all, it just skips the
"here's what it costs" line and points at the storefront instead.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail

_SUBJECT = "straight talk"
_PREHEADER = "what you get, what it costs, and how you'd cancel it"


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"

    what_you_get = [
        f"A training plan built and adjusted by {ctx.coach_name}, not a template.",
        "Direct coaching support when something needs to change.",
        "Cancel anytime. No contract, no lock-in.",
    ]

    body_html = "".join(
        [
            ds.lead(f"{greeting} here is the straight version, no angle this time."),
            ds.paragraph(
                "Thirty days of emails is enough trying to be interesting. "
                "Here is plainly what this is."
            ),
            ds.checklist(what_you_get),
        ]
    )

    if ctx.offer.has_offer:
        body_html += ds.paragraph("Here's what it costs.")
        body_html += ds.offer_card(ctx)
    else:
        body_html += ds.paragraph(
            "Pricing is on the page below. No surprise fees, no upsell once "
            "you're in."
        )

    body_html += ds.paragraph(
        f"Here's what happens on day one: you sign up, answer a few "
        f"questions about your training and your schedule, and "
        f"{ctx.voice_i} build your first week around that. No generic plan "
        f"waiting for you, no weeks-long onboarding. You start training "
        f"almost right away."
    )
    body_html += ds.paragraph(
        "And here's how you cancel: from your account, whenever you want, "
        "no call and no one trying to talk you out of it."
    )
    body_html += ds.signature(ctx, sign_off="No spin needed,")

    html = ds.render(
        ctx,
        eyebrow="DAY 30 OF 31",
        headline="Here's exactly what this is.",
        body_html=body_html,
        cta_label="See the details",
        preheader=_PREHEADER,
    )

    text_paragraphs = [
        f"{greeting} here is the straight version, no angle this time.",
        "Thirty days of emails is enough trying to be interesting. Here is "
        "plainly what this is.",
        "What you get:",
        "\n".join(f"- {item}" for item in what_you_get),
    ]
    if ctx.offer.has_offer:
        text_paragraphs.append("Here's what it costs (see the offer below).")
    else:
        text_paragraphs.append(
            "Pricing is on the page below. No surprise fees, no upsell once "
            "you're in."
        )
    text_paragraphs.extend(
        [
            f"Here's what happens on day one: you sign up, answer a few "
            f"questions about your training and your schedule, and "
            f"{ctx.voice_i} build your first week around that. No generic "
            f"plan waiting for you, no weeks-long onboarding. You start "
            f"training almost right away.",
            "And here's how you cancel: from your account, whenever you "
            "want, no call and no one trying to talk you out of it.",
        ]
    )

    text = ds.plain_text(
        ctx,
        headline="Here's exactly what this is.",
        paragraphs=text_paragraphs,
        cta_label="See the details",
        sign_off="No spin needed,",
    )

    return RenderedEmail(day=30, subject=_SUBJECT, preheader=_PREHEADER, html=html, text=text)
