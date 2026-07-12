"""Coach nutrition agent: NL edit of macros, meal slots, and thin guidance notes.

Preview-only pipeline (mirrors coaching_program_ai.edit_program_with_instruction).
The model proposes structure; deterministic Python validates and clamps. Recipe
bodies are never invented here — Culin / meal_plan_ai fills those separately.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
from dataclasses import dataclass, field
from typing import Any, Dict, List, Mapping, Optional, Sequence

import httpx

from app.services import openai_retry

OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
DEFAULT_MODEL = "gpt-4.1-mini"

_LOG = logging.getLogger(__name__)

_WEEK_DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
_LEGAL_SLOTS = frozenset(
    {
        "breakfast",
        "lunch",
        "dinner",
        "snack",
        "pre_workout",
        "post_workout",
    }
)

_SLOT_TEMPLATES: Dict[int, List[str]] = {
    1: ["dinner"],
    2: ["lunch", "dinner"],
    3: ["breakfast", "lunch", "dinner"],
    4: ["breakfast", "lunch", "snack", "dinner"],
    5: ["breakfast", "snack", "lunch", "snack", "dinner"],
    6: ["breakfast", "snack", "lunch", "snack", "dinner", "snack"],
    7: ["breakfast", "snack", "lunch", "pre_workout", "post_workout", "dinner", "snack"],
}

_MACRO_KEYS = ("calories", "protein_g", "carbs_g", "fat_g", "water_oz", "meals_per_day")

_SYSTEM_PROMPT = (
    "You are FitFo's nutrition planning agent for fitness coaches. "
    "Edit the client's daily macro targets, meal-slot layout, and short guidance notes "
    "from the coach's plain-English instruction. "
    "Respect food restrictions. Do not diagnose or give medical advice. "
    "Do NOT invent recipes or ingredient lists — only structure (macros, slots, notes). "
    "Return ONLY valid JSON matching the schema. Do not mention AI."
)

_SCHEMA_BLOCK = """\
Return ONLY a JSON object:
{
  "assistant_message": string,   // 1-2 sentences for the coach chat
  "summary": string,             // short change summary
  "nutrition_plan": {
    "calories": number,
    "protein_g": number,
    "carbs_g": number,
    "fat_g": number,
    "water_oz": number,
    "meals_per_day": number      // 1-7
  },
  "nutrition_skeleton": {
    "meals_per_day": number,
    "days": [
      {
        "day": "mon"|"tue"|"wed"|"thu"|"fri"|"sat"|"sun",
        "meals": [ { "slot": string, "focus": string|null } ]
      }
    ]
  },
  "nutrition_notes": string      // short markdown: timing, groceries, disclaimer
}
"""


class NutritionAgentError(RuntimeError):
    """Unrecoverable nutrition agent failure."""


@dataclass
class NutritionEditResult:
    assistant_message: str
    summary: str
    nutrition_plan: Dict[str, Any]
    nutrition_skeleton: Dict[str, Any]
    nutrition_notes: str
    warnings: List[str] = field(default_factory=list)
    model: Optional[str] = None
    fingerprint: str = ""


def slots_for_meals_per_day(meals_per_day: int) -> List[str]:
    n = max(1, min(7, int(meals_per_day or 3)))
    return list(_SLOT_TEMPLATES.get(n, _SLOT_TEMPLATES[3]))


def default_skeleton(meals_per_day: int = 3) -> Dict[str, Any]:
    slots = slots_for_meals_per_day(meals_per_day)
    return {
        "meals_per_day": len(slots),
        "days": [
            {
                "day": day,
                "meals": [{"slot": slot, "focus": None} for slot in slots],
            }
            for day in _WEEK_DAYS
        ],
    }


def default_notes(plan: Mapping[str, Any], restrictions: Sequence[str]) -> str:
    calories = plan.get("calories") or "—"
    protein = plan.get("protein_g") or "—"
    carbs = plan.get("carbs_g") or "—"
    fat = plan.get("fat_g") or "—"
    restrict = ", ".join(str(x) for x in restrictions if str(x).strip()) or "none noted"
    return f"""# Nutrition guidance

## Daily targets
- **Calories:** {calories} kcal
- **Protein:** {protein} g · **Carbs:** {carbs} g · **Fat:** {fat} g

## Meal timing
Anchor protein across meals. On training days, include carbs around the session. On rest days, keep protein steady and adjust carbs to hunger.

## Grocery ideas
- Proteins: chicken, turkey, lean beef, eggs, Greek yogurt, tofu
- Carbs: rice, potatoes, oats, fruit
- Fats: olive oil, avocado, nuts
- Produce: leafy greens, mixed vegetables

## Notes
- Food restrictions: {restrict}
- General fitness nutrition guidance — not medical advice.
"""


def fingerprint_for(plan: Mapping[str, Any], skeleton: Mapping[str, Any]) -> str:
    """Stable hash of macros + slot layout used to detect dirty meal plans."""
    payload = {
        "calories": _num(plan.get("calories")),
        "protein_g": _num(plan.get("protein_g")),
        "carbs_g": _num(plan.get("carbs_g")),
        "fat_g": _num(plan.get("fat_g")),
        "water_oz": _num(plan.get("water_oz")),
        "meals_per_day": _num(plan.get("meals_per_day") or skeleton.get("meals_per_day")),
        "skeleton": _skeleton_signature(skeleton),
    }
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def is_meal_plan_dirty(
    *,
    plan: Mapping[str, Any] | None,
    skeleton: Mapping[str, Any] | None,
    fingerprint: str | None,
    meal_plan: Mapping[str, Any] | None,
) -> bool:
    if not meal_plan or not isinstance(meal_plan, Mapping):
        return True
    days = meal_plan.get("days")
    if not isinstance(days, list) or not days:
        return True
    if not fingerprint:
        return True
    current = fingerprint_for(plan or {}, skeleton or default_skeleton(3))
    return current != str(fingerprint)


def normalize_plan(plan: Mapping[str, Any] | None, *, meals_per_day: Optional[int] = None) -> Dict[str, Any]:
    base = dict(plan) if isinstance(plan, Mapping) else {}
    calories = _clamp_int(base.get("calories"), 1200, 6000, 2200)
    protein = _clamp_int(base.get("protein_g"), 60, 400, 160)
    fat = _clamp_int(base.get("fat_g"), 30, 200, 60)
    carbs = base.get("carbs_g")
    if carbs is None:
        carbs = max(80, round((calories - protein * 4 - fat * 9) / 4))
    carbs = _clamp_int(carbs, 40, 800, 220)
    water = _clamp_int(base.get("water_oz"), 40, 200, 90)
    mpd = meals_per_day if meals_per_day is not None else base.get("meals_per_day")
    mpd = _clamp_int(mpd, 1, 7, 3)
    out = {
        **{k: v for k, v in base.items() if k not in _MACRO_KEYS},
        "calories": calories,
        "protein_g": protein,
        "carbs_g": carbs,
        "fat_g": fat,
        "water_oz": water,
        "meals_per_day": mpd,
    }
    return out


def normalize_skeleton(
    skeleton: Mapping[str, Any] | None,
    *,
    meals_per_day: Optional[int] = None,
) -> Dict[str, Any]:
    if not isinstance(skeleton, Mapping) or not isinstance(skeleton.get("days"), list):
        return default_skeleton(meals_per_day or 3)

    mpd = _clamp_int(
        meals_per_day if meals_per_day is not None else skeleton.get("meals_per_day"),
        1,
        7,
        3,
    )
    by_day: Dict[str, List[Dict[str, Any]]] = {}
    for row in skeleton.get("days") or []:
        if not isinstance(row, Mapping):
            continue
        day = str(row.get("day") or "").strip().lower()[:3]
        if day not in _WEEK_DAYS:
            continue
        meals: List[Dict[str, Any]] = []
        for meal in row.get("meals") or []:
            if not isinstance(meal, Mapping):
                continue
            slot = str(meal.get("slot") or "").strip().lower().replace(" ", "_")
            if slot not in _LEGAL_SLOTS:
                continue
            focus = meal.get("focus")
            meals.append(
                {
                    "slot": slot,
                    "focus": str(focus).strip()[:120] if focus else None,
                }
            )
        if meals:
            by_day[day] = meals[:8]

    if not by_day:
        return default_skeleton(mpd)

    # Ensure all weekdays; missing days clone mon or default slots.
    template = by_day.get("mon") or [{"slot": s, "focus": None} for s in slots_for_meals_per_day(mpd)]
    days = []
    for day in _WEEK_DAYS:
        meals = by_day.get(day) or [dict(m) for m in template]
        days.append({"day": day, "meals": meals})
    return {"meals_per_day": len(days[0]["meals"]), "days": days}


def slots_from_skeleton(skeleton: Mapping[str, Any]) -> List[str]:
    days = skeleton.get("days") if isinstance(skeleton, Mapping) else None
    if not isinstance(days, list) or not days:
        return slots_for_meals_per_day(3)
    first = days[0] if isinstance(days[0], Mapping) else {}
    meals = first.get("meals") if isinstance(first, Mapping) else []
    slots: List[str] = []
    for meal in meals or []:
        if isinstance(meal, Mapping) and meal.get("slot"):
            slots.append(str(meal["slot"]))
    return slots or slots_for_meals_per_day(3)


def skeleton_from_targets_row(row: Mapping[str, Any], plan: Mapping[str, Any] | None = None) -> Dict[str, Any]:
    """Resolve live-target skeleton from stored column, meal_plan slots, or defaults."""
    plan = plan if isinstance(plan, Mapping) else {}
    skeleton = row.get("nutrition_skeleton")
    if isinstance(skeleton, Mapping) and isinstance(skeleton.get("days"), list) and skeleton.get("days"):
        return normalize_skeleton(
            skeleton,
            meals_per_day=int(plan.get("meals_per_day") or skeleton.get("meals_per_day") or 3),
        )
    meal_plan = row.get("meal_plan") if isinstance(row.get("meal_plan"), Mapping) else None
    if meal_plan and isinstance(meal_plan.get("days"), list) and meal_plan["days"]:
        days_out: List[Dict[str, Any]] = []
        for day_row in meal_plan["days"]:
            if not isinstance(day_row, Mapping):
                continue
            day = str(day_row.get("day") or "").strip().lower()[:3]
            meals = []
            for meal in day_row.get("meals") or []:
                if isinstance(meal, Mapping) and meal.get("slot"):
                    meals.append({"slot": str(meal["slot"]), "focus": None})
            if day and meals:
                days_out.append({"day": day, "meals": meals})
        if days_out:
            return normalize_skeleton(
                {"meals_per_day": len(days_out[0]["meals"]), "days": days_out},
                meals_per_day=len(days_out[0]["meals"]),
            )
    mpd = 3
    try:
        mpd = int(plan.get("meals_per_day") or row.get("meals_per_day") or 3)
    except (TypeError, ValueError):
        mpd = 3
    return default_skeleton(mpd)


async def edit_nutrition_with_instruction(
    *,
    instruction: str,
    nutrition_plan: Mapping[str, Any] | None,
    nutrition_skeleton: Mapping[str, Any] | None,
    nutrition_notes: str | None,
    snapshot: Mapping[str, Any] | None = None,
    chat_history: Optional[Sequence[Mapping[str, str]]] = None,
) -> NutritionEditResult:
    """Propose updated macros/slots/notes from a coach instruction. Never persists."""
    instruction = (instruction or "").strip()
    if not instruction:
        raise NutritionAgentError("An instruction is required to edit the nutrition plan")

    snapshot = snapshot if isinstance(snapshot, Mapping) else {}
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    restrictions = _as_list(intake.get("food_restrictions"))

    current_plan = normalize_plan(nutrition_plan)
    current_skeleton = normalize_skeleton(
        nutrition_skeleton,
        meals_per_day=int(current_plan.get("meals_per_day") or 3),
    )
    current_notes = (nutrition_notes or "").strip() or default_notes(current_plan, restrictions)

    # Cheap deterministic path for common nudges when OpenAI is unavailable.
    api_key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    if not api_key:
        return _deterministic_edit(
            instruction=instruction,
            plan=current_plan,
            skeleton=current_skeleton,
            notes=current_notes,
            restrictions=restrictions,
        )

    model = (os.environ.get("COACHING_NUTRITION_AGENT_MODEL") or DEFAULT_MODEL).strip()
    history_block = ""
    if chat_history:
        lines = []
        for turn in list(chat_history)[-6:]:
            role = str(turn.get("role") or "user")
            content = str(turn.get("content") or "").strip()
            if content:
                lines.append(f"{role}: {content}")
        if lines:
            history_block = "Recent chat:\n" + "\n".join(lines) + "\n\n"

    user_prompt = (
        f"{history_block}"
        f"Coach instruction:\n{instruction}\n\n"
        f"Food restrictions: {', '.join(restrictions) or 'none'}\n\n"
        f"Current nutrition_plan:\n{json.dumps(current_plan, ensure_ascii=False)}\n\n"
        f"Current nutrition_skeleton:\n{json.dumps(current_skeleton, ensure_ascii=False)}\n\n"
        f"Current nutrition_notes:\n{current_notes[:4000]}\n\n"
        f"{_SCHEMA_BLOCK}"
    )

    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": _SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.35,
        "response_format": {"type": "json_object"},
    }
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            response = await openai_retry.post_with_retries(
                lambda: client.post(OPENAI_CHAT_URL, headers=headers, json=payload),
                log_label="coaching_nutrition_agent",
                max_attempts=3,
            )
        if response.status_code >= 400:
            raise NutritionAgentError(f"OpenAI nutrition agent failed ({response.status_code})")
        choices = response.json().get("choices") or []
        content = ((choices[0] or {}).get("message") or {}).get("content") if choices else None
        if not isinstance(content, str) or not content.strip():
            raise NutritionAgentError("OpenAI nutrition agent returned no content")
        parsed = _parse_json_object(content)
    except NutritionAgentError:
        raise
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("nutrition agent LLM failed, using deterministic edit: %s", exc)
        return _deterministic_edit(
            instruction=instruction,
            plan=current_plan,
            skeleton=current_skeleton,
            notes=current_notes,
            restrictions=restrictions,
        )

    warnings: List[str] = []
    proposed_plan = normalize_plan(
        parsed.get("nutrition_plan") if isinstance(parsed.get("nutrition_plan"), Mapping) else current_plan
    )
    proposed_skeleton = normalize_skeleton(
        parsed.get("nutrition_skeleton")
        if isinstance(parsed.get("nutrition_skeleton"), Mapping)
        else current_skeleton,
        meals_per_day=int(proposed_plan.get("meals_per_day") or 3),
    )
    proposed_plan["meals_per_day"] = proposed_skeleton["meals_per_day"]
    notes = str(parsed.get("nutrition_notes") or current_notes).strip()
    if len(notes) < 40:
        notes = default_notes(proposed_plan, restrictions)
        warnings.append("Notes were too short; restored structured guidance.")
    if restrictions:
        lower = notes.lower()
        for r in restrictions:
            token = str(r).strip().lower()
            if token and token not in lower and "restriction" not in lower:
                warnings.append(f"Confirm restrictions still honored: {r}")
                break

    summary = str(parsed.get("summary") or "Updated nutrition structure.").strip()[:400]
    assistant = str(parsed.get("assistant_message") or summary).strip()[:600]
    fp = fingerprint_for(proposed_plan, proposed_skeleton)
    return NutritionEditResult(
        assistant_message=assistant,
        summary=summary,
        nutrition_plan=proposed_plan,
        nutrition_skeleton=proposed_skeleton,
        nutrition_notes=notes,
        warnings=warnings,
        model=model,
        fingerprint=fp,
    )


def _deterministic_edit(
    *,
    instruction: str,
    plan: Dict[str, Any],
    skeleton: Dict[str, Any],
    notes: str,
    restrictions: Sequence[str],
) -> NutritionEditResult:
    """Rule-based edits when the LLM is unavailable — still Preview→Apply safe."""
    text = instruction.lower()
    next_plan = dict(plan)
    next_skeleton = dict(skeleton)
    warnings = ["Used offline nutrition rules (OpenAI unavailable)."]
    changes: List[str] = []

    cal_match = re.search(r"(?:calories?|cals?)\s*(?:to|=|:)?\s*(\d{3,4})", text)
    if cal_match:
        next_plan["calories"] = int(cal_match.group(1))
        changes.append(f"calories → {next_plan['calories']}")
    elif "cut" in text or "deficit" in text or "drop cal" in text:
        next_plan["calories"] = max(1200, int(next_plan["calories"]) - 250)
        changes.append(f"calories −250 → {next_plan['calories']}")
    elif "bulk" in text or "surplus" in text or "add cal" in text:
        next_plan["calories"] = min(6000, int(next_plan["calories"]) + 250)
        changes.append(f"calories +250 → {next_plan['calories']}")

    pro_match = re.search(r"protein\s*(?:to|=|:)?\s*(\d{2,3})", text)
    if pro_match:
        next_plan["protein_g"] = int(pro_match.group(1))
        changes.append(f"protein → {next_plan['protein_g']}g")
    elif "higher protein" in text or "more protein" in text:
        next_plan["protein_g"] = min(400, int(next_plan["protein_g"]) + 20)
        changes.append(f"protein +20 → {next_plan['protein_g']}g")

    meals_match = re.search(r"(\d)\s*meals?", text)
    if meals_match:
        mpd = _clamp_int(meals_match.group(1), 1, 7, 3)
        next_plan["meals_per_day"] = mpd
        next_skeleton = default_skeleton(mpd)
        changes.append(f"meals/day → {mpd}")
    elif "pre.?workout" in text or "post.?workout" in text:
        next_skeleton = default_skeleton(7)
        next_plan["meals_per_day"] = 7
        changes.append("added pre/post-workout slots")

    next_plan = normalize_plan(next_plan)
    next_skeleton = normalize_skeleton(next_skeleton, meals_per_day=int(next_plan["meals_per_day"]))
    # Rebalance carbs after calorie/protein nudges.
    next_plan["carbs_g"] = _clamp_int(
        round((next_plan["calories"] - next_plan["protein_g"] * 4 - next_plan["fat_g"] * 9) / 4),
        40,
        800,
        next_plan["carbs_g"],
    )
    next_notes = default_notes(next_plan, restrictions) if changes else notes
    summary = "; ".join(changes) if changes else "No structural change detected from instruction."
    return NutritionEditResult(
        assistant_message=summary,
        summary=summary,
        nutrition_plan=next_plan,
        nutrition_skeleton=next_skeleton,
        nutrition_notes=next_notes,
        warnings=warnings,
        model=None,
        fingerprint=fingerprint_for(next_plan, next_skeleton),
    )


def _skeleton_signature(skeleton: Mapping[str, Any]) -> List[Any]:
    days = skeleton.get("days") if isinstance(skeleton, Mapping) else []
    out = []
    for row in days or []:
        if not isinstance(row, Mapping):
            continue
        meals = []
        for m in row.get("meals") or []:
            if isinstance(m, Mapping):
                meals.append(str(m.get("slot") or ""))
        out.append([str(row.get("day") or ""), meals])
    return out


def _parse_json_object(content: str) -> Dict[str, Any]:
    text = content.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    data = json.loads(text)
    if not isinstance(data, dict):
        raise NutritionAgentError("Nutrition agent response was not an object")
    return data


def _as_list(value: Any) -> List[str]:
    if isinstance(value, list):
        return [str(x).strip() for x in value if str(x).strip()]
    if isinstance(value, str) and value.strip():
        return [value.strip()]
    return []


def _num(value: Any) -> Optional[float]:
    try:
        if value is None:
            return None
        return float(value)
    except (TypeError, ValueError):
        return None


def _clamp_int(value: Any, lo: int, hi: int, default: int) -> int:
    try:
        n = int(round(float(value)))
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, n))
