from datetime import datetime, timedelta, timezone

from app.services.admin_audience import build_audience_insights

NOW = datetime(2026, 7, 5, 16, 0, 0, tzinfo=timezone.utc)


def _iso(days_ago: float) -> str:
    return (NOW - timedelta(days=days_ago)).isoformat()


def _profile(uid: str, days_ago: float, **extra):
    return {"id": uid, "created_at": _iso(days_ago), **extra}


def _workout(uid: str, days_ago: float):
    return {"user_id": uid, "completed_at": _iso(days_ago), "created_at": _iso(days_ago)}


def test_totals_signups_and_activity_windows():
    rows = {
        "profiles": [
            _profile("a", 1),    # new this week
            _profile("b", 10),   # new in the prior week
            _profile("c", 45),   # older
        ],
        "onboarding": [],
        "workouts": [
            _workout("a", 2),    # active last 7d
            _workout("a", 3),
            _workout("c", 9),    # active in prior 7d window only
        ],
        "revenuecat": [],
        "subscriptions": [],
    }
    insights = build_audience_insights(rows, now=NOW)
    totals = insights["totals"]

    assert totals["total_users"] == 3
    assert totals["new_users_7d"] == 1
    assert totals["new_users_prev_7d"] == 1
    assert totals["new_users_30d"] == 2
    assert totals["active_users_7d"] == 1
    assert totals["active_users_prev_7d"] == 1
    assert totals["active_users_30d"] == 2
    assert totals["total_workouts"] == 3
    assert totals["workouts_7d"] == 2
    assert totals["workouts_prev_7d"] == 1
    # a has 2 workouts, c has 1, b never started.
    assert totals["activated_users"] == 2


def test_engagement_tiers_bucket_by_workout_count():
    rows = {
        "profiles": [_profile(uid, 40) for uid in ("p", "q", "r", "s")],
        "onboarding": [],
        "workouts": (
            [_workout("p", n) for n in range(1, 13)]   # 12 → power
            + [_workout("q", n) for n in range(1, 6)]  # 5 → consistent
            + [_workout("r", 1)]                       # 1 → sampled
        ),
        "revenuecat": [],
        "subscriptions": [],
    }
    insights = build_audience_insights(rows, now=NOW)
    tiers = {row["key"]: row["count"] for row in insights["engagement_tiers"]}
    assert tiers == {"power": 1, "consistent": 1, "sampled": 1, "never_started": 1}


def test_demographics_from_onboarding():
    rows = {
        "profiles": [_profile("a", 5), _profile("b", 5)],
        "onboarding": [
            {
                "user_id": "a",
                "goals": ["build_muscle", "lose_fat"],
                "experience_level": "beginner",
                "training_split": "ppl",
                "days_per_week": 4,
                "sex": "male",
                "age": 22,
            },
            {
                "user_id": "b",
                "goals": ["build_muscle"],
                "experience_level": "advanced",
                "training_split": "upper_lower",
                "days_per_week": 6,
                "sex": "female",
                "age": 31,
            },
            # Orphan row for a deleted profile is ignored.
            {"user_id": "ghost", "goals": ["lose_fat"], "age": 99},
        ],
        "workouts": [],
        "revenuecat": [],
        "subscriptions": [],
    }
    insights = build_audience_insights(rows, now=NOW)

    assert insights["totals"]["onboarded_users"] == 2
    goals = {row["key"]: row["count"] for row in insights["goals"]}
    assert goals == {"build_muscle": 2, "lose_fat": 1}
    ages = {row["key"]: row["count"] for row in insights["age_brackets"]}
    assert ages["18-24"] == 1
    assert ages["25-34"] == 1
    days = {row["key"]: row["count"] for row in insights["days_per_week"]}
    assert days["4"] == 1 and days["6"] == 1
    # Ordinal orders stay fixed regardless of counts.
    assert [row["key"] for row in insights["experience_levels"]] == [
        "beginner",
        "intermediate",
        "advanced",
    ]


def test_subscription_resolution_precedence():
    rows = {
        "profiles": [
            _profile("creator", 5, creator_pass_redeemed_at=_iso(3)),
            _profile("free", 5, free_access_started_at=_iso(3)),
            _profile("payer", 5),
            _profile("trial", 5),
            _profile("nothing", 5),
        ],
        "onboarding": [],
        "workouts": [],
        "revenuecat": [
            # Creator pass wins over RevenueCat status.
            {"supabase_user_id": "creator", "subscription_status": "active"},
            {"supabase_user_id": "trial", "subscription_status": "trialing"},
        ],
        "subscriptions": [
            # Latest subscription_state row wins over an older one.
            {"user_id": "payer", "status": "cancelled", "updated_at": _iso(30)},
            {"user_id": "payer", "status": "active", "updated_at": _iso(1)},
        ],
        }
    insights = build_audience_insights(rows, now=NOW)
    mix = {row["key"]: row["count"] for row in insights["subscription_mix"]}

    assert mix["creator_pass"] == 1
    assert mix["free_access"] == 1
    assert mix["active"] == 1
    assert mix["trialing"] == 1
    assert mix["none"] == 1
    assert insights["totals"]["paying_users"] == 1
    assert insights["totals"]["trialing_users"] == 1


def test_weekly_series_covers_trailing_12_weeks():
    rows = {
        "profiles": [_profile("a", 0.5), _profile("b", 8)],
        "onboarding": [],
        "workouts": [],
        "revenuecat": [],
        "subscriptions": [],
    }
    insights = build_audience_insights(rows, now=NOW)
    series = insights["signups_by_week"]

    assert len(series) == 12
    # Chronological, Monday-keyed, and the total matches the signups.
    assert series == sorted(series, key=lambda row: row["week_start"])
    assert sum(row["count"] for row in series) == 2
    assert all(
        datetime.fromisoformat(row["week_start"]).weekday() == 0 for row in series
    )


def test_hour_and_day_histograms_have_fixed_axes():
    rows = {
        "profiles": [_profile("a", 20)],
        "onboarding": [],
        "workouts": [_workout("a", 2), _workout("a", 3)],
        "revenuecat": [],
        "subscriptions": [],
    }
    insights = build_audience_insights(rows, now=NOW)

    assert [row["key"] for row in insights["workouts_by_day"]] == [
        "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun",
    ]
    hours = insights["workouts_by_hour"]
    assert len(hours) == 24
    assert sum(row["count"] for row in hours) == 2


def test_handles_empty_database():
    insights = build_audience_insights(
        {
            "profiles": [],
            "onboarding": [],
            "workouts": [],
            "revenuecat": [],
            "subscriptions": [],
            "saved_workouts": [],
            "referrals": [],
        },
        now=NOW,
    )
    assert insights["totals"]["total_users"] == 0
    assert insights["totals"]["activated_users"] == 0
    assert len(insights["signups_by_week"]) == 12
    assert insights["available"] is True
    assert len(insights["activation_funnel"]) == 7
    assert insights["acquisition"]["attributed_users"] == 0


def test_activation_funnel_and_acquisition():
    rows = {
        "profiles": [
            _profile("a", 5),
            _profile("b", 6, creator_code_trial_code="JACOB"),
            _profile("c", 7),
        ],
        "onboarding": [
            {"user_id": "a", "goals": ["build_muscle"], "experience_level": "beginner"},
            {"user_id": "b", "goals": ["build_muscle"], "experience_level": "beginner"},
        ],
        "workouts": [
            _workout("a", 2),
            _workout("a", 3),
            _workout("b", 1),
        ],
        "saved_workouts": [
            {"user_id": "a"},
            {"user_id": "b"},
        ],
        "referrals": [
            {"code": "ARJUN-7QK2", "referred_id": "a"},
        ],
        "revenuecat": [
            {"supabase_user_id": "b", "subscription_status": "trialing"},
        ],
        "subscriptions": [
            {"user_id": "c", "status": "active", "updated_at": _iso(1)},
        ],
    }
    insights = build_audience_insights(rows, now=NOW)
    funnel = {step["step"]: step for step in insights["activation_funnel"]}

    assert funnel["signed_up"]["count"] == 3
    assert funnel["onboarded"]["count"] == 2
    assert funnel["plan_generated"]["count"] == 2
    assert funnel["first_workout_completed"]["count"] == 2
    assert funnel["second_workout_completed"]["count"] == 1
    assert funnel["paid_conversion"]["count"] == 1
    assert funnel["trial_started"]["count"] >= 1

    acquisition = insights["acquisition"]
    channels = {row["key"]: row["count"] for row in acquisition["channels"]}
    assert channels["referral"] == 1
    assert channels["creator_code"] == 1
    assert channels["organic"] == 1
    assert acquisition["attributed_users"] == 2
    assert acquisition["referral_codes"][0]["key"] == "ARJUN-7QK2"


def test_activity_today_and_icp_payload():
    rows = {
        "profiles": [
            _profile("power", 40),
            _profile("ghost", 10),
        ],
        "onboarding": [
            {
                "user_id": "power",
                "experience_level": "beginner",
                "goals": ["build_muscle"],
                "training_split": "ppl",
                "days_per_week": 4,
            },
        ],
        "workouts": [_workout("power", n * 0.5) for n in range(1, 12)],
        "referrals": [],
        "revenuecat": [],
        "subscriptions": [],
    }
    insights = build_audience_insights(rows, now=NOW)
    activity = insights["activity"]
    icp = insights["icp"]

    assert "today" in activity
    assert "d7" in activity
    assert activity["d7"]["workouts"] == 11
    assert icp["sample_size"] == 1
    assert icp["share_of_users_pct"] == 50.0
    assert icp["top_goals"][0]["key"] == "build_muscle"
    assert len(icp["optimize_for"]) >= 2


def test_activation_intel_timing_and_segments():
    rows = {
        "profiles": [
            _profile("fast", 10),
            _profile("slow", 10),
            _profile("ghost", 10),
        ],
        "onboarding": [
            {
                "user_id": "fast",
                "experience_level": "beginner",
                "goals": ["build_muscle"],
                "training_split": "ppl",
                "days_per_week": 4,
            },
            {
                "user_id": "slow",
                "experience_level": "advanced",
                "goals": ["lose_fat"],
                "training_split": "full_body",
                "days_per_week": 3,
            },
        ],
        "workouts": [
            {
                "user_id": "fast",
                "completed_at": (NOW - timedelta(days=10, hours=12)).isoformat(),
                "created_at": (NOW - timedelta(days=10, hours=12)).isoformat(),
            },
            {
                "user_id": "slow",
                "completed_at": (NOW - timedelta(days=3)).isoformat(),
                "created_at": (NOW - timedelta(days=3)).isoformat(),
            },
        ],
        "saved_workouts": [{"user_id": "fast"}],
        "referrals": [],
        "revenuecat": [],
        "subscriptions": [],
    }
    insights = build_audience_insights(rows, now=NOW)
    intel = insights["activation_intel"]

    assert intel["north_star"]["activation_rate"] == 66.7
    assert intel["north_star"]["onboarded_never_worked_out"] == 0
    assert intel["never_started"]["count"] == 1
    assert intel["leaks"][0]["lost"] >= 1
    by_exp = {
        row["key"]: row["activation_rate"]
        for row in intel["activation_by_segment"]["experience"]
    }
    assert by_exp["beginner"] == 100.0
    assert by_exp["advanced"] == 100.0
