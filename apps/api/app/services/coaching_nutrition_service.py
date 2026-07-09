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
from app.data.nutrition_staples import NUTRITION_STAPLES

_LOG = logging.getLogger(__name__)


def _today_iso() -> str:
    """Current UTC date as an ISO ``YYYY-MM-DD`` string."""
    return datetime.now(timezone.utc).date().isoformat()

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


def _compute_targets(
    client_id: str,
    client: Mapping[str, Any],
    *,
    tier: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Compute daily targets from the client's intake snapshot.

    Uses the shared diet math as the single source of truth: Mifflin-St Jeor BMR
    × 1.465 maintenance, shifted ±500 by the goal's cut/maintain/bulk tier;
    protein 0.9 g/lb, fat 0.3 g/lb, carbohydrate fills the rest. ``tier`` pins a
    coach-chosen cut/maintain/bulk instead of the goal-derived default.
    """
    profile_id = client.get("profile_id")
    intake_row = _latest_intake_row(client_id)
    if not profile_id or not intake_row:
        return None

    from app.services import coaching_client
    from app.services import coaching_nutrition as nutrition

    intake = coaching_client._intake_dict_from_row(intake_row, dict(client))
    snapshot = coaching_plan_delivery.build_context_snapshot(
        profile_id=str(profile_id), client=dict(client), intake=intake
    )
    meals_per_day = _meals_per_day_from_intake(intake_row)

    ctp_profile = coaching_plan_delivery.ctp.build_client_training_profile(snapshot)
    est = nutrition.estimate_targets_for_profile(ctp_profile, tier=tier)

    try:
        weight_lbs = float((ctp_profile.body_data or {}).get("weight_lbs") or 0)
    except (TypeError, ValueError):
        weight_lbs = 0.0
    water_oz = round(max(70.0, weight_lbs * 0.5)) if weight_lbs > 0 else 64

    return {
        "client_id": client_id,
        "calories": est.target_calories,
        "protein_g": est.protein_g,
        "carbs_g": est.carbs_g,
        "fat_g": est.fat_g,
        "water_oz": water_oz,
        "steps": _DEFAULT_STEPS,
        "meals_per_day": meals_per_day,
        "goal_tier": est.tier,
        "maintenance_calories": est.maintenance_calories,
        "bmr": est.bmr,
    }


def _as_int(value: Any) -> Optional[int]:
    try:
        return int(round(float(value)))
    except (TypeError, ValueError):
        return None


def _persist_targets(
    client_id: str,
    computed: Mapping[str, Any],
    *,
    source: str,
    existing: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    """Upsert a computed targets row, preserving a coach's free-text approach."""
    payload: Dict[str, Any] = {
        "client_id": client_id,
        "calories": computed["calories"],
        "protein_g": computed["protein_g"],
        "carbs_g": computed["carbs_g"],
        "fat_g": computed["fat_g"],
        "water_oz": computed["water_oz"],
        "steps": computed["steps"],
        "meals_per_day": computed["meals_per_day"],
        "goal_tier": computed.get("goal_tier"),
        "maintenance_calories": computed.get("maintenance_calories"),
        "bmr": computed.get("bmr"),
        "source": source,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    if existing and existing.get("approach") is not None:
        payload.setdefault("approach", existing.get("approach"))
    try:
        res = get_coaching_supabase().table("coaching_nutrition_targets").upsert(
            payload, on_conflict="client_id"
        ).execute()
        if res.data:
            return res.data[0]
    except Exception as exc:  # noqa: BLE001 - reads must not fail on a write hiccup
        _LOG.warning("failed to persist nutrition targets for %s: %s", client_id, exc)
    return {**payload}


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
    return _persist_targets(client_id, computed, source="auto", existing=existing)


def recompute_targets(
    client_id: str,
    *,
    tier: Optional[str] = None,
    force: bool = False,
    source: str = "auto",
    client: Optional[Mapping[str, Any]] = None,
) -> Optional[Dict[str, Any]]:
    """Recompute + persist daily targets from the latest intake.

    Called when a client (re)submits their intake so the diet reflects their
    current body stats + goal. Manually adjusted rows (``source`` of ``coach`` or
    ``manual``) are left untouched unless ``force`` is set or an explicit ``tier``
    override is requested (a coach changing the cut/maintain/bulk tier).
    """
    existing = _read_targets_row(client_id)
    if (
        not force
        and tier is None
        and existing
        and str(existing.get("source") or "auto") in {"manual", "coach"}
    ):
        return existing

    resolved = client or _client_by_id(client_id)
    if not resolved:
        return existing
    computed = _compute_targets(client_id, resolved, tier=tier)
    if not computed or not computed.get("calories"):
        return existing
    return _persist_targets(client_id, computed, source=source, existing=existing)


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

    results: List[Dict[str, Any]] = []
    try:
        rows = (
            get_coaching_supabase()
            .rpc("food_search_tsv", {"p_query": cleaned, "p_limit": limit})
            .execute()
            .data
            or []
        )
        results = [_serialize_food(row) for row in rows]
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


def update_targets(client_id: str, patch: Mapping[str, Any], *, source: str = "manual") -> Dict[str, Any]:
    existing = ensure_targets(client_id) or {}
    payload: Dict[str, Any] = {
        "client_id": client_id,
        # A manual edit (client or coach) pins the row so an intake re-submit
        # won't recompute over it.
        "source": source,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    for key in ("calories", "protein_g", "carbs_g", "fat_g", "water_oz", "steps", "meals_per_day"):
        if key in patch and patch[key] is not None:
            value = _as_int(patch[key])
            if value is not None and value >= 0:
                payload[key] = value
    if patch.get("goal_tier") in ("cut", "maintain", "bulk"):
        payload["goal_tier"] = patch["goal_tier"]
    merged = {**existing, **payload}
    res = get_coaching_supabase().table("coaching_nutrition_targets").upsert(
        merged, on_conflict="client_id"
    ).execute()
    return res.data[0] if res.data else merged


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
    the_date = on_date or _today_iso()
    safe_steps = max(0, int(steps))
    safe_source = source if source in {"manual", "apple_health", "google_fit"} else "manual"
    get_coaching_supabase().table("coaching_steps_logs").upsert(
        {
            "client_id": client_id,
            "date": the_date,
            "steps": safe_steps,
            "source": safe_source,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        },
        on_conflict="client_id,date",
    ).execute()
    return {"steps": safe_steps, "source": safe_source}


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
        .select("id, date, meal_name, meal_type, food_name, portion_g, portion_label, "
                "protein_g, carbs_g, fat_g, calories, notes, logged_at")
        .eq("client_id", client_id)
        .eq("date", the_date)
        .order("logged_at", desc=False)
        .execute()
        .data
        or []
    )


def _targets_payload(row: Mapping[str, Any]) -> Dict[str, Any]:
    return {
        "calories": row.get("calories"),
        "protein_g": row.get("protein_g"),
        "carbs_g": row.get("carbs_g"),
        "fat_g": row.get("fat_g"),
        "water_oz": row.get("water_oz"),
        "steps": row.get("steps"),
        "goal_tier": row.get("goal_tier"),
        "maintenance_calories": row.get("maintenance_calories"),
    }


def _build_recommended_targets(
    client_id: str,
    client: Mapping[str, Any],
) -> Optional[Dict[str, Dict[str, Any]]]:
    """Cut / maintain / bulk presets from intake body data."""
    out: Dict[str, Dict[str, Any]] = {}
    for tier in ("cut", "maintain", "bulk"):
        computed = _compute_targets(client_id, client, tier=tier)
        if computed:
            out[tier] = _targets_payload(computed)
    return out or None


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

    return {
        "enabled": support in _MEAL_PLAN_OPT_INS or bool(targets.get("calories")),
        "wants_meal_plan": support in _MEAL_PLAN_OPT_INS,
        "targets": _targets_payload(targets) if targets else None,
        "recommended_targets": _build_recommended_targets(client_id, client) if client else None,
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


# ── Coach-facing diet view ────────────────────────────────────────────────
# The coach's Diet tab in the program editor: read a client's computed macros +
# cut/maintain/bulk anchors and the dietary constraints they entered at intake,
# and let the coach pin a tier or override the numbers.

def _verify_coach_owns_client(coach_id: str, client_id: str) -> Dict[str, Any]:
    rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, coach_id, profile_id, name, preferred_name, status")
        .eq("id", client_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise LookupError("client_not_found")
    row = rows[0]
    if str(row.get("coach_id") or "") != str(coach_id):
        raise PermissionError("not_your_client")
    return row


def _diet_constraints_from_intake(intake_row: Optional[Mapping[str, Any]]) -> Dict[str, Any]:
    """Pull the client's dietary picture out of their latest intake row."""
    if not intake_row:
        return {}
    extra = intake_row.get("extra") if isinstance(intake_row.get("extra"), dict) else {}

    def _clean(value: Any) -> List[str]:
        if not isinstance(value, list):
            return []
        out: List[str] = []
        for item in value:
            token = str(item).strip()
            if token and token.lower() != "none" and token not in out:
                out.append(token)
        return out

    def _text(*values: Any) -> Optional[str]:
        for value in values:
            token = str(value or "").strip()
            if token:
                return token
        return None

    return {
        "allergies": _clean(extra.get("allergies")),
        "allergy_notes": _text(extra.get("allergy_notes")),
        "dietary_restrictions": _clean(extra.get("dietary_restrictions")) or _clean(intake_row.get("food_restrictions")),
        "diet_notes": _text(extra.get("diet_notes")),
        "foods_avoid": _text(extra.get("foods_avoid"), intake_row.get("food_dislikes")),
        "medical_conditions": _clean(extra.get("medical_conditions")),
        "medical_notes": _text(extra.get("medical_notes")),
        "supplements": _clean(extra.get("supplements")),
        "supplement_notes": _text(extra.get("supplement_notes")),
        "sex": intake_row.get("sex"),
        "age": intake_row.get("age"),
        "height_in": intake_row.get("height_in"),
        "weight_lbs": intake_row.get("weight_lbs"),
        "primary_goal": intake_row.get("primary_goal"),
    }


def get_coach_client_diet(coach_id: str, client_id: str) -> Dict[str, Any]:
    """The coach's Diet view for one client."""
    client = _verify_coach_owns_client(coach_id, client_id)
    targets = ensure_targets(client_id, client=client) or {}
    intake_row = _latest_intake_row(client_id)

    maintenance = _as_int(targets.get("maintenance_calories"))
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
        "goal_tier": targets.get("goal_tier") or "maintain",
        "maintenance_calories": maintenance,
        "bmr": _as_int(targets.get("bmr")),
        "cut_calories": (maintenance - 500) if maintenance else None,
        "bulk_calories": (maintenance + 500) if maintenance else None,
        "source": targets.get("source") or "auto",
        "constraints": _diet_constraints_from_intake(intake_row),
    }


def set_coach_client_diet(
    coach_id: str,
    client_id: str,
    *,
    tier: Optional[str] = None,
    calories: Optional[int] = None,
    protein_g: Optional[int] = None,
    carbs_g: Optional[int] = None,
    fat_g: Optional[int] = None,
) -> Dict[str, Any]:
    """Coach adjusts a client's diet: pin the cut/maintain/bulk tier (recomputes
    the macro split) and/or override explicit macro numbers. All coach edits pin
    the row so a later intake re-submit won't recompute over them."""
    client = _verify_coach_owns_client(coach_id, client_id)

    if tier in ("cut", "maintain", "bulk"):
        recompute_targets(client_id, tier=tier, force=True, source="coach", client=client)

    macro_patch = {
        key: value
        for key, value in {
            "calories": calories,
            "protein_g": protein_g,
            "carbs_g": carbs_g,
            "fat_g": fat_g,
        }.items()
        if value is not None
    }
    if macro_patch:
        update_targets(client_id, macro_patch, source="coach")

    return get_coach_client_diet(coach_id, client_id)
