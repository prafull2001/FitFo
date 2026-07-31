"""Screen-by-screen product usage for the admin data board.

The CEO's ask was literal: "page to page of the app." The honest answer is
that FitFo's mobile app does NOT track most of its ~49 screen components
individually in PostHog. `apps/mobile/App.tsx` fires exactly one
`posthog.screen(analyticsScreenName, ...)` call (search the file for
`posthog.screen(` -- there is only one call site), and `analyticsScreenName`
is a hand-picked ternary that collapses the whole app into ~17 coarse
buckets: `authentication`, `access`, `settings`, `notifications`,
`referrals`, `fitness_profile`, `profile`, `active_workout`,
`workout_preview`, `saved_workout`, `completed_workout`, `coach_hub`,
`public_lives`, and a fallback to the active bottom-nav tab (`saved`,
`feed`, `coaching`, `logs`). `PostHogProvider` is configured with
`captureScreens: false`, so there is no automatic per-route capture to fall
back on either.

`SCREEN_INVENTORY` below is the ground truth for "what screens exist" --
manually extracted from `ls apps/mobile/src/screens/` (2026-07; 49 files,
plus a `coach/` subfolder of ~16 coach-side screens/components that all
share the single `coach_hub` bucket and are not broken out individually
here). **Update this list when screens are added or removed** -- it is not
derived at runtime, so it will silently go stale otherwise.

Each entry is tagged with a `tier`:
  - "screen"  -- has its own unambiguous `$screen_name` value. A PostHog
                 number for this bucket describes exactly this screen.
  - "shared"  -- fires a real `$screen` event, but the bucket is shared with
                 other screens (e.g. every pre-auth screen reports
                 `authentication`; every Workouts-tab sub-screen reports
                 `saved`). The PostHog number is real but cannot distinguish
                 which of the N screens in the bucket was actually viewed.
  - "none"    -- no condition in `analyticsScreenName` covers this screen at
                 all, so it silently inherits whatever bucket was already
                 active (often a stale or unrelated one). This is worse
                 than "untracked": it's mislabeled data, not just missing
                 data. Flagged explicitly in the coverage Callout.

PostHog access reuses `app.services.posthog_admin`'s HogQL client
(`_run_hogql` / `_config` / `PostHogAdminNotConfiguredError`) rather than a
new HTTP client, per the existing admin PostHog integration. DB-derived
counts are proxies only (see sql/217_board_screens.sql) and are always
returned in their own `db_proxies` block, never merged into a PostHog number.

This module must never raise -- every external call (PostHog HogQL, the
Supabase RPC) is individually wrapped so one failing block degrades on its
own and the rest of the section still renders.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.services import board_rpc, posthog_admin
from app.services.board_window import normalize_board_days

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Screen inventory -- extracted from `ls apps/mobile/src/screens/` (2026-07).
# Keep in sync with that directory; nothing here is derived at runtime.
#
# area is one of: Auth/Onboarding, Workout, Progress, Coaching, Community,
# Settings, Paywall, System (a couple of hard gates -- forced update, v2
# migration -- don't fit any product area).
# ---------------------------------------------------------------------------
SCREEN_INVENTORY: List[Dict[str, Any]] = [
    {"screen": "ActiveWorkoutScreen", "area": "Workout", "bucket": "active_workout", "tier": "screen"},
    {"screen": "AuthLandingScreen", "area": "Auth/Onboarding", "bucket": "authentication", "tier": "shared"},
    {"screen": "CalendarSettingsScreen", "area": "Settings", "bucket": None, "tier": "none"},
    {"screen": "CoachAuthScreen", "area": "Auth/Onboarding", "bucket": "authentication", "tier": "shared"},
    {"screen": "CoachClientScreen", "area": "Coaching", "bucket": "coach_hub", "tier": "shared"},
    {"screen": "CoachDashboardScreen", "area": "Coaching", "bucket": "coach_hub", "tier": "shared"},
    {"screen": "CoachScreen", "area": "Coaching", "bucket": "coach_hub", "tier": "screen"},
    {"screen": "CoachingCodeEntryScreen", "area": "Coaching", "bucket": None, "tier": "none"},
    {"screen": "CoachingIntroScreen", "area": "Coaching", "bucket": None, "tier": "none"},
    {"screen": "CoachingScreen", "area": "Coaching", "bucket": "coaching", "tier": "shared"},
    {"screen": "CoachingTabScreen", "area": "Coaching", "bucket": "coaching", "tier": "shared"},
    {"screen": "CommunityScreen", "area": "Community", "bucket": "feed", "tier": "shared"},
    {"screen": "CompletedWorkoutEditScreen", "area": "Workout", "bucket": "completed_workout", "tier": "screen"},
    {"screen": "CreatorWorkoutLibraryScreen", "area": "Community", "bucket": "feed", "tier": "shared"},
    {"screen": "CreatorWorkoutsScreen", "area": "Community", "bucket": "feed", "tier": "shared"},
    {"screen": "CustomProgramScreen", "area": "Workout", "bucket": "saved", "tier": "shared"},
    {"screen": "FitnessProfileScreen", "area": "Auth/Onboarding", "bucket": "fitness_profile", "tier": "screen"},
    {"screen": "InstagramHandleScreen", "area": "Auth/Onboarding", "bucket": None, "tier": "none"},
    {"screen": "IntegrationsScreen", "area": "Settings", "bucket": None, "tier": "none"},
    {"screen": "JoinCommunityScreen", "area": "Community", "bucket": None, "tier": "none"},
    {"screen": "LeaderboardScreen", "area": "Community", "bucket": "feed", "tier": "shared"},
    {"screen": "LoginScreen", "area": "Auth/Onboarding", "bucket": "authentication", "tier": "shared"},
    {"screen": "LogsScreen", "area": "Workout", "bucket": "logs", "tier": "shared"},
    {"screen": "LowTierCoachingScreen", "area": "Coaching", "bucket": "coaching", "tier": "shared"},
    {"screen": "NotificationsScreen", "area": "Settings", "bucket": "notifications", "tier": "screen"},
    {"screen": "OnboardingReviewScreen", "area": "Auth/Onboarding", "bucket": None, "tier": "none"},
    {"screen": "OtpVerificationScreen", "area": "Auth/Onboarding", "bucket": "authentication", "tier": "shared"},
    {"screen": "PaywallScreen", "area": "Paywall", "bucket": "access", "tier": "screen"},
    {"screen": "ProfilePhotoOnboardingScreen", "area": "Auth/Onboarding", "bucket": None, "tier": "none"},
    {"screen": "ProfileScreen", "area": "Settings", "bucket": "profile", "tier": "screen"},
    {"screen": "ProgressChartsScreen", "area": "Progress", "bucket": "saved", "tier": "shared"},
    {"screen": "RecoveryMapScreen", "area": "Progress", "bucket": "saved", "tier": "shared"},
    {"screen": "ReferralScreen", "area": "Settings", "bucket": "referrals", "tier": "screen"},
    {"screen": "SavedLibraryScreen", "area": "Workout", "bucket": "saved", "tier": "shared"},
    {"screen": "SavedWorkoutDetailScreen", "area": "Workout", "bucket": "saved_workout", "tier": "screen"},
    {"screen": "SavedWorkoutsScreen", "area": "Workout", "bucket": "saved", "tier": "shared"},
    {"screen": "ScheduledCalendarScreen", "area": "Workout", "bucket": "saved", "tier": "shared"},
    {"screen": "ScheduledConfirmationScreen", "area": "Workout", "bucket": None, "tier": "none"},
    {"screen": "SettingsScreen", "area": "Settings", "bucket": "settings", "tier": "screen"},
    {"screen": "SignUpScreen", "area": "Auth/Onboarding", "bucket": "authentication", "tier": "shared"},
    {"screen": "TrialExplainerScreen", "area": "Paywall", "bucket": None, "tier": "none"},
    {"screen": "UpdateRequiredScreen", "area": "System", "bucket": None, "tier": "none"},
    {"screen": "UsernameScreen", "area": "Auth/Onboarding", "bucket": None, "tier": "none"},
    {"screen": "V2MigrationScreen", "area": "System", "bucket": None, "tier": "none"},
    {"screen": "ViewPlansScreen", "area": "Paywall", "bucket": None, "tier": "none"},
    {"screen": "WorkoutCelebrationScreen", "area": "Workout", "bucket": None, "tier": "none"},
    {"screen": "WorkoutHistoryTimelineScreen", "area": "Progress", "bucket": "saved", "tier": "shared"},
    {"screen": "WorkoutPreviewScreen", "area": "Workout", "bucket": "workout_preview", "tier": "screen"},
    {"screen": "WorkoutSummaryScreen", "area": "Workout", "bucket": None, "tier": "none"},
]

# Bottom-nav tabs (apps/mobile/src/components/BottomNav.tsx `tabs` array).
# "logs"/"coach"/"profile" are real AppTab values reached without a nav
# icon (overlay states), not shown in BottomNav itself.
BOTTOM_NAV_TABS = [
    {"tab": "saved", "label": "Workouts"},
    {"tab": "feed", "label": "Feed"},
    {"tab": "coaching", "label": "Coaching"},
]

_DEGRADED_DB_PROXIES: Dict[str, Any] = {
    "available": False,
    "workout_proxy_rows": 0,
    "workout_proxy_users": 0,
    "saved_library_proxy_rows": 0,
    "saved_library_proxy_users": 0,
    "scheduled_calendar_proxy_rows": 0,
    "scheduled_calendar_proxy_users": 0,
    "community_post_proxy_rows": 0,
    "community_post_proxy_users": 0,
    "direct_message_proxy_rows": 0,
    "direct_message_proxy_users": 0,
    "referral_proxy_rows": 0,
    "referral_proxy_users": 0,
    "coaching_link_proxy_rows": 0,
    "coaching_link_proxy_users": 0,
    "error_reports_total": 0,
    "top_error_types": [],
}


def _int(value: Any) -> int:
    try:
        return int(value) if value is not None else 0
    except (TypeError, ValueError):
        return 0


def _fetch_db_proxies(days: int) -> Dict[str, Any]:
    """DB-derived proxy counts (sql/217_board_screens.sql). Never raises."""
    try:
        result = board_rpc.call("board_screen_proxy_metrics", {"p_days": days})
    except Exception as exc:  # noqa: BLE001 - degrade, never propagate
        logger.warning("board_screen_proxy_metrics RPC failed: %s", exc)
        return {
            **_DEGRADED_DB_PROXIES,
            "days": days,
            "unavailable_reason": str(exc),
            "cache_negative": board_rpc.is_timeout_error(exc),
        }

    row: Any = result.data
    if isinstance(row, list):
        row = row[0] if row else None
    if not isinstance(row, dict):
        logger.warning("board_screen_proxy_metrics RPC returned no usable row")
        return {**_DEGRADED_DB_PROXIES, "days": days}

    top_error_types = row.get("top_error_types")
    if not isinstance(top_error_types, list):
        top_error_types = []

    return {
        "available": True,
        "workout_proxy_rows": _int(row.get("workout_proxy_rows")),
        "workout_proxy_users": _int(row.get("workout_proxy_users")),
        "saved_library_proxy_rows": _int(row.get("saved_library_proxy_rows")),
        "saved_library_proxy_users": _int(row.get("saved_library_proxy_users")),
        "scheduled_calendar_proxy_rows": _int(row.get("scheduled_calendar_proxy_rows")),
        "scheduled_calendar_proxy_users": _int(row.get("scheduled_calendar_proxy_users")),
        "community_post_proxy_rows": _int(row.get("community_post_proxy_rows")),
        "community_post_proxy_users": _int(row.get("community_post_proxy_users")),
        "direct_message_proxy_rows": _int(row.get("direct_message_proxy_rows")),
        "direct_message_proxy_users": _int(row.get("direct_message_proxy_users")),
        "referral_proxy_rows": _int(row.get("referral_proxy_rows")),
        "referral_proxy_users": _int(row.get("referral_proxy_users")),
        "coaching_link_proxy_rows": _int(row.get("coaching_link_proxy_rows")),
        "coaching_link_proxy_users": _int(row.get("coaching_link_proxy_users")),
        "error_reports_total": _int(row.get("error_reports_total")),
        "top_error_types": [
            {"error_type": str(item.get("error_type") or "unknown"), "count": _int(item.get("count"))}
            for item in top_error_types
            if isinstance(item, dict)
        ][:10],
        "days": days,
    }


def _screen_expr() -> str:
    # $screen_name is set by posthog.screen(); screen_name is the same value
    # mirrored as a super-property via posthog.register() in App.tsx, kept
    # here only as a fallback in case an older client version predates the
    # $screen_name property.
    return (
        "coalesce(nullIf(toString(properties.$screen_name), ''), "
        "nullIf(toString(properties.screen_name), ''), 'unknown')"
    )


def _session_expr() -> str:
    # Fall back to person_id when $session_id is absent so a session-less
    # event still lands in exactly one bucket instead of being dropped.
    return (
        "coalesce(nullIf(toString(properties.$session_id), ''), toString(person_id))"
    )


def _fetch_bucket_stats(days: int) -> Dict[str, Dict[str, Any]]:
    """Per-`$screen_name`-bucket views/viewers/sessions/exits. May raise --
    caller decides how to degrade (PostHogAdminNotConfiguredError vs. other)."""
    screen = _screen_expr()
    session = _session_expr()
    query = (
        f"WITH s AS ("
        f"  SELECT {screen} AS screen, person_id, {session} AS session_id, timestamp"
        f"  FROM events"
        f"  WHERE event = '$screen' AND timestamp >= now() - INTERVAL {days} DAY"
        f"), ranked AS ("
        f"  SELECT *, "
        f"    row_number() OVER (PARTITION BY session_id ORDER BY timestamp DESC) AS rn_from_end"
        f"  FROM s"
        f") "
        f"SELECT screen, count(*) AS views, uniq(person_id) AS viewers, "
        f"uniq(session_id) AS sessions, countIf(rn_from_end = 1) AS exits "
        f"FROM ranked GROUP BY screen"
    )
    rows = posthog_admin._run_hogql(query)  # noqa: SLF001 - reuse the shared HogQL client
    stats: Dict[str, Dict[str, Any]] = {}
    for row in rows:
        if len(row) < 5:
            continue
        name = str(row[0])
        stats[name] = {
            "views": _int(row[1]),
            "viewers": _int(row[2]),
            "sessions": _int(row[3]),
            "exits": _int(row[4]),
        }
    return stats


def _fetch_next_screen(days: int) -> Dict[str, Dict[str, int]]:
    """screen -> {next_screen: count} transition table. May raise."""
    screen = _screen_expr()
    session = _session_expr()
    query = (
        f"WITH s AS ("
        f"  SELECT {screen} AS screen, {session} AS session_id, timestamp"
        f"  FROM events"
        f"  WHERE event = '$screen' AND timestamp >= now() - INTERVAL {days} DAY"
        f"), ranked AS ("
        # ClickHouse/HogQL's window-function set exposes `leadInFrame`, not
        # the bare ANSI `lead()` - see HogQL's supported-window-functions
        # list (row_number/rank/lagInFrame/leadInFrame/etc).
        f"  SELECT screen, session_id, "
        f"    leadInFrame(screen, 1, '') OVER (PARTITION BY session_id ORDER BY timestamp) AS next_screen"
        f"  FROM s"
        f") "
        f"SELECT screen, next_screen, count(*) AS n FROM ranked "
        f"WHERE next_screen IS NOT NULL AND next_screen != '' AND next_screen != screen "
        f"GROUP BY screen, next_screen"
    )
    rows = posthog_admin._run_hogql(query)  # noqa: SLF001
    transitions: Dict[str, Dict[str, int]] = {}
    for row in rows:
        if len(row) < 3:
            continue
        screen_name = str(row[0])
        next_name = str(row[1])
        count = _int(row[2])
        transitions.setdefault(screen_name, {})[next_name] = count
    return transitions


def _fetch_platform_split(days: int, screens: List[str]) -> Dict[str, Dict[str, int]]:
    """screen -> {os: views} for the given screens. May raise."""
    if not screens:
        return {}
    screen = _screen_expr()
    quoted = ", ".join(f"'{s}'" for s in screens)
    query = (
        f"SELECT {screen} AS screen, "
        f"coalesce(nullIf(toString(properties.$os), ''), 'unknown') AS os, "
        f"count(*) AS n "
        f"FROM events "
        f"WHERE event = '$screen' AND timestamp >= now() - INTERVAL {days} DAY "
        f"AND {screen} IN ({quoted}) "
        f"GROUP BY screen, os"
    )
    rows = posthog_admin._run_hogql(query)  # noqa: SLF001
    split: Dict[str, Dict[str, int]] = {}
    for row in rows:
        if len(row) < 3:
            continue
        split.setdefault(str(row[0]), {})[str(row[1])] = _int(row[2])
    return split


def _top_next_screen(transitions: Dict[str, int]) -> Optional[Dict[str, Any]]:
    if not transitions:
        return None
    total = sum(transitions.values())
    if total <= 0:
        return None
    best_name, best_n = max(transitions.items(), key=lambda kv: kv[1])
    return {"screen": best_name, "share_pct": round(best_n / total * 100, 1)}


def get_screens_board(*, days: int = 30) -> Dict[str, Any]:
    """Screen-by-screen product usage: PostHog bucket stats + honest
    instrumented/not-instrumented coverage + DB proxies. Never raises."""
    window = normalize_board_days(days)
    generated_at = datetime.now(timezone.utc).isoformat()

    # ---- DB proxies (own failure domain) --------------------------------
    db_proxies = _fetch_db_proxies(window)

    # ---- PostHog bucket stats (own failure domain) ----------------------
    bucket_stats: Dict[str, Dict[str, Any]] = {}
    transitions: Dict[str, Dict[str, int]] = {}
    platform_split: Dict[str, Dict[str, int]] = {}
    posthog_available = False
    posthog_missing: List[str] = []
    posthog_error: Optional[str] = None

    try:
        bucket_stats = _fetch_bucket_stats(window)
        posthog_available = True
    except posthog_admin.PostHogAdminNotConfiguredError as exc:
        posthog_missing = exc.missing
    except Exception as exc:  # noqa: BLE001 - degrade this block only
        logger.warning("board_screens bucket stats failed: %s", exc)
        posthog_error = str(exc)

    if posthog_available:
        # These are independent failure domains: a slow/broken transition or
        # platform-split query must not blank out the bucket totals we
        # already have.
        try:
            transitions = _fetch_next_screen(window)
        except Exception as exc:  # noqa: BLE001
            logger.warning("board_screens transition query failed: %s", exc)
        try:
            top_screens = sorted(
                bucket_stats.keys(),
                key=lambda name: bucket_stats[name].get("views", 0),
                reverse=True,
            )[:8]
            platform_split = _fetch_platform_split(window, top_screens)
        except Exception as exc:  # noqa: BLE001
            logger.warning("board_screens platform split query failed: %s", exc)

    # ---- Screen inventory table (always renders, PostHog or not) --------
    inventory_rows: List[Dict[str, Any]] = []
    for entry in SCREEN_INVENTORY:
        bucket = entry["bucket"]
        stats = bucket_stats.get(bucket) if bucket else None
        views = stats["views"] if stats else None
        viewers = stats["viewers"] if stats else None
        sessions = stats["sessions"] if stats else None
        exits = stats["exits"] if stats else None
        exit_rate_pct = (
            round(exits / sessions * 100, 1) if stats and sessions else None
        )
        views_per_viewer = round(views / viewers, 2) if views and viewers else None
        next_info = _top_next_screen(transitions.get(bucket, {})) if bucket else None
        inventory_rows.append(
            {
                "screen": entry["screen"],
                "area": entry["area"],
                "tier": entry["tier"],
                "posthog_bucket": bucket,
                "unique_viewers": viewers,
                "total_views": views,
                "views_per_viewer": views_per_viewer,
                "exit_rate_pct": exit_rate_pct,
                "next_screen_most_common": next_info["screen"] if next_info else None,
                "next_screen_share_pct": next_info["share_pct"] if next_info else None,
            }
        )

    # ---- Coverage honesty -------------------------------------------------
    tier_counts = {"screen": 0, "shared": 0, "none": 0}
    by_area_uninstrumented: Dict[str, int] = {}
    uninstrumented_screens: List[str] = []
    for entry in SCREEN_INVENTORY:
        tier_counts[entry["tier"]] += 1
        if entry["tier"] == "none":
            uninstrumented_screens.append(entry["screen"])
            by_area_uninstrumented[entry["area"]] = by_area_uninstrumented.get(entry["area"], 0) + 1

    coverage = {
        "total_screens": len(SCREEN_INVENTORY),
        "screen_level_count": tier_counts["screen"],
        "shared_bucket_count": tier_counts["shared"],
        "not_instrumented_count": tier_counts["none"],
        "not_instrumented_screens": uninstrumented_screens,
        "not_instrumented_by_area": [
            {"label": area, "value": n} for area, n in sorted(by_area_uninstrumented.items(), key=lambda kv: -kv[1])
        ],
        "coach_subfolder_note": (
            "apps/mobile/src/screens/coach/ has ~16 more coach-side files "
            "(CoachClientsScreen, CoachChatScreen, CoachProgramsScreen, etc.) "
            "all folded into the single coach_hub bucket above -- not broken "
            "out individually in this inventory."
        ),
    }

    # ---- Tab usage (bottom nav) --------------------------------------------
    tab_usage_rows = [
        {
            "label": tab["label"],
            "value": (bucket_stats.get(tab["tab"], {}) or {}).get("viewers", 0),
            "sub": f"{(bucket_stats.get(tab['tab'], {}) or {}).get('views', 0)} views",
        }
        for tab in BOTTOM_NAV_TABS
    ]

    # ---- Dead ends: high traffic + high exit rate --------------------------
    dead_ends: List[Dict[str, Any]] = []
    for name, stats in bucket_stats.items():
        sessions = stats.get("sessions", 0)
        views = stats.get("views", 0)
        exits = stats.get("exits", 0)
        if views < 20 or sessions <= 0:
            continue
        exit_rate = round(exits / sessions * 100, 1)
        dead_ends.append({"label": name, "value": exit_rate, "sub": f"{views} views"})
    dead_ends.sort(key=lambda r: r["value"], reverse=True)
    dead_ends = dead_ends[:8]

    # ---- Platform split table (top screens by views) -----------------------
    platform_rows = []
    for name, split in platform_split.items():
        ios = split.get("iOS", 0) + split.get("ios", 0)
        android = split.get("Android", 0) + split.get("android", 0)
        other = sum(v for k, v in split.items() if k not in ("iOS", "ios", "Android", "android"))
        platform_rows.append({"screen": name, "ios_views": ios, "android_views": android, "other_views": other})
    platform_rows.sort(key=lambda r: r["ios_views"] + r["android_views"] + r["other_views"], reverse=True)

    # ---- Funnels: built only from buckets/proxies that actually exist ------
    def viewers(bucket: str) -> int:
        return _int((bucket_stats.get(bucket) or {}).get("viewers"))

    funnel_onboarding = [
        {
            "label": "Authentication (AuthLanding/Login/SignUp/OTP/CoachAuth) — PostHog, shared bucket",
            "value": viewers("authentication"),
        },
        {
            "label": "Fitness profile — PostHog screen",
            "value": viewers("fitness_profile"),
            "note": "Username & Onboarding review have no distinct PostHog signal (see coverage list) and are skipped in this chain.",
        },
        {
            "label": "First workout logged — DB proxy (completed_workouts, distinct users)",
            "value": _int(db_proxies.get("workout_proxy_users")),
            "note": "DB proxy, not a measured screen view.",
        },
    ]

    funnel_workout = [
        {"label": "Workout preview — PostHog screen", "value": viewers("workout_preview")},
        {
            "label": "Active workout — PostHog screen",
            "value": viewers("active_workout"),
            "note": "WorkoutSummary and WorkoutCelebration have no distinct PostHog signal.",
        },
        {
            "label": "Workout completed — DB proxy (completed_workouts, distinct users)",
            "value": _int(db_proxies.get("workout_proxy_users")),
            "note": "Same DB proxy as the onboarding funnel's last step; the WorkoutSummary/WorkoutCelebration screens themselves aren't measured.",
        },
    ]

    funnel_paywall = [
        {
            "label": "Paywall — PostHog screen (partial)",
            "value": viewers("access"),
            "note": "Only the initial access-gate paywall sets this bucket; the in-app upgrade-prompt paywall and ViewPlansScreen/TrialExplainerScreen reuse whatever screen was already active, so they aren't distinctly counted. Purchase conversion itself is tracked on the Monetization board, not here.",
        },
    ]

    funnel_coaching = [
        {
            "label": "Coaching tab (CoachingScreen/CoachingTabScreen/LowTierCoachingScreen) — PostHog, shared bucket",
            "value": viewers("coaching"),
        },
        {
            "label": "Coach hub — PostHog screen",
            "value": viewers("coach_hub"),
            "note": "CoachingIntroScreen and CoachingCodeEntryScreen have no distinct PostHog signal.",
        },
    ]

    return {
        "available": True,
        "posthog_available": posthog_available,
        "posthog_missing_config": posthog_missing,
        "posthog_error": posthog_error,
        "days": window,
        "generated_at": generated_at,
        "screen_inventory": inventory_rows,
        "coverage": coverage,
        "tab_usage": tab_usage_rows,
        "dead_ends": dead_ends,
        "platform_split": platform_rows,
        "funnels": {
            "onboarding": funnel_onboarding,
            "workout": funnel_workout,
            "paywall": funnel_paywall,
            "coaching": funnel_coaching,
        },
        "error_surfaces": {
            "total_in_window": _int(db_proxies.get("error_reports_total")),
            "top_error_types": db_proxies.get("top_error_types", []),
            "note": (
                "app_error_reports has no screen/component column, so crashes "
                "cannot be joined onto a specific screen -- this is a rollup "
                "by error_type only, from sql/217_board_screens.sql."
            ),
        },
        "db_proxies": db_proxies,
    }
