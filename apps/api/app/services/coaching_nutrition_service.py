"""Client-facing nutrition: daily targets, weekly meal plan, and food logging.

This is the data layer behind the mobile app's Nutrition tab. It is designed to
work end-to-end **without** the external fitfo-planner service deployed:

- Daily macro targets always resolve — read from ``coaching_nutrition_targets``
  and, when absent, computed locally from the client's intake via the shared
  Mifflin-St Jeor math (:mod:`app.services.coaching_nutrition`) and persisted.
- Weekly meal plans (recipes per slot) are an *enhancement*: generated via
  fitfo-planner when it's configured and the client opted into a full plan.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from datetime import date, datetime, timezone
from typing import Any, Dict, List, Mapping, Optional, Sequence

import httpx

from app.services import coaching_plan_delivery, fdc_foods, fitfo_planner, meal_plan_ai, nutrition_document, openai_retry
from app.services import coaching_nutrition as nutrition_math
from app.services.coaching_db import get_coaching_supabase
from app.data.nutrition_staples import NUTRITION_STAPLES

_LOG = logging.getLogger(__name__)

# nutrition_support values that mean "build me recipes", not just macro targets.
_MEAL_PLAN_OPT_INS = frozenset({"nutrition_plan"})
_DEFAULT_MEALS_PER_DAY = 3
# Everyone is assigned the same hydration + activity baseline: 1 gallon of water
# (128 oz) and 10k steps per day.
_DEFAULT_STEPS = 10000
_DEFAULT_WATER_OZ = 128
_OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
_NUTRITION_LLM_SOURCES = frozenset({"llm", "coach", "manual"})
_ENRICHMENT_ELIGIBLE_SOURCES = frozenset(
    {"", "auto", "draft_fallback", "fitfo_planner", "fitfo_safe_fallback"}
)

_SLOT_TEMPLATES: Dict[int, List[str]] = {
    1: ["dinner"],
    2: ["lunch", "dinner"],
    3: ["breakfast", "lunch", "dinner"],
    4: ["breakfast", "lunch", "snack", "dinner"],
    5: ["breakfast", "snack", "lunch", "snack", "dinner"],
    6: ["breakfast", "snack", "lunch", "snack", "dinner", "snack"],
}


def _today_iso() -> str:
    return date.today().isoformat()


def _client_by_id(client_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, coach_id, profile_id, status, source")
        .eq("id", client_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _latest_intake_row(client_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_intake_responses")
        .select("*")
        .eq("client_id", client_id)
        .order("completed_at", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _meals_per_day_from_intake(intake_row: Optional[Mapping[str, Any]]) -> int:
    if not intake_row:
        return _DEFAULT_MEALS_PER_DAY
    pref = intake_row.get("meals_per_day_pref")
    try:
        n = int(pref)
        if 1 <= n <= 6:
            return n
    except (TypeError, ValueError):
        pass
    return _DEFAULT_MEALS_PER_DAY


def _nutrition_support(intake_row: Optional[Mapping[str, Any]]) -> str:
    if not intake_row:
        return "no_nutrition_guidance"
    extra = intake_row.get("extra") if isinstance(intake_row.get("extra"), dict) else {}
    return str(extra.get("nutrition_support") or "no_nutrition_guidance").strip().lower()


def _read_targets_row(client_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_nutrition_targets")
        .select("*")
        .eq("client_id", client_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _compute_targets(client_id: str, client: Mapping[str, Any]) -> Optional[Dict[str, Any]]:
    """Compute daily targets from the client's intake snapshot.

    Prefers fitfo-planner's ``/goals`` (single source of truth when deployed),
    and falls back to the shared local Mifflin-St Jeor math otherwise so the
    tab always has numbers to show.
    """
    profile_id = client.get("profile_id")
    intake_row = _latest_intake_row(client_id)
    if not profile_id or not intake_row:
        return None

    from app.services import coaching_client

    intake = coaching_client._intake_dict_from_row(intake_row, dict(client))
    snapshot = coaching_plan_delivery.build_context_snapshot(
        profile_id=str(profile_id), client=dict(client), intake=intake
    )
    meals_per_day = _meals_per_day_from_intake(intake_row)

    # Local math is the safe default and also feeds the goals body for planner.
    # _nutrition_fallback returns (targets, markdown, document); only targets is
    # needed here.
    fallback_targets = coaching_plan_delivery._nutrition_fallback(snapshot)[0]

    targets = dict(fallback_targets)
    if fitfo_planner.is_configured():
        try:
            profile = coaching_plan_delivery.ctp.build_client_training_profile(snapshot)
            body = {
                "weight_lbs": (profile.body_data or {}).get("weight_lbs"),
                "height_inches": (profile.body_data or {}).get("height_inches"),
                "age": (profile.body_data or {}).get("age"),
                "sex": (profile.body_data or {}).get("sex"),
                "days_per_week": profile.days_per_week,
                "goal": profile.goal,
            }
            remote = fitfo_planner.compute_goals(
                client_id=str(client_id), body=body, meals_per_day=meals_per_day
            )
            if remote:
                targets = {
                    **targets,
                    "calories": remote.get("calories"),
                    "protein_g": remote.get("protein_g"),
                    "carbs_g": remote.get("carbs_g"),
                    "fat_g": remote.get("fat_g"),
                    "water_oz": remote.get("water_oz") or fallback_targets.get("water_oz"),
                    "source": "fitfo_planner",
                }
        except fitfo_planner.PlannerError as exc:
            _LOG.info("fitfo-planner goals failed for %s, using local math: %s", client_id, exc)

    return {
        "client_id": client_id,
        "calories": _as_int(targets.get("calories")),
        "protein_g": _as_int(targets.get("protein_g")),
        "carbs_g": _as_int(targets.get("carbs_g")),
        "fat_g": _as_int(targets.get("fat_g")),
        "water_oz": _DEFAULT_WATER_OZ,
        "steps": _DEFAULT_STEPS,
        "meals_per_day": meals_per_day,
        "bmr": _as_int(targets.get("bmr")),
        "maintenance_calories": _as_int(targets.get("maintenance_calories")),
        "goal_tier": (
            str(targets.get("goal_tier")).strip().lower()
            if targets.get("goal_tier") in nutrition_math.VALID_GOAL_TIERS
            else nutrition_math.infer_goal_tier(
                target_calories=targets.get("calories"),
                maintenance_calories=targets.get("maintenance_calories"),
            )
        ),
        "source": str(targets.get("source") or "auto"),
    }


def _as_int(value: Any) -> Optional[int]:
    try:
        return int(round(float(value)))
    except (TypeError, ValueError):
        return None


def ensure_targets(client_id: str, *, client: Optional[Mapping[str, Any]] = None) -> Optional[Dict[str, Any]]:
    """Return the client's persisted daily targets, computing + saving if absent."""
    existing = _read_targets_row(client_id)
    if existing and existing.get("calories"):
        return existing

    resolved = client or _client_by_id(client_id)
    if not resolved:
        return existing
    computed = _compute_targets(client_id, resolved)
    if not computed or not computed.get("calories"):
        return existing

    supa = get_coaching_supabase()
    payload = {
        "client_id": client_id,
        "calories": computed["calories"],
        "protein_g": computed["protein_g"],
        "carbs_g": computed["carbs_g"],
        "fat_g": computed["fat_g"],
        "water_oz": computed["water_oz"],
        "steps": computed["steps"],
        "meals_per_day": computed["meals_per_day"],
        "bmr": computed.get("bmr"),
        "maintenance_calories": computed.get("maintenance_calories"),
        "goal_tier": computed.get("goal_tier"),
        "source": computed.get("source") or "auto",
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    try:
        res = supa.table("coaching_nutrition_targets").upsert(
            payload, on_conflict="client_id"
        ).execute()
        if res.data:
            return res.data[0]
    except Exception as exc:  # noqa: BLE001 - reads must not fail on a write hiccup
        _LOG.warning("failed to persist nutrition targets for %s: %s", client_id, exc)
    return {**payload}


def _water_for_date(client_id: str, the_date: str) -> Dict[str, int]:
    rows = (
        get_coaching_supabase()
        .table("coaching_water_logs")
        .select("glasses")
        .eq("client_id", client_id)
        .eq("date", the_date)
        .limit(1)
        .execute()
        .data
        or []
    )
    glasses = int(rows[0].get("glasses") or 0) if rows else 0
    return {"glasses": max(0, glasses), "oz": max(0, glasses) * 8}


def _steps_for_date(client_id: str, the_date: str) -> Dict[str, Any]:
    rows = (
        get_coaching_supabase()
        .table("coaching_steps_logs")
        .select("steps, source")
        .eq("client_id", client_id)
        .eq("date", the_date)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        return {"steps": 0, "source": None}
    return {
        "steps": max(0, int(rows[0].get("steps") or 0)),
        "source": rows[0].get("source"),
    }


def _recent_foods(client_id: str, *, limit: int = 12) -> List[Dict[str, Any]]:
    seen: set[str] = set()
    results: List[Dict[str, Any]] = []

    try:
        frequent = (
            get_coaching_supabase()
            .from_("coaching_client_frequent_foods")
            .select("food_id, food_name, use_count, avg_portion_g, common_portion_label")
            .eq("client_id", client_id)
            .order("use_count", desc=True)
            .limit(limit)
            .execute()
            .data
            or []
        )
        for row in frequent:
            food_id = str(row.get("food_id") or "").strip()
            if not food_id or food_id in seen:
                continue
            seen.add(food_id)
            results.append(
                {
                    "id": food_id,
                    "name": row.get("food_name") or "Food",
                    "use_count": row.get("use_count"),
                    "portion_label": row.get("common_portion_label"),
                    "source": "recent",
                }
            )
    except Exception as exc:  # noqa: BLE001
        _LOG.debug("frequent foods view unavailable: %s", exc)

    if len(results) >= limit:
        return results[:limit]

    recent_logs = (
        get_coaching_supabase()
        .table("coaching_nutrition_logs")
        .select("food_id, food_name, meal_name, calories, protein_g, carbs_g, fat_g, logged_at")
        .eq("client_id", client_id)
        .order("logged_at", desc=True)
        .limit(30)
        .execute()
        .data
        or []
    )
    for row in recent_logs:
        key = str(row.get("food_id") or row.get("meal_name") or row.get("food_name") or "").strip()
        label = row.get("food_name") or row.get("meal_name")
        if not key or not label or key in seen:
            continue
        seen.add(key)
        results.append(
            {
                "id": key,
                "name": label,
                "kcal_per_serving": row.get("calories"),
                "calories": row.get("calories"),
                "protein_g": row.get("protein_g"),
                "carbs_g": row.get("carbs_g"),
                "fat_g": row.get("fat_g"),
                "source": "recent_log",
            }
        )
        if len(results) >= limit:
            break
    return results


def _serialize_food(row: Mapping[str, Any]) -> Dict[str, Any]:
    return {
        "id": str(row.get("id")),
        "name": row.get("name"),
        "brand": row.get("brand"),
        "kcal_per_serving": row.get("kcal_per_serving"),
        "protein_g": row.get("protein_g"),
        "carbs_g": row.get("carbs_g"),
        "fat_g": row.get("fat_g"),
        "serving_size_g": row.get("serving_size_g"),
        "serving_size_label": row.get("serving_size_label"),
        "verified": bool(row.get("verified")),
        "source": row.get("source") or "database",
    }


def search_foods(query: str, *, limit: int = 16) -> List[Dict[str, Any]]:
    cleaned = (query or "").strip()
    if not cleaned:
        return [_serialize_food(item) for item in NUTRITION_STAPLES[:limit]]

    # USDA FoodData Central catalog first (largest + verified); legacy
    # food_search_tsv and the staples list stay as fallbacks so search
    # still works before the FDC import has run.
    results: List[Dict[str, Any]] = fdc_foods.search_foods(cleaned, limit=limit)
    if len(results) >= limit:
        return results[:limit]

    # Only reach for the legacy tsv catalog when the FDC search came back empty.
    # Firing it on every partial match doubled the round-trips and was the main
    # cause of the "infinite spinner" on common terms.
    if not results:
        try:
            rows = (
                get_coaching_supabase()
                .rpc("food_search_tsv", {"p_query": cleaned, "p_limit": limit})
                .execute()
                .data
                or []
            )
            existing_ids = {item["id"] for item in results}
            results.extend(
                serialized
                for serialized in (_serialize_food(row) for row in rows)
                if serialized["id"] not in existing_ids
            )
        except Exception as exc:  # noqa: BLE001
            _LOG.debug("food_search_tsv failed: %s", exc)

    if len(results) < 4:
        needle = cleaned.lower()
        for staple in NUTRITION_STAPLES:
            hay = f"{staple.get('name', '')} {staple.get('brand', '')}".lower()
            if needle in hay or hay.startswith(needle):
                serialized = _serialize_food(staple)
                if serialized["id"] not in {item["id"] for item in results}:
                    results.append(serialized)
            if len(results) >= limit:
                break
    return results[:limit]


def list_common_foods(*, limit: int = 20) -> List[Dict[str, Any]]:
    return [_serialize_food(item) for item in NUTRITION_STAPLES[:limit]]


def get_food_details(food_id: str) -> Optional[Dict[str, Any]]:
    """Portion/nutrient detail for one food. FDC ids (``fdc:<id>``) get the
    full portions + nutrients payload; legacy staple ids return their card."""
    fdc_id = fdc_foods.parse_fdc_food_id(food_id)
    if fdc_id is not None:
        return fdc_foods.get_food_details(fdc_id)
    needle = (food_id or "").strip()
    for staple in NUTRITION_STAPLES:
        if str(staple.get("id")) == needle:
            item = _serialize_food(staple)
            grams = item.get("serving_size_g")
            item["portions"] = [
                {"label": item.get("serving_size_label") or "1 serving", "gram_weight": grams or 100.0},
            ]
            return item
    return None


def update_targets(
    client_id: str,
    patch: Mapping[str, Any],
    *,
    source: Optional[str] = None,
) -> Dict[str, Any]:
    existing = ensure_targets(client_id) or {}
    payload: Dict[str, Any] = {
        "client_id": client_id,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    for key in ("calories", "protein_g", "carbs_g", "fat_g", "water_oz", "steps", "meals_per_day", "maintenance_calories", "bmr"):
        if key in patch and patch[key] is not None:
            value = _as_int(patch[key])
            if value is not None and value >= 0:
                payload[key] = value

    if "nutrition_markdown" in patch:
        payload["nutrition_markdown"] = str(patch.get("nutrition_markdown") or "").strip() or None
    if "nutrition_document" in patch:
        doc = patch.get("nutrition_document")
        payload["nutrition_document"] = (
            nutrition_document.normalize_document(doc) if isinstance(doc, Mapping) else None
        )
    if "approach" in patch and patch.get("approach") is not None:
        payload["approach"] = str(patch.get("approach") or "").strip() or None

    tier_raw = patch.get("goal_tier")
    tier = str(tier_raw).strip().lower() if tier_raw is not None else None
    if tier is not None and tier not in nutrition_math.VALID_GOAL_TIERS:
        tier = None
    resolved_tier = tier or str(existing.get("goal_tier") or "").strip().lower()
    if resolved_tier not in nutrition_math.VALID_GOAL_TIERS:
        resolved_tier = None

    if tier in nutrition_math.VALID_GOAL_TIERS:
        payload["goal_tier"] = tier
        # Recompute macros from maintenance when the coach/client picks a tier
        # without sending explicit calorie numbers.
        if "calories" not in patch or patch.get("calories") is None:
            maintenance = _resolve_maintenance_calories(existing, payload)
            if maintenance:
                payload["maintenance_calories"] = maintenance
                protein = (
                    _as_int(payload.get("protein_g"))
                    or _as_int(existing.get("protein_g"))
                    or 150
                )
                weight_lbs = _weight_lbs_for_client(client_id) or 170.0
                calories = nutrition_math._round_to_25(
                    maintenance + nutrition_math.TIER_CALORIE_DELTA[tier]
                )
                macros = nutrition_math.macros_for_calorie_target(calories, protein, weight_lbs)
                for key, value in macros.items():
                    if key not in patch or patch.get(key) is None:
                        payload[key] = value

    # Backfill a missing maintenance anchor when calories are set with a known tier.
    # Do not rewrite an existing maintenance value on routine macro edits.
    explicit_calories = _as_int(payload.get("calories"))
    existing_maintenance = _as_int(payload.get("maintenance_calories")) or _as_int(
        existing.get("maintenance_calories")
    )
    if (
        explicit_calories
        and ("calories" in patch and patch.get("calories") is not None)
        and resolved_tier in nutrition_math.VALID_GOAL_TIERS
        and ("maintenance_calories" not in patch or patch.get("maintenance_calories") is None)
        and not existing_maintenance
    ):
        payload["maintenance_calories"] = explicit_calories - nutrition_math.TIER_CALORIE_DELTA[
            resolved_tier
        ]

    resolved_source = source or patch.get("source")
    if resolved_source in {
        "auto",
        "manual",
        "coach",
        "draft_fallback",
        "llm_generating",
        "llm",
        "fitfo_planner",
        "fitfo_safe_fallback",
    }:
        payload["source"] = resolved_source
    elif any(
        key in patch and patch[key] is not None
        for key in ("calories", "protein_g", "carbs_g", "fat_g", "goal_tier")
    ):
        payload["source"] = "manual"

    # Drop None values so upsert doesn't wipe columns with null.
    clean = {k: v for k, v in payload.items() if v is not None}
    # Also drop nulls from the existing row — re-upserting nulls can clear
    # optional jsonb/text columns and confuse PostgREST merges.
    existing_clean = {
        k: v for k, v in existing.items() if k != "meal_plan" and v is not None
    }
    merged = {**existing_clean, **clean}
    # Keep meal_plan intact on target edits.
    if "meal_plan" in existing and existing.get("meal_plan") is not None:
        merged["meal_plan"] = existing["meal_plan"]
    res = get_coaching_supabase().table("coaching_nutrition_targets").upsert(
        merged, on_conflict="client_id"
    ).execute()
    return res.data[0] if res.data else merged


def _resolve_maintenance_calories(
    existing: Mapping[str, Any],
    payload: Mapping[str, Any],
) -> Optional[int]:
    """Maintenance anchor for tier switches — infer when the column was never set."""
    maintenance = _as_int(payload.get("maintenance_calories")) or _as_int(
        existing.get("maintenance_calories")
    )
    if maintenance and maintenance > 0:
        return maintenance

    current_cal = _as_int(payload.get("calories")) or _as_int(existing.get("calories"))
    if not current_cal or current_cal <= 0:
        return None

    prev_tier = str(existing.get("goal_tier") or "").strip().lower()
    if prev_tier in nutrition_math.VALID_GOAL_TIERS:
        inferred = current_cal - nutrition_math.TIER_CALORIE_DELTA[prev_tier]
        return inferred if inferred > 0 else current_cal
    return current_cal


def _weight_lbs_for_client(client_id: str) -> Optional[float]:
    intake = _latest_intake_row(client_id)
    if not intake:
        return None
    try:
        weight = float(intake.get("weight_lbs"))
        return weight if weight > 0 else None
    except (TypeError, ValueError):
        return None


def _as_str_list(value: Any) -> List[str]:
    if isinstance(value, list):
        return [str(x).strip() for x in value if str(x).strip()]
    if isinstance(value, str) and value.strip():
        return [value.strip()]
    return []


def _serialize_client_targets(targets: Mapping[str, Any]) -> Dict[str, Any]:
    goal_tier = str(targets.get("goal_tier") or "").strip().lower()
    if goal_tier not in nutrition_math.VALID_GOAL_TIERS:
        goal_tier = nutrition_math.infer_goal_tier(
            target_calories=targets.get("calories"),
            maintenance_calories=targets.get("maintenance_calories"),
        )
    return {
        "calories": targets.get("calories"),
        "protein_g": targets.get("protein_g"),
        "carbs_g": targets.get("carbs_g"),
        "fat_g": targets.get("fat_g"),
        "water_oz": targets.get("water_oz"),
        "steps": targets.get("steps"),
        "meals_per_day": targets.get("meals_per_day"),
        "goal_tier": goal_tier,
        "maintenance_calories": targets.get("maintenance_calories"),
        "bmr": targets.get("bmr"),
        "source": targets.get("source"),
    }


def _recommended_targets_for_row(
    targets: Mapping[str, Any],
    *,
    client_id: str,
) -> Optional[Dict[str, Any]]:
    maintenance = _as_int(targets.get("maintenance_calories"))
    if not maintenance:
        calories = _as_int(targets.get("calories"))
        tier = str(targets.get("goal_tier") or "").strip().lower()
        if calories and tier in nutrition_math.VALID_GOAL_TIERS:
            maintenance = calories - nutrition_math.TIER_CALORIE_DELTA[tier]
        elif calories:
            # Assume current target is near maintain when we lack an anchor.
            maintenance = calories
    protein = _as_int(targets.get("protein_g")) or 150
    if not maintenance:
        return None
    return nutrition_math.recommended_tier_targets(
        maintenance_calories=maintenance,
        protein_g=protein,
        water_oz=_DEFAULT_WATER_OZ,
        steps=_DEFAULT_STEPS,
        weight_lbs=_weight_lbs_for_client(client_id) or 170.0,
        bmr=_as_int(targets.get("bmr")),
    )


def _diet_constraints_from_intake(intake_row: Optional[Mapping[str, Any]]) -> Dict[str, Any]:
    if not intake_row:
        return {
            "allergies": [],
            "allergy_notes": None,
            "dietary_restrictions": [],
            "diet_notes": None,
            "foods_avoid": None,
            "medical_conditions": [],
            "medical_notes": None,
            "supplements": [],
            "supplement_notes": None,
            "sex": None,
            "age": None,
            "height_in": None,
            "weight_lbs": None,
            "primary_goal": None,
        }
    extra = intake_row.get("extra") if isinstance(intake_row.get("extra"), dict) else {}
    dietary = _as_str_list(extra.get("dietary_restrictions"))
    if not dietary:
        dietary = _as_str_list(intake_row.get("food_restrictions"))
    return {
        "allergies": _as_str_list(extra.get("allergies") or intake_row.get("food_allergies")),
        "allergy_notes": (str(extra.get("allergy_notes")).strip() or None)
        if extra.get("allergy_notes")
        else None,
        "dietary_restrictions": dietary,
        "diet_notes": (str(extra.get("diet_notes")).strip() or None)
        if extra.get("diet_notes")
        else None,
        "foods_avoid": (str(extra.get("foods_avoid")).strip() or None)
        if extra.get("foods_avoid")
        else (str(intake_row.get("food_dislikes")).strip() or None)
        if intake_row.get("food_dislikes")
        else None,
        "medical_conditions": _as_str_list(
            extra.get("medical_conditions") or intake_row.get("chronic_conditions")
        ),
        "medical_notes": (str(extra.get("medical_notes")).strip() or None)
        if extra.get("medical_notes")
        else None,
        "supplements": _as_str_list(extra.get("supplements") or intake_row.get("supplements")),
        "supplement_notes": (str(extra.get("supplement_notes")).strip() or None)
        if extra.get("supplement_notes")
        else None,
        "sex": intake_row.get("sex"),
        "age": _as_int(intake_row.get("age")),
        "height_in": _as_int(intake_row.get("height_in"))
        if intake_row.get("height_in") is not None
        else None,
        "weight_lbs": _safe_float(intake_row.get("weight_lbs")),
        "primary_goal": intake_row.get("primary_goal"),
    }


def _safe_float(value: Any) -> Optional[float]:
    try:
        n = float(value)
        return n if n > 0 else None
    except (TypeError, ValueError):
        return None


def get_client_diet(client_id: str) -> Dict[str, Any]:
    """Coach-facing diet read model for ClientDietPanel."""
    client = _client_by_id(client_id)
    if not client:
        raise LookupError("client_not_found")
    targets = ensure_targets(client_id, client=client) or {}
    maintenance = _as_int(targets.get("maintenance_calories"))
    if not maintenance:
        # Older rows may only have active calories — infer the maintain anchor
        # so Cut/Bulk chips still show the right targets.
        maintenance = _resolve_maintenance_calories(targets, {})
    goal_tier = str(targets.get("goal_tier") or "").strip().lower()
    if goal_tier not in nutrition_math.VALID_GOAL_TIERS:
        goal_tier = nutrition_math.infer_goal_tier(
            target_calories=targets.get("calories"),
            maintenance_calories=maintenance,
        )
    source = str(targets.get("source") or "auto")
    if source not in {"auto", "manual", "coach"}:
        source = "auto"
    return {
        "client_id": client_id,
        "targets": {
            "calories": targets.get("calories"),
            "protein_g": targets.get("protein_g"),
            "carbs_g": targets.get("carbs_g"),
            "fat_g": targets.get("fat_g"),
            "water_oz": targets.get("water_oz"),
            "steps": targets.get("steps"),
            "meals_per_day": targets.get("meals_per_day"),
        },
        "goal_tier": goal_tier,
        "maintenance_calories": maintenance,
        "bmr": _as_int(targets.get("bmr")),
        "cut_calories": (maintenance - 500) if maintenance else None,
        "bulk_calories": (maintenance + 500) if maintenance else None,
        "source": source,
        "constraints": _diet_constraints_from_intake(_latest_intake_row(client_id)),
    }


def update_client_diet(client_id: str, patch: Mapping[str, Any]) -> Dict[str, Any]:
    """Coach-facing diet write — tier switch or explicit macro override."""
    client = _client_by_id(client_id)
    if not client:
        raise LookupError("client_not_found")
    update_targets(client_id, patch, source="coach")
    try:
        _sync_ready_plan_job_nutrition(client_id, get_client_nutrition_plan(client_id))
    except Exception:
        _LOG.warning("diet update: ready job sync failed client=%s", client_id, exc_info=True)
    return get_client_diet(client_id)


def add_water(client_id: str, *, glasses_delta: int = 1, on_date: Optional[str] = None) -> Dict[str, int]:
    the_date = on_date or _today_iso()
    current = _water_for_date(client_id, the_date)
    next_glasses = max(0, current["glasses"] + int(glasses_delta))
    get_coaching_supabase().table("coaching_water_logs").upsert(
        {
            "client_id": client_id,
            "date": the_date,
            "glasses": next_glasses,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        },
        on_conflict="client_id,date",
    ).execute()
    return {"glasses": next_glasses, "oz": next_glasses * 8}


def sync_steps(
    client_id: str,
    steps: int,
    *,
    source: str = "apple_health",
    on_date: Optional[str] = None,
) -> Dict[str, Any]:
    """Persist daily steps with a max-wins merge.

    Steps are a cumulative day counter. Taking ``max(existing, incoming)``
    prevents a late/partial HealthKit sync from wiping a higher manual (or
    earlier Health) total.
    """
    the_date = on_date or _today_iso()
    incoming = max(0, int(steps))
    incoming_source = source if source in {"manual", "apple_health", "google_fit"} else "manual"
    existing = _steps_for_date(client_id, the_date)
    existing_steps = int(existing.get("steps") or 0)
    if incoming > existing_steps:
        final_steps = incoming
        final_source = incoming_source
    elif existing_steps > 0:
        final_steps = existing_steps
        final_source = existing.get("source") or incoming_source
    else:
        final_steps = incoming
        final_source = incoming_source
    get_coaching_supabase().table("coaching_steps_logs").upsert(
        {
            "client_id": client_id,
            "date": the_date,
            "steps": final_steps,
            "source": final_source,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        },
        on_conflict="client_id,date",
    ).execute()
    return {"steps": final_steps, "source": final_source}


def build_ai_context(client_id: str, *, on_date: Optional[str] = None) -> Dict[str, Any]:
    snapshot = get_client_nutrition(client_id, on_date=on_date)
    return {
        "targets": snapshot.get("targets"),
        "today_totals": (snapshot.get("today") or {}).get("totals"),
        "today_logs": (snapshot.get("today") or {}).get("logs"),
        "water": {
            "oz": (snapshot.get("today") or {}).get("water_oz"),
            "glasses": (snapshot.get("today") or {}).get("water_glasses"),
        },
        "steps": (snapshot.get("today") or {}).get("steps"),
    }




def _sum_logs(logs: List[Mapping[str, Any]]) -> Dict[str, int]:
    totals = {"calories": 0, "protein_g": 0, "carbs_g": 0, "fat_g": 0}
    for row in logs:
        for key in totals:
            try:
                totals[key] += int(row.get(key) or 0)
            except (TypeError, ValueError):
                continue
    return totals


def _logs_for_date(client_id: str, the_date: str) -> List[Dict[str, Any]]:
    return (
        get_coaching_supabase()
        .table("coaching_nutrition_logs")
        .select("id, date, meal_name, meal_type, food_id, food_name, portion_g, portion_label, "
                "protein_g, carbs_g, fat_g, calories, notes, logged_at")
        .eq("client_id", client_id)
        .eq("date", the_date)
        .order("logged_at", desc=False)
        .execute()
        .data
        or []
    )


def get_client_nutrition(client_id: str, *, on_date: Optional[str] = None) -> Dict[str, Any]:
    """The full read model for the mobile Nutrition tab."""
    client = _client_by_id(client_id)
    intake_row = _latest_intake_row(client_id)
    support = _nutrition_support(intake_row)
    targets = ensure_targets(client_id, client=client) or {}

    the_date = on_date or _today_iso()
    logs = _logs_for_date(client_id, the_date)
    targets_row = _read_targets_row(client_id) or targets
    meal_plan = targets_row.get("meal_plan") if isinstance(targets_row, dict) else None
    water = _water_for_date(client_id, the_date)
    steps = _steps_for_date(client_id, the_date)

    is_pro_self_serve = str((client or {}).get("source") or "") == "fitfo_pro"
    return {
        "enabled": (
            is_pro_self_serve
            or support in _MEAL_PLAN_OPT_INS
            or bool(targets.get("calories"))
        ),
        "wants_meal_plan": support in _MEAL_PLAN_OPT_INS,
        "targets": _serialize_client_targets(targets) if targets else None,
        "recommended_targets": _recommended_targets_for_row(targets, client_id=client_id)
        if targets
        else None,
        "meals_per_day": targets.get("meals_per_day"),
        "meal_plan": meal_plan,
        "recent_foods": _recent_foods(client_id),
        "common_foods": list_common_foods(),
        "today": {
            "date": the_date,
            "totals": _sum_logs(logs),
            "logs": logs,
            "water_glasses": water["glasses"],
            "water_oz": water["oz"],
            "steps": steps["steps"],
            "steps_source": steps["source"],
        },
    }


def log_meal(client_id: str, entry: Mapping[str, Any]) -> Dict[str, Any]:
    """Insert a food/meal log entry for the client."""
    payload = _log_payload(client_id, entry)
    res = get_coaching_supabase().table("coaching_nutrition_logs").insert(payload).execute()
    if not res.data:
        raise RuntimeError("Failed to save nutrition log")
    return res.data[0]


def log_meals_batch(client_id: str, entries: List[Mapping[str, Any]]) -> List[Dict[str, Any]]:
    """Insert many log rows in one request (atomic at the PostgREST insert level)."""
    if not entries:
        return []
    if len(entries) > 40:
        raise ValueError("Too many log entries (max 40)")
    payloads = [_log_payload(client_id, entry) for entry in entries]
    res = get_coaching_supabase().table("coaching_nutrition_logs").insert(payloads).execute()
    if not res.data:
        raise RuntimeError("Failed to save nutrition logs")
    return list(res.data)


def _log_payload(client_id: str, entry: Mapping[str, Any]) -> Dict[str, Any]:
    payload: Dict[str, Any] = {
        "client_id": client_id,
        "date": str(entry.get("date") or _today_iso())[:10],
    }
    for key in ("meal_name", "meal_type", "food_id", "food_name", "portion_label", "notes"):
        value = entry.get(key)
        if value is not None and str(value).strip():
            if key == "meal_type":
                mt = str(value).strip().lower()
                if mt not in {"breakfast", "lunch", "dinner", "snack"}:
                    continue
                payload[key] = mt
            else:
                payload[key] = str(value).strip()[:200]
    for key in ("protein_g", "carbs_g", "fat_g", "calories"):
        value = _as_int(entry.get(key))
        if value is not None:
            payload[key] = max(0, value)
    portion_g = entry.get("portion_g")
    if portion_g is not None:
        try:
            payload["portion_g"] = max(0.0, float(portion_g))
        except (TypeError, ValueError):
            pass
    return payload


def update_log(client_id: str, log_id: str, patch: Mapping[str, Any]) -> Optional[Dict[str, Any]]:
    """Patch one log row owned by the client."""
    payload: Dict[str, Any] = {}
    for key in ("meal_name", "meal_type", "food_id", "food_name", "portion_label", "notes", "date"):
        if key in patch and patch[key] is not None:
            value = str(patch[key]).strip()
            if not value:
                continue
            if key == "meal_type":
                mt = value.lower()
                if mt not in {"breakfast", "lunch", "dinner", "snack"}:
                    continue
                payload[key] = mt
            elif key == "date":
                payload[key] = value[:10]
            else:
                payload[key] = value[:200]
    for key in ("protein_g", "carbs_g", "fat_g", "calories"):
        if key in patch and patch[key] is not None:
            value = _as_int(patch[key])
            if value is not None:
                payload[key] = max(0, value)
    if "portion_g" in patch and patch["portion_g"] is not None:
        try:
            payload["portion_g"] = max(0.0, float(patch["portion_g"]))
        except (TypeError, ValueError):
            pass
    if not payload:
        rows = (
            get_coaching_supabase()
            .table("coaching_nutrition_logs")
            .select("*")
            .eq("id", log_id)
            .eq("client_id", client_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        return rows[0] if rows else None
    res = (
        get_coaching_supabase()
        .table("coaching_nutrition_logs")
        .update(payload)
        .eq("id", log_id)
        .eq("client_id", client_id)
        .execute()
    )
    return res.data[0] if res.data else None


def delete_log(client_id: str, log_id: str) -> bool:
    """Delete a single log entry, scoped to the owning client."""
    res = (
        get_coaching_supabase()
        .table("coaching_nutrition_logs")
        .delete()
        .eq("id", log_id)
        .eq("client_id", client_id)
        .execute()
    )
    return bool(res.data)


def list_saved_meals(client_id: str, *, limit: int = 40) -> List[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_saved_meals")
        .select(
            "id, name, meal_type, items, total_calories, total_protein_g, "
            "total_carbs_g, total_fat_g, use_count, last_used_at, created_at"
        )
        .eq("client_id", client_id)
        .order("last_used_at", desc=True)
        .limit(limit)
        .execute()
        .data
        or []
    )
    return rows


def save_meal(client_id: str, entry: Mapping[str, Any]) -> Dict[str, Any]:
    """Persist a named meal bundle for reuse."""
    name = str(entry.get("name") or "Saved meal").strip()[:120] or "Saved meal"
    items = entry.get("items") if isinstance(entry.get("items"), list) else []
    meal_type = entry.get("meal_type")
    if meal_type not in {"breakfast", "lunch", "dinner", "snack"}:
        meal_type = None
    totals = {
        "total_calories": _as_int(entry.get("total_calories")) or 0,
        "total_protein_g": _as_int(entry.get("total_protein_g")) or 0,
        "total_carbs_g": _as_int(entry.get("total_carbs_g")) or 0,
        "total_fat_g": _as_int(entry.get("total_fat_g")) or 0,
    }
    if not any(totals.values()) and items:
        for item in items:
            if not isinstance(item, dict):
                continue
            totals["total_calories"] += _as_int(item.get("calories")) or 0
            totals["total_protein_g"] += _as_int(item.get("protein_g")) or 0
            totals["total_carbs_g"] += _as_int(item.get("carbs_g")) or 0
            totals["total_fat_g"] += _as_int(item.get("fat_g")) or 0
    payload = {
        "client_id": client_id,
        "name": name,
        "meal_type": meal_type,
        "items": items[:40],
        **totals,
        "last_used_at": datetime.now(timezone.utc).isoformat(),
    }
    res = get_coaching_supabase().table("coaching_saved_meals").insert(payload).execute()
    if not res.data:
        raise RuntimeError("Failed to save meal")
    return res.data[0]


def delete_saved_meal(client_id: str, meal_id: str) -> bool:
    res = (
        get_coaching_supabase()
        .table("coaching_saved_meals")
        .delete()
        .eq("id", meal_id)
        .eq("client_id", client_id)
        .execute()
    )
    return bool(res.data)


def update_saved_meal(
    client_id: str, meal_id: str, entry: Mapping[str, Any]
) -> Optional[Dict[str, Any]]:
    """Replace name/items/totals on an existing saved meal."""
    name = str(entry.get("name") or "Saved meal").strip()[:120] or "Saved meal"
    items = entry.get("items") if isinstance(entry.get("items"), list) else []
    meal_type = entry.get("meal_type")
    if meal_type not in {"breakfast", "lunch", "dinner", "snack"}:
        meal_type = None
    totals = {
        "total_calories": _as_int(entry.get("total_calories")) or 0,
        "total_protein_g": _as_int(entry.get("total_protein_g")) or 0,
        "total_carbs_g": _as_int(entry.get("total_carbs_g")) or 0,
        "total_fat_g": _as_int(entry.get("total_fat_g")) or 0,
    }
    if not any(totals.values()) and items:
        for item in items:
            if not isinstance(item, dict):
                continue
            totals["total_calories"] += _as_int(item.get("calories")) or 0
            totals["total_protein_g"] += _as_int(item.get("protein_g")) or 0
            totals["total_carbs_g"] += _as_int(item.get("carbs_g")) or 0
            totals["total_fat_g"] += _as_int(item.get("fat_g")) or 0
    res = (
        get_coaching_supabase()
        .table("coaching_saved_meals")
        .update(
            {
                "name": name,
                "meal_type": meal_type,
                "items": items[:40],
                **totals,
            }
        )
        .eq("id", meal_id)
        .eq("client_id", client_id)
        .execute()
    )
    return res.data[0] if res.data else None


def touch_saved_meal(client_id: str, meal_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_saved_meals")
        .select("id, use_count")
        .eq("id", meal_id)
        .eq("client_id", client_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        return None
    use_count = int(rows[0].get("use_count") or 0) + 1
    res = (
        get_coaching_supabase()
        .table("coaching_saved_meals")
        .update(
            {
                "use_count": use_count,
                "last_used_at": datetime.now(timezone.utc).isoformat(),
            }
        )
        .eq("id", meal_id)
        .eq("client_id", client_id)
        .execute()
    )
    return res.data[0] if res.data else None


def _meal_plan_days(meal_plan: Any) -> int:
    if not isinstance(meal_plan, Mapping):
        return 0
    days = meal_plan.get("days")
    return len(days) if isinstance(days, list) else 0


def nutrition_status_from_row(row: Optional[Mapping[str, Any]]) -> Dict[str, Any]:
    """Compact nutrition readiness for coach program library rows."""
    if not row:
        return {
            "has_targets": False,
            "has_guidance": False,
            "has_meal_plan": False,
            "meal_plan_days": 0,
            "status": "none",
        }
    has_targets = bool(row.get("calories"))
    markdown = str(row.get("nutrition_markdown") or "").strip()
    has_guidance = bool(markdown)
    meal_plan_days = _meal_plan_days(row.get("meal_plan"))
    has_meal_plan = meal_plan_days > 0
    if has_meal_plan:
        status = "meal_plan"
    elif has_guidance:
        status = "guidance"
    elif has_targets:
        status = "targets"
    else:
        status = "none"
    return {
        "has_targets": has_targets,
        "has_guidance": has_guidance,
        "has_meal_plan": has_meal_plan,
        "meal_plan_days": meal_plan_days,
        "status": status,
    }


def list_nutrition_status_for_clients(client_ids: List[str]) -> Dict[str, Dict[str, Any]]:
    cleaned = [str(cid).strip() for cid in client_ids if str(cid).strip()]
    if not cleaned:
        return {}
    rows = (
        get_coaching_supabase()
        .table("coaching_nutrition_targets")
        .select(
            "client_id, calories, protein_g, carbs_g, fat_g, meals_per_day, "
            "nutrition_markdown, meal_plan, updated_at"
        )
        .in_("client_id", cleaned)
        .execute()
        .data
        or []
    )
    by_id = {str(row["client_id"]): row for row in rows if row.get("client_id")}
    return {cid: nutrition_status_from_row(by_id.get(cid)) for cid in cleaned}


def _nutrition_plan_payload_from_row(row: Mapping[str, Any]) -> Dict[str, Any]:
    return {
        key: row.get(key)
        for key in ("calories", "protein_g", "carbs_g", "fat_g", "water_oz", "steps", "meals_per_day")
        if row.get(key) is not None
    }


def _enrichment_status(row: Optional[Mapping[str, Any]]) -> str:
    """Coach UI status for background LLM enrichment of nutrition markdown."""
    if not row:
        return "none"
    source = str(row.get("source") or "").strip().lower()
    if source == "llm_generating":
        return "running"
    if source == "llm" and str(row.get("nutrition_markdown") or "").strip():
        return "completed"
    if str(row.get("nutrition_markdown") or "").strip():
        return "ready"
    return "none"


def ensure_nutrition_draft(client_id: str) -> Dict[str, Any]:
    """Ensure macros + intake-based markdown exist before the coach opens the editor."""
    client = _client_by_id(client_id)
    if not client:
        raise LookupError("client_not_found")
    ensure_targets(client_id, client=client)
    row = _read_targets_row(client_id) or {}
    markdown = str(row.get("nutrition_markdown") or "").strip()
    if markdown:
        return row

    snapshot = coaching_plan_delivery.build_snapshot_for_client(client_id)
    nutrition_plan, nutrition_markdown, document = coaching_plan_delivery._nutrition_fallback(snapshot)
    patch = {
        key: nutrition_plan.get(key)
        for key in ("calories", "protein_g", "carbs_g", "fat_g", "water_oz", "steps", "meals_per_day")
        if nutrition_plan.get(key) is not None
    }
    patch["nutrition_markdown"] = nutrition_markdown
    patch["nutrition_document"] = document
    return update_targets(client_id, patch, source="draft_fallback")


def should_queue_nutrition_enrichment(row: Optional[Mapping[str, Any]]) -> bool:
    if not row:
        return False
    source = str(row.get("source") or "").strip().lower()
    if source in _NUTRITION_LLM_SOURCES or source == "llm_generating":
        return False
    if source not in _ENRICHMENT_ELIGIBLE_SOURCES:
        return False
    return bool(str(row.get("nutrition_markdown") or "").strip())


def try_start_nutrition_enrichment(client_id: str) -> bool:
    """Claim a background LLM enrichment slot (idempotent across duplicate GETs)."""
    row = _read_targets_row(client_id) or {}
    if not should_queue_nutrition_enrichment(row):
        return False
    source = str(row.get("source") or "").strip().lower() or "auto"
    now = datetime.now(timezone.utc).isoformat()
    res = (
        get_coaching_supabase()
        .table("coaching_nutrition_targets")
        .update({"source": "llm_generating", "updated_at": now})
        .eq("client_id", client_id)
        .eq("source", source)
        .execute()
    )
    return bool(res.data)


def _finish_nutrition_enrichment_claim(
    client_id: str,
    patch: Mapping[str, Any],
    *,
    source: str,
) -> bool:
    """Conditionally finish/release an enrichment claim.

    ``source=llm_generating`` is the claim token. A coach edit changes the source
    to ``coach``, so the conditional update becomes a no-op instead of allowing
    a slow enrichment response to overwrite newer manual targets.
    """
    payload: Dict[str, Any] = {
        "source": source,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    for key in (
        "calories",
        "protein_g",
        "carbs_g",
        "fat_g",
        "water_oz",
        "steps",
        "meals_per_day",
    ):
        if key in patch and patch[key] is not None:
            value = _as_int(patch[key])
            if value is not None and value >= 0:
                payload[key] = value
    if "nutrition_markdown" in patch:
        payload["nutrition_markdown"] = (
            str(patch.get("nutrition_markdown") or "").strip() or None
        )
    if "nutrition_document" in patch:
        document = patch.get("nutrition_document")
        payload["nutrition_document"] = (
            nutrition_document.normalize_document(document)
            if isinstance(document, Mapping)
            else None
        )

    result = (
        get_coaching_supabase()
        .table("coaching_nutrition_targets")
        .update(payload)
        .eq("client_id", client_id)
        .eq("source", "llm_generating")
        .execute()
    )
    return bool(result.data)


def run_nutrition_llm_enrichment(client_id: str) -> None:
    """Background task: replace the intake draft with an LLM-authored nutrition plan."""
    row = _read_targets_row(client_id) or {}
    source = str(row.get("source") or "").strip().lower()
    if source in _NUTRITION_LLM_SOURCES:
        return
    if source != "llm_generating" and not try_start_nutrition_enrichment(client_id):
        return
    try:
        snapshot = coaching_plan_delivery.build_snapshot_for_client(client_id)
        nutrition_plan, nutrition_markdown, document = coaching_plan_delivery.generate_nutrition_plan(snapshot)
        patch = {
            key: nutrition_plan.get(key)
            for key in ("calories", "protein_g", "carbs_g", "fat_g", "water_oz", "steps", "meals_per_day")
            if nutrition_plan.get(key) is not None
        }
        patch["nutrition_markdown"] = nutrition_markdown.strip()
        patch["nutrition_document"] = document
        if not _finish_nutrition_enrichment_claim(client_id, patch, source="llm"):
            _LOG.info(
                "nutrition enrichment superseded by a newer edit for %s", client_id
            )
            return
        # Prefetch recipes so the coach sees them when opening Nutrition.
        try:
            prefetch_client_meal_plan(client_id)
        except Exception as meal_exc:  # noqa: BLE001
            _LOG.warning("post-enrichment meal prefetch failed for %s: %s", client_id, meal_exc)
    except Exception as exc:  # noqa: BLE001 - keep the intake draft on failure
        _LOG.warning("nutrition LLM enrichment failed for %s: %s", client_id, exc)
        try:
            _finish_nutrition_enrichment_claim(
                client_id, {}, source="draft_fallback"
            )
        except Exception:  # noqa: BLE001
            pass


_MEAL_PREFETCH_LOCKS: set[str] = set()


def client_meal_plan_needs_prefetch(client_id: str) -> bool:
    """True when macros exist but weekly recipes are missing/stale."""
    from app.services import coaching_nutrition_ai as nutrition_ai

    row = _read_targets_row(client_id) or {}
    plan = _nutrition_plan_payload_from_row(row)
    if not plan.get("calories"):
        return False
    # Don't fight an in-flight markdown enrichment.
    if str(row.get("source") or "").strip().lower() == "llm_generating":
        return False
    skeleton = _live_skeleton_from_row(row, plan)
    meal_plan = row.get("meal_plan") if isinstance(row.get("meal_plan"), Mapping) else None
    return nutrition_ai.is_meal_plan_dirty(
        plan=plan,
        skeleton=skeleton,
        fingerprint=str(row.get("meal_plan_fingerprint") or "") or None,
        meal_plan=meal_plan,
    )


def maybe_enqueue_client_meal_plan(client_id: str) -> bool:
    """Claim a background meal-recipe prefetch (idempotent)."""
    if client_id in _MEAL_PREFETCH_LOCKS:
        return False
    if not client_meal_plan_needs_prefetch(client_id):
        return False
    _MEAL_PREFETCH_LOCKS.add(client_id)
    return True


def prefetch_client_meal_plan(client_id: str) -> None:
    """Background entry: generate weekly recipes onto live targets if still dirty."""
    try:
        if not client_meal_plan_needs_prefetch(client_id) and client_id not in _MEAL_PREFETCH_LOCKS:
            return
        _MEAL_PREFETCH_LOCKS.add(client_id)
        generate_and_store_client_meal_plan(client_id)
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("client meal plan prefetch failed for %s: %s", client_id, exc)
    finally:
        _MEAL_PREFETCH_LOCKS.discard(client_id)


def _nutrition_model() -> str:
    return (os.environ.get("COACHING_NUTRITION_MODEL") or "gpt-4.1-mini").strip()


async def preview_nutrition_ai_edit(
    *,
    client_id: str,
    instruction: str,
    nutrition_markdown: str,
    nutrition_plan: Mapping[str, Any],
    client_context: Optional[str] = None,
) -> Dict[str, Any]:
    """Preview a natural-language edit to nutrition guidance (no writes)."""
    api_key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    if not api_key:
        raise RuntimeError("OPENAI_API_KEY is not configured")

    safe_context = (client_context or "").strip()[:12_000]
    safe_plan = json.dumps(dict(nutrition_plan), ensure_ascii=False)[:4_000]
    safe_markdown = nutrition_markdown.strip()[:30_000]
    payload = {
        "model": _nutrition_model(),
        "temperature": 0.35,
        "response_format": {"type": "json_object"},
        "messages": [
            {
                "role": "system",
                "content": (
                    "You edit fitness nutrition plans for FitFo coaches. Apply ONLY the coach's "
                    "requested change to the existing markdown plan. Respect food restrictions in "
                    "client context. Do not diagnose, prescribe treatment, or promise outcomes. "
                    "Return JSON only with keys: summary (string, 1-2 sentences), "
                    "nutrition_markdown (full updated markdown), nutrition_plan (object with any "
                    "changed macro keys among calories, protein_g, carbs_g, fat_g, water_oz, "
                    "steps, meals_per_day — omit unchanged keys), warnings (string array, may be empty)."
                ),
            },
            {
                "role": "user",
                "content": (
                    f"Client id: {client_id}\n"
                    f"Client context:\n{safe_context or '(none)'}\n\n"
                    f"Current macros: {safe_plan}\n\n"
                    f"Current nutrition plan markdown:\n{safe_markdown}\n\n"
                    f"Coach instruction:\n{instruction.strip()}"
                ),
            },
        ],
    }
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    async with httpx.AsyncClient(timeout=60.0) as client:
        response = await openai_retry.post_with_retries(
            lambda: client.post(_OPENAI_CHAT_URL, headers=headers, json=payload),
            log_label="nutrition_ai_edit",
            max_attempts=3,
        )
    if response.status_code >= 400:
        raise RuntimeError(f"OpenAI nutrition edit failed ({response.status_code})")
    content = (
        ((response.json().get("choices") or [{}])[0].get("message") or {}).get("content")
    )
    if not isinstance(content, str) or not content.strip():
        raise RuntimeError("OpenAI nutrition edit returned no content")
    parsed = json.loads(content)
    if not isinstance(parsed, dict):
        raise RuntimeError("OpenAI nutrition edit returned invalid JSON")

    proposed_markdown = str(parsed.get("nutrition_markdown") or "").strip()
    if not proposed_markdown:
        raise RuntimeError("OpenAI nutrition edit returned empty markdown")

    proposed_plan: Dict[str, Any] = {}
    raw_plan = parsed.get("nutrition_plan")
    if isinstance(raw_plan, Mapping):
        for key in ("calories", "protein_g", "carbs_g", "fat_g", "water_oz", "steps", "meals_per_day"):
            if raw_plan.get(key) is not None:
                proposed_plan[key] = raw_plan.get(key)

    warnings = parsed.get("warnings")
    if not isinstance(warnings, list):
        warnings = []
    warnings = [str(w).strip() for w in warnings if str(w).strip()]

    return {
        "summary": str(parsed.get("summary") or "Updated the nutrition plan.").strip(),
        "proposed_markdown": proposed_markdown,
        "proposed_plan": proposed_plan or None,
        "warnings": warnings,
        "model": _nutrition_model(),
    }


def preview_nutrition_ai_edit_sync(**kwargs: Any) -> Dict[str, Any]:
    return asyncio.run(preview_nutrition_ai_edit(**kwargs))


def maybe_enqueue_nutrition_enrichment(client_id: str) -> bool:
    """Return True when a background LLM enrichment job was claimed."""
    row = _read_targets_row(client_id) or {}
    if not should_queue_nutrition_enrichment(row):
        return False
    return try_start_nutrition_enrichment(client_id)


def _nutrition_document_for_row(
    row: Mapping[str, Any],
    *,
    client_id: str,
    client_name: str,
) -> Dict[str, Any]:
    stored = row.get("nutrition_document") if isinstance(row.get("nutrition_document"), Mapping) else None
    targets = _nutrition_plan_payload_from_row(row)
    markdown = str(row.get("nutrition_markdown") or "").strip() or None
    snapshot = None
    try:
        snapshot = coaching_plan_delivery.build_snapshot_for_client(client_id)
    except LookupError:
        snapshot = None
    return nutrition_document.resolve_document(
        stored_document=stored,
        markdown=markdown,
        snapshot=snapshot,
        targets=targets,
        client_name=client_name,
    )


def _live_skeleton_from_row(row: Mapping[str, Any], plan: Mapping[str, Any]) -> Dict[str, Any]:
    from app.services import coaching_nutrition_ai as nutrition_ai

    return nutrition_ai.skeleton_from_targets_row(row, plan)


def get_client_nutrition_plan(client_id: str) -> Dict[str, Any]:
    """Coach-facing nutrition plan read model (macros, guidance, weekly recipes)."""
    from app.services import coaching_nutrition_ai as nutrition_ai

    client = _client_by_id(client_id)
    if not client:
        raise LookupError("client_not_found")
    row = ensure_nutrition_draft(client_id)
    meal_plan = row.get("meal_plan") if isinstance(row.get("meal_plan"), Mapping) else None
    plan = _nutrition_plan_payload_from_row(row)
    skeleton = _live_skeleton_from_row(row, plan)
    fingerprint = row.get("meal_plan_fingerprint")
    client_name = str(client.get("preferred_name") or client.get("name") or "Client")
    document = _nutrition_document_for_row(row, client_id=client_id, client_name=client_name)
    return {
        "client_id": client_id,
        "client_name": client_name,
        "nutrition_plan": plan,
        "nutrition_document": document,
        "nutrition_markdown": str(row.get("nutrition_markdown") or "").strip() or None,
        "nutrition_skeleton": skeleton,
        "meal_plan": meal_plan,
        "meal_plan_fingerprint": str(fingerprint) if fingerprint else None,
        "meal_plan_dirty": nutrition_ai.is_meal_plan_dirty(
            plan=plan,
            skeleton=skeleton,
            fingerprint=str(fingerprint) if fingerprint else None,
            meal_plan=meal_plan,
        ),
        "status": nutrition_status_from_row(row),
        "constraints": _diet_constraints_from_intake(_latest_intake_row(client_id)),
        "enrichment_status": _enrichment_status(row),
    }


def generate_client_nutrition_plan(client_id: str) -> Dict[str, Any]:
    """Re-draft from intake and return immediately; LLM enrichment runs in the background."""
    ensure_nutrition_draft(client_id)
    snapshot = coaching_plan_delivery.build_snapshot_for_client(client_id)
    nutrition_plan, nutrition_markdown, document = coaching_plan_delivery._nutrition_fallback(snapshot)
    patch = {
        key: nutrition_plan.get(key)
        for key in ("calories", "protein_g", "carbs_g", "fat_g", "water_oz", "steps", "meals_per_day")
        if nutrition_plan.get(key) is not None
    }
    patch["nutrition_markdown"] = nutrition_markdown
    patch["nutrition_document"] = document
    update_targets(client_id, patch, source="draft_fallback")
    return get_client_nutrition_plan(client_id)


def update_client_nutrition_plan(
    client_id: str,
    *,
    nutrition_markdown: Optional[str] = None,
    nutrition_document_payload: Optional[Mapping[str, Any]] = None,
    nutrition_plan: Optional[Mapping[str, Any]] = None,
    nutrition_skeleton: Optional[Mapping[str, Any]] = None,
    clear_meal_plan_fingerprint: bool = False,
) -> Dict[str, Any]:
    from app.services import coaching_nutrition_ai as nutrition_ai

    client = _client_by_id(client_id)
    if not client:
        raise LookupError("client_not_found")
    patch: Dict[str, Any] = {}
    row = _read_targets_row(client_id) or {}
    targets = _nutrition_plan_payload_from_row(row)
    if nutrition_document_payload is not None:
        doc = nutrition_document.normalize_document(nutrition_document_payload, targets=targets)
        patch["nutrition_document"] = doc
        patch["nutrition_markdown"] = nutrition_document.render_markdown(doc)
    elif nutrition_markdown is not None:
        patch["nutrition_markdown"] = nutrition_markdown.strip()
        patch["nutrition_document"] = nutrition_document.parse_legacy_markdown(
            nutrition_markdown,
            targets=targets,
            fallback_title=f"Nutrition Plan for {client.get('preferred_name') or client.get('name') or 'Client'}",
        )
    macros_changed = False
    if nutrition_plan:
        for key in ("calories", "protein_g", "carbs_g", "fat_g", "water_oz", "steps", "meals_per_day"):
            if nutrition_plan.get(key) is not None:
                patch[key] = nutrition_plan.get(key)
                if key in ("calories", "protein_g", "carbs_g", "fat_g", "meals_per_day", "water_oz"):
                    macros_changed = True
    if patch:
        update_targets(client_id, patch, source="coach")

    live_update: Dict[str, Any] = {}
    if nutrition_skeleton is not None:
        mpd = None
        if nutrition_plan and nutrition_plan.get("meals_per_day") is not None:
            try:
                mpd = int(nutrition_plan["meals_per_day"])
            except (TypeError, ValueError):
                mpd = None
        live_update["nutrition_skeleton"] = nutrition_ai.normalize_skeleton(
            nutrition_skeleton, meals_per_day=mpd
        )
        clear_meal_plan_fingerprint = True
    if macros_changed or clear_meal_plan_fingerprint:
        live_update["meal_plan_fingerprint"] = None
    if live_update:
        live_update["updated_at"] = datetime.now(timezone.utc).isoformat()
        try:
            get_coaching_supabase().table("coaching_nutrition_targets").update(live_update).eq(
                "client_id", client_id
            ).execute()
        except Exception as exc:  # noqa: BLE001
            _LOG.warning("failed to update live nutrition skeleton for %s: %s", client_id, exc)
    review = get_client_nutrition_plan(client_id)
    _sync_ready_plan_job_nutrition(client_id, review)
    return review


async def preview_client_nutrition_agent(
    client_id: str,
    *,
    instruction: str,
    chat_history: Optional[Sequence[Mapping[str, str]]] = None,
    nutrition_plan: Optional[Mapping[str, Any]] = None,
    nutrition_skeleton: Optional[Mapping[str, Any]] = None,
    nutrition_notes: Optional[str] = None,
) -> Dict[str, Any]:
    """Preview-only structure agent against live client targets (no writes)."""
    from app.services import coaching_nutrition_ai as nutrition_ai

    plan = get_client_nutrition_plan(client_id)
    snapshot = coaching_plan_delivery.build_snapshot_for_client(client_id)
    result = await nutrition_ai.edit_nutrition_with_instruction(
        instruction=instruction,
        nutrition_plan=nutrition_plan if nutrition_plan is not None else plan.get("nutrition_plan"),
        nutrition_skeleton=nutrition_skeleton
        if nutrition_skeleton is not None
        else plan.get("nutrition_skeleton"),
        nutrition_notes=nutrition_notes
        if nutrition_notes is not None
        else (plan.get("nutrition_markdown") or ""),
        snapshot=snapshot if isinstance(snapshot, Mapping) else {},
        chat_history=chat_history,
    )
    return {
        "assistant_message": result.assistant_message,
        "summary": result.summary,
        "nutrition_plan": result.nutrition_plan,
        "nutrition_skeleton": result.nutrition_skeleton,
        "nutrition_notes": result.nutrition_notes,
        "warnings": result.warnings,
        "model": result.model,
        "fingerprint": result.fingerprint,
        "meal_plan_dirty": True,
    }


def apply_client_nutrition_agent(
    client_id: str,
    *,
    nutrition_plan: Mapping[str, Any],
    nutrition_skeleton: Mapping[str, Any],
    nutrition_notes: str,
) -> Dict[str, Any]:
    """Apply previewed macros/slots/notes to live targets; marks meal plan dirty."""
    return update_client_nutrition_plan(
        client_id,
        nutrition_markdown=nutrition_notes,
        nutrition_plan=dict(nutrition_plan),
        nutrition_skeleton=dict(nutrition_skeleton),
        clear_meal_plan_fingerprint=True,
    )


def generate_and_store_client_meal_plan(
    client_id: str,
    *,
    week_start: Optional[str] = None,
) -> Dict[str, Any]:
    """Synchronously generate weekly recipes onto live targets (coach agent path)."""
    from app.services import coaching_nutrition_ai as nutrition_ai

    client = _client_by_id(client_id)
    if not client:
        raise LookupError("client_not_found")
    row = ensure_nutrition_draft(client_id)
    plan = _nutrition_plan_payload_from_row(row)
    if not plan.get("calories"):
        raise RuntimeError("no_targets")
    skeleton = _live_skeleton_from_row(row, plan)
    intake_row = _latest_intake_row(client_id)
    meal_plan = build_week_meal_plan_payload(
        client_id=str(client_id),
        targets=plan,
        slots=nutrition_ai.slots_from_skeleton(skeleton),
        restrictions=_restrictions_from_intake(intake_row),
        week_start=week_start,
    )
    fp = nutrition_ai.fingerprint_for(plan, skeleton)
    now = datetime.now(timezone.utc).isoformat()
    get_coaching_supabase().table("coaching_nutrition_targets").update(
        {
            "meal_plan": meal_plan,
            "meal_plan_fingerprint": fp,
            "nutrition_skeleton": skeleton,
            "updated_at": now,
        }
    ).eq("client_id", client_id).execute()
    review = get_client_nutrition_plan(client_id)
    return {
        "status": "completed",
        "days": len(meal_plan.get("days") or []),
        "meal_plan": meal_plan,
        "meal_plan_fingerprint": fp,
        "nutrition_skeleton": skeleton,
        "plan": review,
    }


def generate_client_recipe(client_id: str, *, prompt: str) -> Dict[str, Any]:
    """Generate one cookable recipe from a prompt. Does not modify the meal plan."""
    client = _client_by_id(client_id)
    if not client:
        raise LookupError("client_not_found")
    row = ensure_nutrition_draft(client_id)
    plan = _nutrition_plan_payload_from_row(row)
    intake_row = _latest_intake_row(client_id)
    meal = meal_plan_ai.generate_recipe_from_prompt(
        prompt,
        targets=plan,
        restrictions=_restrictions_from_intake(intake_row),
    )
    return {"status": "completed", "meal": meal}


def reroll_client_meal(
    client_id: str,
    *,
    day: str,
    meal_id: Optional[str] = None,
    slot: Optional[str] = None,
) -> Dict[str, Any]:
    """Regenerate one live-plan meal and persist it without touching the week."""
    from app.services import coaching_nutrition_ai as nutrition_ai

    client = _client_by_id(client_id)
    if not client:
        raise LookupError("client_not_found")
    row = ensure_nutrition_draft(client_id)
    current_meal_plan = row.get("meal_plan")
    if not isinstance(current_meal_plan, Mapping) or not current_meal_plan.get("days"):
        raise ValueError("meal_plan_missing")
    plan = _nutrition_plan_payload_from_row(row)
    skeleton = _live_skeleton_from_row(row, plan)
    intake_row = _latest_intake_row(client_id)
    next_meal_plan, next_meal = meal_plan_ai.reroll_week_meal(
        current_meal_plan,
        targets=plan,
        slots=nutrition_ai.slots_from_skeleton(skeleton),
        restrictions=_restrictions_from_intake(intake_row),
        day=day,
        meal_id=meal_id,
        slot=slot,
    )
    next_meal_plan["generated_at"] = datetime.now(timezone.utc).isoformat()
    fp = nutrition_ai.fingerprint_for(plan, skeleton)
    get_coaching_supabase().table("coaching_nutrition_targets").update(
        {
            "meal_plan": next_meal_plan,
            "meal_plan_fingerprint": fp,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
    ).eq("client_id", client_id).execute()
    review = get_client_nutrition_plan(client_id)
    return {
        "status": "completed",
        "meal": next_meal,
        "meal_plan": next_meal_plan,
        "meal_plan_fingerprint": fp,
        "plan": review,
    }


def _sync_ready_plan_job_nutrition(client_id: str, plan: Mapping[str, Any]) -> None:
    """Keep the latest ready plan job in sync with live coach edits."""
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_plan_jobs")
            .select("id")
            .eq("client_id", client_id)
            .eq("status", "ready")
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        _LOG.warning("sync ready job nutrition: list failed client=%s", client_id, exc_info=True)
        return
    if not rows:
        return
    job_id = rows[0].get("id")
    if not job_id:
        return
    patch: Dict[str, Any] = {
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    if plan.get("nutrition_plan") is not None:
        patch["nutrition_plan"] = plan.get("nutrition_plan")
    if plan.get("nutrition_markdown") is not None:
        patch["nutrition_markdown"] = plan.get("nutrition_markdown")
    if plan.get("meal_plan") is not None:
        patch["meal_plan"] = plan.get("meal_plan")
    try:
        get_coaching_supabase().table("coaching_plan_jobs").update(patch).eq(
            "id", job_id
        ).execute()
    except Exception:
        _LOG.warning(
            "sync ready job nutrition: update failed job=%s", job_id, exc_info=True
        )


def send_client_nutrition_plan(client_id: str) -> Dict[str, Any]:
    """Mark nutrition as delivered to the client (push notification)."""
    from app.services import coaching_notifications

    client = _client_by_id(client_id)
    if not client:
        raise LookupError("client_not_found")
    plan = get_client_nutrition_plan(client_id)
    if plan["status"]["status"] == "none":
        raise ValueError("nutrition_plan_empty")
    _sync_ready_plan_job_nutrition(client_id, plan)
    profile_id = str(client.get("profile_id") or "").strip()
    if profile_id:
        coaching_notifications.notify_client_nutrition_ready(
            profile_id=profile_id,
            client_id=client_id,
        )
    return {"ok": True, "plan": plan}


def _slots_for(meals_per_day: int) -> List[str]:
    return _SLOT_TEMPLATES.get(meals_per_day, ["breakfast", "lunch", "dinner"])


def _restrictions_from_intake(intake_row: Optional[Mapping[str, Any]]) -> List[str]:
    if not intake_row:
        return []
    raw = intake_row.get("food_restrictions")
    if not isinstance(raw, list):
        return []
    return [str(x).strip() for x in raw if str(x).strip()]


def build_week_meal_plan_payload(
    *,
    client_id: str,
    targets: Mapping[str, Any],
    slots: Optional[List[str]] = None,
    restrictions: Optional[List[str]] = None,
    week_start: Optional[str] = None,
) -> Dict[str, Any]:
    """Build a Hub-shaped weekly meal_plan dict without persisting.

    Prefer fitfo-planner when configured (Culin + Layer1). Fall back to
    in-process meal_plan_ai (Culin port). Raises RuntimeError if neither path
    can produce recipes.
    """
    if not targets.get("calories"):
        raise RuntimeError("no_targets")

    week = week_start or _today_iso()
    slot_list = list(slots) if slots else _slots_for(_DEFAULT_MEALS_PER_DAY)
    if not slot_list:
        slot_list = _slots_for(3)
    restrict = list(restrictions or [])

    # Coach review needs a synchronous payload. Prefer the in-process Culin
    # port (OpenAI recipes when configured, staples fallback otherwise). The
    # async fitfo-planner path remains available via generate_meal_plan().
    try:
        plan = meal_plan_ai.build_week_plan(
            targets=targets,
            slots=slot_list,
            restrictions=restrict,
            week_start=week,
            client_id=str(client_id),
        )
        return {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "days": plan.get("days") or [],
            "source": plan.get("source")
            or ("fitfo_ai" if meal_plan_ai.is_configured() else "staples_fallback"),
        }
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("build_week_meal_plan_payload failed for %s: %s", client_id, exc)
        raise RuntimeError(f"meal_plan_generation_failed:{exc}") from exc


def generate_meal_plan_local(client_id: str, *, week_start: Optional[str] = None) -> Dict[str, Any]:
    """Generate + persist a weekly meal plan in-process (the Culin port).

    Blocking (a few LLM calls); run it from a background task. Used whenever
    fitfo-planner isn't deployed so clients still get full plans.
    """
    from app.services import coaching_nutrition_ai as nutrition_ai

    client = _client_by_id(client_id)
    if not client:
        return {"status": "error", "reason": "client_not_found"}
    targets = ensure_targets(client_id, client=client) or {}
    if not targets.get("calories"):
        return {"status": "error", "reason": "no_targets"}

    intake_row = _latest_intake_row(client_id)
    week = week_start or _today_iso()
    plan = _nutrition_plan_payload_from_row(targets)
    skeleton = _live_skeleton_from_row(targets, plan)
    slots = nutrition_ai.slots_from_skeleton(skeleton)

    try:
        meal_plan = build_week_meal_plan_payload(
            client_id=str(client_id),
            targets=targets,
            slots=slots,
            restrictions=_restrictions_from_intake(intake_row),
            week_start=week,
        )
    except RuntimeError as exc:
        return {"status": "error", "reason": str(exc)}
    fp = nutrition_ai.fingerprint_for(plan, skeleton)
    try:
        get_coaching_supabase().table("coaching_nutrition_targets").update(
            {
                "meal_plan": meal_plan,
                "meal_plan_fingerprint": fp,
                "nutrition_skeleton": skeleton,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            }
        ).eq("client_id", client_id).execute()
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("failed to store local meal plan for %s: %s", client_id, exc)
        return {"status": "error", "reason": "store_failed"}
    return {"status": "completed", "days": len(meal_plan["days"]), "meal_plan_fingerprint": fp}


def generate_meal_plan(client_id: str, *, week_start: Optional[str] = None) -> Dict[str, Any]:
    """Kick off a weekly meal-plan generation (best effort).

    Prefers the fitfo-planner service when configured (Layer1 re-scoring);
    otherwise reports ``local`` so the caller schedules
    :func:`generate_meal_plan_local` in the background.
    """
    client = _client_by_id(client_id)
    if not client:
        return {"status": "error", "reason": "client_not_found"}

    targets = ensure_targets(client_id, client=client) or {}
    if not targets.get("calories"):
        return {"status": "error", "reason": "no_targets"}

    if not fitfo_planner.is_configured():
        if not meal_plan_ai.is_configured():
            return {"status": "skipped", "reason": "planner_not_configured"}
        return {"status": "local"}

    intake_row = _latest_intake_row(client_id)
    meals_per_day = _meals_per_day_from_intake(intake_row)
    slots = _slots_for(meals_per_day)
    week = week_start or _today_iso()

    restrictions = _restrictions_from_intake(intake_row)

    days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    weekly_program = {
        "week_start": week,
        "days": [
            {
                "day": d,
                "meals": [
                    {"meal_id": f"{client_id}-{week}-{d}-{slot}-{i}", "slot": slot}
                    for i, slot in enumerate(slots)
                ],
            }
            for d in days
        ],
    }

    planner_client = {
        "client_id": str(client_id),
        "targets": {
            "calories": targets["calories"],
            "protein_g": targets["protein_g"],
            "carbs_g": targets["carbs_g"],
            "fat_g": targets["fat_g"],
            "water_oz": targets.get("water_oz"),
            "goals_policy_version": fitfo_planner.goals_policy_version(),
        },
        "meals_per_day": meals_per_day,
        "food_restrictions": restrictions,
        "weekly_programs": [weekly_program],
    }

    try:
        accepted = fitfo_planner.submit_plan([planner_client], idempotency_key=f"{client_id}:{week}")
    except fitfo_planner.PlannerError as exc:
        _LOG.info("meal plan submit failed for %s: %s", client_id, exc)
        return {"status": "error", "reason": str(exc)}

    if not accepted:
        return {"status": "skipped", "reason": "planner_not_configured"}
    return {"status": "queued", "job_id": accepted.get("job_id")}


def store_meal_plan_result(client_id: str, result: Mapping[str, Any]) -> bool:
    """Persist a completed fitfo-planner result onto the client's targets row."""
    from app.services import coaching_nutrition_ai as nutrition_ai

    clients = result.get("clients") or []
    match = next((c for c in clients if str(c.get("client_id")) == str(client_id)), None)
    if not match:
        return False
    meal_plan = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "days": match.get("days") or [],
    }
    row = _read_targets_row(client_id) or {}
    plan = _nutrition_plan_payload_from_row(row)
    skeleton = _live_skeleton_from_row(row, plan)
    fp = nutrition_ai.fingerprint_for(plan, skeleton)
    try:
        get_coaching_supabase().table("coaching_nutrition_targets").update(
            {
                "meal_plan": meal_plan,
                "meal_plan_fingerprint": fp,
                "nutrition_skeleton": skeleton,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            }
        ).eq("client_id", client_id).execute()
        return True
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("failed to store meal plan for %s: %s", client_id, exc)
        return False


def await_and_store_meal_plan(client_id: str, job_id: str) -> None:
    """Background helper — poll fitfo-planner and persist the weekly recipes."""
    result = fitfo_planner.wait_for_plan(job_id)
    if result:
        store_meal_plan_result(client_id, result)
