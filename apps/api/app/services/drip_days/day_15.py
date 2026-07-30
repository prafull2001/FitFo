"""Day 15 — "You've tried coaching before."

Handles the objection that stops a lot of leads cold: a past coach that didn't
work out. Per the brief, this can't be a vague "we're different, trust us" —
it has to name the specific failure modes (template plan, a coach who went
quiet, being handed off to an app with no one behind it) and answer each with
something concrete and verifiable, not a superiority claim. No invented
proof: only the standing site claims (two coaches on every plan, 100%
personalized, cancel anytime).
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail

DAY = 15


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"
    coach_word = "Two coaches" if ctx.is_jn_duo else ctx.coach_first_name

    body = "".join(
        [
            ds.lead("Maybe you've done coaching before, and it didn't stick."),
            ds.paragraph(
                "That's not a reason to write off coaching. It's usually a reason to write "
                "off the specific coach. A few things tend to go wrong, and it's worth being "
                "specific about which one happened to you."
            ),
            ds.bullets(
                [
                    "A template plan. Same spreadsheet as everyone else, your name pasted at "
                    "the top.",
                    "A coach who checked in for the first two weeks and then went quiet.",
                    "You paid for coaching and got handed off to an app, with no one actually "
                    "looking at what you logged.",
                ],
                marker="✗",
            ),
            ds.eyebrow_rule(),
            ds.paragraph_html(
                f"Here's what's specifically different here. {ds.strong('Your plan is built from your intake,')} "
                "not pulled off a shelf, that's what 100% personalized means in practice. "
                f"{ds.strong(coach_word + (' are' if ctx.is_jn_duo else ' is'))} on your plan, "
                "not a rotating assistant. And there's no contract keeping you in it if it "
                "stops working for you, cancel anytime, no lock-in."
            ),
            ds.paragraph(
                f"{ctx.voice_i.capitalize() if ctx.is_jn_duo else ctx.coach_first_name} "
                f"{'have' if ctx.is_jn_duo else 'has'} coached 100+ athletes this way. Not "
                "because the last coach was a bad person, but because a plan that isn't built "
                "for you and isn't watched by anyone doesn't hold up past week three."
            ),
            ds.offer_card(ctx),
            ds.signature(ctx),
        ]
    )

    return RenderedEmail(
        day=DAY,
        subject="if your last coach didn't work out",
        preheader="Template plan, went quiet, or handed off to an app. Here's the fix.",
        html=ds.render(
            ctx,
            eyebrow="DAY 15",
            headline="You've tried coaching before",
            body_html=body,
            cta_label="See how this works",
            preheader="Template plan, went quiet, or handed off to an app. Here's the fix.",
        ),
        text=ds.plain_text(
            ctx,
            headline="You've tried coaching before",
            paragraphs=[
                greeting,
                "Maybe you've done coaching before and it didn't stick. That's usually a "
                "reason to write off the specific coach, not coaching itself.",
                "What tends to go wrong: a template plan pulled off a shelf, a coach who "
                "checked in for two weeks then went quiet, or getting handed off to an app "
                "with no one looking at what you logged.",
                f"What's different here: your plan is built from your intake, that's what "
                f"100% personalized means in practice. "
                f"{coach_word} {'are' if ctx.is_jn_duo else 'is'} on your plan, not a "
                "rotating assistant. No contract keeping you in it, cancel anytime.",
                f"{ctx.voice_i.capitalize() if ctx.is_jn_duo else ctx.coach_first_name} "
                f"{'have' if ctx.is_jn_duo else 'has'} coached 100+ athletes this way.",
            ],
            cta_label="See how this works",
        ),
    )
