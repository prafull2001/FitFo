"""Day 27 — "Looking good and being strong are the same project."

The aesthetics-versus-performance email. Most leads on this list want to look
better, some want to lift more, and almost all of them are quietly training
for the wrong one, or training for both badly by trying to do two separate
programs at once. The argument: the training that changes how you look and the
training that makes you stronger share nearly the same foundation, and the
real differences are a short, specific list, not a whole different plan. This
is the callout-led day — one idea stated once, then defended.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail


def build(ctx: DripContext) -> RenderedEmail:
    name = ctx.greeting_name
    greeting = f"Hey {name}," if name else "Hey,"

    body_html = "".join(
        [
            ds.lead(
                f"{greeting} most people who want to look better train like they're chasing a "
                "number on the bar, and most people who want to lift more train like they're "
                "chasing a mirror. Both end up disappointed."
            ),
            ds.callout(
                "The training that makes you look better and the training that makes you "
                "stronger overlap almost completely. Progressive overload, enough volume, "
                "consistent protein, real sleep. That's the engine room, whichever result "
                "you're actually after.",
                label="THE OVERLAP",
            ),
            ds.paragraph(
                "That's not a slogan, it's just how muscle works. Tissue that gets stronger is "
                "tissue that grows, and tissue that grows is tissue that changes how you look. "
                "You don't get to pick one without doing most of the work for the other."
            ),
            ds.paragraph_html(
                f"What actually {ds.strong('differs')} is smaller than people think:"
            ),
            ds.bullets(
                [
                    "How close to failure you train the last set or two of an exercise.",
                    "Rep ranges on the isolation work at the end of a session.",
                    "How precisely you track calories week to week.",
                    "Whether the number on the bar or the fit of your shirt is the metric you check first.",
                ],
                marker="•",
            ),
            ds.paragraph_html(
                f"{ds.accent('Layer those in on top of the foundation, not instead of it.')} A plan "
                "built for one goal that ignores the other is leaving the easier half of the result "
                "on the table."
            ),
            ds.offer_card(ctx),
            ds.signature(ctx),
        ]
    )

    html = ds.render(
        ctx,
        eyebrow="DAY 27",
        headline="Looking good and being strong are the same project.",
        body_html=body_html,
        cta_label="Build both at once",
        preheader="Most people want both and quietly train for neither.",
    )
    text = ds.plain_text(
        ctx,
        headline="Looking good and being strong are the same project.",
        paragraphs=[
            f"{greeting} most people who want to look better train like they're chasing a "
            "number on the bar, and most people who want to lift more train like they're "
            "chasing a mirror. Both end up disappointed.",
            "The training that makes you look better and the training that makes you stronger "
            "overlap almost completely: progressive overload, enough volume, consistent "
            "protein, real sleep.",
            "What actually differs is smaller than people think, mostly how close to failure "
            "you train, rep ranges on isolation work, how precisely you track food, and which "
            "metric you check first.",
            "Layer those in on top of the foundation, not instead of it. A plan built for one "
            "goal that ignores the other is leaving the easier half of the result on the table.",
        ],
        cta_label="Build both at once",
    )
    return RenderedEmail(
        day=27,
        subject="looking good and being strong overlap",
        preheader="Most people want both and quietly train for neither.",
        html=html,
        text=text,
    )
