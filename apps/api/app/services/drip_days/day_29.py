"""Day 29 of the lead-nurture drip: "Motivation was never the problem."

The psychological email of the closing set. By day 29 the reader has been told
what coaching includes, what it costs, and how it works, more than once. What
they have not been told is why they still have not started, so this email
argues the actual thing: waiting to feel ready is the failure mode, not a
symptom of it. Structure, not motivation, is what carries someone through the
weeks they do not feel like training. No proof claims, no invented client
story, just the argument, made once, plainly.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail

_SUBJECT = "motivation was never the problem"
_PREHEADER = "structure carries you through the weeks you don't feel like it"


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"

    body_html = "".join(
        [
            ds.lead(f"{greeting} motivation was never the problem."),
            ds.paragraph(
                "You were waiting to feel ready before you started. Four weeks "
                "of emails later, that feeling still has not shown up, and "
                "that is not a coincidence. It was never going to show up on "
                "its own."
            ),
            ds.callout(
                "Nobody feels like training every single day, not even people "
                "who have been doing this for ten years. The people who keep "
                "showing up are not more motivated than you are. They just "
                "stopped needing to feel like it, because something outside "
                "their own willpower was doing the deciding for them.",
                label="What actually changes things",
            ),
            ds.paragraph_html(
                f"That is what a real plan does. It tells you what to do on a "
                f"Tuesday when you are tired and do not want to think about "
                f"it. {ds.strong('It removes the decision, not the difficulty.')} "
                f"You still have to do the work. You just stop needing to "
                f"talk yourself into it every day before you can start."
            ),
            ds.paragraph(
                f"That is the only thing {ctx.brand_name} actually sells: "
                f"structure that holds regardless of how you feel that "
                f"morning. {ctx.voice_i.capitalize()} build the plan, "
                f"{ctx.voice_i} adjust it as you change, and you stop having "
                f"to be your own motivation."
            ),
        ]
    )

    body_html += ds.paragraph(
        "If you're ready to stop waiting for the feeling and put the "
        "structure in place instead, here's where that starts."
    )
    if ctx.offer.has_offer:
        body_html += ds.offer_card(ctx)

    body_html += ds.signature(ctx, sign_off="Let's build it,")

    html = ds.render(
        ctx,
        eyebrow="DAY 29 OF 31",
        headline="Motivation was never the problem.",
        body_html=body_html,
        cta_label="Build the structure",
        preheader=_PREHEADER,
    )

    text = ds.plain_text(
        ctx,
        headline="Motivation was never the problem.",
        paragraphs=[
            f"{greeting} motivation was never the problem.",
            "You were waiting to feel ready before you started. Four weeks of "
            "emails later, that feeling still has not shown up, and that is "
            "not a coincidence. It was never going to show up on its own.",
            "Nobody feels like training every single day, not even people who "
            "have been doing this for ten years. The people who keep showing "
            "up are not more motivated than you are. They just stopped "
            "needing to feel like it, because something outside their own "
            "willpower was doing the deciding for them.",
            "That is what a real plan does. It tells you what to do on a "
            "Tuesday when you are tired and do not want to think about it. It "
            "removes the decision, not the difficulty. You still have to do "
            "the work. You just stop needing to talk yourself into it every "
            "day before you can start.",
            f"That is the only thing {ctx.brand_name} actually sells: "
            f"structure that holds regardless of how you feel that morning. "
            f"{ctx.voice_i.capitalize()} build the plan, {ctx.voice_i} adjust "
            f"it as you change, and you stop having to be your own "
            f"motivation.",
            "If you're ready to stop waiting for the feeling and put the "
            "structure in place instead, here's where that starts.",
        ],
        cta_label="Build the structure",
        sign_off="Let's build it,",
    )

    return RenderedEmail(day=29, subject=_SUBJECT, preheader=_PREHEADER, html=html, text=text)
