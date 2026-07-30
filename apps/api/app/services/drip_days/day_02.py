"""Day 2 of 31 — the diagnostic.

Argument: the last program didn't fail because of a lack of willpower, it
failed because it was static. Day 1 was the handshake; day 2 is the first
real idea, and it has to land before we ask for anything. We name the actual
mechanism (no progression, no adjustment when life changes, written for a
generic person) without blaming the reader, then land on the thesis the rest
of the sequence builds on: the fix is a plan that changes as you do. This is
also the first day with a live offer on the ladder (10% off, or 25% once the
JN funnel can redeem first-month codes), so it is gated behind
``ctx.offer.has_offer`` and kept to one line, well after the argument.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"

    offer_paragraph = ""
    offer_line = ""
    if ctx.offer.has_offer:
        offer_line = (
            f"If you're ready to start now, there's a break on your first month "
            f"below, no code to remember."
        )
        offer_paragraph = ds.paragraph(offer_line)

    body_html = "".join(
        [
            ds.lead(
                f"{greeting} if a program stopped working before, it probably wasn't you."
            ),
            ds.paragraph(
                "Most people who land in coaching have already run a plan on their "
                "own, from an app, or from something a friend swore by. It worked "
                "for a while. Then progress stopped, and nothing in the plan "
                "explained why."
            ),
            ds.bullets(
                [
                    "No progression built in. Week twelve looked exactly like week one.",
                    "No adjustment when life changed. Travel, bad sleep, a rough "
                    "stretch, the plan never knew.",
                    "Written for a generic person, not the one actually doing the workouts.",
                ],
                marker="•",
            ),
            ds.callout(
                "The fix isn't more discipline. It's a plan that changes as you change.",
                label="What actually works",
            ),
            offer_paragraph,
            ds.offer_card(ctx),
            ds.signature(ctx),
        ]
    )

    html = ds.render(
        ctx,
        eyebrow="The real reason",
        headline="Why your last program stopped working.",
        body_html=body_html,
        cta_label="See the plan",
        preheader="It's not about willpower. It's about what the plan does after week one.",
    )

    paragraphs = [
        greeting,
        "If a program stopped working before, it probably wasn't you.",
        "Most people who land in coaching have already run a plan on their own, "
        "from an app, or from something a friend swore by. It worked for a while. "
        "Then progress stopped, and nothing in the plan explained why.",
        "No progression built in. Week twelve looked exactly like week one.",
        "No adjustment when life changed. Travel, bad sleep, a rough stretch, the "
        "plan never knew.",
        "Written for a generic person, not the one actually doing the workouts.",
        "The fix isn't more discipline. It's a plan that changes as you change.",
    ]
    if ctx.offer.has_offer:
        paragraphs.append(offer_line)

    text = ds.plain_text(
        ctx,
        headline="Why your last program stopped working.",
        paragraphs=paragraphs,
        cta_label="See the plan",
    )

    return RenderedEmail(
        day=2,
        subject="why your last program stalled",
        preheader="It's not about willpower. It's about what the plan does after week one.",
        html=html,
        text=text,
    )
