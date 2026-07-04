"""Voice → structured workout draft pipeline.

Turns a spoken request into a *native* ``WorkoutPlan`` draft (the same shape the
mobile app already edits and persists), going through three stages:

1. transcription (OpenAI, via :mod:`app.services.whisper`)
2. an LLM that emits strict JSON in the voice-draft schema
3. deterministic validation/normalization against the exercise catalog

The LLM never writes anything: it only proposes. The validation layer here owns
every safety rule (catalog membership, set/rep/rest clamps, dedupe, duration
sanity) and decides whether to return a draft or ask a follow-up question.

``assemble_draft`` is pure (no network) so the validation rules can be unit
tested directly; ``create_voice_draft`` wires in transcription + the LLM call.
"""

from __future__ import annotations

import json
import logging
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Mapping, Optional, Sequence

import httpx

from app.data import exercise_catalog as cat
from app.services import openai_retry, whisper

OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
DEFAULT_MODEL = "gpt-4.1-mini"

_log = logging.getLogger(__name__)

# Validation bounds (see spec "Validation rules").
CONFIDENCE_THRESHOLD = 0.75
MIN_SETS, MAX_SETS = 1, 6
MIN_REPS, MAX_REPS = 1, 30
MIN_REST, MAX_REST = 30, 300

VALID_SOURCES = {"create_modal", "manual_workout_page"}
_VALID_DIFFICULTY = {"beginner", "intermediate", "advanced"}
_DEFAULT_DRAFT_TITLES = {"custom routine draft", "untitled", "new workout", ""}


SYSTEM_PROMPT = (
    "You are a workout creation assistant inside a fitness app. Your job is to "
    "convert a user's spoken request into a safe, feasible, structured workout "
    "draft. You must follow the user's goals, experience level, available "
    "equipment, injuries, recovery status, and the app's exercise library. You "
    "may not invent unsupported exercises. If a request is unclear, return "
    "intent 'unclear' with missingInfo instead of guessing. Return only valid "
    "JSON matching the provided schema. Do not include markdown."
)

_SCHEMA_BLOCK = """\
Return ONLY a JSON object with this exact shape (no markdown, no prose):
{
  "intent": "create_full_workout" | "add_exercises" | "modify_existing_workout" | "unclear",
  "title": string | null,
  "durationMinutes": number | null,
  "difficulty": "beginner" | "intermediate" | "advanced" | null,
  "muscleGroups": string[],
  "equipment": string[],
  "exercises": [
    {
      "requestedName": string,
      "matchedExerciseId": string | null,
      "matchedExerciseName": string | null,
      "sets": number,
      "reps": string,
      "restSeconds": number,
      "notes": string | null
    }
  ],
  "missingInfo": string[],
  "warnings": string[],
  "confidence": number
}

Rules:
- "matchedExerciseId" MUST be an id from the EXERCISE LIBRARY below, or null if
  no library exercise fits. Never invent ids or exercises outside the library.
- Keep sets between 1 and 6 and rest between 30 and 300 seconds.
- If recovery status shows a muscle is highly fatigued, reduce its volume or add
  a warning.
- Respect available equipment and injuries when provided.
- "confidence" is your 0..1 confidence that you understood the request well
  enough to build a safe workout. If the request is vague (e.g. "make me a
  workout" with no focus), set intent "unclear", add a question to missingInfo,
  and use a low confidence.
- DURATION: if the user gives a target time, set "durationMinutes" to it and
  size the workout to fit. Estimate each exercise as about
  0.75 min setup + sets × (reps × 0.06 min + rest_seconds / 60). Choose the
  number of exercises, sets, reps, and rest so the TOTAL lands within ~10% of
  the target. Prefer adjusting exercise count and sets to hit the target rather
  than overshooting; it is better to be slightly under than over."""


# ── Result type ───────────────────────────────────────────────────────────────

@dataclass
class VoiceDraftResult:
    success: bool
    transcript: str
    plan: Optional[dict] = None
    intent: Optional[str] = None
    confidence: float = 0.0
    difficulty: Optional[str] = None
    estimated_duration_minutes: Optional[int] = None
    warnings: list[str] = field(default_factory=list)
    missing_info: list[str] = field(default_factory=list)
    reason: Optional[str] = None  # set when success is False
    message: Optional[str] = None  # follow-up question when success is False
    model: Optional[str] = None


class VoiceWorkoutError(RuntimeError):
    """Raised for unrecoverable pipeline failures (transcription/LLM/IO)."""


# ── Prompt building ───────────────────────────────────────────────────────────

def _profile_block(profile: Optional[Mapping[str, Any]]) -> str:
    if not profile:
        return "No profile information available."
    onboarding = profile.get("onboarding") or {}
    parts: list[str] = []
    goals = onboarding.get("goals")
    if goals:
        parts.append(f"Goals: {', '.join(str(g) for g in goals)}")
    level = onboarding.get("experience_level")
    if level:
        parts.append(f"Experience level: {level}")
    split = onboarding.get("training_split")
    if split:
        parts.append(f"Training split: {split}")
    days = onboarding.get("days_per_week")
    if days:
        parts.append(f"Trains {days} days/week")
    age = onboarding.get("age")
    if age:
        parts.append(f"Age: {age}")
    sex = onboarding.get("sex")
    if sex and sex != "prefer_not_to_say":
        parts.append(f"Sex: {sex}")
    equipment = cat.normalize_equipment_list(onboarding.get("available_equipment") or [])
    if equipment:
        parts.append(f"Available equipment: {', '.join(equipment)}")
    return "; ".join(parts) if parts else "No onboarding details available."


def _experience_level(profile: Optional[Mapping[str, Any]]) -> Optional[str]:
    onboarding = (profile or {}).get("onboarding") or {}
    level = onboarding.get("experience_level")
    return level if level in _VALID_DIFFICULTY else None


def build_user_prompt(
    *,
    transcript: str,
    source: str,
    profile: Optional[Mapping[str, Any]],
    recovery_block: str,
    equipment: Sequence[str],
    injuries: Sequence[str],
    existing_plan: Optional[Mapping[str, Any]],
    candidates: Sequence[cat.ExerciseEntry],
) -> str:
    equipment_line = ", ".join(equipment) if equipment else "Not specified (assume a standard gym)."
    injuries_line = ", ".join(injuries) if injuries else "None reported."
    sections = [
        f"TRANSCRIPT (what the user said):\n{transcript.strip() or '(empty)'}",
        f"SOURCE: {source}",
        f"USER PROFILE: {_profile_block(profile)}",
        f"AVAILABLE EQUIPMENT: {equipment_line}",
        f"INJURIES / LIMITATIONS: {injuries_line}",
        f"RECOVERY STATUS:\n{recovery_block}",
    ]
    if source == "manual_workout_page" and existing_plan:
        sections.append(
            "EXISTING WORKOUT DRAFT (merge into this; add or modify rather than "
            "replacing unless the user clearly asks for a brand new workout):\n"
            + json.dumps(_compact_existing_plan(existing_plan))
        )
    sections.append(
        "EXERCISE LIBRARY (only use ids from this list):\n"
        + cat.candidate_prompt_lines(candidates)
    )
    sections.append(_SCHEMA_BLOCK)
    return "\n\n".join(sections)


def _compact_existing_plan(plan: Mapping[str, Any]) -> dict:
    """Strip an existing plan down to what the LLM needs for merge decisions."""
    blocks = plan.get("blocks") or []
    exercises: list[dict] = []
    for block in blocks:
        for ex in (block or {}).get("exercises") or []:
            exercises.append(
                {
                    "name": ex.get("name"),
                    "sets": ex.get("sets"),
                    "reps": ex.get("reps"),
                    "rest_sec": ex.get("rest_sec"),
                }
            )
    return {"title": plan.get("title"), "exercises": exercises}


# ── LLM request (network) ─────────────────────────────────────────────────────

def _openai_api_key() -> str:
    key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    if not key:
        raise VoiceWorkoutError("OPENAI_API_KEY is not set")
    return key


def _resolve_model(model: str) -> str:
    if model == DEFAULT_MODEL:
        return (os.environ.get("OPENAI_VOICE_WORKOUT_MODEL") or DEFAULT_MODEL).strip()
    return (model or DEFAULT_MODEL).strip()


async def request_llm_draft(user_prompt: str, *, model: str = DEFAULT_MODEL) -> dict:
    """Call the chat model and return the parsed JSON object. Mirrors workout_parser."""
    key = _openai_api_key()
    resolved_model = _resolve_model(model)
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    payload = {
        "model": resolved_model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0,
        "max_tokens": 1500,
        "response_format": {"type": "json_object"},
    }
    timeout = httpx.Timeout(60.0, connect=15.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        _log.info("ai_provider=OpenAI task=voice_workout model=%s", resolved_model)

        async def _do_post() -> httpx.Response:
            return await client.post(OPENAI_CHAT_URL, headers=headers, json=payload)

        try:
            resp = await openai_retry.post_with_retries(
                _do_post, log_label=f"task=voice_workout model={resolved_model}"
            )
        except httpx.RequestError as exc:
            raise VoiceWorkoutError(f"OpenAI chat network error: {exc}") from exc

    if resp.status_code != 200:
        body = resp.text[:300] if resp.text else "(empty)"
        raise VoiceWorkoutError(f"OpenAI chat HTTP {resp.status_code}: {body}")

    choices = resp.json().get("choices") or []
    if not choices:
        raise VoiceWorkoutError("OpenAI returned no choices")
    raw = ((choices[0].get("message") or {}).get("content") or "").strip()
    if raw.startswith("```"):
        raw = "\n".join(l for l in raw.splitlines() if not l.strip().startswith("```")).strip()
    try:
        obj = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise VoiceWorkoutError(f"LLM returned invalid JSON: {exc}") from exc
    if not isinstance(obj, dict):
        raise VoiceWorkoutError(f"Expected JSON object, got {type(obj).__name__}")
    obj.setdefault("_model", resolved_model)
    return obj


# ── Normalization helpers ─────────────────────────────────────────────────────

def _clamp(value: float, lo: int, hi: int) -> int:
    return max(lo, min(hi, int(round(value))))


def _coerce_int(value: Any, default: int) -> int:
    try:
        if isinstance(value, bool):
            return default
        if isinstance(value, (int, float)):
            return int(round(value))
        if isinstance(value, str):
            nums = re.findall(r"\d+", value)
            if nums:
                return int(nums[0])
    except (TypeError, ValueError):
        pass
    return default


def parse_reps(value: Any, default: int) -> int:
    """Collapse a reps value (int, "10", "8-12", "amrap") to a single integer.

    Ranges become their rounded midpoint; non-numeric values fall back to the
    catalog default. The result is clamped to a sane rep range.
    """
    nums: list[int] = []
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        nums = [int(round(value))]
    elif isinstance(value, str):
        nums = [int(n) for n in re.findall(r"\d+", value)]
    if not nums:
        return _clamp(default, MIN_REPS, MAX_REPS)
    if len(nums) >= 2:
        rep = round((min(nums) + max(nums)) / 2)
    else:
        rep = nums[0]
    return _clamp(rep, MIN_REPS, MAX_REPS)


def _resolve_exercise(raw: Mapping[str, Any]) -> Optional[cat.ExerciseMatch]:
    match = None
    matched_id = raw.get("matchedExerciseId")
    if isinstance(matched_id, str) and matched_id.strip():
        entry = cat.get_by_id(matched_id)
        if entry is not None:
            return cat.ExerciseMatch(entry, 1.0, "id")
    for key in ("matchedExerciseName", "requestedName"):
        name = raw.get(key)
        if isinstance(name, str) and name.strip():
            match = cat.match_exercise(name)
            if match is not None:
                return match
    return match


def _normalize_exercise(raw: Mapping[str, Any], entry: cat.ExerciseEntry) -> dict:
    sets = _clamp(_coerce_int(raw.get("sets"), entry.default_sets), MIN_SETS, MAX_SETS)
    reps = parse_reps(raw.get("reps"), entry.default_reps)
    rest = _clamp(_coerce_int(raw.get("restSeconds"), entry.default_rest_sec), MIN_REST, MAX_REST)
    notes = raw.get("notes")
    notes = notes.strip() if isinstance(notes, str) and notes.strip() else None
    return {
        "name": entry.name,
        "sets": sets,
        "reps": reps,
        "duration_sec": None,
        "rest_sec": rest,
        "notes": notes,
    }


# Time model: a set costs its working time (reps × seconds/rep, or an explicit
# hold) plus the rest afterwards; each exercise carries a fixed setup cost.
_SETUP_OVERHEAD_SEC = 45
_SECONDS_PER_REP = 3.5
_DEFAULT_REST_SEC = 75


def _estimate_exercise_seconds(exercise: Mapping[str, Any]) -> float:
    sets = max(1, int(exercise.get("sets") or 1))
    rest_raw = exercise.get("rest_sec")
    rest = int(rest_raw) if isinstance(rest_raw, (int, float)) and rest_raw >= 0 else _DEFAULT_REST_SEC
    duration_raw = exercise.get("duration_sec")
    if isinstance(duration_raw, (int, float)) and duration_raw > 0:
        work_per_set: float = float(duration_raw)
    else:
        reps = max(1, int(exercise.get("reps") or MIN_REPS))
        work_per_set = reps * _SECONDS_PER_REP
    return _SETUP_OVERHEAD_SEC + sets * (work_per_set + rest)


def _estimate_duration_minutes(exercises: Sequence[Mapping[str, Any]]) -> int:
    if not exercises:
        return 1
    total_seconds = sum(_estimate_exercise_seconds(ex) for ex in exercises)
    return max(1, round(total_seconds / 60))


def _title_from_groups(groups: Sequence[str]) -> str:
    if not groups:
        return "Voice Workout"
    labels = [g.capitalize() for g in groups]
    if len(labels) == 1:
        return f"{labels[0]} Workout"
    return " & ".join(labels[:2]) + " Workout" if len(labels) <= 2 else f"{', '.join(labels[:-1])} & {labels[-1]} Workout"


# ── Core validation / assembly (pure) ─────────────────────────────────────────

def assemble_draft(
    llm_obj: Mapping[str, Any],
    *,
    transcript: str,
    source: str,
    existing_plan: Optional[Mapping[str, Any]] = None,
    default_difficulty: Optional[str] = None,
) -> VoiceDraftResult:
    """Validate the LLM output and produce a native WorkoutPlan draft (or a
    follow-up question). Pure: no network, fully unit-testable."""
    model = llm_obj.get("_model")
    intent = str(llm_obj.get("intent") or "unclear")
    try:
        confidence = float(llm_obj.get("confidence"))
    except (TypeError, ValueError):
        confidence = 0.0
    missing_info = [str(m) for m in (llm_obj.get("missingInfo") or []) if str(m).strip()]
    warnings = [str(w) for w in (llm_obj.get("warnings") or []) if str(w).strip()]

    # 1. Confidence / clarity gate.
    if intent == "unclear" or confidence < CONFIDENCE_THRESHOLD:
        message = missing_info[0] if missing_info else (
            "Could you give me a bit more detail — which muscles or exercises, "
            "and roughly how long?"
        )
        return VoiceDraftResult(
            success=False,
            transcript=transcript,
            intent=intent,
            confidence=confidence,
            missing_info=missing_info,
            warnings=warnings,
            reason="missing_info" if (intent == "unclear" or missing_info) else "low_confidence",
            message=message,
            model=model,
        )

    # 2. Resolve + normalize each exercise against the catalog.
    resolved: list[dict] = []
    resolved_entries: list[cat.ExerciseEntry] = []
    seen_ids: set[str] = set()
    for raw in llm_obj.get("exercises") or []:
        if not isinstance(raw, Mapping):
            continue
        match = _resolve_exercise(raw)
        requested = str(raw.get("requestedName") or raw.get("matchedExerciseName") or "").strip()
        if match is None:
            if requested:
                warnings.append(f"Couldn't match \"{requested}\" to a known exercise, so it was left out.")
            continue
        if match.entry.id in seen_ids:
            warnings.append(f"Removed a duplicate {match.entry.name}.")
            continue
        seen_ids.add(match.entry.id)
        resolved.append(_normalize_exercise(raw, match.entry))
        resolved_entries.append(match.entry)

    # 3. Merge into the existing draft (manual page) or build fresh (create modal).
    if source == "manual_workout_page" and _plan_has_exercises(existing_plan):
        plan, merge_warnings = _merge_into_existing(existing_plan, resolved, llm_obj)
        warnings.extend(merge_warnings)
        if plan is None:
            return VoiceDraftResult(
                success=False, transcript=transcript, intent=intent, confidence=confidence,
                warnings=warnings, reason="missing_info",
                message="I couldn't tell what to change. Try naming the exercises you want to add.",
                model=model,
            )
    else:
        if not resolved:
            return VoiceDraftResult(
                success=False, transcript=transcript, intent=intent, confidence=confidence,
                warnings=warnings, missing_info=missing_info, reason="missing_info",
                message=("I couldn't recognize any exercises in that request. Try naming a "
                         "few exercises or a muscle group, like \"chest and triceps with dumbbells.\""),
                model=model,
            )
        plan = _build_plan(resolved, resolved_entries, llm_obj, existing_plan, source)

    # 4. Difficulty + duration metadata (display-only; not stored on the plan).
    difficulty = llm_obj.get("difficulty")
    difficulty = difficulty if difficulty in _VALID_DIFFICULTY else default_difficulty
    all_exercises = [ex for block in plan["blocks"] for ex in block["exercises"]]
    estimated = _estimate_duration_minutes(all_exercises)
    requested_minutes = _coerce_int(llm_obj.get("durationMinutes"), 0)
    if requested_minutes and abs(estimated - requested_minutes) / requested_minutes > 0.2:
        warnings.append(
            f"You asked for about {requested_minutes} min; this plan is closer to "
            f"{estimated} min. Adjust sets or exercises as needed."
        )

    return VoiceDraftResult(
        success=True,
        transcript=transcript,
        plan=plan,
        intent=intent,
        confidence=confidence,
        difficulty=difficulty,
        estimated_duration_minutes=estimated,
        warnings=_dedupe(warnings),
        missing_info=missing_info,
        model=model,
    )


def _plan_has_exercises(plan: Optional[Mapping[str, Any]]) -> bool:
    if not plan:
        return False
    for block in plan.get("blocks") or []:
        if (block or {}).get("exercises"):
            return True
    return False


def _build_plan(
    resolved: list[dict],
    entries: list[cat.ExerciseEntry],
    llm_obj: Mapping[str, Any],
    existing_plan: Optional[Mapping[str, Any]],
    source: str,
) -> dict:
    groups = cat.plan_muscle_groups_for(entries)
    equipment: list[str] = []
    for e in entries:
        for eq in e.equipment:
            if eq != "bodyweight" and eq not in equipment:
                equipment.append(eq)
    llm_title = llm_obj.get("title")
    title = llm_title.strip() if isinstance(llm_title, str) and llm_title.strip() else None
    if not title and source != "create_modal":
        existing_title = (existing_plan or {}).get("title")
        if isinstance(existing_title, str) and existing_title.strip().lower() not in _DEFAULT_DRAFT_TITLES:
            title = existing_title.strip()
    if not title:
        title = _title_from_groups(groups)
    return {
        "title": title,
        "workout_type": "strength",
        "muscle_groups": groups,
        "equipment": equipment,
        "blocks": [{"name": None, "exercises": resolved}],
        "notes": None,
    }


def _merge_into_existing(
    existing_plan: Mapping[str, Any],
    resolved: list[dict],
    llm_obj: Mapping[str, Any],
) -> tuple[Optional[dict], list[str]]:
    """Merge new exercises into an existing draft: update matches in place,
    append the rest to the last block. Never silently replaces the user's work."""
    warnings: list[str] = []
    plan = json.loads(json.dumps(existing_plan))  # deep copy
    blocks = plan.get("blocks") or [{"name": None, "exercises": []}]
    if not blocks:
        blocks = [{"name": None, "exercises": []}]
    plan["blocks"] = blocks

    # Index existing exercises by normalized name.
    existing_index: dict[str, dict] = {}
    for block in blocks:
        for ex in block.get("exercises") or []:
            key = cat.normalize_name(ex.get("name"))
            if key:
                existing_index.setdefault(key, ex)

    added = 0
    updated = 0
    last_block = blocks[-1]
    last_block.setdefault("exercises", [])
    for ex in resolved:
        key = cat.normalize_name(ex["name"])
        target = existing_index.get(key)
        if target is not None:
            target["sets"] = ex["sets"]
            target["reps"] = ex["reps"]
            target["rest_sec"] = ex["rest_sec"]
            if ex["notes"]:
                target["notes"] = ex["notes"]
            updated += 1
        else:
            last_block["exercises"].append(ex)
            existing_index[key] = ex
            added += 1

    if added == 0 and updated == 0:
        return None, warnings

    # Recompute muscle groups / equipment across the merged plan.
    merged_entries: list[cat.ExerciseEntry] = []
    for block in blocks:
        for ex in block.get("exercises") or []:
            m = cat.match_exercise(ex.get("name"))
            if m is not None:
                merged_entries.append(m.entry)
    plan["muscle_groups"] = cat.plan_muscle_groups_for(merged_entries)
    merged_equipment = list(plan.get("equipment") or [])
    for e in merged_entries:
        for eq in e.equipment:
            if eq != "bodyweight" and eq not in merged_equipment:
                merged_equipment.append(eq)
    plan["equipment"] = merged_equipment

    # Adopt the LLM title only if the existing one is a placeholder draft title.
    existing_title = plan.get("title")
    if isinstance(existing_title, str) and existing_title.strip().lower() in _DEFAULT_DRAFT_TITLES:
        llm_title = llm_obj.get("title")
        if isinstance(llm_title, str) and llm_title.strip():
            plan["title"] = llm_title.strip()
    plan.setdefault("workout_type", "strength")
    plan.setdefault("notes", None)
    return plan, warnings


def _dedupe(values: Sequence[str]) -> list[str]:
    out: list[str] = []
    for v in values:
        if v not in out:
            out.append(v)
    return out


# ── Orchestration (network) ───────────────────────────────────────────────────

async def create_voice_draft(
    audio_path: Path,
    *,
    source: str,
    profile: Optional[Mapping[str, Any]] = None,
    recovery_block: str = "Recovery data unavailable.",
    equipment: Sequence[str] | None = None,
    injuries: Sequence[str] | None = None,
    existing_plan: Optional[Mapping[str, Any]] = None,
    language: Optional[str] = None,
) -> VoiceDraftResult:
    """Full pipeline: transcribe → LLM → validate. Network-bound."""
    transcription = await whisper.transcribe_file(audio_path, language=language)
    return await draft_from_transcription(
        transcription,
        source=source,
        profile=profile,
        recovery_block=recovery_block,
        equipment=equipment,
        injuries=injuries,
        existing_plan=existing_plan,
    )


async def draft_from_transcription(
    transcription: Optional[Mapping[str, Any]],
    *,
    source: str,
    profile: Optional[Mapping[str, Any]] = None,
    recovery_block: str = "Recovery data unavailable.",
    equipment: Sequence[str] | None = None,
    injuries: Sequence[str] | None = None,
    existing_plan: Optional[Mapping[str, Any]] = None,
) -> VoiceDraftResult:
    """LLM → validate, starting from an already-completed transcription.

    Split from :func:`create_voice_draft` so the caller can run transcription
    concurrently with the profile/recovery lookups it needs for the prompt.
    """
    if source not in VALID_SOURCES:
        raise VoiceWorkoutError(f"Invalid source: {source}")

    transcript = str((transcription or {}).get("text") or "").strip()
    if not transcript:
        return VoiceDraftResult(
            success=False, transcript="", reason="empty_transcript",
            message="I couldn't hear anything. Try recording again in a quieter spot.",
        )

    normalized_equipment = cat.normalize_equipment_list(equipment or [])
    candidates = cat.filter_candidates(
        muscle_groups=_hint_muscle_groups(transcript),
        equipment=normalized_equipment,
    )
    user_prompt = build_user_prompt(
        transcript=transcript,
        source=source,
        profile=profile,
        recovery_block=recovery_block,
        equipment=normalized_equipment,
        injuries=list(injuries or []),
        existing_plan=existing_plan,
        candidates=candidates,
    )
    llm_obj = await request_llm_draft(user_prompt)
    return assemble_draft(
        llm_obj,
        transcript=transcript,
        source=source,
        existing_plan=existing_plan,
        default_difficulty=_experience_level(profile),
    )


_GROUP_HINTS: dict[str, tuple[str, ...]] = {
    "chest": ("chest", "pec", "bench"),
    "back": ("back", "lat", "row", "pull"),
    "shoulders": ("shoulder", "delt", "press"),
    "arms": ("arm", "bicep", "tricep", "curl"),
    "legs": ("leg", "quad", "hamstring", "glute", "squat", "calf"),
    "core": ("core", "ab", "abs"),
}


def _hint_muscle_groups(transcript: str) -> list[str]:
    """Cheap keyword scan to focus the candidate list. Empty → full catalog."""
    norm = cat.normalize_name(transcript)
    hits: list[str] = []
    for group, kws in _GROUP_HINTS.items():
        if any(kw in norm for kw in kws) and group not in hits:
            hits.append(group)
    return hits
