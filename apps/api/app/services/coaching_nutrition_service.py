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

import logging
from datetime import date, datetime, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services import coaching_plan_delivery, fitfo_planner
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

# nutrition_support values that mean "build me recipes", not just macro targets.
_MEAL_PLAN_OPT_INS = frozenset({"nutrition_plan"})
_DEFAULT_MEALS_PER_DAY = 3
_DEFAULT_STEPS = 8000

_SLOT_TEMPLATES: Dict[int, List[str]] = {
    1: ["dinner"],
    2: ["lunch", "dinner"],
    3: ["breakfast", "lunch", "dinner"],
    4: ["breakfast", "lunch", "snack", "dinner"],
    5: ["breakfast", "snack", "lunch", "snack", "dinner"],
    6: ["breakfast", "snack", "lunch", "snack", "dinner", "snack"],
}


def _client_by_id(client_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, coach_id, profile_id, status")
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
    fallback_targets, _ = coaching_plan_delivery._nutrition_fallback(snapshot)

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
        "water_oz": _as_int(targets.get("water_oz")) or 64,
        "steps": _DEFAULT_STEPS,
        "meals_per_day": meals_per_day,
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


def _today_iso() -> str:
    return date.today().isoformat()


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
        .select("id, date, meal_name, meal_type, food_name, portion_g, portion_label, "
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

    return {
        "enabled": support in _MEAL_PLAN_OPT_INS or bool(targets.get("calories")),
        "wants_meal_plan": support in _MEAL_PLAN_OPT_INS,
        "targets": {
            "calories": targets.get("calories"),
            "protein_g": targets.get("protein_g"),
            "carbs_g": targets.get("carbs_g"),
            "fat_g": targets.get("fat_g"),
            "water_oz": targets.get("water_oz"),
            "steps": targets.get("steps"),
        } if targets else None,
        "meals_per_day": targets.get("meals_per_day"),
        "meal_plan": meal_plan,
        "today": {
            "date": the_date,
            "totals": _sum_logs(logs),
            "logs": logs,
        },
    }


def log_meal(client_id: str, entry: Mapping[str, Any]) -> Dict[str, Any]:
    """Insert a food/meal log entry for the client."""
    payload: Dict[str, Any] = {
        "client_id": client_id,
        "date": str(entry.get("date") or _today_iso())[:10],
    }
    for key in ("meal_name", "meal_type", "food_id", "food_name", "portion_label", "notes"):
        value = entry.get(key)
        if value is not None and str(value).strip():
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

    res = get_coaching_supabase().table("coaching_nutrition_logs").insert(payload).execute()
    if not res.data:
        raise RuntimeError("Failed to save nutrition log")
    return res.data[0]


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


def _slots_for(meals_per_day: int) -> List[str]:
    return _SLOT_TEMPLATES.get(meals_per_day, ["breakfast", "lunch", "dinner"])


def generate_meal_plan(client_id: str, *, week_start: Optional[str] = None) -> Dict[str, Any]:
    """Kick off a weekly meal-plan generation via fitfo-planner (best effort).

    Returns a status dict. When fitfo-planner isn't configured this is a no-op
    that reports ``skipped`` so callers/UI can degrade to macros-only.
    """
    if not fitfo_planner.is_configured():
        return {"status": "skipped", "reason": "planner_not_configured"}

    client = _client_by_id(client_id)
    if not client:
        return {"status": "error", "reason": "client_not_found"}

    targets = ensure_targets(client_id, client=client) or {}
    if not targets.get("calories"):
        return {"status": "error", "reason": "no_targets"}

    intake_row = _latest_intake_row(client_id)
    meals_per_day = _meals_per_day_from_intake(intake_row)
    slots = _slots_for(meals_per_day)
    week = week_start or _today_iso()

    restrictions: List[str] = []
    if intake_row:
        raw = intake_row.get("food_restrictions")
        if isinstance(raw, list):
            restrictions = [str(x).strip() for x in raw if str(x).strip()]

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
    clients = result.get("clients") or []
    match = next((c for c in clients if str(c.get("client_id")) == str(client_id)), None)
    if not match:
        return False
    meal_plan = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "days": match.get("days") or [],
    }
    try:
        get_coaching_supabase().table("coaching_nutrition_targets").update(
            {"meal_plan": meal_plan, "updated_at": datetime.now(timezone.utc).isoformat()}
        ).eq("client_id", client_id).execute()
        return True
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("failed to store meal plan for %s: %s", client_id, exc)
        return False
