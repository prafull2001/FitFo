"""Day 22 — "Consistency beats intensity."

The case for showing up rather than going hard: someone training three times a
week for a year outperforms someone training six times a week for five weeks
and quitting, because the second person's total training volume is smaller and
their body never gets the uninterrupted stretch it needs to actually change.
The email builds that case with a stat row (verified numbers only, no invented
study), then turns it into the actual pitch for coaching: coaching's real job
isn't writing a harder program, it's the accountability that keeps someone
training on week forty when week five felt easy to skip.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"

    body = "".join(
        [
            ds.lead("Three sessions a week for a year beats six a week for five weeks."),
            ds.paragraph(f"{greeting} do the math with me for a second."),
            ds.paragraph(
                "Six sessions a week for five weeks is thirty sessions, if the person "
                "doesn't burn out first, which they usually do. Three sessions a week "
                "for a year is a hundred and fifty six. It isn't close. The person who "
                "trained less per week, but kept training, did five times the work."
            ),
            ds.stat_row(
                (
                    [
                        ("2", "coaches on every plan"),
                        ("100+", "athletes coached"),
                        ("100%", "personalized to you"),
                    ]
                    if ctx.is_jn_duo
                    else [
                        ("100+", "athletes coached"),
                        ("100%", "personalized to you"),
                    ]
                )
            ),
            ds.paragraph(
                "Intensity feels like progress in the moment. Consistency is what "
                "progress is actually made of. A body needs an uninterrupted stretch "
                "of training to adapt, recover, and adapt again. A program that's too "
                "hard to sustain never gives it that stretch, it gives it five good "
                "weeks and then nothing."
            ),
            ds.paragraph_html(
                f"This is the part {ctx.voice_i} spend most of {ctx.voice_my} time on with "
                f"clients, and it isn't writing a harder workout. It's the check-in that "
                f"happens whether or not you feel like training that week. "
                f"{ds.strong('Coaching is an adherence tool before it is anything else.')} "
                f"The plan matters. Whether you actually do the plan on week forty matters more."
            ),
        ]
    )

    if ctx.offer.has_offer:
        body += ds.offer_card(ctx)
    body += ds.signature(ctx, sign_off="Show up, we'll handle the rest," if ctx.is_jn_duo else "Show up, I'll handle the rest,")

    subject = "consistency beats intensity, every time"
    preheader = "The math on why fewer sessions for longer beats more sessions for a month."

    text = ds.plain_text(
        ctx,
        headline="Consistency beats intensity, every time.",
        paragraphs=[
            f"{greeting} three sessions a week for a year is a hundred and fifty six "
            "workouts. Six a week for five weeks, if you don't burn out first, is thirty. "
            "It isn't close.",
            "Intensity feels like progress in the moment. Consistency is what progress "
            "is actually made of. A body needs an uninterrupted stretch of training to "
            "adapt, and a plan too hard to sustain never gives it one.",
            f"That's the part {ctx.voice_i} spend most of {ctx.voice_my} time on with "
            "clients. Coaching is an adherence tool before it is anything else. The plan "
            "matters. Whether you do it on week forty matters more.",
        ],
        cta_label="Build something that lasts",
        sign_off="Show up, we'll handle the rest," if ctx.is_jn_duo else "Show up, I'll handle the rest,",
    )

    return RenderedEmail(
        day=22,
        subject=subject,
        preheader=preheader,
        html=ds.render(
            ctx,
            eyebrow="DAY 22",
            headline="The case for showing up over going hard.",
            body_html=body,
            cta_label="Build something that lasts",
            preheader=preheader,
        ),
        text=text,
    )
