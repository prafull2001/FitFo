"""Day 23 — "What if it doesn't work for me?"

Answers the objection that's almost certainly the real reason someone who
clicked in three weeks ago still hasn't signed up: not price, not time, but
fear of paying for something and it not working out. The email is honest about
this rather than talking around it, states only what's actually true (cancel
anytime, no contract, a plan that gets changed when it isn't working instead
of handed over once and left alone), and explicitly declines to promise a
result. Short and callout-led on purpose: this is the one day the whole point
is a single reassurance landing clearly, not a wall of argument.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"

    body = "".join(
        [
            ds.lead("“What if I pay for this and it doesn't work for me?”"),
            ds.paragraph(
                f"{greeting} that's probably closer to the real question than "
                "price or time. So let's answer it straight."
            ),
            ds.callout(
                "There's no contract. You can cancel anytime, from your phone, "
                "in one tap. Nobody has to talk you out of leaving.",
                label="THE HONEST ANSWER",
            ),
            ds.paragraph_html(
                f"{ds.strong('No promises about your results.')} Anyone who tells you exactly "
                f"what will happen in your body by a specific date is guessing. What "
                f"{ctx.voice_i} can tell you is what actually happens on {ctx.voice_my} side: "
                f"you don't get a plan on day one and get left with it."
            ),
            ds.paragraph(
                "If a lift stalls, if your schedule changes, if something isn't sitting "
                "right, that gets flagged and changed. That's the actual difference "
                "between a program you download once and coaching: one of them adjusts "
                "when reality doesn't match the plan, the other one doesn't know reality changed."
            ),
            ds.paragraph(
                "So the honest version of the risk is small. Try it. If it isn't right, "
                "you leave, no hoops."
            ),
        ]
    )

    if ctx.offer.has_offer:
        body += ds.offer_card(ctx)
    body += ds.signature(ctx)

    subject = "what if it doesn't work for me"
    preheader = "Cancel anytime, no contract, and a plan that changes if it isn't working."

    text = ds.plain_text(
        ctx,
        headline="What if it doesn't work for me?",
        paragraphs=[
            f"{greeting} that's probably the real question, more than price or time. "
            "So here's the honest answer.",
            "There's no contract. Cancel anytime, in one tap. Nobody has to talk you "
            "out of leaving.",
            "No promises about your results, anyone who guarantees you a specific "
            f"outcome by a specific date is guessing. What {ctx.voice_i} can tell you is "
            "what happens on this end: you don't get a plan on day one and get left "
            "with it. If something stalls or your schedule changes, it gets changed too.",
            "So the actual risk is small. Try it. If it isn't right, you leave.",
        ],
        cta_label="Try it, low risk",
    )

    return RenderedEmail(
        day=23,
        subject=subject,
        preheader=preheader,
        html=ds.render(
            ctx,
            eyebrow="DAY 23",
            headline="What if it doesn't work for me?",
            body_html=body,
            cta_label="Try it, low risk",
            preheader=preheader,
        ),
        text=text,
    )
