# apps/api/tests/test_coaching_spec_program.py
"""Acceptance criteria for the spec-driven slot programming engine.

The engine must follow the FitFo programming spec exactly: split from the
Splits sheet, days from Day Slots, exercises from the slot's allowed families,
weekly checks from the Validation sheet — never freestyled.
"""
from __future__ import annotations

import unittest

from app.services import client_training_profile as ctp
from app.services import coaching_spec_program as eng

_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6]


def _snapshot(days=4, goal="build_muscle", experience="one_to_three_years",
              equipment=None, extra=None, **intake_over):
    e = {"days_per_week": str(days), "session_length": "sixty_to_75"}
    if extra:
        e.update(extra)
    intake = {
        "primary_goal": goal,
        "experience_level": experience,
        "equipment": equipment if equipment is not None else ["full_commercial_gym"],
        "training_days": _WEEKDAYS[:days],
        "sessions_per_week": days,
        "extra": e,
    }
    intake.update(intake_over)
    return {"intake": intake, "profile": {"username": "testclient"}, "client_constraints": {}}


def _week1_workouts(payload):
    return payload["weeks"][0]["workouts"]


def _week_exercises(payload, week_index=0):
    return [
        ex
        for wo in (payload["weeks"][week_index].get("workouts") or [])
        for ex in wo["exercises"]
    ]


def _profile(**over):
    base = dict(
        goal="build_muscle", experience_level="one_to_three_years",
        days_per_week=4, session_length="sixty_to_75",
        equipment=("full_commercial_gym",),
    )
    base.update(over)
    return ctp.ClientTrainingProfile(**base)


class SplitSelectionTests(unittest.TestCase):
    def test_split_by_days_per_week(self):
        expected = {2: "2_FBFB", 3: "3_ULFB", 4: "4_ULUL", 5: "5_PPLUL", 6: "6_PPLPPL"}
        for days, split in expected.items():
            code, _ = eng.select_split(_profile(days_per_week=days))
            self.assertEqual(code, split, f"{days} days")

    def test_aesthetic_preference_five_and_six_days(self):
        aesthetic = _profile(days_per_week=5, current_split="bro_split")
        self.assertEqual(eng.select_split(aesthetic)[0], "5_CBSLUL")
        aesthetic6 = _profile(days_per_week=6, goal="weak_point", weak_points=("arms", "shoulders"))
        self.assertEqual(eng.select_split(aesthetic6)[0], "6_CBSLCBSL")

    def test_keep_current_split_honored(self):
        keep_ppl = _profile(days_per_week=6, current_split="ppl", keep_current_split=True)
        self.assertEqual(eng.select_split(keep_ppl)[0], "6_PPLPPL")
        keep_ul = _profile(days_per_week=4, current_split="upper_lower", keep_current_split=True)
        self.assertEqual(eng.select_split(keep_ul)[0], "4_ULUL")

    def test_split_rotation_alternates_arnold_and_upper_lower(self):
        profile = _profile(
            days_per_week=6,
            current_splits=("arnold_split", "upper_lower"),
            keep_current_split=True,
        )
        rotation = eng.select_split_rotation(profile)
        self.assertEqual(len(rotation), 2)
        self.assertEqual(rotation[0][0], "6_PPLCBSL")
        self.assertEqual(rotation[1][0], "6_PPLPPL")

        payload, info = eng.build_spec_program(
            _snapshot(
                days=6,
                extra={
                    "current_splits": ["arnold_split", "upper_lower"],
                    "keep_current_split": "yes",
                },
            ),
            through_week=2,
        )
        self.assertEqual(len(payload["weeks"]), eng.PLANNED_WEEKS)
        week1_days = len(payload["weeks"][0]["workouts"])
        week2_days = len(payload["weeks"][1]["workouts"])
        self.assertEqual(week1_days, 6)
        self.assertEqual(week2_days, 6)
        self.assertIn("Alternating", info["split_reason"])


class WeekStructureTests(unittest.TestCase):
    def test_day_count_and_types_follow_split(self):
        payload, info = eng.build_spec_program(_snapshot(days=4))
        self.assertEqual(info["selected_split"], "4_ULUL")
        workouts = _week1_workouts(payload)
        self.assertEqual(len(workouts), 4)
        self.assertEqual(
            [w["name"] for w in workouts],
            ["Upper A", "Lower A", "Upper B", "Lower B"],
        )

    def test_required_slots_always_survive(self):
        # Even at the tightest budget, every Required slot for the day remains.
        payload, _ = eng.build_spec_program(
            _snapshot(days=4, experience="zero_to_three_months",
                      extra={"session_length": "under_45"})
        )
        slots = eng._slots_by_split()["4_ULUL"]
        required_day1 = [s["slot_id"] for s in slots if s["day_number"] == 1 and s["priority"] == "Required"]
        day1_slot_ids = [ex["slot_id"] for ex in _week1_workouts(payload)[0]["exercises"]]
        for slot_id in required_day1:
            self.assertIn(slot_id, day1_slot_ids)

    def test_session_budget_beginner(self):
        payload, _ = eng.build_spec_program(
            _snapshot(days=4, experience="zero_to_three_months",
                      extra={"session_length": "under_45"})
        )
        for wo in _week1_workouts(payload):
            # Long-day under_45 base is 6; beginner never exceeds 6.
            # A forced ab finisher (rule 6) may push its day to cap+1 (7).
            has_abs_finisher = any(
                str(ex.get("slot_id") or "").startswith("ABS_FINISHER")
                for ex in wo["exercises"]
            )
            self.assertLessEqual(len(wo["exercises"]), 7 if has_abs_finisher else 6)

    def test_rolling_generates_week1_and_locks_rest(self):
        payload, _ = eng.build_spec_program(_snapshot())
        self.assertEqual(len(payload["weeks"]), eng.PLANNED_WEEKS)
        self.assertEqual(payload["weeks"][0]["status"], "generated")
        for week in payload["weeks"][1:]:
            self.assertEqual(week["status"], "locked")
            self.assertEqual(week["workouts"], [])

    def test_through_week_unlocks_more_weeks(self):
        payload, _ = eng.build_spec_program(_snapshot(), through_week=3)
        statuses = [w["status"] for w in payload["weeks"]]
        self.assertEqual(statuses[:3], ["generated"] * 3)
        self.assertEqual(statuses[3], "locked")

    def test_payload_contract(self):
        payload, info = eng.build_spec_program(_snapshot())
        for key in ("name", "description", "weeks", "scheduled_workouts",
                    "sessions_per_week", "time_per_session", "metadata"):
            self.assertIn(key, payload)
        row = _week_exercises(payload)[0]
        for key in ("name", "exercise_id", "sets", "reps", "rest_sec", "notes",
                    "substitution_group", "role", "slot_id"):
            self.assertIn(key, row)
        for key in (
            "canonical_exercise_id", "progression_group_id", "exercise_role",
            "progression_anchor", "rep_range_min", "rep_range_max", "rir_target",
            "tempo", "execution_cues", "replacement_reason", "source_workout_days",
            "previous_performance", "progression_target",
        ):
            self.assertIn(key, row)
        self.assertIsInstance(row["sets"], str)
        self.assertEqual(
            payload["metadata"]["program_metadata"]["generation_mode"],
            eng.GENERATION_MODE,
        )
        self.assertEqual(info["generation_mode"], eng.GENERATION_MODE)


class DayBudgetTests(unittest.TestCase):
    def test_short_days_cap_at_six(self):
        payload, info = eng.build_spec_program(_snapshot(days=6))
        self.assertEqual(info["selected_split"], "6_PPLPPL")
        for wo in _week1_workouts(payload):
            has_abs = any(
                str(ex.get("slot_id") or "").startswith("ABS_FINISHER")
                for ex in wo["exercises"]
            )
            self.assertLessEqual(len(wo["exercises"]), 7 if has_abs else 6, wo["name"])
            self.assertGreaterEqual(len(wo["exercises"]), 5, wo["name"])

    def test_long_days_land_at_seven_or_eight(self):
        payload, _ = eng.build_spec_program(_snapshot(days=4))
        for wo in _week1_workouts(payload):
            has_abs = any(
                str(ex.get("slot_id") or "").startswith("ABS_FINISHER")
                for ex in wo["exercises"]
            )
            self.assertLessEqual(len(wo["exercises"]), 8 if has_abs else 7, wo["name"])
            self.assertGreaterEqual(len(wo["exercises"]), 6, wo["name"])

    def test_under_45_subtracts_one_on_short_days(self):
        payload, info = eng.build_spec_program(
            _snapshot(days=6, extra={"session_length": "under_45"})
        )
        self.assertEqual(info["selected_split"], "6_PPLPPL")
        for wo in _week1_workouts(payload):
            has_abs = any(
                str(ex.get("slot_id") or "").startswith("ABS_FINISHER")
                for ex in wo["exercises"]
            )
            self.assertLessEqual(len(wo["exercises"]), 6 if has_abs else 5, wo["name"])

    def test_day_budget_base_markers(self):
        self.assertEqual(eng._day_budget_base("Push A"), 6)
        self.assertEqual(eng._day_budget_base("Pull B"), 6)
        self.assertEqual(eng._day_budget_base("Legs A"), 6)
        self.assertEqual(eng._day_budget_base("Chest/Back A"), 6)
        self.assertEqual(eng._day_budget_base("Shoulders+Arms B"), 6)
        self.assertEqual(eng._day_budget_base("Upper A"), 7)
        self.assertEqual(eng._day_budget_base("Lower B"), 7)
        self.assertEqual(eng._day_budget_base("Full Body A"), 7)
        self.assertEqual(eng._day_budget_base("Mystery Day"), 7)


class ExercisePickingTests(unittest.TestCase):
    def test_exercises_come_from_allowed_families(self):
        payload, _ = eng.build_spec_program(_snapshot(days=4))
        slots_by_id = {s["slot_id"]: s for s in eng._slots_by_split()["4_ULUL"]}
        by_family = eng._exercises_by_family()
        for ex in _week_exercises(payload):
            slot = slots_by_id[ex["slot_id"]]
            family = ex["substitution_group"].upper()
            self.assertIn(family, slot["allowed_families"], ex["name"])
            self.assertTrue(
                any(e["exercise_id"] == ex["spec_exercise_id"] for e in by_family[family]),
                f"{ex['name']} ({ex['spec_exercise_id']}) not in spec family {family}",
            )

    def test_repeated_exercises_are_intentional_and_never_repeat_within_a_day(self):
        payload, _ = eng.build_spec_program(_snapshot(days=6))
        repeated = []
        for workout in _week1_workouts(payload):
            canonical_ids = [ex["canonical_exercise_id"] for ex in workout["exercises"]]
            self.assertEqual(len(canonical_ids), len(set(canonical_ids)), workout["name"])
            repeated.extend(workout["exercises"])
        by_canonical = {}
        for exercise in repeated:
            by_canonical.setdefault(exercise["canonical_exercise_id"], []).append(exercise)
        repeated_groups = [rows for rows in by_canonical.values() if len(rows) > 1]
        self.assertTrue(repeated_groups)
        for rows in repeated_groups:
            self.assertEqual(len({row["progression_group_id"] for row in rows}), 1)

    def test_bodyweight_only_client_gets_executable_week(self):
        payload, _ = eng.build_spec_program(
            _snapshot(days=3, equipment=["bodyweight_only", "pullup_bar", "bands"])
        )
        blocked_words = ("barbell", "machine", "cable", "smith", "leg press", "dumbbell")
        for ex in _week_exercises(payload):
            name = ex["name"].lower()
            for word in blocked_words:
                self.assertNotIn(word, name, f"{ex['name']} needs unavailable equipment")

    def test_avoid_list_blocks_and_substitutes_same_pattern(self):
        payload, _ = eng.build_spec_program(
            _snapshot(days=4, extra={"avoid_exercises": ["barbell_squat", "dips"]})
        )
        for ex in _week_exercises(payload):
            name = ex["name"].lower()
            self.assertNotIn("dip", name)
            if ex["substitution_group"] == "squat":
                self.assertNotIn("barbell", name.replace("smith", "barbell-ish"))
        # The quad-compound slot still gets filled (substitute, not dropped).
        day2 = _week1_workouts(payload)[1]
        self.assertTrue(any(ex["slot_id"].endswith("LOWER_A_S1") for ex in day2["exercises"]))

    def test_severe_lower_back_blocks_heavy_hinges(self):
        payload, _ = eng.build_spec_program(
            _snapshot(days=4, extra={
                "pain_flags": ["lower_back"],
                "pain_severity": {"lower_back": "severe"},
            })
        )
        heavy_hinges = {"barbell romanian deadlift", "conventional deadlift", "sumo deadlift",
                        "stiff-leg deadlift", "trap bar deadlift", "barbell row", "pendlay row",
                        "good morning"}
        for ex in _week_exercises(payload):
            self.assertNotIn(ex["name"].lower(), heavy_hinges)

    def test_never_programs_decline_press(self):
        for days in (2, 3, 4, 5, 6):
            payload, _ = eng.build_spec_program(_snapshot(days=days), through_week=2)
            for ex in _week_exercises(payload, 0) + _week_exercises(payload, 1):
                name = ex["name"].lower()
                if "decline" in name and "press" in name:
                    self.fail(f"decline press programmed on {days}-day plan: {ex['name']}")
        self.assertTrue(eng._is_decline_press({
            "exercise_name": "Decline DB Press", "equipment": "Dumbbells + decline bench",
        }))
        self.assertFalse(eng._is_decline_press({
            "exercise_name": "Chest Dip", "equipment": "Dip station",
        }))
        self.assertFalse(eng._is_decline_press({
            "exercise_name": "Decline Sit-Up", "equipment": "Decline bench",
        }))

    def test_all_exercises_hold_across_the_training_block(self):
        snap = _snapshot(days=4)
        p1, _ = eng.build_spec_program(snap, through_week=1)
        p2, _ = eng.build_spec_program(snap, through_week=2)
        # Compare by spec exercise id — display titles can collapse two
        # variants of the same lift onto one clean name.
        week1 = {ex["slot_id"]: ex["spec_exercise_id"] for ex in _week_exercises(p2, 0)}
        week2 = {ex["slot_id"]: ex["spec_exercise_id"] for ex in _week_exercises(p2, 1)}
        # Every programmed movement stays stable absent an explicit replacement.
        self.assertEqual(week1, week2)
        # And week 1 is identical no matter how far we generate (determinism).
        self.assertEqual(
            {ex["slot_id"]: ex["spec_exercise_id"] for ex in _week_exercises(p1, 0)}, week1
        )

    def test_deterministic_output(self):
        snap = _snapshot(days=5)
        a, _ = eng.build_spec_program(snap)
        b, _ = eng.build_spec_program(snap)
        self.assertEqual(a, b)

    def test_main_slots_lead_with_loadable_implements_in_a_gym(self):
        # A full-gym client's main (slot_order 1) lifts must never headline
        # with bodyweight/band work — those lead only when nothing else exists.
        for days in (2, 3, 4, 5, 6):
            payload, info = eng.build_spec_program(_snapshot(days=days))
            slots_by_id = {
                s["slot_id"]: s for s in eng._slots_by_split()[info["selected_split"]]
            }
            for wo in _week1_workouts(payload):
                for ex in wo["exercises"]:
                    slot_id = ex["slot_id"]
                    # Synthetic ab finishers (rule 6) aren't split slots and are
                    # never a main lift.
                    if slot_id.startswith("ABS_FINISHER"):
                        continue
                    if slots_by_id[slot_id]["slot_order"] != 1:
                        continue
                    name = ex["name"].lower()
                    for marker in ("push-up", "bodyweight", "band", "ring"):
                        self.assertNotIn(marker, name, f"{days}d main: {ex['name']}")


class IntakeSelectionTests(unittest.TestCase):
    """Exercise suitability is scored from attributes + intake, not fixed tiers."""

    def _byname(self, name):
        for lst in eng._exercises_by_family().values():
            for e in lst:
                if e["exercise_name"] == name:
                    return e
        raise AssertionError(f"{name} not in spec")

    def test_difficulty_score_orders_by_the_seven_factors(self):
        # Guided/machine < supported free weight < heavy free-weight compound.
        score = lambda n: eng._difficulty_score(self._byname(n))
        self.assertLess(score("Machine Chest Press"), score("Flat DB Press"))
        self.assertLess(score("Flat DB Press"), score("Barbell Bench Press"))
        self.assertLess(score("45-Degree Leg Press"), score("High-Bar Back Squat"))
        self.assertLess(score("High-Bar Back Squat"), score("Front Squat"))
        # Niche movements are penalised on commonality.
        self.assertGreater(score("Sissy Squat"), score("Hack Squat"))

    def test_ceiling_rises_with_experience(self):
        levels = ["zero_to_three_months", "three_to_twelve_months",
                  "one_to_three_years", "three_plus_years"]
        ceilings = [eng._difficulty_ceiling(_profile(experience_level=lv)) for lv in levels]
        self.assertEqual(ceilings, sorted(ceilings))
        self.assertGreater(ceilings[-1], ceilings[0])

    def _quad_pool_names(self, **over):
        slot = {"slot_id": "X", "slot_order": 1,
                "allowed_families": ["SQUAT", "LEG_PRESS_HACK"]}
        pool = eng._slot_pool(slot, _profile(**over), None, low_fatigue=False)
        return {e["exercise_name"] for e in pool}

    def test_beginner_excludes_demanding_lifts_advanced_keeps_them(self):
        beginner = self._quad_pool_names(experience_level="zero_to_three_months")
        advanced = self._quad_pool_names(experience_level="three_plus_years")
        # Machine/guided staples are available to everyone.
        self.assertIn("45-Degree Leg Press", beginner)
        # A heavy barbell squat and a mobility-heavy front squat are gated off
        # for a brand-new lifter but allowed for the advanced one.
        self.assertNotIn("High-Bar Back Squat", beginner)
        self.assertNotIn("Front Squat", beginner)
        self.assertIn("High-Bar Back Squat", advanced)
        self.assertIn("Front Squat", advanced)
        self.assertTrue(beginner.issubset(advanced))

    def test_intermediate_reaches_basic_barbell_but_not_specialized(self):
        inter = self._quad_pool_names(experience_level="one_to_three_years")
        self.assertIn("High-Bar Back Squat", inter)  # standard gym barbell work
        self.assertNotIn("Front Squat", inter)       # specialized: advanced only

    def test_low_failure_confidence_pulls_the_ceiling_down(self):
        cautious = eng._difficulty_ceiling(
            _profile(experience_level="one_to_three_years",
                     intensity_comfort="does_not_know_failure"))
        confident = eng._difficulty_ceiling(
            _profile(experience_level="one_to_three_years",
                     intensity_comfort="trains_one_to_two_rir"))
        self.assertLess(cautious, confident)

    def test_filter_never_empties_a_pool(self):
        pool = list(eng._exercises_by_family()["SQUAT"])
        kept = eng._filter_by_intake(pool, _profile(experience_level="zero_to_three_months"))
        self.assertTrue(kept)


class OutputRulesTests(unittest.TestCase):
    """FitFo output rules: clean titles, 2 sets, tiered reps, short failure notes."""

    def test_titles_are_clean_of_variation_details(self):
        self.assertEqual(eng.display_title("Low-Incline DB Press"), "DB Press")
        self.assertEqual(eng.display_title("Seated Cable Row Elbow Tucked"), "Seated Cable Row")
        self.assertEqual(eng.display_title("Lean-Away Lateral Raise"), "Lateral Raise")
        self.assertEqual(eng.display_title("Wide-Grip Lat Pulldown"), "Lat Pulldown")
        self.assertEqual(eng.display_title("Cross-Body Hammer Curl"), "Hammer Curl")
        self.assertEqual(eng.display_title("Incline DB Fly"), "DB Fly")
        # Named movements and equipment words stay — they ARE the identity.
        self.assertEqual(eng.display_title("Arnold Press"), "Arnold Press")
        self.assertEqual(eng.display_title("Barbell Romanian Deadlift"), "Barbell Romanian Deadlift")
        self.assertEqual(eng.display_title("Reverse Pec Deck"), "Reverse Pec Deck")

    def test_low_incline_db_press_maps_to_catalog_name(self):
        entry = eng._resolve_catalog_entry("Low-Incline DB Press")
        self.assertIsNotNone(entry)
        self.assertEqual(entry.id, "incline_db_press")
        self.assertEqual(entry.name, "Incline Dumbbell Press")

    def test_generated_incline_press_uses_catalog_label(self):
        payload, _ = eng.build_spec_program(_snapshot(days=4))
        incline_rows = [
            ex for ex in _week_exercises(payload)
            if "incline" in (ex.get("name") or "").lower() and "press" in (ex.get("name") or "").lower()
        ]
        # When the catalog resolves, prefer the shared app label over "DB Press".
        for ex in incline_rows:
            if ex.get("exercise_id") == "incline_db_press":
                self.assertEqual(ex["name"], "Incline Dumbbell Press")
                return
        # Not every seed hits incline_db_press; resolving the raw title is enough.
        self.assertEqual(
            eng._resolve_catalog_entry("Incline DB Press").name,
            "Incline Dumbbell Press",
        )

    def test_generated_names_carry_no_modifier_tokens(self):
        for days in (3, 4, 6):
            payload, _ = eng.build_spec_program(_snapshot(days=days))
            for ex in _week_exercises(payload):
                # Catalog-linked rows use the shared DB label (may include
                # "Incline" / "Single-Arm"). Unresolved free-text rows stay stripped.
                if ex.get("exercise_id"):
                    continue
                name = ex["name"].lower()
                for token in ("wide-grip", "close-grip", "low-incline", "lean-away",
                              "single-arm", "cross-body", "elbow tucked", "behind-the-back"):
                    self.assertNotIn(token, name, f"{days}d: {ex['name']}")

    def test_every_exercise_is_two_working_sets(self):
        for days in (2, 4, 6):
            payload, _ = eng.build_spec_program(_snapshot(days=days))
            for ex in _week_exercises(payload):
                self.assertEqual(ex["sets"], "2", ex["name"])

    def test_rep_ranges_follow_movement_tiers(self):
        payload, _ = eng.build_spec_program(_snapshot(days=4))
        for ex in _week_exercises(payload):
            self.assertIn(ex["reps"], ("6-10", "8-12", "10-15"), ex["name"])
            family = ex["substitution_group"].upper()
            if family in ("LATERAL_RAISE", "REAR_DELT_FACEPULL", "CHEST_FLY", "CALF"):
                self.assertEqual(ex["reps"], "10-15", ex["name"])
            if family in ("BICEP_CURL", "PREACHER_CURL", "HAMMER_REVERSE_CURL",
                          "TRICEP_PRESSDOWN", "TRICEP_OVERHEAD", "QUAD_ISO", "HAM_CURL"):
                self.assertEqual(ex["reps"], "8-12", ex["name"])
            if ex["role"] == "main":
                self.assertEqual(ex["reps"], "6-10", ex["name"])

    def test_notes_follow_variation_target_cue_failure_format(self):
        payload, _ = eng.build_spec_program(_snapshot(days=4))
        verbs = ("Press", "Pull", "Raise", "Curl", "Push", "Extend", "Squat", "Drive", "Go")
        seen_verbs = set()
        for wo in _week1_workouts(payload):
            for j, ex in enumerate(wo["exercises"]):
                note = ex["notes"]
                self.assertIn("to failure.", note)
                self.assertIn("Target:", note, note)
                before_failure = note.split(" to failure.", 1)[0]
                verb = before_failure.rsplit(". ", 1)[-1].split()[-1]
                self.assertIn(verb, verbs, note)
                seen_verbs.add(verb)
                if j > 0:  # first row may carry the week banner
                    # Bodyweight rows append a short load-progression cue.
                    limit = 220 if "Do weighted if too easy" in note else 140
                    self.assertLess(len(note), limit, note)
        # "Change it up": the week uses several distinct failure verbs.
        self.assertGreaterEqual(len(seen_verbs), 4, seen_verbs)

    def test_bodyweight_notes_include_weighted_progression(self):
        note = eng._note_for(
            {
                "exercise_name": "Push-Up",
                "equipment": "Bodyweight",
                "loading_type": "bodyweight",
                "exercise_family": "CHEST_PRESS_FLAT",
                "primary_target": "chest",
            },
            "Push-Up",
        )
        self.assertIn("to failure.", note)
        self.assertIn("Do weighted if too easy", note)
        self.assertIn("Increase weight at end of the rep range", note)

        loaded = eng._note_for(
            {
                "exercise_name": "Barbell Bench Press",
                "equipment": "Barbell + flat bench",
                "loading_type": "barbell",
                "exercise_family": "CHEST_PRESS_FLAT",
                "primary_target": "chest",
            },
            "Barbell Bench Press",
        )
        self.assertNotIn("Do weighted if too easy", loaded)


class ValidationTests(unittest.TestCase):
    def test_full_gym_four_day_week_passes_all_checks(self):
        payload, info = eng.build_spec_program(_snapshot(days=4))
        v = info["validation"]
        for muscle in ("chest", "back", "quads", "hamstrings", "delts", "biceps", "triceps"):
            self.assertTrue(v[f"{muscle}_2x"], f"{muscle} not hit 2x")
        self.assertTrue(v["push_pull_balance"])
        self.assertTrue(v["quad_ham_balance"])
        self.assertEqual(v["duplicates"], [])

    def test_aesthetic_split_meets_bodybuilding_bias(self):
        payload, info = eng.build_spec_program(
            _snapshot(days=6, extra={"current_split": "bro_split"})
        )
        self.assertEqual(info["selected_split"], "6_CBSLCBSL")
        bias_warnings = [w for w in info["warnings"] if "direct" in w]
        self.assertEqual(bias_warnings, [])

    def test_validate_weeks_lite_flags_press_only_week(self):
        weeks = [{
            "week": 1,
            "workouts": [{
                "day": 1, "name": "Push only",
                "exercises": [
                    {"name": "Barbell Bench Press", "sets": "4", "reps": "6-10"},
                    {"name": "Seated DB Shoulder Press", "sets": "4", "reps": "8-12"},
                    {"name": "Incline DB Press", "sets": "3", "reps": "8-12"},
                ],
            }],
        }]
        warnings = eng.validate_weeks_lite(weeks)
        self.assertTrue(any("pulling volume" in w.lower() for w in warnings))


class RegenerateVariantTests(unittest.TestCase):
    """The Regenerate button: a bumped generation_variant must produce a
    DIFFERENT (still deterministic, still valid) program for the same client."""

    def test_variant_changes_selection_deterministically(self):
        base = _snapshot(days=4)
        v1 = {**base, "generation_variant": 1}
        v2 = {**base, "generation_variant": 2}

        p0, _ = eng.build_spec_program(base)
        p1a, _ = eng.build_spec_program(v1)
        p1b, _ = eng.build_spec_program(v1)
        p2, info2 = eng.build_spec_program(v2)

        self.assertEqual(p1a, p1b)  # same variant → identical (deterministic)

        def picks(payload):
            return {ex["slot_id"]: ex["spec_exercise_id"] for ex in _week_exercises(payload)}

        self.assertNotEqual(picks(p0), picks(p1a), "variant 1 did not change the selection")
        self.assertNotEqual(picks(p1a), picks(p2), "variant 2 did not change the selection")
        # Regenerated drafts still pass the structural checks.
        self.assertEqual(info2["selected_split"], "4_ULUL")
        v = info2["validation"]
        self.assertTrue(v["push_pull_balance"])
        self.assertTrue(v["quad_ham_balance"])
        self.assertEqual(v["duplicates"], [])

    def test_regenerate_plan_draft_bumps_variant_and_changes_program(self):
        from unittest.mock import patch
        from app.services import coaching_plan_delivery as cpd

        job = {
            "id": "job-1",
            "status": "pending_review",
            "program_id": None,
            "client_id": "c1",
            "coach_id": "coach-1",
            "input_snapshot": _snapshot(days=4),
        }

        class _Query:
            def __init__(self, rows):
                self._rows = rows

            def select(self, *_a, **_k):
                return self

            def update(self, *_a, **_k):
                return self

            def eq(self, *_a, **_k):
                return self

            def limit(self, *_a, **_k):
                return self

            def execute(self):
                return type("R", (), {"data": self._rows})()

        class _Supa:
            def table(self, name):
                return _Query([job] if name == "coaching_plan_jobs" else [])

        captured = {}

        def _fake_generate(job_arg, *, now):
            captured["snapshot"] = job_arg["input_snapshot"]
            return {"status": "pending_review"}

        with patch.object(cpd, "get_coaching_supabase", return_value=_Supa()), \
             patch.object(cpd, "generate_plan_draft", side_effect=_fake_generate):
            cpd.regenerate_plan_draft("job-1")
        self.assertEqual(captured["snapshot"]["generation_variant"], 1)

        # Second regenerate keeps counting up.
        job["input_snapshot"] = dict(captured["snapshot"])
        with patch.object(cpd, "get_coaching_supabase", return_value=_Supa()), \
             patch.object(cpd, "generate_plan_draft", side_effect=_fake_generate):
            cpd.regenerate_plan_draft("job-1")
        self.assertEqual(captured["snapshot"]["generation_variant"], 2)


class WeekVarietyTests(unittest.TestCase):
    def test_week_variation_key_groups_similar_patterns(self):
        self.assertEqual(
            eng._week_variation_key({
                "exercise_family": "CHEST_PRESS_INCLINE",
                "exercise_name": "Smith Machine Incline Press",
            }),
            "chest_incline_press",
        )
        self.assertEqual(
            eng._week_variation_key({
                "exercise_family": "HIP_THRUST_GLUTE",
                "exercise_name": "Machine Hip Thrust",
            }),
            "hip_thrust",
        )
        self.assertEqual(
            eng._week_variation_key({
                "exercise_family": "HIP_ABDUCTION_ADDUCTION",
                "exercise_name": "Seated Hip Abduction",
            }),
            "hip_abduction",
        )
        self.assertEqual(
            eng._week_variation_key({
                "exercise_family": "TRICEP_OVERHEAD",
                "exercise_name": "DB Overhead Tricep Extension",
            }),
            "tricep_overhead",
        )

    def test_allows_the_same_anchor_again_on_another_day(self):
        incline = {
            "exercise_id": "1",
            "exercise_name": "Smith Machine Incline Press",
            "exercise_family": "CHEST_PRESS_INCLINE",
            "equipment": "Smith machine",
        }
        incline_db = {
            "exercise_id": "2",
            "exercise_name": "Incline DB Press",
            "exercise_family": "CHEST_PRESS_INCLINE",
            "equipment": "Dumbbells",
        }
        flat = {
            "exercise_id": "3",
            "exercise_name": "Flat DB Press",
            "exercise_family": "CHEST_PRESS_FLAT",
            "equipment": "Dumbbells",
        }
        slot = {"slot_id": "TEST_WEEK_VAR", "slot_order": 1}
        picked = eng._pick_exercise(
            slot,
            [incline_db, flat],
            seed="seed",
            week=1,
            used_names=set(),
            week_exercises=[incline],
        )
        self.assertEqual(picked["exercise_id"], "2")

    def test_prefers_hip_abduction_after_hip_thrust(self):
        thrust = {
            "exercise_id": "1",
            "exercise_name": "Machine Hip Thrust",
            "exercise_family": "HIP_THRUST_GLUTE",
            "equipment": "Machine",
        }
        thrust2 = {
            "exercise_id": "2",
            "exercise_name": "DB Hip Thrust",
            "exercise_family": "HIP_THRUST_GLUTE",
            "equipment": "Dumbbells",
        }
        abduct = {
            "exercise_id": "3",
            "exercise_name": "Hip Abduction Machine",
            "exercise_family": "HIP_ABDUCTION_ADDUCTION",
            "equipment": "Machine",
        }
        slot = {"slot_id": "TEST_GLUTE", "slot_order": 4}
        picked = eng._pick_exercise(
            slot,
            [thrust2, abduct],
            seed="seed",
            week=1,
            used_names=set(),
            week_exercises=[thrust],
        )
        self.assertEqual(picked["exercise_id"], "3")

    def test_generated_week_repeats_anchors_with_shared_groups(self):
        for days in (4, 5, 6):
            payload, _ = eng.build_spec_program(_snapshot(days=days))
            by_canonical = {}
            for exercise in _week_exercises(payload):
                by_canonical.setdefault(exercise["canonical_exercise_id"], []).append(exercise)
            repeated = [rows for rows in by_canonical.values() if len(rows) > 1]
            self.assertTrue(repeated, f"{days}-day week should repeat useful anchors")
            for rows in repeated:
                self.assertEqual(len({row["progression_group_id"] for row in rows}), 1)


class ImplementDiversityTests(unittest.TestCase):
    def test_prefers_different_equipment_class_for_same_pattern(self):
        smith = {
            "exercise_id": "a",
            "exercise_name": "Smith Machine Incline Press",
            "exercise_family": "CHEST_PRESS_INCLINE",
            "equipment": "Smith machine",
        }
        db = {
            "exercise_id": "b",
            "exercise_name": "Dumbbell Flat Bench Press",
            "exercise_family": "CHEST_PRESS_FLAT",
            "equipment": "Dumbbells",
        }
        smith_flat = {
            "exercise_id": "c",
            "exercise_name": "Smith Machine Flat Press",
            "exercise_family": "CHEST_PRESS_FLAT",
            "equipment": "Smith machine",
        }
        slot = {"slot_id": "TEST_S2", "slot_order": 2}
        # Seeded walk hits smith_flat first; soft prefer should skip to db.
        picked = eng._pick_exercise(
            slot,
            [smith_flat, db],
            seed="seed",
            week=1,
            used_names=set(),
            day_exercises=[smith],
        )
        self.assertEqual(picked["exercise_id"], "b")

    def test_falls_back_when_no_alternate_class(self):
        smith = {
            "exercise_id": "a",
            "exercise_name": "Smith Machine Incline Press",
            "exercise_family": "CHEST_PRESS_INCLINE",
            "equipment": "Smith machine",
        }
        smith_flat = {
            "exercise_id": "c",
            "exercise_name": "Smith Machine Flat Press",
            "exercise_family": "CHEST_PRESS_FLAT",
            "equipment": "Smith machine",
        }
        slot = {"slot_id": "TEST_S2", "slot_order": 2}
        picked = eng._pick_exercise(
            slot,
            [smith_flat],
            seed="seed",
            week=1,
            used_names=set(),
            day_exercises=[smith],
        )
        self.assertEqual(picked["exercise_id"], "c")

    def test_equipment_class_markers(self):
        self.assertEqual(
            eng._equipment_class({"equipment": "Smith machine", "exercise_name": "x"}),
            "smith",
        )
        self.assertEqual(
            eng._equipment_class({"equipment": "Dumbbells", "exercise_name": "x"}),
            "dumbbell",
        )
        self.assertEqual(
            eng._equipment_class({"equipment": "Cable", "exercise_name": "x"}),
            "cable",
        )


class ConsistencyFirstAcceptanceTests(unittest.TestCase):
    def _find(self, payload, *, workout_name, canonical_id):
        workout = next(w for w in _week1_workouts(payload) if w["name"] == workout_name)
        return next(ex for ex in workout["exercises"] if ex["canonical_exercise_id"] == canonical_id)

    def test_repeated_chest_anchor_is_canonical_and_shared(self):
        payload, _ = eng.build_spec_program(
            _snapshot(days=5, equipment=["dumbbells", "machines"])
        )
        push = self._find(payload, workout_name="Push A", canonical_id="incline_db_press")
        upper = self._find(payload, workout_name="Upper B", canonical_id="incline_db_press")
        self.assertEqual(push["name"], "Incline Dumbbell Press")
        self.assertEqual(push["canonical_exercise_id"], upper["canonical_exercise_id"])
        self.assertEqual(push["progression_group_id"], upper["progression_group_id"])
        self.assertEqual(push["source_workout_days"], [1, 4])
        self.assertEqual(upper["source_workout_days"], [1, 4])
        self.assertEqual(payload["metadata"]["program_metadata"]["validation"]["duplicates"], [])

    def test_progressing_exercise_is_preserved_and_gets_next_target(self):
        initial, _ = eng.build_spec_program(_snapshot(days=5, equipment=["dumbbells", "machines"]))
        updated_snapshot = _snapshot(days=5, equipment=["dumbbells", "machines"])
        updated_snapshot["current_program"] = initial
        updated_snapshot["lifts"] = [
            {"exercise_name": "DB Incline Press", "weight_lbs": 70, "reps": 10, "set_position": 1, "performed_at": "2026-07-27T12:00:00Z"},
            {"exercise_name": "Incline Dumbbell Bench Press", "weight_lbs": 70, "reps": 9, "set_position": 2, "performed_at": "2026-07-27T12:00:00Z"},
            {"exercise_name": "Dumbbell Incline Bench", "weight_lbs": 70, "reps": 8, "set_position": 3, "performed_at": "2026-07-27T12:00:00Z"},
        ]
        updated, _ = eng.build_spec_program(updated_snapshot)
        upper = self._find(updated, workout_name="Upper B", canonical_id="incline_db_press")
        self.assertEqual(upper["previous_performance"]["set_reps"], [10, 9, 8])
        self.assertIn("Keep 70 lb", upper["progression_target"])
        self.assertIn("27 total reps", upper["progression_target"])
        audit = updated["metadata"]["program_metadata"]["replacement_audit"]
        self.assertEqual(audit, [])

    def test_painful_anchor_is_replaced_with_audited_same_function_option(self):
        initial, _ = eng.build_spec_program(_snapshot(days=5))
        replacement_snapshot = _snapshot(days=5)
        replacement_snapshot["current_program"] = initial
        replacement_snapshot["exercise_replacements"] = [
            {"exercise_id": "incline_db_press", "reason": "pain_reported"}
        ]
        updated, _ = eng.build_spec_program(replacement_snapshot)
        push = next(w for w in _week1_workouts(updated) if w["name"] == "Push A")
        replacement = push["exercises"][0]
        self.assertNotEqual(replacement["canonical_exercise_id"], "incline_db_press")
        self.assertEqual(replacement["substitution_group"], "chest_press_incline")
        self.assertEqual(replacement["replacement_reason"], "pain_reported")
        audit = updated["metadata"]["program_metadata"]["replacement_audit"]
        self.assertEqual(audit[0]["previous_canonical_exercise_id"], "incline_db_press")
        self.assertTrue(audit[0]["preserves_movement_function"])

    def test_name_normalization_and_double_progression(self):
        identities = {
            eng._canonical_id_from_history_row({"exercise_name": name})
            for name in ("DB Incline Press", "Incline Dumbbell Bench Press", "Dumbbell Incline Bench")
        }
        self.assertEqual(identities, {"incline_db_press"})
        target = eng._progression_target(
            {"set_reps": [10, 10, 10], "load": 70, "unit": "lb"},
            "6-10",
        )
        self.assertIn("Increase from 70 lb", target)
        self.assertIn("at least 6 reps", target)

    def test_biceps_uses_one_repeatable_primary_and_limited_variation(self):
        payload, _ = eng.build_spec_program(_snapshot(days=6))
        curls = [
            ex for ex in _week_exercises(payload)
            if ex["substitution_group"] in {"bicep_curl", "preacher_curl"}
        ]
        self.assertGreaterEqual(len(curls), 2)
        self.assertEqual(len({ex["canonical_exercise_id"] for ex in curls}), 1)
        hammers = [
            ex for ex in _week_exercises(payload)
            if ex["substitution_group"] == "hammer_reverse_curl"
        ]
        self.assertLessEqual(
            len({ex["canonical_exercise_id"] for ex in [*curls, *hammers]}),
            2,
        )


class CoachBriefTests(unittest.TestCase):
    def test_brief_generates_requested_weeks(self):
        result = eng.generate_program_from_brief(
            goal="build muscle", days_per_week=4, weeks=6,
            equipment="full gym", session_length="60 min",
        )
        self.assertEqual(len(result["weeks"]), 6)
        self.assertEqual(result["model"], eng.GENERATION_MODE)
        self.assertEqual(result["recommended_split"], "4_ULUL")
        self.assertTrue(all(w["workouts"] for w in result["weeks"]))

    def test_brief_split_hint_is_honored(self):
        result = eng.generate_program_from_brief(
            goal="build muscle", days_per_week=6, split="ppl",
        )
        self.assertEqual(result["recommended_split"], "6_PPLPPL")

    def test_brief_variant_produces_a_fresh_draft(self):
        a = eng.generate_program_from_brief(goal="build muscle", days_per_week=4, variant=1)
        b = eng.generate_program_from_brief(goal="build muscle", days_per_week=4, variant=2)
        names_a = [ex["name"] for wo in a["weeks"][0]["workouts"] for ex in wo["exercises"]]
        names_b = [ex["name"] for wo in b["weeks"][0]["workouts"] for ex in wo["exercises"]]
        self.assertNotEqual(names_a, names_b)


if __name__ == "__main__":
    unittest.main()
