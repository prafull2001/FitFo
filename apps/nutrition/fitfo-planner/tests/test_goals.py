"""Goals math + dual-source policy version contract."""

import pytest

from app.config import GOALS_POLICY_VERSION
from app.goals import (
    GoalsPolicyMismatch,
    activity_multiplier,
    calorie_delta_for_goal,
    estimate_bmr,
    estimate_nutrition_targets,
    resolve_client_targets,
)
from app.schemas import ClientBody, ClientRequest, ClientTargets


def test_activity_multiplier_thresholds():
    assert activity_multiplier(0) == 1.3
    assert activity_multiplier(2) == 1.3
    assert activity_multiplier(3) == 1.375
    assert activity_multiplier(4) == 1.45
    assert activity_multiplier(5) == 1.55
    assert activity_multiplier(6) == 1.65
    assert activity_multiplier(7) == 1.65


def test_calorie_delta_known_goals():
    assert calorie_delta_for_goal("build_muscle") == 250
    assert calorie_delta_for_goal("lose_fat_keep_muscle") == -400
    assert calorie_delta_for_goal("unknown_goal_xyz") == -200


def test_bmr_matches_mifflin_st_jeor_male():
    # 180 lbs, 70 in, 28 yo, male
    bmr = estimate_bmr(180, 70, 28, "male")
    weight_kg = 180 / 2.205
    height_cm = 70 * 2.54
    expected = 10 * weight_kg + 6.25 * height_cm - 5 * 28 + 5.0
    assert bmr == pytest.approx(expected, rel=1e-6)


def test_estimate_nutrition_targets_end_to_end():
    body = ClientBody(weight_lbs=180, height_inches=70, age=28, sex="male", days_per_week=4, goal="build_muscle")
    targets = estimate_nutrition_targets(body)

    assert targets.activity_multiplier == 1.45
    assert targets.calorie_delta == 250
    # target calories = round((bmr*1.45 + 250) to nearest 25)
    assert targets.target_calories % 25 == 0
    assert targets.protein_g == round(180 * 0.9)
    assert targets.fat_g >= 45
    assert targets.carbs_g >= 80
    assert targets.water_oz >= 70


def test_resolve_client_targets_computed_path():
    client = ClientRequest(client_id="c1", body=ClientBody(weight_lbs=150, height_inches=65, age=30, sex="female", days_per_week=3, goal="recomp"))
    resolved = resolve_client_targets(client)
    assert resolved["source"] == "computed"
    assert resolved["goals_policy_version"] == GOALS_POLICY_VERSION
    assert resolved["calories"] > 0


def test_resolve_client_targets_supplied_matching_version():
    client = ClientRequest(
        client_id="c2",
        targets=ClientTargets(calories=2200, protein_g=160, carbs_g=220, fat_g=70, goals_policy_version=GOALS_POLICY_VERSION),
    )
    resolved = resolve_client_targets(client)
    assert resolved["source"] == "fitfo_supplied"
    assert resolved["calories"] == 2200


def test_resolve_client_targets_supplied_mismatched_version_rejected():
    client = ClientRequest(
        client_id="c3",
        targets=ClientTargets(calories=2200, protein_g=160, carbs_g=220, fat_g=70, goals_policy_version="0.0.1-stale"),
    )
    with pytest.raises(GoalsPolicyMismatch):
        resolve_client_targets(client)


def test_client_request_requires_body_or_targets():
    with pytest.raises(ValueError):
        ClientRequest(client_id="c4")
