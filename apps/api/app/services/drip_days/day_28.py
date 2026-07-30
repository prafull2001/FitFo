"""Day 28 — "Five things we fix in week one."

The most concrete, most useful email in this stretch of the sequence, by
design: a numbered list of the five corrections that show up in nearly every
new athlete's training, specific enough to be worth something even if the
reader never buys. It's placed at day 28, three days from the end, as the
"here's exactly what changes" proof-by-specificity email before the sequence
closes out.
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
                f"{greeting} after coaching 100+ athletes, {ctx.voice_i} keep finding the "
                "same five things in someone's training in week one."
            ),
            ds.paragraph(
                "Not one of these is exotic. They're not about a secret exercise or a better "
                "supplement. They're the ordinary stuff that quietly caps how much progress a "
                "program can produce, no matter how hard you're working inside it."
            ),
            ds.numbered(
                [
                    "Too many exercises and not enough sets on the ones that matter. Five sets of "
                    "one row does more than one set each of five.",
                    "Going to failure on almost every set. It feels productive and leaves nothing "
                    "to add next week, so progress stalls instead of building.",
                    "No progression rule. Same weight for months because nothing on the page says "
                    "when to add more.",
                    "Random session order. The lifts that need the most energy get trained last, "
                    "on whatever is left over after the warm-up exercises.",
                    "Eating a lot less protein than you think you are. Most people underestimate "
                    "by more than they'd guess, and training can only build on what you actually eat.",
                ]
            ),
            ds.callout(
                f"Not one of these requires a new plan. {i_do} usually just need to fix these five "
                "inside the one you already have.",
                label="THE FIX",
            ),
            ds.paragraph(
                "Worth checking your own training against this list even if you never send us a set."
            ),
            ds.offer_card(ctx),
            ds.signature(ctx),
        ]
    )

    html = ds.render(
        ctx,
        eyebrow="DAY 28",
        headline="Five things we fix in week one.",
        body_html=body_html,
        cta_label="Start week one",
        preheader="Ordinary mistakes, not exotic ones, and all five are fixable fast.",
    )
    text = ds.plain_text(
        ctx,
        headline="Five things we fix in week one.",
        paragraphs=[
            f"{greeting} after coaching 100+ athletes, {ctx.voice_i} keep finding the same five "
            "things in someone's training in week one.",
            "1. Too many exercises, not enough sets on the ones that matter.",
            "2. Going to failure on almost every set, which leaves nothing to add next week.",
            "3. No progression rule, so the same weight sits there for months.",
            "4. Random session order, so the lifts that matter most get trained on leftover energy.",
            "5. Eating a lot less protein than you think you are.",
            f"Not one of these requires a new plan. {i_do} usually just need to fix these five "
            "inside the one you already have.",
        ],
        cta_label="Start week one",
    )
    return RenderedEmail(
        day=28,
        subject="five things we fix in week one",
        preheader="Ordinary mistakes, not exotic ones, and all five are fixable fast.",
        html=html,
        text=text,
    )
