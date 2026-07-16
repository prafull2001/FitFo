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

import copy
import json
import logging
import os
import re
from dataclasses import dataclass, field
from typing import Any, Mapping, Optional, Sequence

import httpx

from app.data import exercise_catalog as cat
from app.services import coaching_goal_prescriptions as rx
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
    "ids. "
    "PROGRAMMING PROTOCOL (follow exactly): every exercise is 2 sets, and every "
    "set is taken to failure. Keep reps low — compound lifts 3-6 reps, "
    "accessory/isolation work 6-8 reps, and small fast-recovering muscles like "
    "calves and lateral raises 6-10 reps. Never program more than 10 reps. Put "
    "the compound lifts first each day. Every exercise's notes must state that "
    "failure should fall inside the suggested rep range. "
    "Return only valid JSON matching the schema. Do not include markdown."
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
              "sets": number,         // always 2
              "reps": string,         // compounds "3-6", accessories "6-8", calves/lat raises "6-10" (never over 10)
              "notes": string | null  // cues + a line that failure should fall inside the rep range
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
- Use 3-7 exercises per day and put the compound lifts first.
- Every exercise is EXACTLY 2 sets, every set taken to failure.
- Reps: compounds 3-6, accessories/isolation 6-8, small muscles like calves and
  lateral raises 6-10. NEVER prescribe more than 10 reps.
- Every exercise's "notes" must include a line telling the client that failure
  should fall inside the suggested rep range.
- Make the program PROGRESSIVE via load and reps within these ranges week to week
  (add reps toward the top of the range, then add load and reset) and reflect that
  in the week labels and notes.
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
    obj = _loads_llm_json(raw)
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


_REP_SHIFT_DOWN_RE = re.compile(
    r"(?is)\b(?:lower|decrease|reduce|drop|subtract|cut)\b.{0,48}?\breps?\b.{0,48}?\bby\s+(\d+)"
)
_REP_SHIFT_UP_RE = re.compile(
    r"(?is)\b(?:raise|increase|add|bump)\b.{0,48}?\breps?\b.{0,48}?\bby\s+(\d+)"
)
_REP_SHIFT_STRUCTURAL_RE = re.compile(
    r"(?i)\b(swap|replace|substitut|remove\s+exercise|add\s+exercise|delete\s+exercise|"
    r"rename|new\s+day|change\s+the\s+split|instead\s+of)\b"
)


def parse_rep_shift_instruction(instruction: str) -> Optional[int]:
    """Signed rep delta for pure “lower/raise reps by N” edits, else None."""
    text = (instruction or "").strip()
    if not text or _REP_SHIFT_STRUCTURAL_RE.search(text):
        return None
    down = _REP_SHIFT_DOWN_RE.search(text)
    if down:
        return -int(down.group(1))
    up = _REP_SHIFT_UP_RE.search(text)
    if up:
        return int(up.group(1))
    return None


def shift_rep_scheme(reps: str, delta: int) -> str:
    """Shift every integer in a rep string (e.g. ``10-12`` + -4 → ``6-8``)."""
    raw = str(reps or "").strip()
    if not raw or delta == 0 or not re.search(r"\d", raw):
        return raw

    def _bump(match: re.Match[str]) -> str:
        return str(max(1, int(match.group(0)) + delta))

    return re.sub(r"\d+", _bump, raw)


def apply_rep_delta_to_weeks(
    weeks: Sequence[Mapping[str, Any]], delta: int
) -> list[dict]:
    """Deep-copy weeks and shift every exercise's reps by ``delta``."""
    out = copy.deepcopy(list(weeks))
    for week in out:
        if not isinstance(week, dict):
            continue
        for day in week.get("workouts") or []:
            if not isinstance(day, dict):
                continue
            for ex in day.get("exercises") or []:
                if not isinstance(ex, dict):
                    continue
                ex["reps"] = shift_rep_scheme(str(ex.get("reps") or ""), delta)
    return out


def _strip_json_fence(raw: str) -> str:
    text = (raw or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    return text.strip()


def _repair_json_text(text: str) -> str:
    """Fix common LLM JSON slip-ups (trailing commas before } / ])."""
    return re.sub(r",(\s*[}\]])", r"\1", text)


def _loads_llm_json(raw: str) -> dict:
    """Parse model JSON, repairing trailing commas when needed."""
    text = _strip_json_fence(raw)
    try:
        obj = json.loads(text)
    except json.JSONDecodeError:
        try:
            obj = json.loads(_repair_json_text(text))
        except json.JSONDecodeError as exc:
            raise ProgramGenerationError(f"LLM returned invalid JSON: {exc}") from exc
    if not isinstance(obj, dict):
        raise ProgramGenerationError(f"Expected JSON object, got {type(obj).__name__}")
    return obj


_WEEKDAY_NAMES = (
    "monday|tuesday|wednesday|thursday|friday|saturday|sunday"
)
_SESSION_ONLY_RE = re.compile(
    r"^(push|pull|legs?(?:\s*(?:&|and)\s*abs)?|upper|lower|"
    r"chest(?:\s*(?:&|and)\s*back)?|"
    r"shoulders?(?:\s*(?:&|and)\s*arms)?)\s*$",
    re.I,
)
_EXERCISE_LINE_RE = re.compile(
    r"^(?P<name>.+?)\s+(?P<sets>\d+)\s*[x×X]\s*(?P<reps>\d+\s*[–\-—]\s*\d+|\d+)\s*$"
)


def _parse_day_header(line: str) -> Optional[str]:
    """Return workout name for a day header line, or None if not a header."""
    s = line.strip().strip("*").strip()
    if not s:
        return None
    m = re.match(rf"^({_WEEKDAY_NAMES})\s*[–—\-:]\s*(.+)$", s, re.I)
    if m:
        session = m.group(2).strip()
        return session or m.group(1).title()
    m = re.match(r"^day\s*(\d+)\s*[–—\-:]*\s*(.*)$", s, re.I)
    if m:
        rest = (m.group(2) or "").strip()
        return rest or f"Day {m.group(1)}"
    if _SESSION_ONLY_RE.match(s):
        return s
    return None


def _normalize_rep_token(reps: str) -> str:
    cleaned = re.sub(r"\s+", "", str(reps or ""))
    return cleaned.replace("–", "-").replace("—", "-")


def try_parse_plain_program_text(text: str) -> Optional[list[dict]]:
    """Parse ``Monday – Push`` / ``Incline DB Press 2x8–10`` pastes into workouts.

    Returns a list of workout dicts (``name``, ``day``, ``exercises``) or None when
    the text does not look like a structured training week.
    """
    workouts: list[dict] = []
    current: Optional[dict] = None
    for raw_line in (text or "").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        day_name = _parse_day_header(line)
        if day_name is not None:
            current = {"name": day_name[:120], "exercises": []}
            workouts.append(current)
            continue
        match = _EXERCISE_LINE_RE.match(line)
        if match and current is not None:
            current["exercises"].append(
                {
                    "name": match.group("name").strip()[:120],
                    "sets": match.group("sets"),
                    "reps": _normalize_rep_token(match.group("reps")),
                }
            )
    workouts = [w for w in workouts if w.get("exercises")]
    total_exercises = sum(len(w["exercises"]) for w in workouts)
    if len(workouts) < 2 or total_exercises < 4:
        return None
    for index, workout in enumerate(workouts):
        workout["day"] = index + 1
    return workouts


def looks_like_pasted_program(text: str) -> bool:
    return try_parse_plain_program_text(text) is not None


def weeks_from_plain_program_text(text: str) -> Optional[list[dict]]:
    """Build a one-week ``weeks`` payload from a plain-text plan paste."""
    workouts = try_parse_plain_program_text(text)
    if not workouts:
        return None
    return [{"week": 1, "label": "Week 1", "workouts": workouts}]


def _clean_str(value: Any, *, limit: int) -> str:
    if isinstance(value, str):
        return value.strip()[:limit]
    return ""


def _default_failure_reps(entry: Optional[cat.ExerciseEntry], raw_ex: Mapping[str, Any]) -> str:
    """Bucket a rep range for the failure protocol when the model omits reps."""
    name = (entry.name if entry is not None else str(raw_ex.get("name") or "")).lower()
    if any(k in name for k in ("calf", "calve", "lateral raise", "lat raise", "side raise")):
        return rx.FAILURE_SMALL_ISOLATION_REPS
    movement = getattr(entry, "movement", "") if entry is not None else ""
    if movement == "compound":
        return rx.FAILURE_COMPOUND_REPS
    return rx.FAILURE_ACCESSORY_REPS


def _with_failure_note(note: str, reps: str) -> str:
    """Ensure the exercise note tells the client to hit failure inside the range."""
    line = rx.failure_note(rx.FAILURE_SETS, reps)
    base = (note or "").strip()
    if not base:
        return line
    if "failure" in base.lower() and "range" in base.lower():
        return base
    sep = " " if base.endswith((".", "!", "?")) else ". "
    return f"{base}{sep}{line}"


def _resolve_exercise(raw: Mapping[str, Any]) -> Optional[cat.ExerciseEntry]:
    matched_id = raw.get("exerciseId") or raw.get("exercise_id")
    if isinstance(matched_id, str) and matched_id.strip():
        entry = cat.get_by_id(matched_id.strip())
        if entry is not None:
            return entry
    name = raw.get("name")
    if not isinstance(name, str) or not name.strip():
        return None
    notes = raw.get("notes")
    note_s = notes.strip() if isinstance(notes, str) else ""
    queries = [name.strip()]
    if note_s:
        # Fold cues like "Low incline" back into the name for catalog matching.
        queries.insert(0, f"{note_s} {name.strip()}")
    for query in queries:
        match = cat.match_exercise(query)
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
                    else:
                        ex_name = _clean_str(raw_ex.get("name"), limit=120)
                        if not ex_name:
                            continue
                        dropped += 1
                    key = cat.normalize_name(ex_name)
                    if key in seen:
                        continue
                    seen.add(key)
                    # Failure protocol: 2 sets, reps bucketed to the house scheme
                    # (compounds 3-6, accessories 6-8, calves/lat raises 6-10), and
                    # a note telling the client to hit failure inside the range.
                    reps = _default_failure_reps(entry, raw_ex)
                    exercises.append(
                        {
                            "name": ex_name,
                            "sets": str(rx.FAILURE_SETS),
                            "reps": reps,
                            "notes": _with_failure_note(_clean_str(raw_ex.get("notes"), limit=400), reps),
                            **({"exercise_id": entry.id} if entry is not None else {}),
                        }
                    )
                workout: dict[str, Any] = {"day": di + 1, "name": day_name, "exercises": exercises}
                day_note = _clean_str(raw_day.get("note"), limit=600)
                if day_note:
                    workout["note"] = day_note
                workouts.append(workout)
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


# ── AI edit layer (natural-language program edits) ──────────────────────────────
#
# A shared layer that takes an EXISTING program (the ``weeks`` jsonb the editor
# already renders) plus a coach's plain-English instruction and returns a
# *proposed* new ``weeks`` payload, a structural diff, and safety warnings. It is
# preview-only: nothing is persisted here — the router hands the proposal back to
# the editor, and the coach applies it through the existing PATCH / approve /
# publish paths. This mirrors ``generate_program``: the model only proposes, and
# deterministic Python re-resolves every exercise and re-checks client
# constraints so the safety rules never depend on the LLM.

EDIT_SYSTEM_PROMPT = (
    "You are an elite strength & conditioning coach editing an EXISTING training "
    "program on behalf of the coach who owns it. You will be given the current "
    "program as JSON (weeks → workouts → exercises) and a natural-language "
    "instruction from the coach. Interpret the instruction as concrete "
    "programming constraints (movement-pattern frequency per week, rep ranges, "
    "intensity like heavy/low-rep vs light/high-rep recovery work, exercise "
    "substitutions) and apply ONLY those changes. Preserve everything the coach "
    "did not ask to change: keep the same number of weeks, the same number of "
    "training days per week, the split, the program name, and any exercises and "
    "set/rep schemes unrelated to the request. Honor the client's injuries, "
    "avoided exercises, available equipment, available days, and experience "
    "level. You may ONLY use exercises from the EXERCISE LIBRARY provided, "
    "referencing them by their id. Never invent exercises or ids. Return only "
    "valid JSON matching the schema. Do not include markdown."
)

_EDIT_SCHEMA_BLOCK = """\
Return ONLY a JSON object with this exact shape (no markdown, no prose):
{
  "summary": string,            // 1-3 sentences describing the changes you made
  "warnings": [string],         // coaching cautions (injuries, load, equipment). May be empty.
  "weeks": [                    // the FULL program after edits — every week, in order
    {
      "week": number,           // 1-based week number (keep the original numbering)
      "label": string,          // keep the original label unless the edit changes the week's theme
      "workouts": [
        {
          "day": number,        // 1-based day number within the week
          "name": string,       // day name (e.g. "Lower A"); keep unless the edit changes focus
          "note": string | null,// coach's motivational/context note for the whole workout; copy through verbatim unless the instruction changes it
          "exercises": [
            {
              "exerciseId": string,   // MUST be an id from the EXERCISE LIBRARY
              "name": string,         // the library exercise name
              "sets": number,         // always 2
              "reps": string,         // compounds "3-6", accessories "6-8", calves/lat raises "6-10" (never over 10)
              "notes": string | null  // cues + a line that failure should fall inside the rep range
            }
          ]
        }
      ]
    }
  ]
}

Rules:
- Return the ENTIRE program (all weeks and all days), not just the changed parts.
- Change ONLY what the instruction requires. Copy every unchanged exercise,
  set/rep scheme, day name, and week label through verbatim.
- Preserve week count and the number of training days in every week unless the
  instruction explicitly asks to add/remove weeks or days.
- "exerciseId" MUST be an id from the EXERCISE LIBRARY below. If nothing fits,
  pick the closest available library exercise rather than inventing one.
- Every exercise is 2 sets, every set to failure. Reps: compounds 3-6,
  accessories/isolation 6-8, calves and lateral raises 6-10 — never over 10.
- Every exercise's notes must include a line that failure should fall inside the
  suggested rep range.
- Respect the client's injuries, avoided exercises, and available equipment when
  choosing substitutions."""


@dataclass
class ProgramEditResult:
    proposed_weeks: list[dict]
    summary: str
    diff: list[dict] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    model: Optional[str] = None


# Keywords used for deterministic, LLM-independent safety warnings.
_KNEE_PAIN_RE = re.compile(r"\b(knee|patella|acl|mcl|meniscus)\b", re.IGNORECASE)
_BACK_PAIN_RE = re.compile(r"\b(low[\s-]?back|lower[\s-]?back|lumbar|herniat|disc|sciatic)\b", re.IGNORECASE)
_SHOULDER_PAIN_RE = re.compile(r"\b(shoulder|rotator cuff|labrum|ac joint)\b", re.IGNORECASE)

_HEAVY_SQUAT_RE = re.compile(r"\b(back squat|barbell squat|front squat)\b", re.IGNORECASE)
_HEAVY_HINGE_RE = re.compile(r"\b(deadlift|romanian deadlift|rdl|good morning)\b", re.IGNORECASE)
_OVERHEAD_RE = re.compile(r"\b(overhead press|military press|push press|snatch|jerk)\b", re.IGNORECASE)


def _reps_low_end(reps: Any) -> Optional[int]:
    """Smallest number in a rep string (e.g. '3-5' → 3, '5' → 5). None if unparseable."""
    nums = re.findall(r"\d+", str(reps or ""))
    return min(int(n) for n in nums) if nums else None


def extract_client_constraints(deep: Optional[Mapping[str, Any]]) -> dict[str, Any]:
    """Pull the guardrails an edit must respect out of a coach deep-dive payload.

    Returns a plain dict (JSON-safe) so it can be echoed into the LLM prompt and
    fed to the deterministic ``constraint_warnings`` check.
    """
    if not isinstance(deep, Mapping):
        return {}
    client = deep.get("client") if isinstance(deep.get("client"), dict) else {}
    intake = deep.get("intake") if isinstance(deep.get("intake"), dict) else {}
    extra = intake.get("extra") if isinstance(intake.get("extra"), dict) else {}
    mobile = deep.get("mobile") if isinstance(deep.get("mobile"), dict) else {}
    onboarding = mobile.get("onboarding") if isinstance(mobile.get("onboarding"), dict) else {}

    injuries_parts = [
        intake.get("injuries"),
        extra.get("pain_notes"),
        ", ".join(_as_list(extra.get("pain_flags"))) or None,
    ]
    injuries = "; ".join(p for p in (str(x).strip() for x in injuries_parts if x) if p)

    equipment = _as_list(intake.get("equipment")) or _as_list(onboarding.get("available_equipment"))
    days = intake.get("sessions_per_week") or onboarding.get("days_per_week")
    experience = intake.get("experience_level") or onboarding.get("experience_level")

    name = (
        client.get("preferred_name")
        or client.get("name")
        or (mobile.get("profile") or {}).get("full_name")
        or "Client"
    )

    return {
        "name": name,
        "injuries": injuries or None,
        "avoid_exercises": _as_list(extra.get("avoid_exercises")),
        "equipment": equipment,
        "days_per_week": int(days) if isinstance(days, (int, float)) and not isinstance(days, bool) else None,
        "experience_level": experience or None,
        "goal": intake.get("primary_goal") or client.get("goal_statement") or None,
    }


def _constraints_prompt_block(constraints: Mapping[str, Any]) -> str:
    lines: list[str] = []
    if constraints.get("goal"):
        lines.append(f"Goal: {constraints['goal']}")
    if constraints.get("experience_level"):
        lines.append(f"Experience level: {constraints['experience_level']}")
    if constraints.get("days_per_week"):
        lines.append(f"Available training days per week: {constraints['days_per_week']}")
    if constraints.get("equipment"):
        lines.append(f"Available equipment: {', '.join(constraints['equipment'])}")
    if constraints.get("injuries"):
        lines.append(f"Injuries / limitations: {constraints['injuries']}")
    if constraints.get("avoid_exercises"):
        lines.append(f"Exercises to avoid: {', '.join(constraints['avoid_exercises'])}")
    return "\n".join(lines)


def _normalize_input_weeks(weeks: Any) -> list[dict]:
    """Coerce whatever the editor sends into the canonical week/day/exercise shape."""
    out: list[dict] = []
    if not isinstance(weeks, list):
        return out
    for wi, raw_week in enumerate(weeks):
        if not isinstance(raw_week, Mapping):
            continue
        workouts: list[dict] = []
        for di, raw_day in enumerate(raw_week.get("workouts") or []):
            if not isinstance(raw_day, Mapping):
                continue
            exercises: list[dict] = []
            for raw_ex in raw_day.get("exercises") or []:
                if not isinstance(raw_ex, Mapping):
                    continue
                name = _clean_str(raw_ex.get("name"), limit=120)
                if not name:
                    continue
                ex: dict[str, Any] = {
                    "name": name,
                    "sets": str(raw_ex.get("sets") or "").strip() or "3",
                    "reps": str(raw_ex.get("reps") or "").strip() or "10",
                    "notes": _clean_str(raw_ex.get("notes"), limit=400),
                }
                ex_id = raw_ex.get("exercise_id") or raw_ex.get("exerciseId")
                if isinstance(ex_id, str) and ex_id.strip():
                    ex["exercise_id"] = ex_id.strip()
                if raw_ex.get("poster_url"):
                    ex["poster_url"] = raw_ex.get("poster_url")
                exercises.append(ex)
            workout: dict[str, Any] = {
                "day": raw_day.get("day") if isinstance(raw_day.get("day"), int) else di + 1,
                "name": _clean_str(raw_day.get("name"), limit=120) or f"Day {di + 1}",
                "exercises": exercises,
            }
            day_note = _clean_str(raw_day.get("note"), limit=600)
            if day_note:
                workout["note"] = day_note
            workouts.append(workout)
        out.append(
            {
                "week": raw_week.get("week") if isinstance(raw_week.get("week"), int) else wi + 1,
                "label": _clean_str(raw_week.get("label"), limit=120) or f"Week {wi + 1}",
                "workouts": workouts,
            }
        )
    return out


def _weeks_for_prompt(weeks: Sequence[Mapping[str, Any]]) -> str:
    """Compact JSON of the current program to hand the edit model."""
    slim = [
        {
            "week": w.get("week"),
            "label": w.get("label"),
            "workouts": [
                {
                    "name": d.get("name"),
                    "note": d.get("note") or None,
                    "exercises": [
                        {
                            "exerciseId": e.get("exercise_id"),
                            "name": e.get("name"),
                            "sets": e.get("sets"),
                            "reps": e.get("reps"),
                            "notes": e.get("notes") or None,
                        }
                        for e in (d.get("exercises") or [])
                    ],
                }
                for d in (w.get("workouts") or [])
            ],
        }
        for w in weeks
    ]
    return json.dumps(slim, ensure_ascii=False)


def build_edit_prompt(
    *,
    weeks: Sequence[Mapping[str, Any]],
    instruction: str,
    client_context: Optional[str],
    coach_context: Optional[str],
    constraints: Optional[Mapping[str, Any]],
    apply_scope: str,
    candidates: Sequence[cat.ExerciseEntry],
) -> str:
    scope_line = (
        "Apply the change to EVERY week of the program."
        if apply_scope == "all_weeks"
        else f"Apply scope: {apply_scope}."
    )
    sections = [
        f"COACH INSTRUCTION:\n{instruction.strip()}",
        f"SCOPE:\n{scope_line}",
        "CURRENT PROGRAM (JSON — edit this in place):\n" + _weeks_for_prompt(weeks),
    ]
    if constraints:
        block = _constraints_prompt_block(constraints)
        if block:
            sections.append("CLIENT CONSTRAINTS (must honor):\n" + block)
    if client_context:
        sections.append("CLIENT PROFILE:\n" + client_context)
    if coach_context:
        sections.append("COACH STYLE / VOICE (keep notes in this voice):\n" + coach_context)
    sections.append(
        "EXERCISE LIBRARY (only use ids from this list):\n"
        + cat.candidate_prompt_lines(candidates)
    )
    sections.append(_EDIT_SCHEMA_BLOCK)
    return "\n\n".join(sections)


async def request_llm_edit(user_prompt: str) -> dict:
    """Call the chat model for a program edit and return the parsed JSON object."""
    key = _openai_api_key()
    model = _resolve_model()
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": EDIT_SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.2,
        # Large multi-day programs often exceed 4k tokens when rewritten whole;
        # truncation is a common cause of trailing-comma / invalid JSON.
        "max_tokens": 8000,
        "response_format": {"type": "json_object"},
    }
    timeout = httpx.Timeout(120.0, connect=15.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        _LOG.info("ai_provider=OpenAI task=coaching_program_edit model=%s", model)

        async def _do_post() -> httpx.Response:
            return await client.post(OPENAI_CHAT_URL, headers=headers, json=payload)

        try:
            resp = await openai_retry.post_with_retries(
                _do_post, log_label=f"task=coaching_program_edit model={model}"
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
    obj = _loads_llm_json(raw)
    obj.setdefault("_model", model)
    return obj


def assemble_edited_weeks(
    raw_weeks: Any, *, preserve_scheme: bool = False
) -> tuple[list[dict], int]:
    """Validate an edited weeks payload into the safe canonical shape. Pure.

    Unlike ``assemble_program`` this does NOT enforce a target week/day count —
    edits should preserve whatever structure the coach + model produced. Returns
    ``(weeks, dropped)`` where ``dropped`` counts off-catalog exercises kept as
    plain text.

    When ``preserve_scheme`` is True (used by photo/document import) the exercise
    sets and reps are carried through exactly as written in the source instead of
    being coerced into the house 2-sets-to-failure scheme, and notes are kept
    verbatim. Catalog resolution (linking to ``exercise_id``) still runs.
    """
    if not isinstance(raw_weeks, list) or not raw_weeks:
        raise ProgramGenerationError("Edit returned no weeks")
    out_weeks: list[dict] = []
    dropped = 0
    for wi, raw_week in enumerate(raw_weeks[:MAX_WEEKS]):
        if not isinstance(raw_week, Mapping):
            continue
        label = _clean_str(raw_week.get("label"), limit=120) or f"Week {wi + 1}"
        week_no = raw_week.get("week") if isinstance(raw_week.get("week"), int) else wi + 1
        workouts: list[dict] = []
        for di, raw_day in enumerate((raw_week.get("workouts") or [])[:MAX_DAYS]):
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
                if preserve_scheme:
                    # Import path: carry the source sets/reps/notes through as-is so
                    # a coach's imported "3x12" stays "3x12" instead of being
                    # rewritten to the house scheme.
                    exercises.append(
                        {
                            "name": ex_name,
                            "sets": str(_clamp_int(raw_ex.get("sets"), MIN_SETS, MAX_SETS, default_sets)),
                            "reps": _clean_reps(raw_ex.get("reps")) if raw_ex.get("reps") not in (None, "") else str(default_reps),
                            "notes": _clean_str(raw_ex.get("notes"), limit=400),
                            **({"exercise_id": entry.id} if entry is not None else {}),
                        }
                    )
                    continue
                # Edits honor explicit coach set changes but still enforce the
                # house rules: reps stay in the failure-protocol buckets (never over
                # 10) and the note keeps the failure-inside-the-range guidance.
                reps = _default_failure_reps(entry, raw_ex)
                exercises.append(
                    {
                        "name": ex_name,
                        "sets": str(_clamp_int(raw_ex.get("sets"), MIN_SETS, MAX_SETS, default_sets)),
                        "reps": reps,
                        "notes": _with_failure_note(_clean_str(raw_ex.get("notes"), limit=400), reps),
                        **({"exercise_id": entry.id} if entry is not None else {}),
                    }
                )
            workout: dict[str, Any] = {"day": di + 1, "name": day_name, "exercises": exercises}
            day_note = _clean_str(raw_day.get("note"), limit=600)
            if day_note:
                workout["note"] = day_note
            workouts.append(workout)
        out_weeks.append({"week": week_no, "label": label, "workouts": workouts})
    if not out_weeks:
        raise ProgramGenerationError("No valid weeks could be assembled from the edit")
    return out_weeks, dropped


def _fmt_ex(ex: Mapping[str, Any]) -> str:
    sets = str(ex.get("sets") or "").strip()
    reps = str(ex.get("reps") or "").strip()
    scheme = f" {sets}x{reps}" if (sets or reps) else ""
    return f"{ex.get('name')}{scheme}".strip()


def compute_weeks_diff(
    before: Sequence[Mapping[str, Any]], after: Sequence[Mapping[str, Any]]
) -> list[dict]:
    """Deterministic structural diff between two weeks payloads.

    Compared position-by-position (week index, then day index) so it reflects the
    editor layout the coach sees. Exercises are matched by normalized name within
    a day. Returns ``[{week, workout, change}]`` entries.
    """
    diff: list[dict] = []
    for wi in range(max(len(before), len(after))):
        bw = before[wi] if wi < len(before) else None
        aw = after[wi] if wi < len(after) else None
        week_no = ((aw or bw or {}) or {}).get("week") or wi + 1
        if bw is None and aw is not None:
            diff.append({"week": week_no, "workout": "—", "change": f"Added week '{aw.get('label') or f'Week {week_no}'}'"})
            continue
        if aw is None and bw is not None:
            diff.append({"week": week_no, "workout": "—", "change": f"Removed week '{bw.get('label') or f'Week {week_no}'}'"})
            continue
        if bw is None or aw is None:
            continue
        b_workouts = bw.get("workouts") or []
        a_workouts = aw.get("workouts") or []
        for di in range(max(len(b_workouts), len(a_workouts))):
            bd = b_workouts[di] if di < len(b_workouts) else None
            ad = a_workouts[di] if di < len(a_workouts) else None
            wname = ((ad or bd or {}) or {}).get("name") or f"Day {di + 1}"
            if bd is None and ad is not None:
                diff.append({"week": week_no, "workout": wname, "change": f"Added day '{wname}'"})
                continue
            if ad is None and bd is not None:
                diff.append({"week": week_no, "workout": bd.get("name") or wname, "change": f"Removed day '{bd.get('name') or wname}'"})
                continue
            if bd is None or ad is None:
                continue
            b_ex = {cat.normalize_name(e.get("name")): e for e in (bd.get("exercises") or []) if isinstance(e, Mapping) and e.get("name")}
            a_ex = {cat.normalize_name(e.get("name")): e for e in (ad.get("exercises") or []) if isinstance(e, Mapping) and e.get("name")}
            for k, e in a_ex.items():
                if k not in b_ex:
                    diff.append({"week": week_no, "workout": ad.get("name") or wname, "change": f"Added {_fmt_ex(e)}"})
                    continue
                be = b_ex[k]
                if (
                    str(be.get("sets")) != str(e.get("sets"))
                    or str(be.get("reps")) != str(e.get("reps"))
                    or (be.get("notes") or "") != (e.get("notes") or "")
                ):
                    diff.append(
                        {
                            "week": week_no,
                            "workout": ad.get("name") or wname,
                            "change": f"Changed {e.get('name')}: {_fmt_ex(be)} → {_fmt_ex(e)}",
                        }
                    )
            for k, e in b_ex.items():
                if k not in a_ex:
                    diff.append({"week": week_no, "workout": bd.get("name") or wname, "change": f"Removed {_fmt_ex(e)}"})
            if (bd.get("name") or "") != (ad.get("name") or ""):
                diff.append(
                    {
                        "week": week_no,
                        "workout": ad.get("name") or wname,
                        "change": f"Renamed day '{bd.get('name')}' → '{ad.get('name')}'",
                    }
                )
    return diff


def constraint_warnings(
    weeks: Sequence[Mapping[str, Any]], constraints: Optional[Mapping[str, Any]]
) -> list[str]:
    """Deterministic safety warnings, independent of the LLM's own warnings."""
    if not constraints:
        constraints = {}
    warnings: list[str] = []
    injuries = str(constraints.get("injuries") or "")
    knee = bool(_KNEE_PAIN_RE.search(injuries))
    low_back = bool(_BACK_PAIN_RE.search(injuries))
    shoulder = bool(_SHOULDER_PAIN_RE.search(injuries))
    avoid = {cat.normalize_name(a) for a in (constraints.get("avoid_exercises") or []) if a}
    allowed_equipment = set(cat.normalize_equipment_list(constraints.get("equipment") or []))
    days = constraints.get("days_per_week")
    experience = cat.normalize_name(constraints.get("experience_level") or "")
    is_beginner = experience in {cat.normalize_name(x) for x in _BEGINNER_LEVELS} or "beginner" in experience

    flagged: set[str] = set()

    def once(msg: str) -> None:
        if msg not in flagged:
            flagged.add(msg)
            warnings.append(msg)

    for w in weeks:
        heavy_squat_day = 0
        heavy_hinge_day = 0
        for d in (w.get("workouts") or []):
            names_today: list[str] = []
            heavy_squat_here = False
            heavy_hinge_here = False
            for e in (d.get("exercises") or []):
                if not isinstance(e, Mapping):
                    continue
                name = str(e.get("name") or "")
                norm = cat.normalize_name(name)
                low_reps = (_reps_low_end(e.get("reps")) or 99) <= 6

                if norm in avoid:
                    once(f"“{name}” is on {constraints.get('name', 'the client')}'s avoid list.")
                if norm in names_today:
                    once(f"“{name}” appears twice on the same day ({d.get('name')}). Remove the duplicate unless intentional.")
                names_today.append(norm)

                if knee and _HEAVY_SQUAT_RE.search(name) and low_reps:
                    once(f"Client has knee pain — consider hack squat or leg press instead of heavy {name}.")
                if low_back and _HEAVY_HINGE_RE.search(name) and low_reps:
                    once(f"Client has low-back pain — go easy on heavy {name}; consider hip thrust or back extension.")
                if shoulder and _OVERHEAD_RE.search(name) and low_reps:
                    once(f"Client has shoulder issues — consider landmine or neutral-grip pressing instead of heavy {name}.")

                if _HEAVY_SQUAT_RE.search(name) and low_reps:
                    heavy_squat_here = True
                if _HEAVY_HINGE_RE.search(name) and low_reps:
                    heavy_hinge_here = True

                entry = _resolve_exercise(e)
                if entry is not None and allowed_equipment and entry.equipment:
                    if not any(eq in allowed_equipment for eq in entry.equipment):
                        once(
                            f"“{entry.name}” needs {', '.join(entry.equipment)}, "
                            "which isn't in the client's available equipment."
                        )
            if heavy_squat_here:
                heavy_squat_day += 1
            if heavy_hinge_here:
                heavy_hinge_day += 1
            if is_beginner and heavy_squat_here and heavy_hinge_here:
                once(
                    f"Beginner client with heavy squat and heavy hinge on the same day ({d.get('name')}) "
                    "— consider splitting them across days."
                )

        if isinstance(days, int) and days and len(w.get("workouts") or []) > days:
            once(
                f"{w.get('label') or 'A week'} has {len(w.get('workouts') or [])} training days "
                f"but the client is available {days} days/week."
            )

    return warnings


async def edit_program_with_instruction(
    *,
    weeks: Any,
    instruction: str,
    client_context: Optional[str] = None,
    coach_context: Optional[str] = None,
    equipment: Optional[str] = None,
    constraints: Optional[Mapping[str, Any]] = None,
    apply_scope: str = "all_weeks",
) -> ProgramEditResult:
    """Full pipeline: current weeks + instruction → proposed weeks + diff + warnings.

    Preview-only — never persists. Deterministic Python re-resolves every
    exercise (against the catalog) and re-checks client constraints so the safety
    layer does not depend on the model.
    """
    instruction = (instruction or "").strip()
    if not instruction:
        raise ProgramGenerationError("An instruction is required to edit the program")

    current = _normalize_input_weeks(weeks)
    if not current:
        raise ProgramGenerationError("The program has no weeks to edit")

    # Pasted day-by-day plans (e.g. "Monday – Push" + "Bench 2x8-10") used to go
    # through the LLM and nginx 504'd. Parse them in Python instead.
    pasted_weeks = weeks_from_plain_program_text(instruction)
    if pasted_weeks is not None:
        proposed, dropped = assemble_edited_weeks(pasted_weeks, preserve_scheme=True)
        rep_delta = parse_rep_shift_instruction(instruction)
        if rep_delta is not None:
            proposed = apply_rep_delta_to_weeks(proposed, rep_delta)
        day_count = len(proposed[0].get("workouts") or []) if proposed else 0
        summary = f"Loaded {day_count}-day plan from your pasted text."
        if rep_delta is not None:
            direction = "lowered" if rep_delta < 0 else "raised"
            summary += f" Also {direction} every exercise's reps by {abs(rep_delta)}."
        warnings = []
        if dropped:
            warnings.append(
                f"{dropped} exercise{'s' if dropped != 1 else ''} weren't in the library "
                "and were kept as plain text — double-check them."
            )
        for w in constraint_warnings(proposed, constraints):
            if w not in warnings:
                warnings.append(w)
        diff = compute_weeks_diff(current, proposed)
        return ProgramEditResult(
            proposed_weeks=proposed,
            summary=summary,
            diff=diff,
            warnings=warnings,
            model="deterministic_plain_program",
        )

    # Pure “lower/raise reps by N” edits are deterministic — avoid asking the
    # model to rewrite the whole program JSON (a common invalid-JSON failure).
    rep_delta = parse_rep_shift_instruction(instruction)
    if rep_delta is not None:
        proposed = apply_rep_delta_to_weeks(current, rep_delta)
        direction = "Lowered" if rep_delta < 0 else "Raised"
        summary = (
            f"{direction} every exercise's reps by {abs(rep_delta)} "
            f"(e.g. 10-12 → {shift_rep_scheme('10-12', rep_delta)})."
        )
        warnings = []
        for w in constraint_warnings(proposed, constraints):
            warnings.append(w)
        diff = compute_weeks_diff(current, proposed)
        if not diff:
            warnings.append(
                "No structural changes were detected — the instruction may not have applied."
            )
        return ProgramEditResult(
            proposed_weeks=proposed,
            summary=summary,
            diff=diff,
            warnings=warnings,
            model="deterministic_rep_shift",
        )

    # Prefer the client's own equipment for candidate filtering; fall back to the
    # coarse equipment string the caller passed.
    equip_tokens: Optional[list[str]] = None
    if constraints and constraints.get("equipment"):
        equip_tokens = cat.normalize_equipment_list(constraints["equipment"]) or None
    if equip_tokens is None:
        equip_tokens = _equipment_tokens(equipment)

    candidates = cat.filter_candidates(equipment=equip_tokens, limit=_CANDIDATE_LIMIT)
    user_prompt = build_edit_prompt(
        weeks=current,
        instruction=instruction,
        client_context=client_context,
        coach_context=coach_context,
        constraints=constraints,
        apply_scope=apply_scope or "all_weeks",
        candidates=candidates,
    )
    llm_obj = await request_llm_edit(user_prompt)

    # Preserve the model's explicit set/rep edits (e.g. coach-requested 6-8)
    # instead of rewriting them back to the house failure-protocol buckets.
    proposed, dropped = assemble_edited_weeks(llm_obj.get("weeks"), preserve_scheme=True)
    summary = _clean_str(llm_obj.get("summary"), limit=1000) or "Applied the requested changes."

    warnings = []
    raw_warnings = llm_obj.get("warnings")
    if isinstance(raw_warnings, list):
        warnings.extend(_clean_str(w, limit=400) for w in raw_warnings if _clean_str(w, limit=400))
    if dropped:
        warnings.append(
            f"{dropped} exercise{'s' if dropped != 1 else ''} weren't in the library "
            "and were kept as plain text — double-check them."
        )
    # Deterministic checks take priority and are de-duped against model warnings.
    for w in constraint_warnings(proposed, constraints):
        if w not in warnings:
            warnings.append(w)

    diff = compute_weeks_diff(current, proposed)
    if not diff:
        warnings.append("No structural changes were detected — the instruction may not have applied.")

    return ProgramEditResult(
        proposed_weeks=proposed,
        summary=summary,
        diff=diff,
        warnings=warnings,
        model=str(llm_obj.get("_model")) if llm_obj.get("_model") else None,
    )


# ── Photo / document import layer (OCR'd plan text → structured program) ────────
#
# Takes the plain text an OCR pass extracted from a coach's uploaded plan photos
# (or PDF) and structures it into the ``weeks`` shape the editor renders. Each
# training day in the source becomes one workout; the coach's original sets/reps
# are preserved (``preserve_scheme=True``) rather than rewritten to the house
# scheme. Like the edit layer it is preview-only and re-resolves every exercise
# against the catalog in deterministic Python. When an existing ``weeks`` payload
# and/or an instruction is supplied the model merges the import into the current
# program; otherwise the imported plan becomes a fresh one-week program.

IMPORT_SYSTEM_PROMPT = (
    "You are an elite strength & conditioning coach transcribing a training plan "
    "that another app or coach produced into this platform's program format. You "
    "are given the raw text extracted from the coach's uploaded plan (screenshots "
    "or a document), and you convert it faithfully into structured JSON. Copy the "
    "plan as written: keep each training day as its own workout in the order they "
    "appear, keep every exercise, and keep the sets and reps EXACTLY as written in "
    "the source (do not invent a set/rep scheme, do not force everything to 2 "
    "sets). Match each exercise to the EXERCISE LIBRARY by id when you are "
    "confident it is the same movement; if nothing in the library clearly matches, "
    "keep the exercise's original written name and omit the id rather than "
    "substituting a different exercise. Never invent exercises. Keep each "
    "session's name exactly as written in the source (e.g. \"Anterior\", "
    "\"Posterior\", \"Push\"). "
    "FREQUENCY EXPANSION: if the client's available training days per week is "
    "given and is GREATER than the number of distinct sessions in the source, "
    "repeat the sessions in their original rotation order to fill the week (e.g. "
    "an Anterior/Posterior plan for a client training 4 days/week becomes "
    "Anterior, Posterior, Anterior, Posterior). Each repeated session keeps the "
    "same name, exercises, sets, and reps as its original — do not vary them. Do "
    "not expand when the client's frequency is unknown or already matches the "
    "number of sessions. Return only valid JSON matching the schema. Do not "
    "include markdown."
)

_IMPORT_SCHEMA_BLOCK = """\
Return ONLY a JSON object with this exact shape (no markdown, no prose):
{
  "summary": string,            // 1-2 sentences describing what you imported
  "warnings": [string],         // anything unclear/unreadable in the source. May be empty.
  "weeks": [                    // the imported program
    {
      "week": number,           // 1-based; a single-week import is just [{ "week": 1, ... }]
      "label": string,          // e.g. "Week 1" or a title from the source
      "workouts": [
        {
          "day": number,        // 1-based day number within the week
          "name": string,       // the day's name from the source (e.g. "Anterior", "Push", "Lower A")
          "note": string | null,// any workout-level note/intro written in the source, verbatim; else null
          "exercises": [
            {
              "exerciseId": string | null,  // an id from the EXERCISE LIBRARY when confident, else null
              "name": string,               // library name when matched, otherwise the source name verbatim
              "sets": string | number,      // EXACTLY as written in the source
              "reps": string,               // EXACTLY as written in the source (e.g. "6-8")
              "notes": string | null        // any cue/tempo/width note written in the source
            }
          ]
        }
      ]
    }
  ]
}

Rules:
- Transcribe the source faithfully — every training day and every exercise.
- Each distinct training day/session in the source is one workout, in order.
- Keep sets and reps EXACTLY as written. Do NOT normalize them.
- Preserve the day names from the source (e.g. "Anterior", "Posterior", "Push")
  as the workout "name" — do not rename them to "Day 1", "Day 2", etc.
- FREQUENCY EXPANSION: when the client's available training days per week is
  known and GREATER than the number of distinct sessions in the source, repeat
  the sessions in their original rotation order to fill the week. Example: an
  "Anterior"/"Posterior" plan for a client training 4 days/week must produce four
  workouts named Anterior, Posterior, Anterior, Posterior — each repeat copies the
  original session's exercises, sets, and reps verbatim. Never expand when the
  frequency is unknown or already equals the number of sessions.
- "exerciseId" MUST be an id from the EXERCISE LIBRARY below, or null. If nothing
  clearly matches, set it to null and keep the source name — never substitute a
  different exercise just to use a library id.
- If the source clearly spans multiple weeks, produce those weeks; otherwise
  produce a single week."""


def build_import_prompt(
    *,
    text: str,
    weeks: Sequence[Mapping[str, Any]],
    instruction: Optional[str],
    client_context: Optional[str],
    coach_context: Optional[str],
    constraints: Optional[Mapping[str, Any]],
    candidates: Sequence[cat.ExerciseEntry],
) -> str:
    sections = [f"IMPORTED PLAN (raw text extracted from the coach's photos/document):\n{text.strip()}"]
    if weeks:
        if instruction and instruction.strip():
            sections.append(
                "CURRENT PROGRAM (JSON — merge the imported plan into this as the "
                "instruction below describes):\n" + _weeks_for_prompt(weeks)
            )
        else:
            sections.append(
                "CURRENT PROGRAM (JSON — the coach is replacing this with the "
                "imported plan):\n" + _weeks_for_prompt(weeks)
            )
    if instruction and instruction.strip():
        sections.append(f"COACH INSTRUCTION (how to apply the import):\n{instruction.strip()}")
    if constraints:
        block = _constraints_prompt_block(constraints)
        if block:
            sections.append(
                "CLIENT CONSTRAINTS (do not drop imported work to satisfy these, "
                "but DO use 'Available training days per week' to expand the split "
                "per the FREQUENCY EXPANSION rule below):\n" + block
            )
    if client_context:
        sections.append("CLIENT PROFILE:\n" + client_context)
    if coach_context:
        sections.append("COACH STYLE / VOICE:\n" + coach_context)
    sections.append(
        "EXERCISE LIBRARY (match by id when confident; otherwise keep the source name):\n"
        + cat.candidate_prompt_lines(candidates)
    )
    sections.append(_IMPORT_SCHEMA_BLOCK)
    return "\n\n".join(sections)


async def request_llm_import(user_prompt: str) -> dict:
    """Call the chat model to structure imported plan text. Returns parsed JSON."""
    key = _openai_api_key()
    model = _resolve_model()
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": IMPORT_SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.1,
        "max_tokens": 4000,
        "response_format": {"type": "json_object"},
    }
    timeout = httpx.Timeout(120.0, connect=15.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        _LOG.info("ai_provider=OpenAI task=coaching_program_import model=%s", model)

        async def _do_post() -> httpx.Response:
            return await client.post(OPENAI_CHAT_URL, headers=headers, json=payload)

        try:
            resp = await openai_retry.post_with_retries(
                _do_post, log_label=f"task=coaching_program_import model={model}"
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
    obj = _loads_llm_json(raw)
    obj.setdefault("_model", model)
    return obj


async def structure_program_from_text(
    *,
    text: str,
    weeks: Any = None,
    instruction: Optional[str] = None,
    client_context: Optional[str] = None,
    coach_context: Optional[str] = None,
    equipment: Optional[str] = None,
    constraints: Optional[Mapping[str, Any]] = None,
) -> ProgramEditResult:
    """Full import pipeline: OCR'd plan text (+ optional current weeks/instruction)
    → proposed weeks + diff + warnings. Preview-only; never persists.

    The source sets/reps are preserved and every exercise is re-resolved against
    the catalog in deterministic Python.
    """
    text = (text or "").strip()
    if not text:
        raise ProgramGenerationError("No plan text could be read from the photos")

    current = _normalize_input_weeks(weeks) if weeks else []

    # Fast path: OCR/paste already produced a clean day-by-day plan.
    pasted_weeks = weeks_from_plain_program_text(text)
    if pasted_weeks is not None and not (instruction and instruction.strip()):
        proposed, dropped = assemble_edited_weeks(pasted_weeks, preserve_scheme=True)
        day_count = len(proposed[0].get("workouts") or []) if proposed else 0
        summary = f"Imported {day_count}-day plan from your text."
        warnings: list[str] = []
        if dropped:
            warnings.append(
                f"{dropped} exercise{'s' if dropped != 1 else ''} weren't in the library "
                "and were kept as plain text — double-check them."
            )
        for w in constraint_warnings(proposed, constraints):
            if w not in warnings:
                warnings.append(w)
        return ProgramEditResult(
            proposed_weeks=proposed,
            summary=summary,
            diff=compute_weeks_diff(current, proposed),
            warnings=warnings,
            model="deterministic_plain_program",
        )

    equip_tokens: Optional[list[str]] = None
    if constraints and constraints.get("equipment"):
        equip_tokens = cat.normalize_equipment_list(constraints["equipment"]) or None
    if equip_tokens is None:
        equip_tokens = _equipment_tokens(equipment)

    candidates = cat.filter_candidates(equipment=equip_tokens, limit=_CANDIDATE_LIMIT)
    user_prompt = build_import_prompt(
        text=text,
        weeks=current,
        instruction=instruction,
        client_context=client_context,
        coach_context=coach_context,
        constraints=constraints,
        candidates=candidates,
    )
    llm_obj = await request_llm_import(user_prompt)

    proposed, dropped = assemble_edited_weeks(llm_obj.get("weeks"), preserve_scheme=True)
    summary = _clean_str(llm_obj.get("summary"), limit=1000) or "Imported the plan from your photos."

    warnings = []
    raw_warnings = llm_obj.get("warnings")
    if isinstance(raw_warnings, list):
        warnings.extend(_clean_str(w, limit=400) for w in raw_warnings if _clean_str(w, limit=400))
    if dropped:
        warnings.append(
            f"{dropped} exercise{'s' if dropped != 1 else ''} weren't in the library "
            "and were kept as plain text — double-check them."
        )
    for w in constraint_warnings(proposed, constraints):
        if w not in warnings:
            warnings.append(w)

    diff = compute_weeks_diff(current, proposed)

    return ProgramEditResult(
        proposed_weeks=proposed,
        summary=summary,
        diff=diff,
        warnings=warnings,
        model=str(llm_obj.get("_model")) if llm_obj.get("_model") else None,
    )
