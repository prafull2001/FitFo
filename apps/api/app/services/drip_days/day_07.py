"""Day 7: "When life doesn't cooperate."

The adaptability email. Travel, a bad week, getting sick, a schedule that
falls apart with no warning — this is what actually happens to real weeks,
and it's the day that draws the line between a coach and a PDF. A PDF
doesn't know your flight got moved. A coach does, and rebuilds the week
around it. The closing idea is the whole argument: one week off does not
end the plan.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"

    opening = (
        f"{greeting} at some point your week is going to stop cooperating. "
        f"That's not a prediction, it's just what weeks do."
    )

    scenarios = [
        "Travelling? The plan adjusts around a hotel gym or bodyweight only, the same day you say so.",
        "Rough week at work? The plan flexes down instead of quitting on you.",
        "Sick? Rest gets programmed just like training does. You come back into a plan, not a blank page.",
        f"Schedule changed on you? Message {ctx.coach_name} and the week gets rebuilt around it.",
    ]

    argument = (
        f"That's the actual difference between a coach and a PDF someone sold "
        f"you once. A PDF has no idea your flight moved or that you were up "
        f"half the night with a sick kid. {ctx.voice_i.capitalize()} do, and "
        f"{ctx.voice_i} can change the plan instead of leaving you to either "
        f"force it or feel like you failed it."
    )

    callout_text = (
        "One bad week doesn't end this. It ends when you decide to stop, "
        "and not a day before that."
    )

    body = "".join(
        [
            ds.lead(opening),
            ds.checklist(scenarios),
            ds.paragraph(argument),
            ds.callout(callout_text, label="Worth repeating"),
            ds.offer_card(ctx),
            ds.signature(ctx),
        ]
    )

    cta_label = "See how it adapts"
    preheader = "Travel, a rough week, getting sick. Here's what actually happens."

    html = ds.render(
        ctx,
        eyebrow="DAY SEVEN",
        headline="One bad week doesn't end this",
        body_html=body,
        cta_label=cta_label,
        preheader=preheader,
    )
    text = ds.plain_text(
        ctx,
        headline="One bad week doesn't end this",
        paragraphs=[opening, *scenarios, argument, callout_text],
        cta_label=cta_label,
    )
    return RenderedEmail(
        day=7,
        subject="when the week goes sideways",
        preheader=preheader,
        html=html,
        text=text,
    )
