"""Day 5: "Everything on the table."

The peak of the offer ladder, for funnels that carry one: a free trial
stacked on the deepest discount this sequence ever offers. The argument is
timing, not price — this lead has had five days to sit with it, so this is
the version with nothing left to lose.

The terms themselves are never named here. Every sentence about the offer is
gated behind ``ctx.offer.trial_days`` / ``ctx.offer.has_offer``, and the
actual numbers live only in ``ds.offer_card(ctx)``. That matters because the
ladder is per-funnel and some funnels (the JN 2:1 duo, today) carry no
discount at all — on those this quietly becomes what it always secretly was:
a plain, honest case for the lowest-risk way to start.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"
    offer = ctx.offer

    if offer.trial_days:
        headline = "Nothing left to lose"
        opening = f"{greeting} it's been five days since this landed in your inbox."
        argument = (
            f"So here's {ctx.brand_name} with everything on the table at once. "
            f"You can try it before you pay for anything, and if you decide to "
            f"stay, {ctx.voice_i}'ll lock in the best price this list ever offers you."
        )
        callout_label = "Nothing to lose"
        callout_text = (
            "If it's not right for you, you cancel and you've paid nothing. "
            "If it is, you just started five days earlier than the version of "
            "you who keeps waiting for a better moment."
        )
    elif offer.has_offer:
        headline = "This is as good as it gets"
        opening = f"{greeting} five days in, and this is where the offer tops out."
        argument = (
            f"{ctx.voice_i.capitalize()} won't beat this deal later in this "
            f"sequence, so there's no reason to keep weighing it. This is the "
            f"moment to stop reading emails about starting and just start."
        )
        callout_label = "No contract either way"
        callout_text = (
            "You're not locking into anything by trying it. If it isn't working "
            "for you, you leave, and nothing about that decision costs you."
        )
    else:
        headline = "The lowest-risk way to start"
        opening = f"{greeting} five days in, and the offer here was never really the point."
        argument = (
            f"There's no coupon that changes what this actually takes, which is "
            f"showing up. What {ctx.voice_i} can hand you instead is the "
            f"lowest-risk way to find out if it's worth it: cancel anytime, no "
            f"contract, and a plan built around your week from day one."
        )
        callout_label = "What you're risking"
        callout_text = (
            "Nothing, really. You find out in a week whether this is worth "
            "continuing, and walking away costs you exactly what it costs you "
            "to walk away from anything you never signed a contract for."
        )

    body = "".join(
        [
            ds.lead(opening),
            ds.paragraph(argument),
            ds.callout(callout_text, label=callout_label),
            ds.offer_card(ctx),
            ds.signature(ctx),
        ]
    )

    cta_label = "Start risk-free"
    preheader = "Five days of thinking it over. Here's the easiest way in."

    html = ds.render(
        ctx,
        eyebrow="DAY FIVE",
        headline=headline,
        body_html=body,
        cta_label=cta_label,
        preheader=preheader,
    )
    text = ds.plain_text(
        ctx,
        headline=headline,
        paragraphs=[opening, argument, callout_text],
        cta_label=cta_label,
    )
    return RenderedEmail(
        day=5,
        subject="the version with nothing to lose",
        preheader=preheader,
        html=html,
        text=text,
    )
