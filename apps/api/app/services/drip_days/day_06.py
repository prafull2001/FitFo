"""Day 6: "I don't have time."

The objection email. This is the most common reason someone gives for not
starting, and it deserves a real answer instead of a brush-off. The honest
answer: a good plan costs you less time than a bad one, because nothing in
it gets wasted. This day walks through what a realistic minimum week
actually looks like, so "no time" stops being an abstraction and starts
being a schedule the reader can picture themselves keeping.

No offer language here on purpose — this is the day that earns the sale on
the argument alone, not the discount.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"

    opening = (
        f'{greeting} "I don\'t have time" might be the most honest reason '
        f"you haven't started. It's also worth taking seriously instead of "
        f"talking you out of."
    )

    argument = (
        f"Here's the part that doesn't get said enough: a good plan takes "
        f"less time than a bad one. Not more. A bad plan has you guessing "
        f"in the gym, redoing warmups because nobody told you what's next, "
        f"training the wrong things and paying for it with soreness that "
        f"eats into the rest of your week. Nothing there is wasted on "
        f"purpose. It's just what happens without a plan built for the time "
        f"you actually have."
    )

    week_items = [
        "Three sessions, sized to whatever windows are actually open in your week, not to a template.",
        "Every minute in the gym already has a job. No wandering the floor deciding what's next.",
        "A rest day that's protected on the calendar, not just whatever time is left over.",
    ]

    closing = (
        f"That's the minimum realistic week: {ctx.voice_i} would rather build "
        f"you something small you'll actually keep than something ambitious "
        f"you'll quietly stop doing in week two."
    )

    body = "".join(
        [
            ds.lead(opening),
            ds.paragraph(argument),
            ds.numbered(week_items),
            ds.paragraph(closing),
            ds.callout(
                "The real cost of no time isn't the time. It's a plan that wastes "
                "the time you do give it.",
                label="The honest version",
            ),
            ds.signature(ctx),
        ]
    )

    cta_label = "See a real week"
    preheader = "The honest math on why a good plan takes less of your week."

    html = ds.render(
        ctx,
        eyebrow="DAY SIX",
        headline="You don't have time for a bad plan",
        body_html=body,
        cta_label=cta_label,
        preheader=preheader,
    )
    text = ds.plain_text(
        ctx,
        headline="You don't have time for a bad plan",
        paragraphs=[opening, argument, *week_items, closing],
        cta_label=cta_label,
    )
    return RenderedEmail(
        day=6,
        subject="you don't have time for a bad plan",
        preheader=preheader,
        html=html,
        text=text,
    )
