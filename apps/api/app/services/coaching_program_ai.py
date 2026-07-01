"""Coach-side AI program generation.

Turns a coach's launch brief (goal, audience, days/week, split, equipment,
experience, length, coaching style) into a structured multi-week program in the
exact ``weeks`` jsonb shape ``coaching_programs`` stores and the dashboard editor
renders.

The LLM only *proposes*: it must pick exercises from the curated catalog (by id)
and the validation layer here re-resolves every exercise, clamps sets, sanitizes
reps, and guarantees the week/day structure the coach asked for. This mirrors the
voice-workout pipeline (``app.services.voice_workout``) so the safety rules live
in deterministic Python, not the model.

``assemble_program`` is pure (no network) so it can be unit tested directly;
``generate_program`` wires in the OpenAI call.
"""

from __future__ import annotations

import json
import logging
import os
import re
from dataclasses import dataclass, field
from typing import Any, Mapping, Optional, Sequence

import httpx

from app.data import exercise_catalog as cat
from app.services import openai_retry

OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
DEFAULT_MODEL = "gpt-4.1-mini"

_LOG = logging.getLogger(__name__)

# Structural bounds. Generous enough for real programs, tight enough to keep the
# response (and the editor) sane.
MIN_WEEKS, MAX_WEEKS = 1, 16
MIN_DAYS, MAX_DAYS = 1, 7
MIN_SETS, MAX_SETS = 1, 6
MAX_EXERCISES_PER_DAY = 10
_CANDIDATE_LIMIT = 300


SYSTEM_PROMPT = (
    "You are an elite strength & conditioning coach building a structured, "
    "multi-week training program that a fitness creator will sell to their paid "
    "coaching community. Design the program in the creator's coaching style and "
    "voice. The program must be progressive across weeks, match the requested "
    "training split and weekly frequency, and only use equipment the clients "
    "have. Pick the split that best fits days/week, experience, and goal — do "
    "NOT default to upper/lower when full body, push/pull/legs, or a body-part "
    "split is more appropriate. You may ONLY use exercises from the EXERCISE "
    "LIBRARY provided, referencing them by their id. Never invent exercises or "
    "ids. Return only valid JSON matching the schema. Do not include markdown."
)

_SCHEMA_BLOCK = """\
Return ONLY a JSON object with this exact shape (no markdown, no prose):
{
  "name": string,                // punchy program name in the coach's voice
  "description": string,         // 1-3 sentences selling the program to clients
  "coach_notes": string,         // how to run it: progression rules, RPE/load guidance, deload
  "weeks": [
    {
      "label": string,           // e.g. "Week 1 — Foundation"
      "workouts": [
        {
          "name": string,        // day name, e.g. "Lower Body" / "Push"
          "exercises": [
            {
              "exerciseId": string,   // MUST be an id from the EXERCISE LIBRARY
              "name": string,         // the library exercise name
              "sets": number,         // 1-6
              "reps": string,         // e.g. "8-10", "5", "AMRAP"
              "notes": string | null  // tempo / RPE / cues / progression for this lift
            }
          ]
        }
      ]
    }
  ]
}

Rules:
- Produce EXACTLY the requested number of weeks, and EXACTLY the requested number
  of training days in EVERY week.
- "exerciseId" MUST be an id from the EXERCISE LIBRARY below. If nothing fits,
  pick the closest library exercise rather than inventing one.
- Keep sets between 1 and 6. Use 3-7 exercises per day.
- Make the program PROGRESSIVE: vary intensity/volume week to week (e.g. add
  load/reps, then a lighter deload) and reflect that in the week labels and notes.
- Honor the training split: each day should focus the muscle groups that split
  implies, and day names should reflect it.
- For push_pull_legs at 4 days/week, use four distinct sessions (e.g. Push, Pull,
  Legs, Push) — not upper/lower.
- For full_body, every session trains the whole body with varied emphasis.
- Respect available equipment and the clients' experience level."""


# Coach wizard / onboarding split tokens → canonical split ids used in prompts.
_ONBOARDING_SPLIT_MAP: dict[str, str] = {
    "ppl": "push_pull_legs",
    "upper_lower": "upper_lower",
    "bro_split": "body_part",
    "full_body": "full_body",
    "five_three_one": "full_body",
    "arnold_split": "body_part",
}

_SPLIT_LABELS: dict[str, str] = {
    "full_body": "Full body",
    "upper_lower": "Upper / Lower",
    "push_pull_legs": "Push / Pull / Legs",
    "body_part": "Body-part split",
}

_BEGINNER_LEVELS = frozenset({"beginner", "zero_to_three_months", "three_to_twelve_months", "returning_after_layoff"})
_ADVANCED_LEVELS = frozenset({"advanced", "three_plus_years", "one_to_three_years"})


@dataclass(frozen=True)
class SplitRecommendation:
    split: str
    reason: str
    source: str  # coach | client | recommended


def _normalize_split_token(value: Optional[str]) -> Optional[str]:
    if not value:
        return None
    key = cat.normalize_name(str(value).strip()).replace(" ", "_")
    if key in _SPLIT_LABELS:
        return key
    return _ONBOARDING_SPLIT_MAP.get(key)


def recommend_training_split(
    *,
    days_per_week: int,
    goal: str,
    experience_level: Optional[str] = None,
    client_training_split: Optional[str] = None,
    session_length: Optional[str] = None,
) -> SplitRecommendation:
    """Pick a training split when the coach leaves it on 'Let AI decide'."""
    days = max(MIN_DAYS, min(MAX_DAYS, int(days_per_week or 3)))
    goal_key = cat.normalize_name(goal or "general").replace(" ", "_")
    exp = cat.normalize_name(experience_level or "intermediate").replace(" ", "_")
    is_beginner = goal_key == "beginner" or exp in _BEGINNER_LEVELS
    is_advanced = exp in _ADVANCED_LEVELS and exp != "one_to_three_years"

    client_split = _normalize_split_token(client_training_split)
    if client_split:
        return SplitRecommendation(
            client_split,
            f"Client onboarding preference: {_SPLIT_LABELS.get(client_split, client_split)}.",
            "client",
        )

    short_session = bool(
        session_length and ("30" in session_length or "45" in session_length)
    )

    if days <= 2:
        return SplitRecommendation(
            "full_body",
            f"{days} days/week — full body keeps every pattern trained without spreading volume too thin.",
            "recommended",
        )

    if days == 3:
        if is_beginner or goal_key in {"beginner", "general", "fat_loss", "strength"}:
            return SplitRecommendation(
                "full_body",
                "3 days/week with beginner or general goals — full body is the most efficient frequency.",
                "recommended",
            )
        return SplitRecommendation(
            "push_pull_legs",
            "3 days/week — classic push / pull / legs rotation fits the schedule.",
            "recommended",
        )

    if days == 4:
        if goal_key == "strength":
            return SplitRecommendation(
                "upper_lower",
                "4 days/week strength focus — upper/lower allows heavy compounds twice per week.",
                "recommended",
            )
        if is_beginner or goal_key in {"beginner", "general", "fat_loss"}:
            return SplitRecommendation(
                "full_body",
                "4 days/week — full-body sessions avoid defaulting to upper/lower when frequency supports whole-body work.",
                "recommended",
            )
        if goal_key == "athlete" or is_advanced:
            return SplitRecommendation(
                "push_pull_legs",
                "4 days/week athletic or advanced client — push/pull/legs (fourth day repeats the weakest link) beats a generic upper/lower split.",
                "recommended",
            )
        if short_session:
            return SplitRecommendation(
                "full_body",
                "4 days/week with short sessions — full-body days stay dense without long upper/lower marathons.",
                "recommended",
            )
        return SplitRecommendation(
            "push_pull_legs",
            "4 days/week hypertrophy — push/pull/legs gives better movement variety than another upper/lower template.",
            "recommended",
        )

    if days == 5:
        if goal_key in {"beginner", "general"} or is_beginner:
            return SplitRecommendation(
                "upper_lower",
                "5 days/week — upper/lower plus a fifth focus day balances volume for newer lifters.",
                "recommended",
            )
        return SplitRecommendation(
            "push_pull_legs",
            f"{days} days/week — push/pull/legs (or a hybrid) matches high-frequency hypertrophy work.",
            "recommended",
        )

    if days >= 6:
        return SplitRecommendation(
            "push_pull_legs",
            f"{days} days/week — push/pull/legs is the standard high-frequency layout.",
            "recommended",
        )

    return SplitRecommendation("full_body", "Default conservative split.", "recommended")


def resolve_training_split(
    *,
    explicit: Optional[str],
    days_per_week: int,
    goal: str,
    experience_level: Optional[str] = None,
    client_training_split: Optional[str] = None,
    session_length: Optional[str] = None,
) -> SplitRecommendation:
    """Use the coach's explicit split when set; otherwise recommend one."""
    chosen = _normalize_split_token(explicit)
    if chosen:
        return SplitRecommendation(
            chosen,
            f"Coach selected {_SPLIT_LABELS.get(chosen, chosen)}.",
            "coach",
        )
    return recommend_training_split(
        days_per_week=days_per_week,
        goal=goal,
        experience_level=experience_level,
        client_training_split=client_training_split,
        session_length=session_length,
    )


@dataclass
class GeneratedProgram:
    name: str
    description: str
    coach_notes: str
    weeks: list[dict]
    warnings: list[str] = field(default_factory=list)
    model: Optional[str] = None
    recommended_split: Optional[str] = None
    split_reason: Optional[str] = None


class ProgramGenerationError(RuntimeError):
    """Raised for unrecoverable generation failures (LLM/IO/parse)."""


# ── Equipment mapping ──────────────────────────────────────────────────────────

# Coarse equipment choices from the launch wizard → catalog equipment tokens.
# A full gym means "no restriction" (return None so every exercise is a candidate).
_EQUIPMENT_PRESETS: dict[str, Optional[list[str]]] = {
    "full_gym": None,
    "gym": None,
    "commercial_gym": None,
    "dumbbells": ["dumbbell", "bench", "bodyweight"],
    "dumbbells_only": ["dumbbell", "bench", "bodyweight"],
    "home_gym": [
        "dumbbell",
        "barbell",
        "bench",
        "kettlebell",
        "resistance band",
        "pull-up bar",
        "bodyweight",
    ],
    "minimal": ["dumbbell", "resistance band", "kettlebell", "pull-up bar", "bodyweight"],
    "bodyweight": ["bodyweight", "pull-up bar", "dip station"],
}


def _equipment_tokens(equipment: Optional[str]) -> Optional[list[str]]:
    if not equipment:
        return None
    key = cat.normalize_name(equipment).replace(" ", "_")
    if key in _EQUIPMENT_PRESETS:
        return _EQUIPMENT_PRESETS[key]
    # Fall back to interpreting free text as catalog tokens; empty → no filter.
    tokens = cat.normalize_equipment_list(re.split(r"[,/;]+", equipment))
    return tokens or None


# ── Prompt building ─────────────────────────────────────────────────────────────

def _as_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, list):
        return [str(v).strip() for v in value if str(v).strip()]
    text = str(value).strip()
    return [text] if text else []


def format_client_context(deep: Mapping[str, Any]) -> str:
    """Turn a coach deep-dive payload into LLM-readable client context."""
    client = deep.get("client") if isinstance(deep.get("client"), dict) else {}
    intake = deep.get("intake") if isinstance(deep.get("intake"), dict) else {}
    mobile = deep.get("mobile") if isinstance(deep.get("mobile"), dict) else {}
    profile = mobile.get("profile") if isinstance(mobile.get("profile"), dict) else {}
    onboarding = mobile.get("onboarding") if isinstance(mobile.get("onboarding"), dict) else {}

    name = (
        client.get("preferred_name")
        or client.get("name")
        or profile.get("full_name")
        or "Client"
    )
    lines: list[str] = [f"Name: {name}"]

    age = onboarding.get("age")
    if age:
        lines.append(f"Age: {age}")
    sex = onboarding.get("sex")
    if sex:
        lines.append(f"Sex: {sex}")
    height = onboarding.get("height_inches")
    if height:
        lines.append(f"Height (in): {height}")

    weights = deep.get("weight") if isinstance(deep.get("weight"), list) else []
    if weights:
        latest = weights[0]
        if isinstance(latest, dict) and latest.get("weight_lbs") is not None:
            lines.append(f"Latest weight (lbs): {latest['weight_lbs']}")

    goal_statement = client.get("goal_statement")
    if goal_statement:
        lines.append(f"Stated goal: {goal_statement}")

    primary_goal = intake.get("primary_goal")
    if primary_goal:
        lines.append(f"Primary goal (intake): {primary_goal}")
    goals = _as_list(intake.get("goals"))
    if goals:
        lines.append(f"Goals: {', '.join(goals)}")

    motivation = intake.get("motivation")
    intake_extra = intake.get("extra") if isinstance(intake.get("extra"), dict) else {}
    goal_detail = intake_extra.get("goal_detail")
    if motivation or goal_detail:
        lines.append(f"Motivation / goal detail: {motivation or goal_detail}")

    timeframe = intake_extra.get("goal_timeframe")
    if timeframe:
        lines.append(f"Goal timeframe: {timeframe}")

    experience = intake.get("experience_level") or onboarding.get("experience_level")
    if experience:
        lines.append(f"Experience level: {experience}")

    sessions = intake.get("sessions_per_week") or onboarding.get("days_per_week")
    if sessions:
        lines.append(f"Preferred training days per week: {sessions}")

    training_split = onboarding.get("training_split")
    if training_split:
        lines.append(f"Preferred training split (onboarding): {training_split}")
    custom_split = onboarding.get("custom_split_notes")
    if custom_split:
        lines.append(f"Custom split notes: {custom_split}")

    training_days = _as_list(intake_extra.get("training_days"))
    if training_days:
        lines.append(f"Available training days: {', '.join(training_days)}")

    time_per_session = intake.get("time_per_session")
    if time_per_session:
        lines.append(f"Time per session (minutes): {time_per_session}")

    equipment = _as_list(intake.get("equipment")) or _as_list(onboarding.get("available_equipment"))
    if equipment:
        lines.append(f"Equipment: {', '.join(equipment)}")

    injuries = intake.get("injuries")
    if injuries:
        lines.append(f"Injuries / limitations: {injuries}")

    restrictions = _as_list(intake.get("food_restrictions")) or _as_list(
        intake_extra.get("food_restrictions")
    )
    if restrictions:
        lines.append(f"Food restrictions: {', '.join(restrictions)}")

    nutrition = intake_extra.get("nutrition_support")
    if nutrition:
        lines.append(f"Nutrition support preference: {nutrition}")

    extra_notes = intake_extra.get("extra_notes")
    if extra_notes:
        lines.append(f"Client notes: {extra_notes}")

    lifts = mobile.get("lifts") if isinstance(mobile.get("lifts"), list) else []
    lift_lines = []
    for row in lifts[:12]:
        if not isinstance(row, dict):
            continue
        ex = row.get("exercise_name")
        weight = row.get("weight_lbs")
        reps = row.get("reps")
        if ex and weight is not None:
            lift_lines.append(f"{ex}: {weight} lbs x {reps or '?'} reps")
    if lift_lines:
        lines.append("Recent lifts:\n  - " + "\n  - ".join(lift_lines))

    completed = mobile.get("completed_workouts") if isinstance(mobile.get("completed_workouts"), list) else []
    if completed:
        lines.append(f"Completed workouts on record: {len(completed)}")

    program = deep.get("program") if isinstance(deep.get("program"), dict) else None
    if program and program.get("name"):
        lines.append(f"Current program: {program['name']}")

    return "\n".join(lines)


def build_user_prompt(
    *,
    goal: str,
    audience: Optional[str],
    experience_level: Optional[str],
    days_per_week: int,
    weeks: int,
    split: Optional[str],
    split_recommendation: Optional[SplitRecommendation] = None,
    equipment: Optional[str],
    session_length: Optional[str],
    coaching_style: Optional[str],
    extra_notes: Optional[str],
    program_name: Optional[str],
    client_context: Optional[str] = None,
    candidates: Sequence[cat.ExerciseEntry],
) -> str:
    brief: list[str] = [
        f"PRIMARY GOAL: {goal}",
        f"TRAINING FREQUENCY: {days_per_week} days per week",
        f"PROGRAM LENGTH: {weeks} weeks",
    ]
    if split_recommendation:
        label = _SPLIT_LABELS.get(split_recommendation.split, split_recommendation.split)
        brief.append(f"TRAINING SPLIT: {label} ({split_recommendation.split})")
        brief.append(f"SPLIT RATIONALE: {split_recommendation.reason}")
    elif split:
        brief.append(f"PREFERRED SPLIT: {split}")
    if experience_level:
        brief.append(f"CLIENT EXPERIENCE LEVEL: {experience_level}")
    if equipment:
        brief.append(f"AVAILABLE EQUIPMENT: {equipment}")
    if session_length:
        brief.append(f"TARGET SESSION LENGTH: {session_length}")
    if audience:
        brief.append(f"WHO THIS IS FOR: {audience}")
    if coaching_style:
        brief.append(f"COACH'S STYLE / PHILOSOPHY (write in this voice): {coaching_style}")
    if program_name:
        brief.append(f"SUGGESTED PROGRAM NAME (improve on it if weak): {program_name}")
    if extra_notes:
        brief.append(f"ADDITIONAL COACH NOTES / CONTENT: {extra_notes}")

    sections = [
        "COACH LAUNCH BRIEF:\n" + "\n".join(brief),
    ]
    if client_context:
        sections.append(
            "SPECIFIC CLIENT PROFILE (program is for this individual — honor their "
            "constraints, injuries, equipment, and experience):\n" + client_context
        )
    sections.extend(
        [
            "EXERCISE LIBRARY (only use ids from this list):\n"
            + cat.candidate_prompt_lines(candidates),
            _SCHEMA_BLOCK,
        ]
    )
    return "\n\n".join(sections)


def _openai_api_key() -> str:
    key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    if not key:
        raise ProgramGenerationError("OPENAI_API_KEY is not set")
    return key


def _resolve_model() -> str:
    return (
        os.environ.get("COACHING_PROGRAM_MODEL")
        or os.environ.get("OPENAI_CHAT_MODEL")
        or DEFAULT_MODEL
    ).strip()


async def request_llm_program(user_prompt: str) -> dict:
    """Call the chat model and return the parsed JSON object."""
    key = _openai_api_key()
    model = _resolve_model()
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.4,
        "max_tokens": 4000,
        "response_format": {"type": "json_object"},
    }
    timeout = httpx.Timeout(120.0, connect=15.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        _LOG.info("ai_provider=OpenAI task=coaching_program model=%s", model)

        async def _do_post() -> httpx.Response:
            return await client.post(OPENAI_CHAT_URL, headers=headers, json=payload)

        try:
            resp = await openai_retry.post_with_retries(
                _do_post, log_label=f"task=coaching_program model={model}"
            )
        except httpx.RequestError as exc:
            raise ProgramGenerationError(f"OpenAI chat network error: {exc}") from exc

    if resp.status_code != 200:
        body = resp.text[:300] if resp.text else "(empty)"
        raise ProgramGenerationError(f"OpenAI chat HTTP {resp.status_code}: {body}")

    choices = resp.json().get("choices") or []
    if not choices:
        raise ProgramGenerationError("OpenAI returned no choices")
    raw = ((choices[0].get("message") or {}).get("content") or "").strip()
    if raw.startswith("```"):
        raw = "\n".join(l for l in raw.splitlines() if not l.strip().startswith("```")).strip()
    try:
        obj = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ProgramGenerationError(f"LLM returned invalid JSON: {exc}") from exc
    if not isinstance(obj, dict):
        raise ProgramGenerationError(f"Expected JSON object, got {type(obj).__name__}")
    obj.setdefault("_model", model)
    return obj


# ── Validation / assembly (pure) ────────────────────────────────────────────────

def _clamp_int(value: Any, lo: int, hi: int, default: int) -> int:
    try:
        if isinstance(value, bool):
            n = default
        elif isinstance(value, (int, float)):
            n = int(round(value))
        elif isinstance(value, str):
            nums = re.findall(r"\d+", value)
            n = int(nums[0]) if nums else default
        else:
            n = default
    except (TypeError, ValueError):
        n = default
    return max(lo, min(hi, n))


def _clean_reps(value: Any) -> str:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(int(value))
    if isinstance(value, str):
        cleaned = value.strip()
        if cleaned:
            return cleaned[:24]
    return "10"


def _clean_str(value: Any, *, limit: int) -> str:
    if isinstance(value, str):
        return value.strip()[:limit]
    return ""


def _resolve_exercise(raw: Mapping[str, Any]) -> Optional[cat.ExerciseEntry]:
    matched_id = raw.get("exerciseId")
    if isinstance(matched_id, str) and matched_id.strip():
        entry = cat.get_by_id(matched_id.strip())
        if entry is not None:
            return entry
    name = raw.get("name")
    if isinstance(name, str) and name.strip():
        match = cat.match_exercise(name)
        if match is not None:
            return match.entry
    return None


def assemble_program(
    llm_obj: Mapping[str, Any],
    *,
    goal: str,
    days_per_week: int,
    weeks: int,
) -> GeneratedProgram:
    """Validate the LLM output into a safe, well-formed program payload. Pure."""
    model = llm_obj.get("_model")
    warnings: list[str] = []

    name = _clean_str(llm_obj.get("name"), limit=200) or f"{goal.title()} Program"
    description = _clean_str(llm_obj.get("description"), limit=2000)
    coach_notes = _clean_str(llm_obj.get("coach_notes"), limit=4000)

    raw_weeks = llm_obj.get("weeks")
    if not isinstance(raw_weeks, list) or not raw_weeks:
        raise ProgramGenerationError("LLM returned no weeks")

    out_weeks: list[dict] = []
    dropped = 0
    for wi, raw_week in enumerate(raw_weeks[:MAX_WEEKS]):
        if not isinstance(raw_week, Mapping):
            continue
        label = _clean_str(raw_week.get("label"), limit=120) or f"Week {wi + 1}"
        raw_workouts = raw_week.get("workouts")
        workouts: list[dict] = []
        if isinstance(raw_workouts, list):
            for di, raw_day in enumerate(raw_workouts[:MAX_DAYS]):
                if not isinstance(raw_day, Mapping):
                    continue
                day_name = _clean_str(raw_day.get("name"), limit=120) or f"Day {di + 1}"
                exercises: list[dict] = []
                seen: set[str] = set()
                for raw_ex in (raw_day.get("exercises") or [])[:MAX_EXERCISES_PER_DAY]:
                    if not isinstance(raw_ex, Mapping):
                        continue
                    entry = _resolve_exercise(raw_ex)
                    if entry is not None:
                        ex_name = entry.name
                        default_sets = entry.default_sets
                        default_reps = entry.default_reps
                    else:
                        ex_name = _clean_str(raw_ex.get("name"), limit=120)
                        if not ex_name:
                            continue
                        dropped += 1
                        default_sets, default_reps = 3, 10
                    key = cat.normalize_name(ex_name)
                    if key in seen:
                        continue
                    seen.add(key)
                    exercises.append(
                        {
                            "name": ex_name,
                            "sets": str(_clamp_int(raw_ex.get("sets"), MIN_SETS, MAX_SETS, default_sets)),
                            "reps": _clean_reps(raw_ex.get("reps") if raw_ex.get("reps") is not None else default_reps),
                            "notes": _clean_str(raw_ex.get("notes"), limit=400),
                            **({"exercise_id": entry.id} if entry is not None else {}),
                        }
                    )
                workouts.append({"day": di + 1, "name": day_name, "exercises": exercises})
        out_weeks.append({"week": wi + 1, "label": label, "workouts": workouts})

    if not out_weeks:
        raise ProgramGenerationError("No valid weeks could be assembled")

    produced_weeks = len(out_weeks)
    if produced_weeks != weeks:
        warnings.append(
            f"Generated {produced_weeks} week{'s' if produced_weeks != 1 else ''} "
            f"(you asked for {weeks}). Add or remove weeks in the editor."
        )
    if dropped:
        warnings.append(
            f"{dropped} exercise{'s' if dropped != 1 else ''} weren't in the library "
            "and were kept as plain text — double-check them."
        )

    return GeneratedProgram(
        name=name,
        description=description,
        coach_notes=coach_notes,
        weeks=out_weeks,
        warnings=warnings,
        model=str(model) if model else None,
    )


# ── Orchestration (network) ─────────────────────────────────────────────────────

async def generate_program(
    *,
    goal: str,
    audience: Optional[str] = None,
    experience_level: Optional[str] = None,
    days_per_week: int = 3,
    weeks: int = 4,
    split: Optional[str] = None,
    equipment: Optional[str] = None,
    session_length: Optional[str] = None,
    coaching_style: Optional[str] = None,
    extra_notes: Optional[str] = None,
    program_name: Optional[str] = None,
    client_context: Optional[str] = None,
    client_training_split: Optional[str] = None,
) -> GeneratedProgram:
    """Full pipeline: build prompt → LLM → validate. Network-bound."""
    goal = (goal or "").strip() or "general fitness"
    days_per_week = max(MIN_DAYS, min(MAX_DAYS, int(days_per_week or 3)))
    weeks = max(MIN_WEEKS, min(MAX_WEEKS, int(weeks or 4)))

    split_choice = resolve_training_split(
        explicit=split,
        days_per_week=days_per_week,
        goal=goal,
        experience_level=experience_level,
        client_training_split=client_training_split,
        session_length=session_length,
    )

    candidates = cat.filter_candidates(
        equipment=_equipment_tokens(equipment),
        limit=_CANDIDATE_LIMIT,
    )
    user_prompt = build_user_prompt(
        goal=goal,
        audience=audience,
        experience_level=experience_level,
        days_per_week=days_per_week,
        weeks=weeks,
        split=split_choice.split,
        split_recommendation=split_choice,
        equipment=equipment,
        session_length=session_length,
        coaching_style=coaching_style,
        extra_notes=extra_notes,
        program_name=program_name,
        client_context=client_context,
        candidates=candidates,
    )
    llm_obj = await request_llm_program(user_prompt)
    assembled = assemble_program(llm_obj, goal=goal, days_per_week=days_per_week, weeks=weeks)
    split_label = _SPLIT_LABELS.get(split_choice.split, split_choice.split)
    split_warning = f"Training split: {split_label} — {split_choice.reason}"
    warnings = [split_warning, *assembled.warnings]
    return GeneratedProgram(
        name=assembled.name,
        description=assembled.description,
        coach_notes=assembled.coach_notes,
        weeks=assembled.weeks,
        warnings=warnings,
        model=assembled.model,
        recommended_split=split_choice.split,
        split_reason=split_choice.reason,
    )
