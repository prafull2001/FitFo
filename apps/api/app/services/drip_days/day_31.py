"""Day 31 of the lead-nurture drip: "Last one."

The final email in the sequence. It says plainly that this is the last one,
that the drip stops here, and that the offer stays open with no expiry
attached to it, because pretending otherwise would be a lie we would have to
keep telling in every future email. No guilt, no "final chance," no
countdown. Short on purpose: this is the email that decides whether the
reader thinks well of FitFo for the next two years, so warmth matters more
than one more nudge toward conversion.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail

_SUBJECT_TEMPLATE = "the last email from {voice_me}"
_PREHEADER_TEMPLATE = "{voice_i} won't keep emailing after this. The door stays open."


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"
    subject = _SUBJECT_TEMPLATE.format(voice_me=ctx.voice_me)
    preheader = _PREHEADER_TEMPLATE.format(voice_i=ctx.voice_i.capitalize())

    im_or_were = "we're" if ctx.is_jn_duo else "I'm"

    body_html = "".join(
        [
            ds.lead(f"{greeting} this is the last one."),
            ds.paragraph(
                f"You've heard from {ctx.voice_me} most days for a month, "
                f"and {im_or_were} not going to keep doing that. This is the "
                f"last email in this sequence."
            ),
            ds.paragraph(
                "If none of this was ever going to be for you, that's fine, "
                "and thank you for reading this far. If you do want to "
                "start, nothing about the offer changes and nothing "
                "disappears at midnight. It's just there whenever you are."
            ),
            ds.paragraph_html(
                f"You can also just hit reply to this one. It reaches "
                f"{ctx.voice_me} directly, and if you ever want to pick this "
                f"up, that's all it takes."
            ),
        ]
    )

    if ctx.offer.has_offer:
        body_html += ds.offer_card(ctx)

    body_html += ds.signature(ctx, sign_off="Thanks for reading,")

    html = ds.render(
        ctx,
        eyebrow="DAY 31 OF 31",
        headline="This is the last one.",
        body_html=body_html,
        cta_label="Start whenever",
        preheader=preheader,
    )

    text = ds.plain_text(
        ctx,
        headline="This is the last one.",
        paragraphs=[
            f"{greeting} this is the last one.",
            f"You've heard from {ctx.voice_me} most days for a month, and "
            f"{im_or_were} not going to keep doing that. This is the last "
            f"email in this sequence.",
            "If none of this was ever going to be for you, that's fine, and "
            "thank you for reading this far. If you do want to start, "
            "nothing about the offer changes and nothing disappears at "
            "midnight. It's just there whenever you are.",
            f"You can also just hit reply to this one. It reaches "
            f"{ctx.voice_me} directly, and if you ever want to pick this up, "
            f"that's all it takes.",
        ],
        cta_label="Start whenever",
        sign_off="Thanks for reading,",
    )

    return RenderedEmail(day=31, subject=subject, preheader=preheader, html=html, text=text)
