"""Day 21 — "The plateau."

Three weeks in, most people on this list have tried something and stalled.
This day names the plateau directly and explains the mechanism: same weights,
same sessions, no planned variation, a body that finished adapting weeks ago.
It sits here because week three is exactly when a self-directed program stops
producing anything new to adapt to. The argument is diagnostic, not a pitch:
walk through why progress stops, then say what actually breaking one requires
(a program that changes on purpose, not a new burst of effort). The offer, if
the funnel has one, closes the email as the mechanism for that change.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"

    body = "".join(
        [
            ds.lead(
                "Three weeks of the same workout stops working around week three. "
                "That's not bad luck."
            ),
            ds.paragraph(
                f"{greeting} if the weights on the bar haven't moved lately, "
                "here's what's actually happening."
            ),
            ds.paragraph(
                "Your body adapts to a specific stress, fast. The first few sessions "
                "of any new program feel hard because everything is new: the exercises, "
                "the order, the volume. By session ten, none of that is new anymore. "
                "The stimulus is the same, so the response is the same. Nothing left "
                "to adapt to."
            ),
            ds.callout(
                "A plateau isn't a sign you're not working hard enough. It's a sign "
                "the plan stopped asking anything new of you.",
                label="WHAT'S ACTUALLY HAPPENING",
            ),
            ds.paragraph(
                "Pushing harder inside the same plan doesn't fix this. More effort on "
                "a stimulus your body already handles just gets you tired, not better. "
                "What breaks a plateau is a planned change: different volume, a "
                "different exercise variation, a different rep range, timed on purpose "
                "instead of stumbled into after eight weeks of stalling."
            ),
            ds.paragraph_html(
                f"That's the part that's hard to do alone. {ds.strong('Knowing when to change something')} "
                f"and {ds.strong('knowing what to change it to')} is most of what coaching is: "
                f"{ctx.voice_i} watch what's actually happening in your training and change "
                f"the plan before you've spent three more weeks stalled on it."
            ),
        ]
    )

    if ctx.offer.has_offer:
        body += ds.offer_card(ctx)
    body += ds.signature(ctx, sign_off="Time to change something,")

    subject = "the plateau isn't about effort"
    preheader = "Why three weeks in is exactly when progress stalls, and what actually restarts it."

    text = ds.plain_text(
        ctx,
        headline="The plateau isn't about effort.",
        paragraphs=[
            f"{greeting} if the weights on the bar haven't moved lately, here's why.",
            "Your body adapts to a specific stress fast. Do the same sessions long enough "
            "and there's nothing left to adapt to. That's the plateau.",
            "Pushing harder inside the same plan doesn't fix it. What breaks it is a "
            "planned change: different volume, a different variation, timed on purpose "
            "instead of after eight weeks of stalling.",
            "That's most of what coaching actually is: knowing when to change something "
            "and what to change it to.",
        ],
        cta_label="Break the plateau",
        sign_off="Time to change something,",
    )

    return RenderedEmail(
        day=21,
        subject=subject,
        preheader=preheader,
        html=ds.render(
            ctx,
            eyebrow="DAY 21",
            headline="Why progress stops at exactly this point.",
            body_html=body,
            cta_label="Break the plateau",
            preheader=preheader,
        ),
        text=text,
    )
