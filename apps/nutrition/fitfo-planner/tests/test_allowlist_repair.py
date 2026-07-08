"""Ingredient resolvability: repair pass + resolve-coverage gate."""

import app.allowlist as allowlist_mod
from app.allowlist import repair_recipe, resolve_coverage_ok
from app.config import RESOLVE_COVERAGE_THRESHOLD
from app.layer1_client import ParsedIngredient, RecipeAnalysis


def _analysis(parsed):
    return RecipeAnalysis(calories=500, protein_g=30, carbohydrates_g=40, fat_g=15, parsed_ingredients=parsed)


def test_resolve_coverage_ok_above_threshold():
    parsed = [ParsedIngredient("100g chicken", "chicken", 1, 100, 0.9)] * 10
    analysis = _analysis(parsed)
    assert analysis.resolve_coverage == 1.0
    assert resolve_coverage_ok(analysis) is True


def test_resolve_coverage_not_ok_below_threshold():
    # 3/10 unresolved -> 70% coverage, comfortably below the default 90% gate.
    parsed = [ParsedIngredient("x", "x", None, 0, 0)] * 3 + [ParsedIngredient("y", "y", 1, 100, 0.9)] * 7
    analysis = _analysis(parsed)
    assert analysis.resolve_coverage == 0.7
    assert analysis.resolve_coverage < RESOLVE_COVERAGE_THRESHOLD
    assert resolve_coverage_ok(analysis) is False


def test_repair_substitutes_via_allowlist_match():
    ingredients = [
        {"item": "chicken", "amount": 100, "unit": "g"},
        {"item": "weird ingredient", "amount": 50, "unit": "g"},
    ]
    parsed = [
        ParsedIngredient("100 g chicken", "chicken", 1, 100, 0.9),
        ParsedIngredient("50 g weird ingredient", "", None, 0, 0.0),
    ]
    analysis = _analysis(parsed)
    allowlist = ["Weird Ingredient Substitute"]

    repaired, remaining = repair_recipe(ingredients, analysis, allowlist)

    assert remaining == 0
    assert repaired[0]["item"] == "chicken"  # untouched, already resolved
    assert repaired[1]["item"] == "Weird Ingredient Substitute"
    assert repaired[1]["amount"] == 50  # amount/unit preserved
    assert repaired[1]["unit"] == "g"


def test_repair_falls_back_to_live_search(monkeypatch):
    ingredients = [{"item": "mystery meat", "amount": 100, "unit": "g"}]
    parsed = [ParsedIngredient("100 g mystery meat", "", None, 0, 0.0)]
    analysis = _analysis(parsed)

    monkeypatch.setattr(allowlist_mod, "search_ingredients", lambda query, limit=1: ["Turkey Breast"])

    repaired, remaining = repair_recipe(ingredients, analysis, allowlist=[])

    assert remaining == 0
    assert repaired[0]["item"] == "Turkey Breast"


def test_repair_gives_up_when_no_substitute_found(monkeypatch):
    ingredients = [{"item": "mystery meat", "amount": 100, "unit": "g"}]
    parsed = [ParsedIngredient("100 g mystery meat", "", None, 0, 0.0)]
    analysis = _analysis(parsed)

    monkeypatch.setattr(allowlist_mod, "search_ingredients", lambda query, limit=1: [])

    repaired, remaining = repair_recipe(ingredients, analysis, allowlist=[])

    assert remaining == 1
    assert repaired[0]["item"] == "mystery meat"  # unchanged


def test_repair_returns_original_on_length_mismatch():
    ingredients = [{"item": "a", "amount": 1, "unit": "g"}, {"item": "b", "amount": 1, "unit": "g"}]
    parsed = [ParsedIngredient("a", "a", None, 0, 0.0)]  # mismatched length vs ingredients
    analysis = _analysis(parsed)

    repaired, remaining = repair_recipe(ingredients, analysis, allowlist=[])

    assert repaired == ingredients
    assert remaining == 1
