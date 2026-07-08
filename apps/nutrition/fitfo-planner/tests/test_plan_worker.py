"""End-to-end /plans processing with fake Culin/Layer1 — no network, no DB.

Covers: bucket fan-out sharing one generate, partial-job resilience, and the
hard per-job LLM call budget falling back to templates.
"""

from app.config import GOALS_POLICY_VERSION
from app.culin_client import GeneratedRecipe
from app.layer1_client import ParsedIngredient, RecipeAnalysis
from app.plan_worker import PlanRunner


def _day(day="mon", slots=("breakfast", "lunch", "dinner")):
    return {
        "day": day,
        "meals": [{"meal_id": f"{day}-{slot}", "slot": slot} for slot in slots],
    }


def _client(client_id, *, weight=180, restrictions=None):
    return {
        "client_id": client_id,
        "body": {"weight_lbs": weight, "height_inches": 70, "age": 28, "sex": "male", "days_per_week": 4, "goal": "build_muscle"},
        "food_restrictions": restrictions or [],
        "weekly_programs": [{"week_start": "2026-07-13", "days": [_day()]}],
    }


def _fake_culin(*, slots, restrictions, allowlist, calls):
    calls.append(len(slots))
    return [
        GeneratedRecipe(
            slot=s.slot,
            name=f"Fake {s.slot}",
            ingredients=[{"item": "chicken", "amount": 100, "unit": "g"}],
            instructions=["cook it"],
            servings=1,
        )
        for s in slots
    ]


def _fake_score(ingredients, servings=1):
    parsed = [ParsedIngredient(f"{i['amount']} {i['unit']} {i['item']}", i["item"], 1, i["amount"], 0.95) for i in ingredients]
    return RecipeAnalysis(calories=500, protein_g=40, carbohydrates_g=30, fat_g=15, parsed_ingredients=parsed)


def test_bucket_fan_out_shares_one_generate_across_clients():
    calls = []
    runner = PlanRunner(
        llm_calls_budget=10,
        culin_fn=lambda **kw: _fake_culin(calls=calls, **kw),
        score_fn=_fake_score,
        allowlist_fn=lambda restrictions: ["chicken"],
    )
    request = {"clients": [_client("alice"), _client("bob")]}  # identical body -> same bucket

    outcome = runner.run(request)

    assert outcome.status == "completed"
    assert len(calls) == 1  # one Culin generate for both clients
    assert runner.llm_calls_used == 1
    assert {c["client_id"] for c in outcome.clients} == {"alice", "bob"}
    for client in outcome.clients:
        meals = client["days"][0]["meals"]
        assert len(meals) == 3
        assert all(m["recipe"]["name"].startswith("Fake") for m in meals)


def test_partial_job_one_bad_client_does_not_wipe_batch():
    calls = []
    runner = PlanRunner(
        llm_calls_budget=10,
        culin_fn=lambda **kw: _fake_culin(calls=calls, **kw),
        score_fn=_fake_score,
        allowlist_fn=lambda restrictions: ["chicken"],
    )
    good_client = _client("alice")
    bad_client = {
        "client_id": "mismatched",
        "targets": {"calories": 2000, "protein_g": 150, "carbs_g": 200, "fat_g": 60, "goals_policy_version": "0.0.1-stale"},
        "weekly_programs": [{"week_start": "2026-07-13", "days": [_day()]}],
    }
    request = {"clients": [good_client, bad_client]}

    outcome = runner.run(request)

    assert outcome.status == "partial"
    assert {c["client_id"] for c in outcome.clients} == {"alice"}
    assert any(e["client_id"] == "mismatched" and e["stage"] == "goals" for e in outcome.errors)


def test_llm_budget_exhausted_falls_back_to_template():
    calls = []
    runner = PlanRunner(
        llm_calls_budget=0,  # no budget at all
        culin_fn=lambda **kw: _fake_culin(calls=calls, **kw),
        score_fn=_fake_score,
        allowlist_fn=lambda restrictions: ["chicken"],
    )
    request = {"clients": [_client("alice")]}

    outcome = runner.run(request)

    assert len(calls) == 0  # Culin never called
    assert outcome.status == "completed"
    client = outcome.clients[0]
    meals = client["days"][0]["meals"]
    assert len(meals) == 3
    for meal in meals:
        assert meal["recipe"]["name"].startswith("Simple")


def test_goals_policy_version_stamped_on_every_client():
    calls = []
    runner = PlanRunner(
        llm_calls_budget=10,
        culin_fn=lambda **kw: _fake_culin(calls=calls, **kw),
        score_fn=_fake_score,
        allowlist_fn=lambda restrictions: ["chicken"],
    )
    outcome = runner.run({"clients": [_client("alice")]})
    assert outcome.clients[0]["goals_policy_version"] == GOALS_POLICY_VERSION
