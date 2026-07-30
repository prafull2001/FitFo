"""Program Agent V2 Step 6 — scheduling and eligible-slot tests."""

from __future__ import annotations

import unittest

from app.services.program_agent_v2_context import build_program_agent_v2_context
from app.services.program_agent_v2_contracts import WeekdaySlug
from app.services.program_agent_v2_schedule import (
    eligible_slots_for_workout,
    max_slots_for_minutes,
    omitted_by_time_slots_for_workout,
    schedule_initial_week,
)
from app.services.program_agent_v2_splits import RoleSlotSpec, get_split_skeleton
from app.services.program_agent_v2_taxonomy import ProgramRoleId, SplitId


def _snapshot(**overrides) -> dict:
    base = {
        "intake": {
            "primary_goal": "build_muscle",
            "experience_level": "one_to_three_years",
            "training_days": ["mon", "wed", "fri"],
            "time_per_session": 60,
            "equipment": ["full_commercial_gym"],
            "extra": {"days_per_week": "3"},
        },
        "profile": {},
        "activity": {},
        "lifts": [],
        "client_constraints": {},
    }
    intake_override = overrides.get("intake", {})
    intake = {**base["intake"], **intake_override}
    if "extra" in intake_override:
        intake["extra"] = {
            **base["intake"].get("extra", {}),
            **intake_override["extra"],
        }
    base["intake"] = intake
    return base


def _ctx(**overrides):
    return build_program_agent_v2_context(_snapshot(**overrides))


class ProgramAgentV2ScheduleTests(unittest.TestCase):
    def test_uses_only_explicitly_available_weekdays(self):
        ctx = _ctx(
            intake={
                "training_days": ["mon", "wed", "fri"],
                "extra": {
                    "days_per_week": "3",
                    "most_reliable_days": ["tue", "thu"],
                },
            }
        )
        schedule = schedule_initial_week(ctx, get_split_skeleton(SplitId.UPPER_LOWER_FULL_3))
        weekdays = {w.preferred_weekday for w in schedule.workouts}
        self.assertEqual(weekdays, {WeekdaySlug.MON, WeekdaySlug.WED, WeekdaySlug.FRI})

    def test_reliable_days_do_not_create_availability(self):
        ctx = _ctx(
            intake={
                "training_days": ["mon", "wed"],
                "extra": {
                    "days_per_week": "2",
                    "most_reliable_days": ["fri"],
                },
            }
        )
        schedule = schedule_initial_week(ctx, get_split_skeleton(SplitId.FULL_BODY_AB_2))
        weekdays = {w.preferred_weekday.value for w in schedule.workouts}
        self.assertEqual(weekdays, {"mon", "wed"})
        self.assertNotIn("fri", weekdays)

    def test_available_reliable_days_are_prioritized(self):
        ctx = _ctx(
            intake={
                "training_days": ["mon", "tue", "wed", "thu", "fri"],
                "extra": {
                    "days_per_week": "3",
                    "most_reliable_days": ["wed", "fri"],
                    "consecutive_days_ok": True,
                },
            }
        )
        schedule = schedule_initial_week(ctx, get_split_skeleton(SplitId.UPPER_LOWER_FULL_3))
        weekdays = {w.preferred_weekday for w in schedule.workouts}
        self.assertIn(WeekdaySlug.WED, weekdays)
        self.assertIn(WeekdaySlug.FRI, weekdays)

    def test_too_few_available_days_blocks(self):
        ctx = _ctx(
            intake={
                "training_days": ["mon", "wed"],
                "extra": {"days_per_week": "3"},
            }
        )
        with self.assertRaises(ValueError):
            schedule_initial_week(ctx, get_split_skeleton(SplitId.UPPER_LOWER_FULL_3))

    def test_no_duplicate_weekdays(self):
        ctx = _ctx()
        schedule = schedule_initial_week(ctx, get_split_skeleton(SplitId.UPPER_LOWER_FULL_3))
        weekdays = [w.preferred_weekday for w in schedule.workouts]
        self.assertEqual(len(weekdays), len(set(weekdays)))

    def test_weekday_time_limit_overrides_general_duration(self):
        ctx = _ctx(
            intake={
                "extra": {
                    "days_per_week": "3",
                    "day_time_limits": {"wed": 45},
                }
            }
        )
        schedule = schedule_initial_week(ctx, get_split_skeleton(SplitId.UPPER_LOWER_FULL_3))
        by_day = {w.preferred_weekday: w.available_minutes for w in schedule.workouts}
        self.assertEqual(by_day[WeekdaySlug.WED], 45)
        self.assertEqual(by_day[WeekdaySlug.MON], 60)

    def test_general_duration_used_without_override(self):
        ctx = _ctx()
        schedule = schedule_initial_week(ctx, get_split_skeleton(SplitId.UPPER_LOWER_FULL_3))
        self.assertTrue(all(w.available_minutes == 60 for w in schedule.workouts))

    def test_missing_duration_remains_null(self):
        ctx = _ctx(intake={"time_per_session": None, "extra": {"days_per_week": "3"}})
        # Force missing duration markers when profile defaults.
        if "session_minutes" not in set(ctx.data_quality.missing_fields or []) and (
            "session_minutes" not in set(ctx.data_quality.defaulted_fields or [])
        ):
            ctx = ctx.model_copy(
                update={
                    "data_quality": ctx.data_quality.model_copy(
                        update={
                            "missing_fields": list(ctx.data_quality.missing_fields)
                            + ["session_minutes"]
                        }
                    )
                }
            )
        schedule = schedule_initial_week(ctx, get_split_skeleton(SplitId.UPPER_LOWER_FULL_3))
        self.assertTrue(all(w.available_minutes is None for w in schedule.workouts))

    def test_missing_duration_creates_review(self):
        ctx = _ctx(intake={"time_per_session": None, "extra": {"days_per_week": "3"}})
        ctx = ctx.model_copy(
            update={
                "data_quality": ctx.data_quality.model_copy(
                    update={
                        "missing_fields": list(
                            dict.fromkeys(
                                list(ctx.data_quality.missing_fields or [])
                                + ["session_minutes"]
                            )
                        )
                    }
                )
            }
        )
        schedule = schedule_initial_week(ctx, get_split_skeleton(SplitId.UPPER_LOWER_FULL_3))
        self.assertTrue(schedule.requires_coach_review)
        self.assertTrue(any("session_minutes" in r for r in schedule.review_reasons))

    def test_nonconsecutive_schedule_is_preferred(self):
        ctx = _ctx(
            intake={
                "training_days": ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
                "extra": {
                    "days_per_week": "3",
                    "consecutive_days_ok": False,
                },
            }
        )
        schedule = schedule_initial_week(ctx, get_split_skeleton(SplitId.UPPER_LOWER_FULL_3))
        indexes = sorted(
            ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].index(w.preferred_weekday.value)
            for w in schedule.workouts
        )
        consecutive = sum(1 for a, b in zip(indexes, indexes[1:]) if b - a == 1)
        if 0 in indexes and 6 in indexes:
            consecutive += 1
        self.assertEqual(consecutive, 0)

    def test_sunday_to_monday_counts_as_consecutive(self):
        ctx = _ctx(
            intake={
                "training_days": ["sun", "mon", "wed"],
                "extra": {
                    "days_per_week": "2",
                    "consecutive_days_ok": False,
                },
            }
        )
        schedule = schedule_initial_week(ctx, get_split_skeleton(SplitId.FULL_BODY_AB_2))
        weekdays = {w.preferred_weekday for w in schedule.workouts}
        # Best nonconsecutive pair among sun/mon/wed is mon+wed or sun+wed.
        self.assertNotEqual(weekdays, {WeekdaySlug.SUN, WeekdaySlug.MON})

    def test_unavoidable_consecutive_schedule_creates_review(self):
        ctx = _ctx(
            intake={
                "training_days": ["mon", "tue", "wed"],
                "extra": {
                    "days_per_week": "3",
                    "consecutive_days_ok": False,
                },
            }
        )
        schedule = schedule_initial_week(ctx, get_split_skeleton(SplitId.UPPER_LOWER_FULL_3))
        self.assertTrue(schedule.requires_coach_review)
        self.assertTrue(any("consecutive" in r for r in schedule.review_reasons))

    def test_schedule_is_deterministic(self):
        ctx = _ctx(
            intake={
                "training_days": ["mon", "tue", "wed", "thu", "fri"],
                "extra": {
                    "days_per_week": "3",
                    "consecutive_days_ok": False,
                    "most_reliable_days": ["fri"],
                },
            }
        )
        split = get_split_skeleton(SplitId.UPPER_LOWER_FULL_3)
        a = schedule_initial_week(ctx, split)
        b = schedule_initial_week(ctx, split)
        self.assertEqual(a.model_dump(), b.model_dump())

    def test_required_slots_survive_every_session_length(self):
        """Time pressure never removes required work.

        Every slot in the static skeletons is required, so a short session sees
        the same workout it always did. The cap only trims the optional slots
        appended by the volume-ledger augmentation pass.
        """
        workout = get_split_skeleton(SplitId.FULL_BODY_1).workouts[0]
        for minutes in (15, 45, 60, 75, 120, None):
            eligible = eligible_slots_for_workout(workout, available_minutes=minutes)
            self.assertEqual(len(eligible), len(workout.slots))

    def test_no_required_slots_are_omitted_by_time(self):
        workout = get_split_skeleton(SplitId.FULL_BODY_1).workouts[0]
        for minutes in (15, 45, None):
            omitted = omitted_by_time_slots_for_workout(workout, available_minutes=minutes)
            self.assertEqual(omitted, ())

    def test_max_slots_for_minutes_scales_with_session_length(self):
        self.assertEqual(max_slots_for_minutes(None), 7)
        self.assertEqual(max_slots_for_minutes(30), 5)
        self.assertEqual(max_slots_for_minutes(45), 6)
        self.assertEqual(max_slots_for_minutes(60), 7)
        self.assertEqual(max_slots_for_minutes(80), 8)
        self.assertEqual(max_slots_for_minutes(120), 10)

    def test_optional_slots_are_trimmed_by_short_sessions(self):
        base = get_split_skeleton(SplitId.FULL_BODY_1).workouts[0]
        extra = tuple(
            RoleSlotSpec(
                slot_id=f"extra_{i}",
                order=len(base.slots) + i,
                default_role_id=ProgramRoleId.CALF_ISOLATION,
                allowed_role_ids=(ProgramRoleId.CALF_ISOLATION,),
                required=False,
                min_session_minutes=75 + (i - 1) * 15,
                purpose="Volume floor: calves.",
            )
            for i in (1, 2, 3)
        )
        workout = base.model_copy(update={"slots": (*base.slots, *extra)})
        self.assertEqual(len(workout.slots), 10)

        # Short session keeps all seven required slots, drops all three extras.
        eligible = eligible_slots_for_workout(workout, available_minutes=45)
        omitted = omitted_by_time_slots_for_workout(workout, available_minutes=45)
        self.assertEqual(len(eligible), 7)
        self.assertTrue(all(s.required for s in eligible))
        self.assertEqual([s.slot_id for s in omitted], ["extra_1", "extra_2", "extra_3"])

        # A long session keeps everything.
        self.assertEqual(
            len(eligible_slots_for_workout(workout, available_minutes=120)), 10
        )
        self.assertEqual(
            omitted_by_time_slots_for_workout(workout, available_minutes=120), ()
        )

        # Eligible + omitted always reconstructs the workout exactly.
        for minutes in (15, 45, 60, 80, 120, None):
            self.assertEqual(
                (
                    *eligible_slots_for_workout(workout, available_minutes=minutes),
                    *omitted_by_time_slots_for_workout(
                        workout, available_minutes=minutes
                    ),
                ),
                tuple(workout.slots),
            )

    def test_eligible_slots_75_all_optional(self):
        workout = get_split_skeleton(SplitId.FULL_BODY_1).workouts[0]
        eligible = eligible_slots_for_workout(workout, available_minutes=75)
        optional = [s for s in eligible if not s.required]
        skeleton_optional = [s for s in workout.slots if not s.required]
        self.assertEqual(len(optional), len(skeleton_optional))

    def test_missing_minutes_required_only(self):
        workout = get_split_skeleton(SplitId.FULL_BODY_1).workouts[0]
        eligible = eligible_slots_for_workout(workout, available_minutes=None)
        self.assertTrue(all(s.required for s in eligible))

    def test_partial_missing_session_duration_requires_review(self):
        ctx = _ctx(
            intake={
                "training_days": ["mon", "wed", "fri"],
                "time_per_session": None,
                "extra": {
                    "days_per_week": "3",
                    "day_time_limits": {"wed": 45},
                },
            }
        )
        ctx = ctx.model_copy(
            update={
                "data_quality": ctx.data_quality.model_copy(
                    update={
                        "missing_fields": list(
                            dict.fromkeys(
                                list(ctx.data_quality.missing_fields or [])
                                + ["session_minutes"]
                            )
                        ),
                        "defaulted_fields": [
                            f
                            for f in (ctx.data_quality.defaulted_fields or [])
                            if f not in {"session_minutes", "session_length"}
                        ],
                    }
                )
            }
        )
        schedule = schedule_initial_week(
            ctx, get_split_skeleton(SplitId.UPPER_LOWER_FULL_3)
        )
        by_day = {w.preferred_weekday: w.available_minutes for w in schedule.workouts}
        self.assertEqual(by_day[WeekdaySlug.WED], 45)
        self.assertIsNone(by_day[WeekdaySlug.MON])
        self.assertIsNone(by_day[WeekdaySlug.FRI])
        self.assertTrue(schedule.requires_coach_review)
        self.assertIn("missing: session_minutes", schedule.review_reasons)

    def test_available_minutes_rejects_invalid_values(self):
        from pydantic import ValidationError
        from app.services.program_agent_v2_schedule import ScheduledWorkout

        base = dict(
            workout_id="full_body",
            day_index=1,
            preferred_weekday=WeekdaySlug.WED,
            scheduling_reason="Assigned.",
        )
        for bad in (True, False, 0, 151, "60", 60.5):
            with self.subTest(bad=bad):
                with self.assertRaises(ValidationError):
                    ScheduledWorkout(**base, available_minutes=bad)

    def test_deduplicates_available_weekdays(self):
        ctx = _ctx(
            intake={
                "training_days": ["mon", "wed", "fri"],
                "extra": {"days_per_week": "3"},
            }
        )
        # Inject duplicate day indices.
        schedule_ctx = ctx.client.schedule.model_copy(
            update={"available_day_indices": [0, 0, 2, 2, 4]}
        )
        ctx = ctx.model_copy(
            update={"client": ctx.client.model_copy(update={"schedule": schedule_ctx})}
        )
        schedule = schedule_initial_week(
            ctx, get_split_skeleton(SplitId.UPPER_LOWER_FULL_3)
        )
        weekdays = [w.preferred_weekday for w in schedule.workouts]
        self.assertEqual(len(weekdays), len(set(weekdays)))
        self.assertEqual(len(weekdays), 3)


if __name__ == "__main__":
    unittest.main()
