"""Day 16 — "what's actually in the app."

A product-tour email: what's actually inside FitFo once you're in, rather than
another pitch for why to join. Feature list was verified against the app
before writing, not invented:

- Plan built from your intake and adjusted to your daily check-ins
  (apps/web/src/components/coaching/TwoOnOnePresale.tsx, TIERS perks:
  "Program built from your intake", "Adapts to your week and your daily
  check-ins", "Calorie and macro targets set for you").
- Logging: set-by-set strength tracking with your last numbers, plus food and
  cardio in one place (same TIERS perks; apps/mobile/src/components/strength,
  apps/mobile/src/components/cardio).
- The check-in loop: daily and weekly check-in screens exist in the app
  (apps/mobile/src/components/coachhub/DailyCheckInScreen.tsx,
  WeeklyCheckInScreen.tsx, CheckInHubScreen.tsx).
- Messaging the coach: direct messages and a coach chat/inbox exist
  (apps/mobile/src/components/dm/DirectMessagesPanel.tsx,
  apps/mobile/src/components/coach/CoachChatScreen.tsx, CoachInboxScreen.tsx).
- Progress history: weight tracking and progress photos over time
  (apps/mobile/src/components/coaching/WeightProgressCard.tsx,
  ProgressPhotoSlots.tsx, apps/mobile/src/components/progress/
  BodyProgressSection.tsx).

Nothing here claims a feature that isn't in the codebase. Uses
``ds.checklist`` for the "what you get" list per the day's brief.
"""

from __future__ import annotations

from app.services import coaching_drip_shell as ds
from app.services.coaching_drip_emails import DripContext, RenderedEmail

DAY = 16


def build(ctx: DripContext) -> RenderedEmail:
    greeting = f"Hey {ctx.greeting_name}," if ctx.greeting_name else "Hey,"

    body = "".join(
        [
            ds.lead("You've heard the pitch. Here's what's actually in the app."),
            ds.paragraph(
                "No abstractions, just the five things you'd open on day one."
            ),
            ds.checklist(
                [
                    "Your plan. Training and nutrition built from your intake, and it "
                    "adjusts to your week as your check-ins come in, not a static PDF.",
                    "Logging. Set-by-set tracking that shows your last numbers as you train, "
                    "food and cardio in one place, so you're not juggling three apps.",
                    "The check-in loop. Quick daily check-ins and a weekly check-in that "
                    "actually feeds back into your plan, not a box you check and forget.",
                    f"Messaging {ctx.coach_first_name}. Direct messages and a coach inbox in "
                    "the app, so a question doesn't have to wait for the next call.",
                    "Progress history. Weight over time and progress photos in one place, so "
                    "you can see the month instead of guessing at it.",
                ]
            ),
            ds.paragraph(
                "That's the whole product. No dashboard you'll never open, no seventeen "
                "tabs. Just the plan, the logging, and a coach who can see both."
            ),
            ds.offer_card(ctx),
            ds.signature(ctx),
        ]
    )

    return RenderedEmail(
        day=DAY,
        subject="what's actually in the app",
        preheader="Plan, logging, check-ins, messaging, and your progress history.",
        html=ds.render(
            ctx,
            eyebrow="DAY 16",
            headline="What's actually in the app",
            body_html=body,
            cta_label="Take a look",
            preheader="Plan, logging, check-ins, messaging, and your progress history.",
        ),
        text=ds.plain_text(
            ctx,
            headline="What's actually in the app",
            paragraphs=[
                greeting,
                "You've heard the pitch. Here's what's actually in the app, no abstractions.",
                "Your plan: training and nutrition built from your intake, adjusted to your "
                "week as your check-ins come in.",
                "Logging: set-by-set tracking with your last numbers, food and cardio in one "
                "place.",
                "The check-in loop: quick daily check-ins and a weekly check-in that feeds "
                "back into your plan.",
                f"Messaging {ctx.coach_first_name}: direct messages and a coach inbox in the "
                "app, so a question doesn't wait for the next call.",
                "Progress history: weight over time and progress photos in one place.",
                "That's the whole product. No dashboard you'll never open.",
            ],
            cta_label="Take a look",
        ),
    )
