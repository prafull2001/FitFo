"""Day 20 — "what we ask of you."

A deliberate change of pace. Nineteen days of making the case for what
coaching gives the client; this is the one day that flips the lens and says
what coaching needs from them. Filtering, not selling: log your sessions,
reply to check-ins, be honest about the week even when the week went badly.
No exaggerated stakes, no offer-forward push, just a plain statement of the
deal. That restraint is the point, this should read as the most trustworthy
email in the sequence precisely because it asks for something instead of
promising everything.

Short by design (well under the word count of a normal day), numbered list
for the three asks, no callout or stat row so nothing competes with the
plainness of the message. Offer block still renders per the contract, but the
prose around it stays understated on purpose.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail

_GREETING_FALLBACK = "Hey,"


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else _GREETING_FALLBACK
    headline = "What we ask of you."

    p1 = "Every email so far has been about what you get. This one's about what I need from you."

    body_html = "".join(
        [
            ds.paragraph(greeting),
            ds.lead(p1),
            ds.paragraph(
                "Coaching isn't a program you receive and a result that "
                "happens to you. It only works if both sides show up. Here's "
                "the honest list of what that looks like on yours."
            ),
            ds.numbered(
                [
                    "Log your sessions. Not perfectly, just log them, so the plan is built on what actually happened, not what was supposed to happen.",
                    "Reply to check-ins. A short answer is enough. Silence is the only thing I can't work with.",
                    "Be honest about the week, especially the bad ones. A rough week tells me more than a perfect one, but only if I hear about it.",
                ]
            ),
            ds.paragraph(
                f"That's it. {ctx.voice_i.capitalize()} handle the programming, "
                f"the adjustments, and the plan. You handle showing up and "
                f"telling {ctx.voice_me} the truth."
            ),
            ds.paragraph_html(
                f"If that sounds fair, {ds.strong('this is a good fit')}. If "
                f"you're looking for a plan you never have to talk to anyone "
                f"about, it probably isn't, and that's alright too."
            ),
            ds.offer_card(ctx),
            ds.signature(ctx, sign_off="Straight up,"),
        ]
    )

    html = ds.render(
        ctx,
        eyebrow="DAY 20",
        headline=headline,
        body_html=body_html,
        cta_label="See if this fits",
        preheader="Coaching works both ways. Here's the honest list of what's on you.",
    )

    text = ds.plain_text(
        ctx,
        headline=headline,
        paragraphs=[
            greeting,
            p1,
            (
                "Coaching isn't a program you receive and a result that happens to "
                "you. It only works if both sides show up. Here's the honest list "
                "of what that looks like on yours."
            ),
            "Log your sessions. Not perfectly, just log them, so the plan is built on what actually happened, not what was supposed to happen.",
            "Reply to check-ins. A short answer is enough. Silence is the only thing I can't work with.",
            "Be honest about the week, especially the bad ones. A rough week tells me more than a perfect one, but only if I hear about it.",
            (
                f"That's it. {ctx.voice_i.capitalize()} handle the programming, the "
                f"adjustments, and the plan. You handle showing up and telling "
                f"{ctx.voice_me} the truth."
            ),
            (
                "If that sounds fair, this is a good fit. If you're looking for a "
                "plan you never have to talk to anyone about, it probably isn't, "
                "and that's alright too."
            ),
        ],
        cta_label="See if this fits",
        sign_off="Straight up,",
    )

    return RenderedEmail(
        day=20,
        subject="what we ask of you",
        preheader="Coaching works both ways. Here's the honest list of what's on you.",
        html=html,
        text=text,
    )
