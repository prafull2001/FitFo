"""Day 14 — "Another year of guessing."

Two weeks into the sequence. This is the cost-of-inaction email, and the brief
is explicit that it has to be honest rather than a guilt trip: no countdown
clocks, no "your best years are slipping away." The one true thing this day
gets to say is that the reader has now been thinking about this for exactly as
long as a training block takes to start showing something. Short by design,
one idea, callout-led.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail

DAY = 14


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"

    body = "".join(
        [
            ds.lead("It's been two weeks since you first looked at this."),
            ds.paragraph(
                "Two weeks is not a long time. But it's also exactly how long a training "
                "block takes to start showing you something, if you'd started it."
            ),
            ds.callout(
                "Nothing has to change today. But the plan you haven't started yet is the "
                "same plan it was two weeks ago, and it still isn't written.",
                label="The honest version",
            ),
            ds.paragraph(
                "That's really the whole email. Not a countdown, not a guilt trip. Just a "
                "fact: the version of this year where you're already two weeks into a real "
                "plan is still available. It just starts on whatever day you start it."
            ),
            ds.offer_card(ctx),
            ds.signature(ctx),
        ]
    )

    return RenderedEmail(
        day=DAY,
        subject="two weeks of thinking about it",
        preheader="Not a countdown. Just what two weeks actually costs.",
        html=ds.render(
            ctx,
            eyebrow="DAY 14",
            headline="Another year of guessing, or not",
            body_html=body,
            cta_label="Start the plan",
            preheader="Not a countdown. Just what two weeks actually costs.",
        ),
        text=ds.plain_text(
            ctx,
            headline="Another year of guessing, or not",
            paragraphs=[
                greeting,
                "It's been two weeks since you first looked at this. Two weeks is also "
                "exactly how long a training block takes to start showing you something, "
                "if you'd started it.",
                "Nothing has to change today. But the plan you haven't started yet is the "
                "same plan it was two weeks ago, and it still isn't written.",
                "Not a countdown, not a guilt trip. Just a fact: the version of this year "
                "where you're already two weeks into a real plan is still available. It "
                "starts on whatever day you start it.",
            ],
            cta_label="Start the plan",
        ),
    )
