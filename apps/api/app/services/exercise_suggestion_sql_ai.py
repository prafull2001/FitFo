"""OpenAI autofill for admin exercise-catalog SQL inserts."""

from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any, Mapping, Optional

from app.services import llm_json

_log = logging.getLogger(__name__)

_COARSE_GROUPS = (
    "chest",
    "back",
    "shoulders",
    "arms",
    "legs",
    "core",
    "cardio",
    "mobility",
)
_MOVEMENTS = ("compound", "isolation", "cardio", "mobility", "stability")
_EQUIPMENT = (
    "barbell",
    "dumbbell",
    "kettlebell",
    "cable",
    "machine",
    "smith machine",
    "ez bar",
    "bench",
    "pull-up bar",
    "dip station",
    "resistance band",
    "bodyweight",
)
_MOVEMENT_PATTERNS = (
    "horizontal_push",
    "vertical_push",
    "horizontal_pull",
    "vertical_pull",
    "squat",
    "hinge",
    "lunge",
    "hip_extension",
    "knee_flexion",
    "knee_extension",
    "hip_abduction",
    "hip_adduction",
    "elbow_flexion",
    "elbow_extension",
    "shoulder_abduction",
    "shoulder_flexion",
    "shoulder_horizontal_abduction",
    "core_flexion",
    "core_anti_extension",
    "core_rotation",
    "calf_raise",
    "carry",
    "cardio",
)
_PRIMARY_MUSCLE_GROUPS = (
    "chest",
    "mid_back",
    "lats",
    "traps",
    "lower_back",
    "shoulders",
    "biceps",
    "triceps",
    "forearms",
    "quads",
    "hamstrings",
    "calves",
    "glutes",
    "adductors",
    "abductors",
    "core",
)
_EXERCISE_ID_RE = re.compile(r"^[a-z0-9_]+$")

_SYSTEM_PROMPT = f"""You prepare FitFo exercise catalog insert fields for a gym admin.
Given a community exercise suggestion, return ONE JSON object with EXACTLY these keys
(use camelCase key names):

- exerciseId: lowercase slug (letters, numbers, underscores only) from the exercise name
- exerciseName: display name
- coarseGroup: one of {list(_COARSE_GROUPS)}
- primaryMuscles: comma-separated main muscles (at least one)
- secondaryMuscles: comma-separated helper muscles, or empty string
- equipment: comma-separated values, each from {list(_EQUIPMENT)}
- movement: one of {list(_MOVEMENTS)}
- defaultSets: positive whole number as string
- defaultReps: positive whole number as string
- defaultRestSec: whole number seconds as string (0 or more)
- defaultDurationSec: the literal string "null" for rep-based lifts, or seconds for timed moves
- unilateral: "true" or "false"
- benefits: comma-separated short benefit phrases (from submission when present)
- commonMistakes: comma-separated short mistake phrases (from submission when present)
- about: background paragraph, or "NONE" to skip
- stepInstructionsJson: JSON array string like [{{"step":1,"text":"..."}}] with at least one step
- movementPattern: a value from {list(_MOVEMENT_PATTERNS)} or "NONE"
- primaryMuscleGroup: a value from {list(_PRIMARY_MUSCLE_GROUPS)} or "NONE"

Rules:
- Prefer the submitter's data when provided; infer sensible defaults only for gaps.
- Keep benefits/commonMistakes as comma-separated phrases, not long paragraphs.
- Convert plain-text step instructions into numbered JSON steps.
- Use evidence-based defaults when sets/reps/rest are missing (often 3, 10, 90).
- Return ONLY valid JSON, no markdown."""


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", (name or "").strip().lower())
    slug = slug.strip("_")[:80]
    return slug or "exercise"


def _join_csv(values: Any) -> str:
    if isinstance(values, str):
        return values.strip()
    if not isinstance(values, list):
        return ""
    items: list[str] = []
    for raw in values:
        clean = str(raw or "").strip()
        if clean and clean not in items:
            items.append(clean)
    return ", ".join(items)


def _steps_to_json(raw: Any) -> str:
    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return ""
        try:
            parsed = json.loads(text)
            if isinstance(parsed, list) and parsed:
                return json.dumps(parsed, ensure_ascii=False)
        except json.JSONDecodeError:
            pass
        lines = [
            re.sub(r"^\s*\d+[\).\:-]\s*", "", line).strip()
            for line in text.splitlines()
            if line.strip()
        ]
        if not lines:
            return ""
        return json.dumps(
            [{"step": index + 1, "text": line} for index, line in enumerate(lines)],
            ensure_ascii=False,
        )
    if isinstance(raw, list):
        steps: list[dict[str, Any]] = []
        for index, item in enumerate(raw):
            if isinstance(item, dict):
                text = str(item.get("text") or "").strip()
                step_num = item.get("step")
                if text:
                    steps.append(
                        {
                            "step": int(step_num)
                            if isinstance(step_num, (int, float))
                            else index + 1,
                            "text": text,
                        }
                    )
            elif isinstance(item, str) and item.strip():
                steps.append({"step": index + 1, "text": item.strip()})
        if steps:
            return json.dumps(steps, ensure_ascii=False)
    return ""


def _pick_enum(raw: Any, allowed: tuple[str, ...], *, default: str = "") -> str:
    clean = str(raw or "").strip().lower()
    return clean if clean in allowed else default


def _pick_optional_enum(raw: Any, allowed: tuple[str, ...]) -> str:
    clean = str(raw or "").strip()
    if not clean or clean.upper() == "NONE":
        return "NONE"
    lowered = clean.lower()
    return lowered if lowered in allowed else "NONE"


def _positive_str(raw: Any, fallback: str = "") -> str:
    if raw is None:
        return fallback
    text = str(raw).strip()
    if text.isdigit() and int(text) > 0:
        return text
    return fallback


def _non_negative_str(raw: Any, fallback: str = "") -> str:
    if raw is None:
        return fallback
    text = str(raw).strip()
    if text.isdigit():
        return text
    return fallback


def _duration_str(raw: Any, fallback: str = "null") -> str:
    if raw is None:
        return fallback
    text = str(raw).strip().lower()
    if text in {"", "null", "none"}:
        return "null"
    if text.isdigit() and int(text) > 0:
        return text
    return fallback


def _unilateral_str(raw: Any, fallback: str = "") -> str:
    if isinstance(raw, bool):
        return "true" if raw else "false"
    text = str(raw or "").strip().lower()
    if text in {"true", "false"}:
        return text
    return fallback


def derive_fallback_fields(suggestion: Mapping[str, Any]) -> dict[str, str]:
    """Deterministic baseline when AI is unavailable."""
    coarse = (suggestion.get("coarse_group") or "").strip().lower()
    muscle_groups = suggestion.get("muscle_groups") or []
    if not coarse and isinstance(muscle_groups, list):
        for group in muscle_groups:
            g = str(group or "").strip().lower()
            if g in _COARSE_GROUPS:
                coarse = g
                break

    primary = _join_csv(suggestion.get("primary_muscles"))
    if not primary and isinstance(muscle_groups, list):
        primary = ", ".join(
            str(g).strip()
            for g in muscle_groups
            if str(g).strip() and str(g).strip().lower() != coarse
        )

    secondary = _join_csv(suggestion.get("secondary_muscles"))
    equipment = _join_csv(suggestion.get("equipment"))
    about = (suggestion.get("about") or "").strip()
    steps = _steps_to_json(suggestion.get("step_instructions"))

    unilateral = suggestion.get("unilateral")
    unilateral_str = (
        "true"
        if unilateral is True
        else "false"
        if unilateral is False
        else ""
    )

    duration = suggestion.get("default_duration_sec")
    duration_str = "null" if duration in (None, "") else str(duration)

    return {
        "exerciseId": _slugify(str(suggestion.get("name") or "")),
        "exerciseName": str(suggestion.get("name") or "").strip(),
        "coarseGroup": coarse,
        "primaryMuscles": primary,
        "secondaryMuscles": secondary,
        "equipment": equipment,
        "movement": _pick_enum(suggestion.get("movement"), _MOVEMENTS),
        "defaultSets": _positive_str(suggestion.get("default_sets")),
        "defaultReps": _positive_str(suggestion.get("default_reps")),
        "defaultRestSec": _non_negative_str(suggestion.get("default_rest_sec")),
        "defaultDurationSec": _duration_str(duration, duration_str),
        "unilateral": unilateral_str,
        "benefits": str(suggestion.get("benefits") or "").strip(),
        "commonMistakes": str(suggestion.get("common_mistakes") or "").strip(),
        "about": about if about else "NONE",
        "stepInstructionsJson": steps,
        "movementPattern": _pick_optional_enum(
            suggestion.get("movement_pattern"), _MOVEMENT_PATTERNS
        ),
        "primaryMuscleGroup": _pick_optional_enum(
            suggestion.get("primary_muscle_group"), _PRIMARY_MUSCLE_GROUPS
        ),
    }


def _normalize_ai_fields(
    raw: Mapping[str, Any],
    *,
    fallback: Mapping[str, str],
    suggestion: Mapping[str, Any],
) -> dict[str, str]:
    merged = dict(fallback)
    if not raw:
        return merged

    exercise_name = str(
        raw.get("exerciseName") or raw.get("exercise_name") or merged["exerciseName"]
    ).strip()
    exercise_id = str(
        raw.get("exerciseId") or raw.get("exercise_id") or merged["exerciseId"]
    ).strip().lower()
    if not _EXERCISE_ID_RE.match(exercise_id):
        exercise_id = _slugify(exercise_name or str(suggestion.get("name") or ""))

    steps_raw = (
        raw.get("stepInstructionsJson")
        or raw.get("step_instructions_json")
        or raw.get("step_instructions")
        or merged["stepInstructionsJson"]
    )
    steps = _steps_to_json(steps_raw) or merged["stepInstructionsJson"]

    about_raw = str(raw.get("about") or merged["about"]).strip()
    if not about_raw:
        about_raw = "NONE"

    merged.update(
        {
            "exerciseId": exercise_id,
            "exerciseName": exercise_name or merged["exerciseName"],
            "coarseGroup": _pick_enum(
                raw.get("coarseGroup") or raw.get("coarse_group"),
                _COARSE_GROUPS,
                default=merged["coarseGroup"],
            ),
            "primaryMuscles": _join_csv(
                raw.get("primaryMuscles") or raw.get("primary_muscles")
            )
            or merged["primaryMuscles"],
            "secondaryMuscles": _join_csv(
                raw.get("secondaryMuscles") or raw.get("secondary_muscles")
            )
            or merged["secondaryMuscles"],
            "equipment": _join_csv(raw.get("equipment")) or merged["equipment"],
            "movement": _pick_enum(
                raw.get("movement"), _MOVEMENTS, default=merged["movement"]
            ),
            "defaultSets": _positive_str(
                raw.get("defaultSets") or raw.get("default_sets"),
                merged["defaultSets"],
            ),
            "defaultReps": _positive_str(
                raw.get("defaultReps") or raw.get("default_reps"),
                merged["defaultReps"],
            ),
            "defaultRestSec": _non_negative_str(
                raw.get("defaultRestSec") or raw.get("default_rest_sec"),
                merged["defaultRestSec"],
            ),
            "defaultDurationSec": _duration_str(
                raw.get("defaultDurationSec") or raw.get("default_duration_sec"),
                merged["defaultDurationSec"],
            ),
            "unilateral": _unilateral_str(
                raw.get("unilateral"), merged["unilateral"]
            ),
            "benefits": str(
                raw.get("benefits") or merged["benefits"]
            ).strip(),
            "commonMistakes": str(
                raw.get("commonMistakes")
                or raw.get("common_mistakes")
                or merged["commonMistakes"]
            ).strip(),
            "about": about_raw,
            "stepInstructionsJson": steps,
            "movementPattern": _pick_optional_enum(
                raw.get("movementPattern") or raw.get("movement_pattern"),
                _MOVEMENT_PATTERNS,
            )
            if raw.get("movementPattern") or raw.get("movement_pattern")
            else merged["movementPattern"],
            "primaryMuscleGroup": _pick_optional_enum(
                raw.get("primaryMuscleGroup") or raw.get("primary_muscle_group"),
                _PRIMARY_MUSCLE_GROUPS,
            )
            if raw.get("primaryMuscleGroup") or raw.get("primary_muscle_group")
            else merged["primaryMuscleGroup"],
        }
    )
    return merged


async def autofill_sql_fields(suggestion: Mapping[str, Any]) -> dict[str, Any]:
    """Return camelCase SQL form fields for one suggestion."""
    fallback = derive_fallback_fields(suggestion)
    payload = {
        "suggestion": {
            "name": suggestion.get("name"),
            "coarse_group": suggestion.get("coarse_group"),
            "primary_muscles": suggestion.get("primary_muscles"),
            "secondary_muscles": suggestion.get("secondary_muscles"),
            "muscle_groups": suggestion.get("muscle_groups"),
            "equipment": suggestion.get("equipment"),
            "movement": suggestion.get("movement"),
            "unilateral": suggestion.get("unilateral"),
            "default_sets": suggestion.get("default_sets"),
            "default_reps": suggestion.get("default_reps"),
            "default_rest_sec": suggestion.get("default_rest_sec"),
            "default_duration_sec": suggestion.get("default_duration_sec"),
            "step_instructions": suggestion.get("step_instructions"),
            "benefits": suggestion.get("benefits"),
            "common_mistakes": suggestion.get("common_mistakes"),
            "about": suggestion.get("about"),
            "movement_pattern": suggestion.get("movement_pattern"),
            "primary_muscle_group": suggestion.get("primary_muscle_group"),
            "media_url": suggestion.get("media_url"),
        }
    }

    try:
        raw = await llm_json.chat_json(
            _SYSTEM_PROMPT,
            payload,
            label="exercise_sql_autofill",
            temperature=0.2,
            max_tokens=2500,
        )
    except llm_json.LlmJsonError as exc:
        _log.info("exercise sql autofill skipped: %s", exc)
        return {
            "fields": fallback,
            "ai_used": False,
            "error": str(exc),
        }

    if not raw:
        return {
            "fields": fallback,
            "ai_used": False,
            "error": "AI autofill returned no data — using submission defaults.",
        }

    fields = _normalize_ai_fields(raw, fallback=fallback, suggestion=suggestion)
    return {"fields": fields, "ai_used": True, "error": None}


def autofill_sql_fields_sync(suggestion: Mapping[str, Any]) -> dict[str, Any]:
    """Sync wrapper for FastAPI admin routes."""
    return asyncio.run(autofill_sql_fields(suggestion))


def _split_csv_list(raw: Any) -> list[str]:
    if isinstance(raw, list):
        items: list[str] = []
        for value in raw:
            clean = str(value or "").strip().lower()
            if clean and clean not in items:
                items.append(clean)
        return items
    text = str(raw or "").strip()
    if not text:
        return []
    items = []
    for part in text.split(","):
        clean = part.strip().lower()
        if clean and clean not in items:
            items.append(clean)
    return items


def _steps_json_to_plain(raw: Any) -> str:
    if isinstance(raw, list):
        parsed = raw
    else:
        text = str(raw or "").strip()
        if not text:
            return ""
        try:
            parsed = json.loads(text)
        except json.JSONDecodeError:
            return text
    if not isinstance(parsed, list):
        return ""
    lines: list[str] = []
    for index, item in enumerate(parsed):
        if isinstance(item, dict):
            text = str(item.get("text") or "").strip()
            if not text:
                continue
            step = item.get("step")
            if isinstance(step, (int, float)):
                lines.append(f"{int(step)}. {text}")
            else:
                lines.append(f"{index + 1}. {text}")
        elif isinstance(item, str) and item.strip():
            lines.append(f"{index + 1}. {item.strip()}")
    return "\n".join(lines)


def _optional_enum_for_form(raw: str) -> Optional[str]:
    clean = (raw or "").strip()
    if not clean or clean.upper() == "NONE":
        return None
    return clean


def _optional_int(raw: str) -> Optional[int]:
    text = str(raw or "").strip()
    if not text.isdigit():
        return None
    return int(text)


def sql_fields_to_form_payload(fields: Mapping[str, str]) -> dict[str, Any]:
    """Map admin SQL field names to the public suggestion form payload."""
    duration_raw = str(fields.get("defaultDurationSec") or "").strip().lower()
    duration_sec: Optional[int] = None
    if duration_raw not in {"", "null", "none"} and duration_raw.isdigit():
        duration_sec = int(duration_raw)

    unilateral_raw = str(fields.get("unilateral") or "").strip().lower()
    unilateral: Optional[bool]
    if unilateral_raw == "true":
        unilateral = True
    elif unilateral_raw == "false":
        unilateral = False
    else:
        unilateral = None

    equipment = [
        item
        for item in _split_csv_list(fields.get("equipment"))
        if item in _EQUIPMENT
    ]

    return {
        "name": str(fields.get("exerciseName") or "").strip(),
        "coarse_group": _optional_enum_for_form(str(fields.get("coarseGroup") or "")),
        "primary_muscles": _split_csv_list(fields.get("primaryMuscles")),
        "secondary_muscles": _split_csv_list(fields.get("secondaryMuscles")),
        "equipment": equipment,
        "movement": _optional_enum_for_form(str(fields.get("movement") or "")),
        "unilateral": unilateral,
        "default_sets": _optional_int(str(fields.get("defaultSets") or "")),
        "default_reps": _optional_int(str(fields.get("defaultReps") or "")),
        "default_rest_sec": _optional_int(str(fields.get("defaultRestSec") or "")),
        "default_duration_sec": duration_sec,
        "step_instructions": _steps_json_to_plain(fields.get("stepInstructionsJson")),
        "benefits": str(fields.get("benefits") or "").strip() or None,
        "common_mistakes": str(fields.get("commonMistakes") or "").strip() or None,
        "about": _optional_enum_for_form(str(fields.get("about") or "")),
        "movement_pattern": _optional_enum_for_form(
            str(fields.get("movementPattern") or "")
        ),
        "primary_muscle_group": _optional_enum_for_form(
            str(fields.get("primaryMuscleGroup") or "")
        ),
    }


async def autofill_form_fields(suggestion: Mapping[str, Any]) -> dict[str, Any]:
    """Return snake_case fields for the public exercise-suggestion form."""
    result = await autofill_sql_fields(suggestion)
    return {
        "fields": sql_fields_to_form_payload(result["fields"]),
        "ai_used": result["ai_used"],
        "error": result.get("error"),
    }
