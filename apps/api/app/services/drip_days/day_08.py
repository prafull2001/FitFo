"""Day 8: "You probably could do this yourself."

The candid concession email, and deliberately the shortest in the sequence.
It concedes the honest point instead of arguing against it: yes, a
disciplined person with time to read could put together their own program.
The email's whole job is to say plainly what actually changes when someone
else is reading your logs every week — not more knowledge, but someone
catching the plateau before you notice it yourself.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"

    opening = f"{greeting} you probably could do this yourself."

    concession = (
        f"Honestly. You can read. You can follow a program. Nothing about "
        f"training requires {ctx.brand_name} specifically, and anyone who "
        f"tells you otherwise is selling you something you don't need."
    )

    callout_text = (
        "What changes is that someone reads your numbers every week and says "
        "something before you notice it yourself. Not more information. Attention."
    )

    closing = (
        f"That's usually the actual gap: not what you know, but the plateau "
        f"in week three that nobody catches until week nine because nobody's "
        f"looking. That's the whole pitch, and {ctx.voice_i} figured it should "
        f"be said plainly."
    )

    body = "".join(
        [
            ds.lead(opening),
            ds.paragraph(concession),
            ds.callout(callout_text, label="The honest answer"),
            ds.paragraph(closing),
            ds.signature(ctx, sign_off="No pitch after this one,"),
        ]
    )

    cta_label = "Take a look"
    preheader = "The honest case for having someone read your numbers."

    html = ds.render(
        ctx,
        eyebrow="DAY EIGHT",
        headline="You could probably do this yourself",
        body_html=body,
        cta_label=cta_label,
        preheader=preheader,
    )
    text = ds.plain_text(
        ctx,
        headline="You could probably do this yourself",
        paragraphs=[opening, concession, callout_text, closing],
        cta_label=cta_label,
        sign_off="No pitch after this one,",
    )
    return RenderedEmail(
        day=8,
        subject="you could probably do this yourself",
        preheader=preheader,
        html=html,
        text=text,
    )
