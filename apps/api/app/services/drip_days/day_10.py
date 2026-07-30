"""Day 10 of the 31-day lead-nurture drip: "What we fix in your first 14 days."

Everything up to this point has been about the idea of coaching. This is the
first email in the sequence that gets concrete and near-term: a checklist of
the specific, unglamorous things a coach corrects in the first two weeks.
Every item is something a coach genuinely fixes early (exercise selection,
load, session order, weekly frequency, sleep and food basics) and nothing on
the list is an invented outcome or a number that couldn't be verified. The
goal is to make the value tangible and immediate, not aspirational.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail

_DAY = 10

_FIXES = [
    "Which exercises actually fit your joints and your goals, not just the ones you already know",
    "How heavy you actually go, most people are leaving weight on the bar or grinding through reps that are too heavy",
    "The order you do things in, so your most important lifts don't happen after you're already fried",
    "How many days a week actually fit your schedule, instead of a plan you can't keep up with",
    "The basics of sleep and food that quietly decide whether any of the training pays off",
]


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"
    voice_i = ctx.voice_i

    headline = f"What {voice_i} fix in your first 14 days."
    lead_line = f"{greeting} two weeks in, most of this is already different."

    body_parts = [
        ds.lead(lead_line),
        ds.paragraph(
            "You don't need to overhaul your whole life to see the difference "
            "coaching makes. Most of it comes from fixing the same handful of "
            "things, early, before they turn into habits."
        ),
        ds.checklist(_FIXES),
        ds.paragraph(
            "It's not complicated. It's just easy to miss when you're "
            "programming for yourself and too close to it to see clearly."
        ),
    ]

    if ctx.offer.has_offer:
        body_parts.append(
            ds.paragraph_html(
                f"{ds.strong('The sooner you start, the sooner this list stops applying to you.')}"
            )
        )

    body_parts.append(ds.offer_card(ctx))
    body_parts.append(ds.signature(ctx))

    html = ds.render(
        ctx,
        eyebrow="YOUR FIRST 14 DAYS",
        headline=headline,
        body_html="".join(body_parts),
        cta_label="See the plan",
        preheader="Five things almost every new client is doing wrong on day one.",
    )

    text_paragraphs = [
        lead_line,
        "You don't need to overhaul your whole life to see the difference "
        "coaching makes. Most of it comes from fixing the same handful of "
        "things, early, before they turn into habits.",
        "What usually changes first:\n" + "\n".join(f"- {item}" for item in _FIXES),
        "It's not complicated. It's just easy to miss when you're "
        "programming for yourself and too close to it to see clearly.",
    ]
    if ctx.offer.has_offer:
        text_paragraphs.append(
            "The sooner you start, the sooner this list stops applying to you."
        )

    text = ds.plain_text(
        ctx,
        headline=headline,
        paragraphs=text_paragraphs,
        cta_label="See the plan",
    )

    return RenderedEmail(
        day=_DAY,
        subject=f"what {voice_i} fix in your first 14 days",
        preheader="Five things almost every new client is doing wrong on day one.",
        html=html,
        text=text,
    )
