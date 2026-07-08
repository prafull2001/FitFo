"""Copy + routing for lifecycle re-engagement push notifications.

Strava-style onboarding drips and inactivity win-backs. Each message has a
stable ``kind`` stored in notification_log so we never double-send.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Optional

EngagementScreen = Literal["import", "workouts", "library", "coach"]

DEEP_LINK_IMPORT = "fitfo://import"
DEEP_LINK_WORKOUTS = "fitfo://workouts"
DEEP_LINK_LIBRARY = "fitfo://library"
DEEP_LINK_COACH = "fitfo://coach"


@dataclass(frozen=True)
class EngagementContext:
    saved_count: int = 0
    completed_count: int = 0
    scheduled_count: int = 0


@dataclass(frozen=True)
class EngagementMessage:
    kind: str
    title: str
    body: str
    deep_link: str
    screen: EngagementScreen


def _pick_saved_copy(ctx: EngagementContext, kind: str) -> Optional[EngagementMessage]:
    if ctx.saved_count <= 0:
        return None
    noun = "workout" if ctx.saved_count == 1 else "workouts"
    if ctx.scheduled_count > 0:
        return EngagementMessage(
            kind=kind,
            title="You're set up. Time to lift.",
            body=f"You've got {ctx.saved_count} saved {noun} on the calendar. Open Fitfo when you're ready.",
            deep_link=DEEP_LINK_WORKOUTS,
            screen="workouts",
        )
    return EngagementMessage(
        kind=kind,
        title="Your workout is waiting.",
        body=f"You saved {ctx.saved_count} {noun}. Schedule your next session so it's on the calendar.",
        deep_link=DEEP_LINK_WORKOUTS,
        screen="workouts",
    )


def build_welcome_message(ctx: EngagementContext) -> EngagementMessage:
    saved = _pick_saved_copy(ctx, "engagement-welcome")
    if saved:
        return saved
    if ctx.completed_count > 0:
        return EngagementMessage(
            kind="engagement-welcome",
            title="Day 1: let's go! 🙌",
            body="You logged your first session. Schedule the next one while the momentum's hot.",
            deep_link=DEEP_LINK_WORKOUTS,
            screen="workouts",
        )
    return EngagementMessage(
        kind="engagement-welcome",
        title="Day 1: let's go! 🙌",
        body="You've got Fitfo. Share a TikTok or Instagram workout, or build one from scratch.",
        deep_link=DEEP_LINK_IMPORT,
        screen="import",
    )


def build_day_1_message(ctx: EngagementContext) -> EngagementMessage:
    saved = _pick_saved_copy(ctx, "engagement-day-1")
    if saved:
        return saved
    if ctx.completed_count > 0:
        return EngagementMessage(
            kind="engagement-day-1",
            title="Nice start. Keep it rolling.",
            body="You logged a session. Import another workout or schedule your next lift.",
            deep_link=DEEP_LINK_WORKOUTS,
            screen="workouts",
        )
    return EngagementMessage(
        kind="engagement-day-1",
        title="Day 1: let's go! 🙌",
        body="Import a workout from TikTok or Instagram. Share the reel to Fitfo like you'd send it to a friend.",
        deep_link=DEEP_LINK_IMPORT,
        screen="import",
    )


def build_day_2_message(ctx: EngagementContext) -> EngagementMessage:
    if ctx.scheduled_count > 0:
        return EngagementMessage(
            kind="engagement-day-2",
            title="You're on the calendar.",
            body="Your next workout is scheduled. When you're at the gym, tap Start in Fitfo to log it.",
            deep_link=DEEP_LINK_WORKOUTS,
            screen="workouts",
        )
    if ctx.saved_count > 0:
        return EngagementMessage(
            kind="engagement-day-2",
            title="Lock in your next session.",
            body="You saved a workout. Pick a day for it so showing up is easier.",
            deep_link=DEEP_LINK_WORKOUTS,
            screen="workouts",
        )
    return EngagementMessage(
        kind="engagement-day-2",
        title="Plan your next lift.",
        body="Even one scheduled workout makes it way easier to show up. Open Fitfo and pick a day.",
        deep_link=DEEP_LINK_WORKOUTS,
        screen="workouts",
    )


def build_day_3_message(ctx: EngagementContext) -> EngagementMessage:
    if ctx.completed_count >= 2:
        return EngagementMessage(
            kind="engagement-day-3",
            title="3 days in. You're building a habit.",
            body="Ask the AI coach a question about your split or import a new workout to mix things up.",
            deep_link=DEEP_LINK_COACH,
            screen="coach",
        )
    return EngagementMessage(
        kind="engagement-day-3",
        title="Try a TikTok import.",
        body="Share any workout reel to Fitfo and we'll build the sets, reps, and rest for you in ~30 seconds.",
        deep_link=DEEP_LINK_IMPORT,
        screen="import",
    )


def build_day_5_message(ctx: EngagementContext) -> EngagementMessage:
    if ctx.completed_count > 0:
        return EngagementMessage(
            kind="engagement-day-5",
            title="Halfway through week one.",
            body="Browse your saved library or import something new to keep training fresh.",
            deep_link=DEEP_LINK_LIBRARY,
            screen="library",
        )
    return EngagementMessage(
        kind="engagement-day-5",
        title="Your library is waiting.",
        body="Save a workout from TikTok or Instagram, or build one manually, then schedule it for later.",
        deep_link=DEEP_LINK_IMPORT,
        screen="import",
    )


def build_day_7_message(ctx: EngagementContext) -> EngagementMessage:
    if ctx.completed_count > 0:
        sessions = ctx.completed_count
        noun = "session" if sessions == 1 else "sessions"
        return EngagementMessage(
            kind="engagement-day-7",
            title="One week with Fitfo 💪",
            body=f"You've logged {sessions} {noun} so far. Schedule your next lift to keep the streak alive.",
            deep_link=DEEP_LINK_WORKOUTS,
            screen="workouts",
        )
    if ctx.saved_count > 0:
        return EngagementMessage(
            kind="engagement-day-7",
            title="One week with Fitfo.",
            body="You've saved workouts. Schedule one this week and hit Start when you're at the gym.",
            deep_link=DEEP_LINK_WORKOUTS,
            screen="workouts",
        )
    return EngagementMessage(
        kind="engagement-day-7",
        title="One week in. Ready when you are.",
        body="Import a workout from social or build your own. Fitfo turns it into something you can log.",
        deep_link=DEEP_LINK_IMPORT,
        screen="import",
    )


def build_day_10_message(_ctx: EngagementContext) -> EngagementMessage:
    return EngagementMessage(
        kind="engagement-day-10",
        title="Mix up your training.",
        body="Try importing a new creator's workout or ask the coach how to progress your current split.",
        deep_link=DEEP_LINK_COACH,
        screen="coach",
    )


def build_day_14_message(ctx: EngagementContext) -> EngagementMessage:
    if ctx.completed_count >= 3:
        return EngagementMessage(
            kind="engagement-day-14",
            title="Two weeks of showing up.",
            body=f"{ctx.completed_count} sessions logged. Keep stacking wins. What's on the calendar this week?",
            deep_link=DEEP_LINK_WORKOUTS,
            screen="workouts",
        )
    return EngagementMessage(
        kind="engagement-day-14",
        title="Two weeks with Fitfo.",
        body="Save a workout you love, schedule it, and log your sets when you're there.",
        deep_link=DEEP_LINK_LIBRARY,
        screen="library",
    )


def build_day_21_message(_ctx: EngagementContext) -> EngagementMessage:
    return EngagementMessage(
        kind="engagement-day-21",
        title="Three weeks in.",
        body="Habits stick when the plan is clear. Open Fitfo and line up your next session.",
        deep_link=DEEP_LINK_WORKOUTS,
        screen="workouts",
    )


def build_day_30_message(ctx: EngagementContext) -> EngagementMessage:
    if ctx.completed_count > 0:
        return EngagementMessage(
            kind="engagement-day-30",
            title="One month with Fitfo 🎉",
            body=f"You've logged {ctx.completed_count} sessions. Import something new or revisit a favorite workout.",
            deep_link=DEEP_LINK_LIBRARY,
            screen="library",
        )
    return EngagementMessage(
        kind="engagement-day-30",
        title="One month with Fitfo.",
        body="Share a workout video to Fitfo. We'll turn it into sets and reps you can track.",
        deep_link=DEEP_LINK_IMPORT,
        screen="import",
    )


def build_idle_3d_message(_ctx: EngagementContext) -> EngagementMessage:
    return EngagementMessage(
        kind="engagement-idle-3d",
        title="Ready for your next lift?",
        body="It's been a few days. Schedule a workout or import a new one to get back on track.",
        deep_link=DEEP_LINK_WORKOUTS,
        screen="workouts",
    )


def build_idle_7d_message(_ctx: EngagementContext) -> EngagementMessage:
    return EngagementMessage(
        kind="engagement-idle-7d",
        title="We miss you at the gym.",
        body="Open Fitfo, pick a saved workout, and put your next session on the calendar.",
        deep_link=DEEP_LINK_LIBRARY,
        screen="library",
    )


def build_idle_14d_message(_ctx: EngagementContext) -> EngagementMessage:
    return EngagementMessage(
        kind="engagement-idle-14d",
        title="Let's get moving again.",
        body="Share a TikTok or Instagram workout to Fitfo. Fresh programming makes it easier to restart.",
        deep_link=DEEP_LINK_IMPORT,
        screen="import",
    )


SIGNUP_MILESTONE_BUILDERS = {
    "engagement-welcome": build_welcome_message,
    "engagement-day-1": build_day_1_message,
    "engagement-day-2": build_day_2_message,
    "engagement-day-3": build_day_3_message,
    "engagement-day-5": build_day_5_message,
    "engagement-day-7": build_day_7_message,
    "engagement-day-10": build_day_10_message,
    "engagement-day-14": build_day_14_message,
    "engagement-day-21": build_day_21_message,
    "engagement-day-30": build_day_30_message,
}

IDLE_MILESTONE_BUILDERS = {
    "engagement-idle-3d": build_idle_3d_message,
    "engagement-idle-7d": build_idle_7d_message,
    "engagement-idle-14d": build_idle_14d_message,
}

# (kind, min_hours_after_signup, max_hours_after_signup)
# Max windows include extra slack so deferred daytime sends still qualify.
SIGNUP_MILESTONE_WINDOWS: tuple[tuple[str, float, float], ...] = (
    ("engagement-welcome", 2, 32),
    ("engagement-day-1", 20, 52),
    ("engagement-day-2", 44, 76),
    ("engagement-day-3", 68, 100),
    ("engagement-day-5", 116, 148),
    ("engagement-day-7", 164, 196),
    ("engagement-day-10", 236, 268),
    ("engagement-day-14", 332, 364),
    ("engagement-day-21", 500, 532),
    ("engagement-day-30", 716, 748),
)

# (kind, idle_days, window_hours)
IDLE_MILESTONE_WINDOWS: tuple[tuple[str, int, float], ...] = (
    ("engagement-idle-3d", 3, 36),
    ("engagement-idle-7d", 7, 36),
    ("engagement-idle-14d", 14, 36),
)
