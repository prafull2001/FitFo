"""Day 26 — "Nobody's watching your form."

Where day 25 argues against static plans in general, this day narrows to one
specific failure mode of training alone: nobody is checking technique, so small
errors compound silently for months before they show up as an injury. The
email is deliberately concrete about the mechanics of the weekly check-in loop
(record a set, get it watched, get one fix, repeat) rather than abstract about
"accountability" — a checklist of the actual loop does more work here than
another paragraph of claims.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail


def build(ctx: DripContext) -> RenderedEmail:
    name = ctx.greeting_name
    greeting = f"Hey {name}," if name else "Hey,"
    i_do = ctx.voice_i.capitalize()

    body_html = "".join(
        [
            ds.lead(
                f"{greeting} you can lift the same way, wrong, for a year before it costs you anything."
            ),
            ds.paragraph(
                "Bad form usually doesn't hurt right away. It quietly overloads the wrong joint, "
                "set after set, until one day it does hurt and you can't point to why. The gym "
                "mirror won't catch it. Neither will you, most of the time, because mid-set you're "
                "thinking about the rep, not your elbow position."
            ),
            ds.callout(
                "Small technique errors don't show up as pain. They show up months later as an "
                "injury that looks like it came out of nowhere.",
                label="THE PATTERN",
            ),
            ds.paragraph_html(
                f"Here's what changes when {ds.strong('someone is actually watching')}: "
                f"{ds.accent('it happens every week, not once at intake.')}"
            ),
            ds.checklist(
                [
                    "You record one working set on your phone, no special setup.",
                    "It gets watched before your next session, not sometime next month.",
                    "You get one specific fix, not a redesign of your whole technique.",
                    "You send the same lift again next week so the fix actually sticks.",
                ]
            ),
            ds.paragraph(
                "That loop is the whole point. Not one form check at the start, a running one, "
                "so the thing that would have become an injury gets caught while it's still just a habit."
            ),
            (
                ds.paragraph_html(
                    f"If {ctx.voice_i} haven't looked at your form yet, this is the week to start."
                )
                if ctx.offer.has_offer
                else ""
            ),
            ds.offer_card(ctx),
            ds.signature(ctx),
        ]
    )

    html = ds.render(
        ctx,
        eyebrow="DAY 26",
        headline="Nobody's watching your form.",
        body_html=body_html,
        cta_label="Get your form checked",
        preheader="Here's how the weekly check-in actually catches it.",
    )
    text = ds.plain_text(
        ctx,
        headline="Nobody's watching your form.",
        paragraphs=[
            f"{greeting} you can lift the same way, wrong, for a year before it costs you anything.",
            "Bad form usually doesn't hurt right away. It quietly overloads the wrong joint until "
            "one day it does, and you can't point to why. The mirror won't catch it. Neither will you.",
            "Small technique errors don't show up as pain. They show up months later as an injury "
            "that looks like it came out of nowhere.",
            "The loop that actually catches it: you send a set, it gets watched before your next "
            f"session, {ctx.voice_i} give you one specific fix, and you send the same lift again next "
            "week so it sticks.",
        ],
        cta_label="Get your form checked",
    )
    return RenderedEmail(
        day=26,
        subject="nobody's watching your form",
        preheader="Here's how the weekly check-in actually catches it.",
        html=html,
        text=text,
    )
