"""Slot-based workout program engine driven by the FitFo programming spec.

This is the coach→client programming method: programs are never freestyled.
Every week is produced by walking the spec's structure:

    split (Splits sheet)  →  day types  →  movement slots (Day Slots sheet)
        →  exercises picked from the slot's allowed families (Exercises sheet)
        →  week validated against the Validation sheet rules

The spec lives in ``app/data/workout_programming_spec.json`` (generated from
``fitfo_dynamic_workout_agent_spec``): 8 splits, 271 day-slot rows, 28 exercise
families, 368 exercise variations, and 12 validation rules.

Design rules honored from the spec:
- Selection is deterministic and consistency-first.  Exercises are retained
  across the training week and across rolling-week generation so performance
  can be compared exposure to exposure.
- Repeating a canonical exercise on more than one training day is intentional:
  those occurrences share a progression group rather than being deduplicated.
- Required slots always survive; Optional slots are dropped first when the
  session budget is tight (short days 5–6, long days 7–8; under_45 −1;
  beginners capped at 6).
- Equipment, avoid-list, and injury filters run at pick time so the week is
  executable as generated; the validator then enforces weekly coverage.
- Soft implement diversity prefers a different equipment class when the same
  movement pattern already appears that day (never fails generation).

Output shape matches ``coaching_dynamic_program.build_dynamic_program`` exactly
(payload envelope, weeks/workouts/exercise rows, rolling placeholder weeks) so
plan delivery, coach review, the calendar, and the rolling week generator all
work unchanged.
"""
from __future__ import annotations

import hashlib
import json
import logging
import re
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Sequence

from app.data import exercise_catalog as cat
from app.services import client_training_profile as ctp

_LOG = logging.getLogger(__name__)

GENERATION_MODE = "spec_slot_engine_v1"
PLANNED_WEEKS = 8


def is_enabled() -> bool:
    """Feature flag shared by every caller (plan delivery, wizard, weekly gen)."""
    import os

    return os.environ.get("USE_SPEC_PROGRAM_ENGINE", "1").strip().lower() in {"1", "true", "yes", "on"}
# Exercise novelty is not a progression method.  This is kept as a named
# compatibility constant for callers/tests that import it, but rotation is no
# longer scheduled automatically (see ``_rotation_offset``).
MAIN_ROTATION_BLOCK_WEEKS = 4
WEEK_STATUS_GENERATED = "generated"
WEEK_STATUS_LOCKED = "locked"

_SPEC_PATH = Path(__file__).resolve().parent.parent / "data" / "workout_programming_spec.json"

# ── Spec access ───────────────────────────────────────────────────────────────


@lru_cache(maxsize=1)
def _spec() -> Dict[str, Any]:
    with open(_SPEC_PATH, encoding="utf-8") as fh:
        return json.load(fh)


@lru_cache(maxsize=1)
def _splits_by_code() -> Dict[str, Dict[str, Any]]:
    return {s["split_code"]: s for s in _spec()["splits"]}


@lru_cache(maxsize=1)
def _slots_by_split() -> Dict[str, List[Dict[str, Any]]]:
    out: Dict[str, List[Dict[str, Any]]] = {}
    for slot in _spec()["day_slots"]:
        out.setdefault(slot["split_code"], []).append(slot)
    for slots in out.values():
        slots.sort(key=lambda s: (s["day_number"], s["slot_order"]))
    return out


@lru_cache(maxsize=1)
def _exercises_by_family() -> Dict[str, List[Dict[str, Any]]]:
    out: Dict[str, List[Dict[str, Any]]] = {}
    for ex in _spec()["exercises"]:
        out.setdefault(ex["exercise_family"], []).append(ex)
    return out


def _families() -> Dict[str, Dict[str, Any]]:
    return _spec()["families"]


# ── Split selection (Splits sheet + Prompts sheet rules) ─────────────────────

# The intake's current_split values → the spec split they map onto per frequency,
# honored when the client asked to keep their split.
_KEEP_SPLIT_MAP: Dict[tuple[str, int], str] = {
    ("ppl", 5): "5_PPLUL",
    ("ppl", 6): "6_PPLPPL",
    ("upper_lower", 4): "4_ULUL",
    ("upper_lower", 5): "5_PPLUL",
    ("full_body", 2): "2_FBFB",
    ("full_body", 3): "3_ULFB",
    ("bro_split", 5): "5_CBSLUL",
    ("bro_split", 6): "6_CBSLCBSL",
    ("arnold_split", 5): "5_CBSLUL",
    ("arnold_split", 6): "6_PPLCBSL",
}

_AESTHETIC_WEAK_POINTS = frozenset(
    {"chest", "arms", "shoulders", "overall_physique", "back"}
)


def _style_preference(profile: ctp.ClientTrainingProfile) -> str:
    """"general" or "aesthetic" — drives the 5/6-day split family choice."""
    split = (profile.current_split or "").strip().lower()
    if split in {"bro_split", "arnold_split"}:
        return "aesthetic"
    if profile.goal in {"build_muscle", "recomp", "weak_point"} and (
        set(profile.weak_points) & _AESTHETIC_WEAK_POINTS
    ):
        return "aesthetic"
    return "general"


def select_split(profile: ctp.ClientTrainingProfile) -> tuple[str, str]:
    """Pick a split_code from the Splits sheet. Returns (split_code, reason)."""
    days = max(1, min(6, int(profile.days_per_week or 3)))
    style = _style_preference(profile)

    # Honor a kept split when it maps cleanly onto a spec split at this frequency.
    if profile.keep_current_split and profile.current_split:
        kept = _KEEP_SPLIT_MAP.get(((profile.current_split or "").lower(), days))
        if kept:
            return kept, f"Kept your current {profile.current_split.replace('_', ' ')} split."

    if days <= 2:
        return "2_FBFB", "Two full-body days cover everything at your frequency."
    if days == 3:
        return "3_ULFB", "Upper / Lower / Full Body is the most balanced 3-day plan."
    if days == 4:
        return "4_ULUL", "Upper/Lower ×2 is the cleanest way to hit everything twice a week."
    if days == 5:
        if style == "aesthetic":
            return "5_CBSLUL", "Chest/Back + Shoulders/Arms structure fits an aesthetics focus."
        return "5_PPLUL", "PPL + Upper/Lower catches every muscle twice across 5 days."
    # 6 days
    if style == "aesthetic":
        if (profile.current_split or "").lower() == "ppl":
            return "6_PPLCBSL", "PPL first half plus a dedicated chest/back and delts/arms day."
        return "6_CBSLCBSL", "Chest/Back + Shoulders/Arms ×2 maximizes the aesthetic focus."
    return "6_PPLPPL", "PPL ×2 is the classic high-frequency 6-day structure."


def select_split_for_token(profile: ctp.ClientTrainingProfile, split_token: str) -> tuple[str, str]:
    """Map one onboarding split token to a spec split for this client's frequency."""
    token = (split_token or "").strip().lower()
    days = max(1, min(6, int(profile.days_per_week or 3)))
    kept = _KEEP_SPLIT_MAP.get((token, days))
    if kept:
        label = _splits_by_code()[kept]["split_name"]
        pretty = token.replace("_", " ")
        return kept, f"{label} from your {pretty} rotation."
    # Fall back to the default picker with this token as the style hint.
    patched = ctp.ClientTrainingProfile(
        **{
            **profile.__dict__,
            "current_split": token,
            "keep_current_split": False,
        }
    )
    return select_split(patched)


def select_split_rotation(profile: ctp.ClientTrainingProfile) -> List[tuple[str, str]]:
    """Return ordered (split_code, reason) entries — alternates when client uses multiple splits."""
    tokens = list(profile.current_splits)
    if not tokens and profile.current_split:
        tokens = [profile.current_split]
    if len(tokens) <= 1:
        return [select_split(profile)]
    return [select_split_for_token(profile, token) for token in tokens[:3]]


# ── Session budget (spec: 5-8 exercises/day, beginners 4-6) ───────────────────

_BEGINNER_LEVELS = frozenset({"zero_to_three_months", "returning_after_layoff"})

_SESSION_MINUTES: Dict[str, int] = {
    "under_45": 40,
    "fortyfive_to_60": 55,
    "sixty_to_75": 70,
    "seventyfive_to_90": 85,
}

# Focused day types stay shorter; broader compound days get more volume.
_SHORT_DAY_MARKERS = ("push", "pull", "legs", "chest/back", "shoulders+arms")


def _session_minutes(profile: ctp.ClientTrainingProfile) -> int:
    return _SESSION_MINUTES.get(profile.session_length, 60)


def _day_budget_base(day_type: str) -> int:
    """Default exercise target for a day type (before session/beginner tweaks)."""
    text = str(day_type or "").strip().lower()
    if any(marker in text for marker in _SHORT_DAY_MARKERS):
        return 6
    return 7  # Upper / Lower / Full Body / unknown → long band


def _max_exercises(
    profile: ctp.ClientTrainingProfile,
    day_type: Optional[str] = None,
) -> int:
    """Per-day exercise cap from day type, with under_45 −1 and beginner ≤6."""
    base = _day_budget_base(day_type or "")
    if profile.session_length == "under_45":
        cap = base - 1
    elif profile.session_length == "seventyfive_to_90" and base >= 7:
        cap = 8
    else:
        cap = base
    if profile.experience_level in _BEGINNER_LEVELS:
        cap = min(cap, 6)
    return max(4, cap)


_PRIORITY_RANK = {"Required": 0, "Recommended": 1, "Optional": 2}


def _budget_day_slots(day_slots: List[Dict[str, Any]], cap: int) -> List[Dict[str, Any]]:
    """Trim a day to the session budget: Optional first, then Recommended,
    always from the end of the day — Required slots are never dropped."""
    kept = list(day_slots)
    for priority in ("Optional", "Recommended"):
        if len(kept) <= cap:
            break
        for slot in reversed([s for s in kept if s["priority"] == priority]):
            if len(kept) <= cap:
                break
            kept.remove(slot)
    return kept


# ── Equipment filter ──────────────────────────────────────────────────────────

# Intake equipment tokens → capability tokens the spec equipment parser checks.
_CLIENT_TOKEN_GRANTS: Dict[str, tuple[str, ...]] = {
    "barbell": ("barbell", "ez bar", "plates"),
    # A usable dumbbell setup includes a bench for the common pressing patterns
    # in this program engine.  This also mirrors intake language: clients who
    # select "dumbbells" generally mean a home/gym dumbbell setup, not a pair
    # of weights with no surface to press from.
    "dumbbells": ("dumbbell", "kettlebell", "bench"),
    "adjustable_dumbbells": ("dumbbell", "bench"),
    "machines": ("machine", "smith machine", "leg press", "cable"),
    "cables": ("cable",),
    "bench": ("bench",),
    "pullup_bar": ("pull-up bar",),
    "bands": ("band",),
    "bodyweight_only": ("bodyweight",),
}

_FULL_GYM_TOKENS = frozenset({"full_commercial_gym", "full_gym", "commercial_gym"})

# Keyword → capability token when parsing a spec exercise's equipment string.
# Order matters: longer, more specific phrases first.
_EQUIPMENT_KEYWORDS: tuple[tuple[str, str], ...] = (
    ("smith machine", "smith machine"),
    ("pull-up bar", "pull-up bar"),
    ("captain chair", "machine"),
    ("preacher bench", "bench"),
    ("decline bench", "bench"),
    ("incline bench", "bench"),
    ("lat pulldown", "machine"),
    ("cable row", "machine"),
    ("leg press", "leg press"),
    ("hack squat", "machine"),
    ("pendulum squat", "machine"),
    ("v-squat", "machine"),
    ("belt squat", "machine"),
    ("back extension", "machine"),
    ("ghr machine", "machine"),
    ("reverse hyper", "machine"),
    ("dip station", "dip station"),
    ("dip machine", "machine"),
    ("assisted dip", "machine"),
    ("assisted pull-up", "machine"),
    ("t-bar", "machine"),
    ("trap bar", "gym-only"),
    ("safety bar", "gym-only"),
    ("landmine", "gym-only"),
    ("gym rings", "gym-only"),
    ("stability ball", "gym-only"),
    ("sliders", "gym-only"),
    ("ab wheel", "gym-only"),
    ("trx", "gym-only"),
    ("kettlebell", "kettlebell"),
    ("dumbbell", "dumbbell"),
    ("barbell", "barbell"),
    ("ez bar", "ez bar"),
    ("ez/db", "dumbbell"),
    ("machine", "machine"),
    ("cable", "cable"),
    ("bench", "bench"),
    ("band", "band"),
    ("plates", "plates"),
    ("plate", "plates"),
    ("bodyweight", "bodyweight"),
    ("mat", "bodyweight"),
    ("box", "bodyweight"),
    ("db", "dumbbell"),
)


def client_equipment_tokens(equipment: Sequence[str]) -> Optional[set[str]]:
    """Capability tokens the client has. None = full gym (everything usable)."""
    tokens = {str(e or "").strip().lower() for e in equipment if str(e or "").strip()}
    if not tokens or tokens & _FULL_GYM_TOKENS:
        return None
    available: set[str] = {"bodyweight"}
    for tok in tokens:
        available.update(_CLIENT_TOKEN_GRANTS.get(tok, ()))
    return available


def _option_tokens(option: str) -> set[str]:
    found: set[str] = set()
    text = option.lower()
    for keyword, token in _EQUIPMENT_KEYWORDS:
        if keyword in text:
            found.add(token)
            text = text.replace(keyword, " ")
    return found or {"gym-only"}


@lru_cache(maxsize=1024)
def _equipment_requirements(equipment_text: str) -> tuple[tuple[str, ...], ...]:
    """Parse a spec equipment string into AND-groups of OR-token-sets.

    "Dumbbells + bench"  → dumbbell AND bench
    "Barbell or DB"      → (barbell | dumbbell)
    "EZ/DB + incline bench" → (ez bar | dumbbell) AND bench
    """
    groups: List[tuple[str, ...]] = []
    for part in equipment_text.split("+"):
        part = part.strip()
        if not part:
            continue
        options = re.split(r"/| or ", part)
        tokens: set[str] = set()
        for opt in options:
            opt = opt.strip()
            if opt:
                tokens.update(_option_tokens(opt))
        if tokens:
            groups.append(tuple(sorted(tokens)))
    return tuple(groups)


def _exercise_usable(exercise: Mapping[str, Any], available: Optional[set[str]]) -> bool:
    if available is None:
        return True
    for group in _equipment_requirements(str(exercise.get("equipment") or "")):
        # A group is satisfied when ANY of its alternative tokens is available.
        if not any(tok in available for tok in group):
            return False
    return True


# ── Avoid + injury filters ────────────────────────────────────────────────────

# Intake avoid tokens → predicate over spec exercises. Substitutes stay within
# the same family (spec: "program a substitute in the same movement pattern").
_AVOID_RULES: Dict[str, Dict[str, Any]] = {
    "barbell_squat": {"families": {"SQUAT"}, "name_any": ("squat",), "equipment_any": ("barbell", "smith", "safety bar")},
    "deadlift_rdl": {"families": {"HINGE"}, "name_any": ("deadlift", "rdl", "romanian", "stiff-leg", "good morning")},
    "bench_press": {"name_any": ("bench press",)},
    "overhead_press": {"name_any": ("overhead press", "push press", "z press", "seated barbell press")},
    "pullups": {"name_any": ("pull-up", "chin-up")},
    "lunges_bulgarian_split_squats": {"families": {"LUNGE_SPLIT"}},
    "leg_press": {"name_any": ("leg press",)},
    "hack_squat": {"name_any": ("hack",)},
    "dips": {"name_any": ("dip",)},
}


def _is_avoided(exercise: Mapping[str, Any], avoid_tokens: Sequence[str]) -> bool:
    name = str(exercise.get("exercise_name") or "").lower()
    family = str(exercise.get("exercise_family") or "")
    equipment = str(exercise.get("equipment") or "").lower()
    for token in avoid_tokens:
        raw = str(token or "").strip().lower()
        # Intake tokens arrive both as ids ("barbell_squat") and free text
        # ("barbell squat"), so try the rule table under both spellings.
        rule = _AVOID_RULES.get(raw) or _AVOID_RULES.get(raw.replace(" ", "_"))
        if rule is None:
            # Free-text avoid: blocked when every word appears in the movement's
            # name+equipment ("barbell squat" → any barbell squat variant), or on
            # direct containment either way.
            t = raw.replace("_", " ")
            words = [w for w in re.split(r"[\s/-]+", t) if w]
            haystack = f"{name} {equipment}"
            if t and (t in name or name in t):
                return True
            if words and all(w in haystack for w in words):
                return True
            continue
        if "families" in rule and family not in rule["families"]:
            continue
        name_any = rule.get("name_any")
        if name_any and not any(n in name for n in name_any):
            continue
        equipment_any = rule.get("equipment_any")
        if equipment_any and not any(e in equipment for e in equipment_any):
            continue
        return True
    return False


# Pain flag → blocked exercise predicates by severity tier. The spec doesn't
# define an injury table (its Validation sheet only requires the filter exist),
# so this is the minimal joint-protection map: moderate blocks the riskiest
# variations, severe blocks the whole aggravating pattern.
_INJURY_RULES: Dict[str, Dict[str, Dict[str, Any]]] = {
    "shoulder": {
        "moderate": {"name_any": ("dip", "behind-neck", "overhead press", "push press", "upright")},
        "severe": {"families": {"SHOULDER_PRESS", "CHEST_PRESS_DECLINE_DIP"}},
    },
    "lower_back": {
        "moderate": {"name_any": ("barbell row", "pendlay", "good morning", "conventional deadlift", "sumo deadlift", "stiff-leg")},
        "severe": {"families": {"HINGE"}, "min_fatigue": 4},
    },
    "knee": {
        "moderate": {"name_any": ("sissy", "pistol", "walking lunge", "forward lunge", "curtsy")},
        "severe": {"families": {"LUNGE_SPLIT"}},
    },
    "elbow": {
        "moderate": {"name_any": ("skullcrusher", "french press")},
        "severe": {"families": {"TRICEP_OVERHEAD", "TRICEP_COMPOUND"}},
    },
    "wrist": {
        "moderate": {"name_any": ("barbell curl", "straight-bar", "reverse wrist")},
        "severe": {"name_any": ("barbell curl", "straight-bar", "wrist curl", "push-up")},
    },
    "hip": {
        "moderate": {"name_any": ("sumo", "cossack", "lateral lunge")},
        "severe": {"families": {"HIP_ABDUCTION_ADDUCTION", "LUNGE_SPLIT"}},
    },
    "neck": {
        "moderate": {"name_any": ("behind-neck", "shrug")},
        "severe": {"families": {"TRAPS_FOREARMS"}, "name_any": ("behind-neck", "shrug")},
    },
    "ankle": {
        "moderate": {"name_any": ("walking lunge", "cossack", "pistol")},
        "severe": {"families": {"LUNGE_SPLIT", "CALF"}},
    },
}


def _matches_injury_rule(exercise: Mapping[str, Any], rule: Mapping[str, Any]) -> bool:
    families = rule.get("families")
    if families and str(exercise.get("exercise_family")) in families:
        min_fatigue = rule.get("min_fatigue")
        if min_fatigue is None or int(exercise.get("fatigue") or 3) >= int(min_fatigue):
            return True
    name = str(exercise.get("exercise_name") or "").lower()
    name_any = rule.get("name_any") or ()
    return any(n in name for n in name_any)


def _is_injury_blocked(
    exercise: Mapping[str, Any],
    pain_flags: Sequence[str],
    pain_severity: Mapping[str, str],
) -> bool:
    for flag in pain_flags:
        f = str(flag or "").strip().lower()
        rules = _INJURY_RULES.get(f)
        if not rules:
            continue
        severity = str(pain_severity.get(f) or "moderate").strip().lower()
        if severity == "mild":
            continue
        if _matches_injury_rule(exercise, rules.get("moderate", {})):
            return True
        if severity == "severe" and _matches_injury_rule(exercise, rules.get("severe", {})):
            return True
    return False


# ── Exercise picking ──────────────────────────────────────────────────────────

_COMPOUND_FAMILIES = frozenset({
    "SQUAT", "LEG_PRESS_HACK", "HINGE", "LUNGE_SPLIT",
    "CHEST_PRESS_INCLINE", "CHEST_PRESS_FLAT", "CHEST_PRESS_DECLINE_DIP",
    "SHOULDER_PRESS", "VERTICAL_PULL", "HORIZONTAL_ROW", "ROW_LAT_BIAS",
    "TRICEP_COMPOUND",
})

_MAIN_REST_SEC = 150
_COMPOUND_REST_SEC = 120
_ISOLATION_REST_SEC = 75


def _stable_index(*parts: object) -> int:
    digest = hashlib.md5("|".join(str(p) for p in parts).encode("utf-8")).hexdigest()
    return int(digest[:8], 16)


# ── Exercise priority (FitFo ordering + priority rules) ──────────────────────
#
# Programs should feel basic, effective, and coach-built: common gym staples
# first, variety from angle/grip/implement — never from obscure movements.

# Niche movements are never programmed unless nothing else fits the client.
_NICHE_BLOCKLIST = frozenset(name.lower() for name in (
    "Sissy Squat", "Zercher Squat", "Spanish Squat", "Pistol Squat Regression",
    "Front-Foot-Elevated Split Squat", "Z Press", "Push Press", "Svend Press",
    "Plate Squeeze Press", "Guillotine Cable Curl", "High Cable Curl", "Drag Curl",
    "Behind-Neck Pulldown", "PJR Pullover", "JM Press", "Frog Pump",
    "Copenhagen Plank", "Reverse Nordic Curl", "Terminal Knee Extension",
    # Reads like gym-bro catalog speak in a client's plan — basics cover all of it.
    "French Press", "Partial Lateral Raise", "Converging Incline Press",
    "Converging Machine Chest Press", "Egyptian Lateral Raise",
    "Cuff Cable Lateral Raise",
))

# Proven staples per family. When at least two are usable for a client, the
# slot rotates within these; the long tail only appears when equipment or
# injuries leave fewer than two staples.
_PREFERRED_RAW: Dict[str, tuple[str, ...]] = {
        "CHEST_PRESS_INCLINE": (
            "Incline DB Press", "Low-Incline DB Press", "Incline Barbell Bench Press",
            "Incline Smith Machine Press", "Incline Machine Chest Press",
            "Plate-Loaded Incline Press",
        ),
        "CHEST_PRESS_FLAT": (
            "Barbell Bench Press", "Flat DB Press", "Machine Chest Press",
            "Smith Machine Bench Press", "Plate-Loaded Chest Press",
            "Neutral-Grip Flat DB Press", "Push-Up",
        ),
        "CHEST_PRESS_DECLINE_DIP": (
            # Decline presses are never programmed — dips / high-to-low cable only.
            "Chest Dip", "Assisted Chest Dip", "Weighted Chest Dip",
            "High-to-Low Cable Press",
        ),
        "CHEST_FLY": (
            "Cable Chest Fly", "Pec Deck Fly", "Machine Chest Fly", "Incline Cable Fly",
            "Seated Cable Fly", "Standing Cable Fly", "Low-to-High Cable Fly",
            "High-to-Low Cable Fly", "Incline DB Fly", "Flat DB Fly",
        ),
        "SHOULDER_PRESS": (
            "Machine Shoulder Press", "Seated DB Shoulder Press", "Standing DB Shoulder Press",
            "Plate-Loaded Shoulder Press", "Smith Machine Shoulder Press",
            "Seated Barbell Press", "Barbell Overhead Press", "Arnold Press",
        ),
        "LATERAL_RAISE": (
            "Cable Lateral Raise", "DB Lateral Raise", "Machine Lateral Raise",
            "Single-Arm Cable Lateral Raise", "Seated DB Lateral Raise",
        ),
        "REAR_DELT_FACEPULL": (
            "Reverse Pec Deck", "Cable Rear Delt Fly", "Face Pull",
            "Bent-Over DB Rear Delt Raise", "Single-Arm Cable Rear Delt Fly",
            "Chest-Supported Rear Delt Row",
        ),
        "VERTICAL_PULL": (
            "Wide-Grip Lat Pulldown", "Close-Grip Lat Pulldown", "Neutral-Grip Lat Pulldown",
            "Underhand Lat Pulldown", "Machine Lat Pulldown", "Plate-Loaded Pulldown",
            "Chest-Supported Pulldown", "Pull-Up", "Weighted Pull-Up", "Chin-Up",
            "Weighted Chin-Up", "Assisted Pull-Up", "Neutral-Grip Pull-Up",
            "Band-Assisted Pull-Up", "V-Bar Pulldown",
        ),
        "HORIZONTAL_ROW": (
            "Seated Cable Row", "Close-Grip Cable Row", "Wide-Grip Cable Row",
            "Neutral-Grip Cable Row", "Machine Row", "Chest-Supported Machine Row",
            "Chest-Supported DB Row", "Plate-Loaded Row", "T-Bar Row",
            "Chest-Supported T-Bar Row", "One-Arm DB Row", "Barbell Row",
            "Hammer Strength Row", "Cable Row to Chest", "Low Row Machine",
        ),
        "ROW_LAT_BIAS": (
            "One-Arm Cable Row to Hip", "Chest-Supported Lat Row", "Low Row to Hip",
            "Machine Low Row Neutral", "DB Row Elbow Tucked", "Seated Cable Row Elbow Tucked",
            "Single-Arm Machine Row", "Hammer Strength Low Row",
        ),
        "PULLOVER": (
            "Straight-Arm Cable Pulldown", "Rope Straight-Arm Pulldown", "Cable Pullover",
            "DB Pullover", "Machine Pullover",
        ),
        "BICEP_CURL": (
            "Standing DB Curl", "Alternating DB Curl", "Incline DB Curl", "Barbell Curl",
            "EZ-Bar Curl", "Cable Curl", "Machine Bicep Curl", "Single-Arm Cable Curl",
            "Concentration Curl",
        ),
        "PREACHER_CURL": (
            "EZ-Bar Preacher Curl", "DB Preacher Curl", "Machine Preacher Curl",
            "Cable Preacher Curl", "Single-Arm Preacher Curl",
        ),
        "HAMMER_REVERSE_CURL": (
            "DB Hammer Curl", "Rope Cable Hammer Curl", "Cross-Body Hammer Curl",
            "Machine Hammer Curl", "Incline Hammer Curl",
        ),
        "TRICEP_PRESSDOWN": (
            "Rope Tricep Pressdown", "Straight-Bar Tricep Pressdown", "V-Bar Tricep Pressdown",
            "EZ-Bar Cable Pressdown", "Single-Arm Cable Pressdown", "Machine Tricep Pressdown",
        ),
        "TRICEP_OVERHEAD": (
            "Overhead Rope Cable Extension", "Single-Arm Overhead Cable Extension",
            "DB Overhead Tricep Extension", "EZ-Bar Overhead Extension",
            "EZ-Bar Skullcrusher", "DB Skullcrusher", "Cable Skullcrusher",
        ),
        "TRICEP_COMPOUND": (
            "Close-Grip Bench Press", "Smith Close-Grip Bench Press", "Machine Dip",
            "Assisted Dip Triceps Bias", "Weighted Dip Triceps Bias", "Diamond Push-Up",
        ),
        "SQUAT": (
            "High-Bar Back Squat", "Low-Bar Back Squat", "Smith Machine Squat",
            "Front Squat", "Goblet Squat", "Box Squat", "Safety Bar Squat",
        ),
        "LEG_PRESS_HACK": (
            "45-Degree Leg Press", "Horizontal Leg Press", "Hack Squat", "Reverse Hack Squat",
            "Pendulum Squat", "V-Squat Machine", "Smith Machine Leg Press",
            "Close-Stance Leg Press", "Wide-Stance Leg Press", "High-Foot Leg Press",
            "Low-Foot Leg Press",
        ),
        "LUNGE_SPLIT": (
            "Bulgarian Split Squat", "DB Bulgarian Split Squat", "Smith Bulgarian Split Squat",
            "Walking Lunge", "Reverse Lunge", "Split Squat", "DB Step-Up", "Step-Up",
            "Single-Leg Press",
        ),
        "HINGE": (
            "Barbell Romanian Deadlift", "DB Romanian Deadlift", "Smith Machine RDL",
            "Conventional Deadlift", "Trap Bar Deadlift", "Stiff-Leg Deadlift",
            "45-Degree Back Extension", "Hip Hinge Machine",
        ),
        "QUAD_ISO": (
            "Leg Extension", "Single-Leg Leg Extension", "Leg Extension Toes Out",
            "Leg Extension Toes In", "Cable Leg Extension",
        ),
        "HAM_CURL": (
            "Seated Leg Curl", "Lying Leg Curl", "Standing Single-Leg Curl",
            "Kneeling Leg Curl", "Cable Hamstring Curl",
        ),
        "HIP_THRUST_GLUTE": (
            "Barbell Hip Thrust", "Smith Machine Hip Thrust", "Machine Hip Thrust",
            "DB Hip Thrust", "Barbell Glute Bridge", "Machine Glute Bridge",
            "Cable Glute Kickback", "Machine Glute Kickback", "Glute-Focused Back Extension",
        ),
        "HIP_ABDUCTION_ADDUCTION": (
            "Hip Abduction Machine", "Seated Hip Abduction", "Standing Hip Abduction Machine",
            "Hip Adduction Machine", "Cable Hip Abduction", "Cable Hip Adduction",
        ),
        "CALF": (
            "Standing Calf Raise", "Seated Calf Raise", "Leg Press Calf Raise",
            "Smith Machine Calf Raise", "Machine Standing Calf Raise",
            "Single-Leg Standing Calf Raise", "DB Calf Raise",
        ),
        # Rule 6: abs come from the common movement list only.
        "CORE": (
            "Cable Crunch", "Hanging Knee Raise", "Hanging Leg Raise", "Machine Crunch",
            "Decline Sit-Up", "Plank", "Ab Wheel Rollout",
        ),
        "TRAPS_FOREARMS": (
            "DB Shrug", "Barbell Shrug", "Smith Machine Shrug", "Machine Shrug",
            "Cable Shrug", "Trap Bar Shrug", "Farmer Carry",
        ),
}

# Derived views: a lowercase-name set for membership tests, and a name→rank map
# per family so the pool can be sorted staple-first (lower rank = more preferred).
_PREFERRED_NAMES: Dict[str, frozenset] = {
    key: frozenset(n.lower() for n in names) for key, names in _PREFERRED_RAW.items()
}
_PREFERRED_ORDER: Dict[str, Dict[str, int]] = {
    key: {n.lower(): i for i, n in enumerate(names)}
    for key, names in _PREFERRED_RAW.items()
}


_UNLOADABLE_MARKERS = ("bodyweight", "band", "ring", "trx", "strap")
_LOADABLE_MARKERS = ("barbell", "dumbbell", "machine", "cable", "smith", "leg press")


def _is_unloadable(exercise: Mapping[str, Any]) -> bool:
    equipment = str(exercise.get("equipment") or "").lower()
    if any(m in equipment for m in _LOADABLE_MARKERS):
        return False
    loading = str(exercise.get("loading_type") or "").lower()
    return (
        any(m in equipment for m in _UNLOADABLE_MARKERS)
        or loading.startswith("bodyweight")
    )


def _is_preferred(exercise: Mapping[str, Any]) -> bool:
    preferred = _PREFERRED_NAMES.get(str(exercise.get("exercise_family") or ""))
    return bool(preferred) and str(exercise.get("exercise_name") or "").lower() in preferred


def _is_decline_press(exercise: Mapping[str, Any]) -> bool:
    """Any decline press variation — never programmed (dips/flies are fine)."""
    name = str(exercise.get("exercise_name") or "").lower()
    return "decline" in name and "press" in name


def _prioritize_pool(pool: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Restrict a family pool to proven staples (FitFo rules 7 & 8).

    The rotation picks by hashed index over the whole pool, so merely *sorting*
    staples first does nothing — the tail gets picked as often as the basics.
    Instead the pool is cut to the preferred staples whenever at least two of
    them survive the client's equipment/injury/avoid filters; the long tail is
    an emergency fallback for constrained clients, never programmed "variety".
    """
    if not pool:
        return pool
    # Hard ban: decline presses never enter a client's program.
    pool = [e for e in pool if not _is_decline_press(e)]
    if not pool:
        return pool
    non_niche = [e for e in pool if str(e.get("exercise_name") or "").lower()
                 not in _NICHE_BLOCKLIST]
    # Only drop niche movements when a couple of alternatives survive; otherwise
    # keep the full pool so equipment/injury-limited clients still get a pick.
    if len(non_niche) >= 2:
        pool = non_niche

    staples = [e for e in pool if _is_preferred(e)]
    if len(staples) >= 2:
        pool = staples

    def rank(ex: Mapping[str, Any]) -> int:
        order = _PREFERRED_ORDER.get(str(ex.get("exercise_family") or ""), {})
        name = str(ex.get("exercise_name") or "").lower()
        # Preferred staples first (by their listed order), then everything else.
        return order.get(name, len(order) + 1)

    return sorted(pool, key=rank)


# ── Intake-based exercise difficulty (dynamic, never hardcoded tiers) ─────────
#
# The spec ships a manual ``skill_level`` per exercise, but we deliberately do
# NOT read it: a movement's suitability is decided by its own attributes across
# the seven coach factors, then compared against a ceiling derived from the
# client's intake. Lower score = simpler, more stable, safer, more common.
#
#   1. Stability        supported/guided (machine, cable, seated, chest-supported)
#                       is easy; unsupported free-weight work is harder.
#   2. Technical        olympic/complex barbell patterns are harder than simple
#      complexity        machine/cable movements.
#   3. Loading risk     heavy spinal/awkward loading (squats, deadlifts, OHP).
#   4. Mobility demand  deep/overhead/front-rack positions need more mobility.
#   5. Balance demand   single-leg / unilateral / standing free work.
#   6. Failure safety   free-weight lifts that trap you under load are riskier.
#   7. Commonality      niche movements are penalised; staples stay cheap.

_TECHNICAL_MARKERS = (
    "clean", "snatch", "jerk", "olympic", "zercher", "jefferson", "sissy",
    "pistol", "z press", "push press", "front squat", "overhead squat",
    "good morning", "nordic", "cossack", "sots", "landmine", "turkish",
    "skater squat", "snatch-grip",
)
_SPINAL_LOAD_MARKERS = (
    "back squat", "front squat", "barbell squat", "deadlift", "romanian deadlift",
    "stiff-leg", "barbell row", "bent-over row", "pendlay", "overhead press",
    "good morning",
)
_MOBILITY_MARKERS = (
    "front squat", "overhead", "snatch", "deep", "atg", "cossack", "sots",
    "overhead squat", "deficit", "ass-to-grass",
)
_BALANCE_MARKERS = (
    "single-leg", "single leg", "pistol", "bulgarian", "split squat", "step-up",
    "step up", "walking lunge", "cossack", "skater",
)
_RISKY_FAILURE_MARKERS = (
    "bench press", "back squat", "barbell squat", "overhead press", "front squat",
    "barbell row",
)
# Implement markers read from ``equipment`` (the row's actual implement) — NOT
# ``loading_type``, which lists the family's whole menu ("Free/machine/...") and
# would wrongly flag a barbell squat as machine-guided.
_GUIDED_EQUIP_MARKERS = (
    "machine", "cable", "smith", "leg press", "assisted", "pec deck",
    "captain chair", "hack", "pendulum", "v-squat", "belt squat",
)
_FREE_EQUIP_MARKERS = ("barbell", "dumbbell", "ez", "kettlebell", "ssb", "trap bar")
# Supported/guided cues that live in the name or variation rather than equipment.
_SUPPORTED_NAME_MARKERS = (
    "chest-supported", "chest supported", "seated", "lying", "prone",
    "preacher", "supported", "incline bench", "decline bench",
)


def _exercise_text(exercise: Mapping[str, Any]) -> str:
    return " ".join(
        str(exercise.get(k) or "")
        for k in ("exercise_name", "equipment", "variation_detail", "pattern")
    ).lower()


def _difficulty_score(exercise: Mapping[str, Any]) -> float:
    """Attribute-derived difficulty, 0 (easiest) upward. See factors above."""
    text = _exercise_text(exercise)
    name = str(exercise.get("exercise_name") or "").lower()
    equipment = str(exercise.get("equipment") or "").lower()

    guided = any(m in equipment for m in _GUIDED_EQUIP_MARKERS)
    supported = guided or any(m in text for m in _SUPPORTED_NAME_MARKERS)
    free = (not guided) and any(m in equipment for m in _FREE_EQUIP_MARKERS)

    score = 0.0
    # 1. Stability.
    if supported:
        score += 0.0
    elif free:
        score += 2.0
    else:
        score += 1.0  # bodyweight / band: unloaded but unsupported
    # 2. Technical complexity.
    if any(m in text for m in _TECHNICAL_MARKERS):
        score += 2.0
    elif free and not supported and "compound" in text:
        score += 1.5
    # 3. Loading risk.
    if any(m in text for m in _SPINAL_LOAD_MARKERS):
        score += 1.5
    # 4. Mobility demand.
    if any(m in text for m in _MOBILITY_MARKERS):
        score += 1.0
    # 5. Balance demand.
    if exercise.get("unilateral"):
        score += 1.0
    if any(m in text for m in _BALANCE_MARKERS):
        score += 0.5
    # 6. Failure safety.
    if free and not supported and any(m in text for m in _RISKY_FAILURE_MARKERS):
        score += 1.0
    # 7. Commonality.
    if name in _NICHE_BLOCKLIST:
        score += 3.0
    # Systemic-demand nudge from the spec's 1-5 fatigue rating.
    score += (int(exercise.get("fatigue") or 3) - 3) * 0.25
    return score


# Ceiling on acceptable difficulty per experience band. Advanced is effectively
# uncapped — the staple-first ordering (rule 7) still keeps basics on top, so
# "advanced" means "may reach for demanding variations", never "must use weird".
_EXPERIENCE_CEILING: Dict[str, float] = {
    "zero_to_three_months": 3.0,
    "returning_after_layoff": 3.5,
    "three_to_twelve_months": 4.0,
    "one_to_three_years": 6.5,
    "three_plus_years": 99.0,
}
# Failure/free-weight confidence proxy: how well the client gauges effort.
_COMFORT_ADJ: Dict[str, float] = {
    "does_not_know_failure": -1.0,
    "can_push_with_guidance": 0.0,
    "trains_one_to_two_rir": 0.5,
}
_STRENGTH_GOALS = frozenset({"get_stronger", "strength_and_size", "athletic_performance"})


def _difficulty_ceiling(profile: ctp.ClientTrainingProfile) -> float:
    """Highest difficulty score this client should be assigned, from intake."""
    base = _EXPERIENCE_CEILING.get(profile.experience_level, 4.0)
    if base >= 90:  # advanced: no practical cap
        return base
    base += _COMFORT_ADJ.get(profile.intensity_comfort, 0.0)
    if profile.goal in _STRENGTH_GOALS:
        base += 1.0  # strength work leans on barbell compounds
    severe = any(s == "severe" for s in profile.pain_severity.values())
    if severe:
        base -= 1.0  # stay on the safer, more supported end
    elif len(profile.pain_flags) >= 2:
        base -= 0.5
    return max(2.5, base)


def _filter_by_intake(
    pool: List[Dict[str, Any]], profile: ctp.ClientTrainingProfile
) -> List[Dict[str, Any]]:
    """Drop movements too advanced for the client for this slot.

    The ceiling comes from intake (experience, failure confidence, goal, pain),
    never from a manual per-exercise tier. Incoming order is preserved: the
    staple-first ranking from ``_prioritize_pool`` already surfaces the common,
    simple, effective options first (rule 7 / selection-rule step 5), and the
    seeded main-slot block rotation depends on that stable order, so this stage
    only removes over-ceiling movements — it never re-sorts.

    If nothing clears the ceiling — e.g. a slot whose whole family is demanding
    — the pool is kept rather than the slot left empty, so the client still gets
    the most suitable available movement.
    """
    if not pool:
        return pool
    ceiling = _difficulty_ceiling(profile)
    within = [ex for ex in pool if _difficulty_score(ex) <= ceiling]
    return within or pool


def _slot_pool(
    slot: Mapping[str, Any],
    profile: ctp.ClientTrainingProfile,
    available: Optional[set[str]],
    *,
    low_fatigue: bool,
) -> List[Dict[str, Any]]:
    """Usable exercises for a slot, ordered family-first per the rotation rule."""
    pool: List[Dict[str, Any]] = []
    for family in slot["allowed_families"]:
        for ex in _exercises_by_family().get(family, []):
            if not _exercise_usable(ex, available):
                continue
            if _is_avoided(ex, profile.exercises_to_avoid):
                continue
            if _is_injury_blocked(ex, profile.pain_flags, profile.pain_severity):
                continue
            pool.append(ex)
    pool = _prioritize_pool(pool)
    pool = _filter_by_intake(pool, profile)
    if low_fatigue:
        # Poor recovery: prefer lower-fatigue variations (stable sort keeps
        # the family-first rotation order within each fatigue tier).
        pool.sort(key=lambda e: int(e.get("fatigue") or 3))
    if slot["slot_order"] == 1 and (available is None or available - {"bodyweight"}):
        # Main slots use loadable implements whenever the client has them —
        # push-ups/band work never headline a heavy slot in a stocked gym.
        # Bodyweight-only clients keep their full pool.
        loadable = [e for e in pool if not _is_unloadable(e)]
        if loadable:
            pool = loadable
        # And mains lead bilateral — single-arm/single-leg variants belong in
        # accessory slots, not the heavy top slot.
        bilateral = [e for e in pool if not e.get("unilateral")]
        if bilateral:
            pool = bilateral
    return pool


def _rotation_offset(slot: Mapping[str, Any], week: int) -> int:
    """Keep a movement stable until an explicit replacement is requested.

    ``week`` remains part of the signature because it is used by the two public
    generation APIs.  It deliberately does not influence selection: changing a
    workout day or unlocking a new week must not create a fresh progression
    record for what should be the same movement.
    """
    del slot, week
    return 0


def _anchor_key_for(slot: Mapping[str, Any], exercise: Mapping[str, Any]) -> Optional[str]:
    """Return the stable progression-anchor category for a slot/exercise pair.

    Keys describe the movement function, while the eventual progression group
    uses the canonical exercise ID.  This lets Push/Upper or Pull/Upper reuse
    the exact selected movement whenever both slots can support it.
    """
    family = str(exercise.get("exercise_family") or "")
    label = str(slot.get("slot_label") or "").lower()
    target = str(slot.get("primary_target") or "").lower()

    if family == "CHEST_PRESS_INCLINE":
        return "chest_incline_press"
    if family == "CHEST_PRESS_FLAT" and "primary chest" in label:
        return "chest_flat_press"
    if family in {"HORIZONTAL_ROW", "ROW_LAT_BIAS"} and "primary row" in label:
        return "back_primary_row"
    if family == "VERTICAL_PULL" and ("primary" in label or "lats" in target):
        return "back_vertical_pull"
    if family == "LATERAL_RAISE":
        return "lateral_raise"
    if family in {"BICEP_CURL", "PREACHER_CURL"} and ("biceps" in target or "curl" in label):
        return "primary_supinated_curl"
    if family == "HAMMER_REVERSE_CURL":
        return "complementary_hammer_or_reverse_curl"
    if family == "TRICEP_PRESSDOWN":
        return "triceps_pressdown"
    if family == "TRICEP_OVERHEAD":
        return "triceps_overhead_extension"
    if family in {"SQUAT", "LEG_PRESS_HACK"} and (
        "squat" in label or "leg press" in label or "knee-dominant" in str(slot.get("movement_pattern") or "").lower()
    ):
        return "primary_knee_dominant"
    if family == "HINGE":
        return "hip_hinge"
    if family == "HAM_CURL":
        return "hamstring_curl"
    if family == "QUAD_ISO":
        return "leg_extension"
    if family == "CALF":
        return "calf_raise"
    if family == "HIP_THRUST_GLUTE":
        return "hip_extension"
    return None


def _anchor_preferred_pool(
    slot: Mapping[str, Any], pool: Sequence[Dict[str, Any]]
) -> List[Dict[str, Any]]:
    """Bias primary chest selection toward an incline anchor when available.

    PPLUL's Push and Upper slots overlap on incline pressing but not necessarily
    flat pressing.  Choosing the overlapping option creates the desired shared
    upper-chest progression anchor without hard-coding an exercise name.
    """
    label = str(slot.get("slot_label") or "").lower()
    if "primary chest press" not in label:
        return list(pool)
    incline = [ex for ex in pool if str(ex.get("exercise_family") or "") == "CHEST_PRESS_INCLINE"]
    # The priority list places the most standard, trackable incline setup
    # first.  Do not hash-rotate through equally valid variants when selecting
    # the anchor itself; that would make a DB, Smith, and machine press appear
    # interchangeable before the client has earned a reason to change.
    return incline[:1] or list(pool)


# Movements that must not repeat within one day even across families — e.g.
# "Chest Dip" (chest slot) and "Weighted Dip" (triceps slot) reading as two dips
# in the same session. Keys are matched against the display-title words.
_SHARED_MOVEMENT_CORES = ("dip",)

# Coarse pattern groups for soft same-day implement diversity (e.g. two chest
# presses prefer different equipment classes when the pool allows).
_PATTERN_GROUPS: Dict[str, str] = {
    "CHEST_PRESS_INCLINE": "chest_press",
    "CHEST_PRESS_FLAT": "chest_press",
    "CHEST_PRESS_DECLINE_DIP": "chest_press",
    "CHEST_FLY": "chest_fly",
    "HORIZONTAL_ROW": "row",
    "ROW_LAT_BIAS": "row",
    "VERTICAL_PULL": "vertical_pull",
    "BICEP_CURL": "curl",
    "PREACHER_CURL": "curl",
    "HAMMER_REVERSE_CURL": "curl",
    "TRICEP_PRESSDOWN": "tricep",
    "TRICEP_OVERHEAD": "tricep",
    "TRICEP_COMPOUND": "tricep",
    "SHOULDER_PRESS": "shoulder_press",
    "LATERAL_RAISE": "lateral_raise",
    "SQUAT": "squat",
    "LEG_PRESS_HACK": "squat",
    "HINGE": "hinge",
}


def _movement_keys(name: str) -> set[str]:
    """Day-scoped dedupe keys: the base movement(s) a title reads as."""
    words = set(re.split(r"[\s-]+", display_title(name).lower()))
    return {f"movement:{core}" for core in _SHARED_MOVEMENT_CORES if core in words}


def _equipment_class(exercise: Mapping[str, Any]) -> str:
    """Coarse implement class for soft same-day diversity."""
    equipment = str(exercise.get("equipment") or "").lower()
    name = str(exercise.get("exercise_name") or "").lower()
    text = f"{equipment} {name}"
    for label, markers in (
        ("smith", ("smith",)),
        ("cable", ("cable",)),
        ("machine", ("machine", "leg press", "hack", "pec deck")),
        ("dumbbell", ("dumbbell", "db ")),
        ("barbell", ("barbell", "ez", "trap bar", "ssb")),
        ("bodyweight", ("bodyweight", "band")),
    ):
        if any(m in text for m in markers):
            return label
    return "other"


def _pattern_group(exercise: Mapping[str, Any]) -> Optional[str]:
    return _PATTERN_GROUPS.get(str(exercise.get("exercise_family") or ""))


def _week_variation_key(exercise: Mapping[str, Any]) -> str:
    """Movement-function signature used for balance and same-day selection.

    It distinguishes near-duplicates such as two incline presses (Smith + DB)
    when selecting within a workout.  It must not be used to reject the same
    canonical exercise on two different days: that is an anchor exposure.
    """
    fam = str(exercise.get("exercise_family") or "")
    name = str(exercise.get("exercise_name") or "").lower()
    title = display_title(exercise.get("exercise_name") or "").lower()

    if fam in {
        "CHEST_PRESS_INCLINE", "CHEST_PRESS_FLAT", "CHEST_PRESS_DECLINE_DIP", "CHEST_FLY",
    }:
        if fam == "CHEST_PRESS_INCLINE" or ("incline" in name and "press" in name):
            return "chest_incline_press"
        if fam == "CHEST_FLY" or "fly" in title:
            if "incline" in name or "low-to-high" in name:
                return "chest_incline_fly"
            return "chest_fly"
        if fam == "CHEST_PRESS_DECLINE_DIP" or "dip" in title:
            return "chest_dip"
        return "chest_flat_press"

    if fam == "HIP_THRUST_GLUTE":
        return "hip_thrust"
    if fam == "HIP_ABDUCTION_ADDUCTION":
        if "adduct" in name:
            return "hip_adduction"
        return "hip_abduction"

    if fam == "TRICEP_OVERHEAD":
        return "tricep_overhead"
    if fam == "TRICEP_PRESSDOWN":
        return "tricep_pressdown"
    if fam == "TRICEP_COMPOUND":
        return "tricep_compound"

    if fam in {"BICEP_CURL", "PREACHER_CURL", "HAMMER_REVERSE_CURL"}:
        return fam.lower()

    if fam == "SHOULDER_PRESS":
        return "shoulder_press"
    if fam == "LATERAL_RAISE":
        return "lateral_raise"
    if fam == "REAR_DELT_FACEPULL":
        return "rear_delt"

    return fam.lower() or title


def _is_diverse_vs_day(
    candidate: Mapping[str, Any],
    day_exercises: Sequence[Mapping[str, Any]],
) -> bool:
    """True when candidate adds a new implement class for its pattern, or no
    same-pattern work is on the day yet."""
    group = _pattern_group(candidate)
    if not group:
        return True
    used = {
        _equipment_class(ex)
        for ex in day_exercises
        if _pattern_group(ex) == group
    }
    if not used:
        return True
    return _equipment_class(candidate) not in used


def _pick_exercise(
    slot: Mapping[str, Any],
    pool: List[Dict[str, Any]],
    *,
    seed: str,
    week: int,
    used_names: set[str],
    day_exercises: Sequence[Mapping[str, Any]] = (),
    week_exercises: Sequence[Mapping[str, Any]] = (),
    preferred_canonical_ids: frozenset[str] = frozenset(),
) -> Optional[Dict[str, Any]]:
    if not pool:
        return None
    base = _stable_index(seed, slot["slot_id"])
    start = (base + _rotation_offset(slot, week)) % len(pool)
    press_n = sum(
        1 for ex in week_exercises
        if str(ex.get("exercise_family") or "") in _PRESS_FAMILIES
    )
    pull_n = sum(
        1 for ex in week_exercises
        if str(ex.get("exercise_family") or "") in _PULL_FAMILIES
    )
    # Prefer non-press when adding another press would break the 0.85 pull rule
    # (count upcoming press). Also avoid a third chest press angle when flat +
    # incline are already programmed this week — pick a fly instead.
    chest_angles = {
        _week_variation_key(ex)
        for ex in week_exercises
        if _week_variation_key(ex) in {
            "chest_incline_press", "chest_flat_press", "chest_dip",
        }
    }

    best: Optional[Dict[str, Any]] = None
    best_score: Optional[tuple] = None
    for i in range(len(pool)):
        candidate = pool[(start + i) % len(pool)]
        # Dedupe only inside the current workout. Two variants of the same lift
        # should not crowd one session, while the same canonical lift may recur
        # on a different day as an intentional progression exposure.
        keys = _title_keys(candidate["exercise_name"])
        keys |= _movement_keys(candidate["exercise_name"])
        if keys & used_names:
            continue
        key = _week_variation_key(candidate)
        fam = str(candidate.get("exercise_family") or "")
        would_break_balance = (
            fam in _PRESS_FAMILIES
            and pull_n < (press_n + 1) * 0.85
        )
        extra_chest_press = (
            fam in _PRESS_FAMILIES
            and fam.startswith("CHEST")
            and len(chest_angles) >= 2
            and key in {"chest_incline_press", "chest_flat_press", "chest_dip"}
        )
        # Lower score wins. Walk index breaks ties so selection stays deterministic.
        score = (
            0 if _canonical_exercise_id(candidate) in preferred_canonical_ids else 1,
            0 if _is_diverse_vs_day(candidate, day_exercises) else 1,
            1 if would_break_balance else 0,
            1 if extra_chest_press else 0,
            0 if (would_break_balance and fam in _PULL_FAMILIES) else 1,
            i,
        )
        if best_score is None or score < best_score:
            best = candidate
            best_score = score
    return best if best is not None else pool[start]


# ── Exercise ordering (FitFo rules 2-5) ──────────────────────────────────────
#
# Within a day, don't hit the same muscle group back-to-back (rule 2), and for
# specific day types follow the coach's rotation pattern (rules 3-5). The
# slot_order-1 main lift always stays first; the remaining picks are re-sequenced
# by muscle group. Re-sequencing only reorders picks already chosen — it never
# swaps exercises, so equipment/injury/dedupe filtering upstream still holds.

# Family → coarse muscle group used for interleaving and pattern matching.
_MUSCLE_GROUP: Dict[str, str] = {
    "CHEST_PRESS_INCLINE": "chest", "CHEST_PRESS_FLAT": "chest",
    "CHEST_PRESS_DECLINE_DIP": "chest", "CHEST_FLY": "chest",
    "VERTICAL_PULL": "back", "HORIZONTAL_ROW": "back", "ROW_LAT_BIAS": "back",
    "PULLOVER": "back",
    "SHOULDER_PRESS": "shoulders", "LATERAL_RAISE": "shoulders",
    "REAR_DELT_FACEPULL": "shoulders",
    "BICEP_CURL": "biceps", "PREACHER_CURL": "biceps", "HAMMER_REVERSE_CURL": "biceps",
    "TRICEP_PRESSDOWN": "triceps", "TRICEP_OVERHEAD": "triceps", "TRICEP_COMPOUND": "triceps",
    "SQUAT": "quads", "LEG_PRESS_HACK": "quads", "LUNGE_SPLIT": "quads", "QUAD_ISO": "quads",
    "HINGE": "hamstrings", "HAM_CURL": "hamstrings",
    "HIP_THRUST_GLUTE": "glutes", "HIP_ABDUCTION_ADDUCTION": "glutes",
    "CALF": "calves", "CORE": "core", "TRAPS_FOREARMS": "traps",
}


def _pick_group(exercise: Mapping[str, Any]) -> str:
    return _MUSCLE_GROUP.get(str(exercise.get("exercise_family") or ""), "other")


# day_type substring → ordered muscle-group rotation pattern (rules 3-5).
_DAY_PATTERNS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("shoulders+arms", ("shoulders", "biceps", "triceps")),
    ("chest/back", ("chest", "back")),
    ("push", ("chest", "shoulders", "triceps")),
)


def _day_pattern(day_type: str) -> Optional[tuple[str, ...]]:
    text = str(day_type or "").strip().lower()
    for key, pattern in _DAY_PATTERNS:
        if key in text:
            return pattern
    return None


def _round_robin(groups_in_order: Sequence[str], buckets: Dict[str, List[Any]]) -> List[Any]:
    """Deal one pick at a time following ``groups_in_order``, cycling until every
    bucket is empty. Groups not named in the pattern are appended at the end."""
    ordered: List[Any] = []
    remaining = {g: list(items) for g, items in buckets.items()}
    # Cycle through the named pattern first.
    while any(remaining.get(g) for g in groups_in_order):
        for g in groups_in_order:
            if remaining.get(g):
                ordered.append(remaining[g].pop(0))
    # Anything outside the pattern (e.g. rear-delt/arms tail on a chest/back day)
    # is interleaved afterward so it still avoids back-to-back repeats.
    leftover_groups = [g for g in remaining if g not in groups_in_order and remaining[g]]
    ordered.extend(_interleave({g: remaining[g] for g in leftover_groups}))
    return ordered


def _interleave(buckets: Dict[str, List[Any]]) -> List[Any]:
    """Greedily order picks so the same muscle group is never adjacent (rule 2),
    always taking from the largest remaining group whose last pick differs."""
    remaining = {g: list(items) for g, items in buckets.items() if items}
    ordered: List[Any] = []
    last_group: Optional[str] = None
    while remaining:
        candidates = [g for g in remaining if g != last_group] or list(remaining)
        # Largest bucket first keeps a big group from clumping at the end;
        # ties break on group name so the result stays deterministic.
        group = max(candidates, key=lambda g: (len(remaining[g]), g))
        ordered.append(remaining[group].pop(0))
        last_group = group
        if not remaining[group]:
            del remaining[group]
    return ordered


def _order_picks(
    picks: List[tuple[Dict[str, Any], Dict[str, Any]]],
    day_type: str,
) -> List[tuple[Dict[str, Any], Dict[str, Any]]]:
    """Re-sequence a day's (slot, exercise) picks per FitFo rules 2-5.

    The slot_order-1 main lift is pinned first; the rest are grouped by muscle
    and dealt out via the day's rotation pattern (rules 3-5) or a general
    no-back-to-back interleave (rule 2)."""
    if len(picks) <= 2:
        return picks
    main = [p for p in picks if p[0]["slot_order"] == 1]
    rest = [p for p in picks if p[0]["slot_order"] != 1]
    if not rest:
        return picks

    buckets: Dict[str, List[tuple[Dict[str, Any], Dict[str, Any]]]] = {}
    for slot, ex in rest:
        buckets.setdefault(_pick_group(ex), []).append((slot, ex))

    pattern = _day_pattern(day_type)
    if pattern is not None:
        ordered_rest = _round_robin(pattern, buckets)
    else:
        ordered_rest = _interleave(buckets)

    # If the pinned main shares a group with the first re-sequenced pick, try to
    # rotate the tail so the day doesn't open with two of the same group.
    if main and ordered_rest:
        main_group = _pick_group(main[-1][1])
        if _pick_group(ordered_rest[0][1]) == main_group:
            for i in range(1, len(ordered_rest)):
                if _pick_group(ordered_rest[i][1]) != main_group:
                    ordered_rest.insert(0, ordered_rest.pop(i))
                    break
    return main + ordered_rest


# ── Output formatting (FitFo output rules) ───────────────────────────────────
#
# Titles stay clean and simple: variation details (grip, angle, stance,
# attachment, unilateral) move into the notes. Every exercise is 2 working
# sets to failure, with the rep range set by movement tier:
#   compound 3-5 · middle/accessory 5-6 · hypertrophy/isolation pump 6-8

WORKING_SETS = 2

# Pump/isolation families always train 6-8 regardless of slot priority.
_PUMP_FAMILIES = frozenset({
    "LATERAL_RAISE", "REAR_DELT_FACEPULL", "CHEST_FLY", "CALF",
    "HIP_ABDUCTION_ADDUCTION", "CORE",
})

# Variation modifiers stripped from titles (equipment words like DB/Barbell/
# Cable/Machine stay — they identify the movement, not a variation of it).
_TITLE_MODIFIERS = (
    "Low-Incline", "High-Incline", "Incline", "Decline", "45-Degree", "Horizontal",
    "Wide-Grip", "Close-Grip", "Neutral-Grip", "Underhand", "Reverse-Grip",
    "MAG-Grip", "Fat-Grip", "Rope", "Straight-Bar", "V-Bar",
    "Close-Stance", "Wide-Stance", "High-Foot", "Low-Foot",
    "Heel-Elevated", "Front-Foot-Elevated", "Hands-Elevated", "Deficit",
    "Behind-the-Back", "Behind-Neck", "Lean-Away", "Leaning", "Egyptian",
    "Cross-Body", "Single-Arm", "Single-Leg", "One-Arm", "Alternating",
    "Kneeling", "Half-Kneeling", "Bent-Over", "Chest-Supported", "Paused",
    "Assisted", "Band-Assisted", "Weighted", "Supinating", "Cuff",
)
_TITLE_SUFFIXES = (
    " Elbow Tucked", " to Hip", " to Chest", " Toes In", " Toes Out",
    " Triceps Bias", " Lat Bias", " Neutral",
)


@lru_cache(maxsize=1024)
def _title_and_stripped(name: str) -> tuple[str, tuple[str, ...]]:
    """(clean title, variation modifiers removed from it)."""
    title = str(name or "").strip()
    stripped: List[str] = []
    for suffix in _TITLE_SUFFIXES:
        if title.lower().endswith(suffix.lower()):
            title = title[: -len(suffix)]
            stripped.append(suffix.strip())
    for modifier in _TITLE_MODIFIERS:
        if re.search(rf"\b{re.escape(modifier)}\s+", title, flags=re.IGNORECASE):
            title = re.sub(rf"\b{re.escape(modifier)}\s+", "", title, flags=re.IGNORECASE)
            stripped.append(modifier)
    title = re.sub(r"\s{2,}", " ", title).strip(" -")
    return (title or str(name or "").strip(), tuple(stripped))


def display_title(name: str) -> str:
    """Clean, app-friendly exercise title — variation details go to the notes."""
    return _title_and_stripped(name)[0]


_GENERIC_VARIATIONS = frozenset({
    "", "standard", "standard grip", "machine", "standard machine", "beginner",
})


def _humanize(token: str) -> str:
    text = token.replace("-", " ").strip().lower()
    return text[0].upper() + text[1:] if text else ""


def _variation_note(exercise: Mapping[str, Any], title: str) -> str:
    """Short variation cue: the spec's variation_detail plus any modifier that
    was stripped from the title, minus anything the title already says."""
    detail = str(exercise.get("variation_detail") or "").split("/")[0].strip()
    if detail.lower() in _GENERIC_VARIATIONS:
        detail = ""
    title_words = set(re.split(r"[\s-]+", title.lower()))
    # Drop a detail that only repeats the title ("Machine row" on Machine Row).
    if detail and all(w in title_words for w in re.split(r"[\s-]+", detail.lower()) if w):
        detail = ""
    parts: List[str] = []
    _, stripped = _title_and_stripped(str(exercise.get("exercise_name") or ""))
    for token in stripped:
        human = _humanize(token)
        if not human:
            continue
        if detail and any(w and w in detail.lower() for w in re.split(r"[\s-]+", human.lower())):
            continue  # already described by the variation detail
        if human.lower() in title.lower():
            continue
        parts.append(human)
    if detail:
        parts.append(detail[0].upper() + detail[1:])
    return ". ".join(dict.fromkeys(parts))


def _reps_for(slot: Mapping[str, Any], family: str) -> str:
    if family in _PUMP_FAMILIES:
        return "10-15"
    if family in _COMPOUND_FAMILIES and slot["priority"] == "Required":
        return "6-10"
    return "8-12"


# Failure verb per family — varied so notes don't read copy-paste.
_ACTION_VERBS: Dict[str, str] = {
    "CHEST_PRESS_INCLINE": "Press", "CHEST_PRESS_FLAT": "Press",
    "CHEST_PRESS_DECLINE_DIP": "Press", "SHOULDER_PRESS": "Press",
    "TRICEP_COMPOUND": "Press", "LEG_PRESS_HACK": "Press",
    "VERTICAL_PULL": "Pull", "HORIZONTAL_ROW": "Pull", "ROW_LAT_BIAS": "Pull",
    "PULLOVER": "Pull", "REAR_DELT_FACEPULL": "Pull", "HINGE": "Pull",
    "LATERAL_RAISE": "Raise", "CALF": "Raise",
    "BICEP_CURL": "Curl", "PREACHER_CURL": "Curl",
    "HAMMER_REVERSE_CURL": "Curl", "HAM_CURL": "Curl",
    "TRICEP_PRESSDOWN": "Push",
    "TRICEP_OVERHEAD": "Extend", "QUAD_ISO": "Extend",
    "SQUAT": "Squat",
    "HIP_THRUST_GLUTE": "Drive",
}


def _action_verb(family: str) -> str:
    return _ACTION_VERBS.get(family, "Go")


# Two-part form cues per family; picked deterministically per exercise so the
# cue "changes up" across a week without ever being random.
_FORM_CUES: Dict[str, tuple[str, ...]] = {
    "CHEST_PRESS_INCLINE": ("Shoulder blades pinned, feet planted", "Lower to upper chest, drive up and in"),
    "CHEST_PRESS_FLAT": ("Shoulder blades pinned, slight arch", "Control down, press through mid-chest"),
    "CHEST_PRESS_DECLINE_DIP": ("Slight forward lean, elbows 45°", "Deep stretch, press up and in"),
    "CHEST_FLY": ("Deep stretch, slight elbow bend", "Hug the arc, squeeze at the top"),
    "SHOULDER_PRESS": ("Ribs down, brace the core", "No lower-back arch, full lockout"),
    "LATERAL_RAISE": ("Lead with elbows", "No swing, control the negative"),
    "REAR_DELT_FACEPULL": ("Elbows wide, pull apart", "Squeeze rear delts, no shrug"),
    "TRICEP_PRESSDOWN": ("Lock elbows by sides", "Full lockout, slow return"),
    "TRICEP_OVERHEAD": ("Keep elbows high", "Deep stretch behind head"),
    "TRICEP_COMPOUND": ("Elbows tucked, torso upright", "Press through full lockout"),
    "VERTICAL_PULL": ("Drive elbows down", "Chest tall, no swinging"),
    "HORIZONTAL_ROW": ("Pull toward lower ribs", "Squeeze shoulder blades, slow return"),
    "ROW_LAT_BIAS": ("Elbow tucked, pull to hip", "Big lat stretch, no torso twist"),
    "PULLOVER": ("Arms long, slight elbow bend", "Big stretch, pull with the lats"),
    "BICEP_CURL": ("Keep elbows fixed", "Squeeze at top, slow negative"),
    "PREACHER_CURL": ("Full stretch at the bottom", "No bounce, control the negative"),
    "HAMMER_REVERSE_CURL": ("Keep elbow fixed", "Neutral wrist, slow negative"),
    "TRAPS_FOREARMS": ("Straight up, pause at top", "No rolling, control down"),
    "SQUAT": ("Brace hard, full depth", "Drive knees out, chest up"),
    "LEG_PRESS_HACK": ("Full range, knees track toes", "Control the descent, no hard lockout"),
    "LUNGE_SPLIT": ("Drop straight down", "Push through the front heel"),
    "HINGE": ("Hinge back, soft knees", "Flat back, bar close to legs"),
    "QUAD_ISO": ("Squeeze hard at top", "Slow negative, full lockout"),
    "HAM_CURL": ("Control the stretch", "Squeeze hard, slow return"),
    "HIP_THRUST_GLUTE": ("Drive through heels, pause at top", "Chin tucked, full lockout"),
    "HIP_ABDUCTION_ADDUCTION": ("Pause at the peak", "Slow return, constant tension"),
    "CALF": ("Pause the deep stretch", "Full rise, pause at top"),
    "CORE": ("Brace, ribs to hips", "Slow reps, no momentum"),
}


def _form_cue(exercise: Mapping[str, Any]) -> str:
    cues = _FORM_CUES.get(str(exercise.get("exercise_family") or ""), ())
    if not cues:
        return "Strict form"
    return cues[_stable_index(exercise.get("exercise_id")) % len(cues)]


def _target_for(exercise: Mapping[str, Any]) -> str:
    """"Target: upper chest/front delts" — from the spec's muscle credits."""
    primary = str(exercise.get("primary_muscle") or "").strip()
    parts = [p.strip().lower() for p in primary.replace("/", ",").split(",") if p.strip()]
    if len(parts) < 2:
        secondary = str(exercise.get("secondary_muscles") or "").strip()
        first_secondary = secondary.replace("/", ",").split(",")[0].strip().lower()
        if first_secondary:
            parts.append(first_secondary)
    return "/".join(dict.fromkeys(parts[:2]))


def _role_for(slot: Mapping[str, Any], exercise: Mapping[str, Any]) -> str:
    if slot["slot_order"] == 1:
        return "main"
    if str(exercise.get("exercise_family")) in _COMPOUND_FAMILIES:
        return "compound"
    return "isolation"


def _rest_for(role: str) -> int:
    if role == "main":
        return _MAIN_REST_SEC
    if role == "compound":
        return _COMPOUND_REST_SEC
    return _ISOLATION_REST_SEC


_BODYWEIGHT_PROGRESSION_NOTE = (
    "Do weighted if too easy. Increase weight at end of the rep range."
)


def _note_for(exercise: Mapping[str, Any], title: str, week_note: str = "") -> str:
    """App-friendly note: Variation. Target: region. Cue. <Verb> to failure.

    Bodyweight / band movements also get a short load-progression cue so clients
    know to add weight once the prescribed range feels easy.
    """
    variation = _variation_note(exercise, title)
    target = _target_for(exercise)
    cue = _form_cue(exercise)
    verb = _action_verb(str(exercise.get("exercise_family") or ""))
    parts = [
        p for p in (
            week_note,
            f"{variation}." if variation else "",
            f"Target: {target}." if target else "",
            f"{cue}.",
            f"{verb} to failure.",
            _BODYWEIGHT_PROGRESSION_NOTE if _is_unloadable(exercise) else "",
        ) if p
    ]
    return " ".join(parts)


def _resolve_exercise_id(name: str) -> Optional[str]:
    """Best-effort match to the app's exercise library so media attaches."""
    entry = _resolve_catalog_entry(name)
    return entry.id if entry else None


def _catalog_query_candidates(full_name: str) -> list[str]:
    """Queries that recover variation cues stripped into notes (e.g. Low-Incline DB Press)."""
    raw = str(full_name or "").strip()
    if not raw:
        return []
    title, stripped = _title_and_stripped(raw)
    candidates = [raw]
    if stripped:
        mod = " ".join(_humanize(token) for token in stripped if _humanize(token))
        if mod and title:
            candidates.append(f"{mod} {title}".strip())
    if title and title not in candidates:
        candidates.append(title)
    return list(dict.fromkeys(c for c in candidates if c.strip()))


@lru_cache(maxsize=4096)
def _resolve_catalog_entry(full_name: str) -> Optional[cat.ExerciseEntry]:
    """Match a spec exercise name to the shared catalog; prefer canonical display names."""
    for query in _catalog_query_candidates(full_name):
        try:
            match = cat.match_exercise(query, threshold=0.75)
        except Exception:  # noqa: BLE001
            match = None
        if match is not None:
            return match.entry

    # DB-backed resolver (≈200 exercises) when the static catalog misses.
    try:
        from app.services.exercise_resolver import get_resolver

        resolver = get_resolver()
        for query in _catalog_query_candidates(full_name):
            resolved = resolver.resolve_exercise(query, source="spec_program")
            if resolved is None or resolved.is_fallback:
                continue
            entry = cat.get_by_id(resolved.exercise_id)
            if entry is not None:
                return entry
    except Exception:  # noqa: BLE001
        return None
    return None


def _entry_equipment_ok(entry: cat.ExerciseEntry, available: Optional[set[str]]) -> bool:
    """True when the catalog entry's equipment is all available to the client.

    Guards the canonical relabel in ``_build_week`` so e.g. a bodyweight
    client's squat never gets rendered as "Barbell Back Squat".
    """
    if available is None:
        return True
    return all(tok in available for tok in entry.equipment)


_FAMILY_CATALOG_GROUPS: Dict[str, frozenset[str]] = {
    "CHEST_PRESS_INCLINE": frozenset({"chest"}),
    "CHEST_PRESS_FLAT": frozenset({"chest"}),
    "CHEST_PRESS_DECLINE_DIP": frozenset({"chest", "arms"}),
    "CHEST_FLY": frozenset({"chest"}),
    "SHOULDER_PRESS": frozenset({"shoulders"}),
    "LATERAL_RAISE": frozenset({"shoulders"}),
    "REAR_DELT_FACEPULL": frozenset({"shoulders", "back"}),
    "VERTICAL_PULL": frozenset({"back"}),
    "HORIZONTAL_ROW": frozenset({"back"}),
    "ROW_LAT_BIAS": frozenset({"back"}),
    "PULLOVER": frozenset({"back"}),
    "BICEP_CURL": frozenset({"arms"}),
    "PREACHER_CURL": frozenset({"arms"}),
    "HAMMER_REVERSE_CURL": frozenset({"arms"}),
    "TRICEP_PRESSDOWN": frozenset({"arms"}),
    "TRICEP_OVERHEAD": frozenset({"arms"}),
    "TRICEP_COMPOUND": frozenset({"arms", "chest"}),
    "SQUAT": frozenset({"legs"}),
    "LEG_PRESS_HACK": frozenset({"legs"}),
    "LUNGE_SPLIT": frozenset({"legs"}),
    "HINGE": frozenset({"legs", "back"}),
    "QUAD_ISO": frozenset({"legs"}),
    "HAM_CURL": frozenset({"legs"}),
    "HIP_THRUST_GLUTE": frozenset({"legs"}),
    "HIP_ABDUCTION_ADDUCTION": frozenset({"legs"}),
    "CALF": frozenset({"legs"}),
    "CORE": frozenset({"core"}),
    "TRAPS_FOREARMS": frozenset({"back", "arms"}),
}


def _catalog_entry_matches_exercise(entry: cat.ExerciseEntry, exercise: Mapping[str, Any]) -> bool:
    """Reject a fuzzy catalog match from the wrong muscle group.

    The legacy app catalog is intentionally broad.  A token-only fuzzy match
    can map e.g. "Smith Machine Leg Press" to a Smith bench press, which must
    never become a canonical progression identity.
    """
    allowed = _FAMILY_CATALOG_GROUPS.get(str(exercise.get("exercise_family") or ""))
    if allowed and str(entry.coarse_group) not in allowed:
        return False
    raw = _exercise_text(exercise)
    catalog_text = f"{entry.name} {' '.join(entry.aliases)}".lower()
    # These modifiers change the exercise identity/function and must survive
    # canonicalization.  In particular, a fuzzy "incline machine chest press"
    # must not become a flat machine chest press, and a leg press must not map
    # to a Smith bench press merely because both contain "Smith machine".
    for marker in (
        "incline", "decline", "leg press", "calf", "curl", "row",
        "pulldown", "shoulder", "tricep", "squat",
    ):
        if marker in raw and marker not in catalog_text:
            return False
    return True


def _canonical_exercise_id(
    exercise: Mapping[str, Any],
    *,
    entry: Optional[cat.ExerciseEntry] = None,
) -> str:
    """Resolve every display alias to one durable, deterministic identity.

    The shared app catalog is authoritative where possible (so "DB Incline
    Press" and "Incline Dumbbell Bench Press" become ``incline_db_press``).
    A spec-scoped fallback keeps unresolved exercises trackable without
    pretending that two unrelated free-text labels are identical.
    """
    resolved = entry
    if resolved is None:
        raw_id = str(exercise.get("canonical_exercise_id") or exercise.get("exercise_id") or "").strip()
        if raw_id:
            resolved = cat.get_by_id(raw_id)
    if resolved is None:
        resolved = _resolve_catalog_entry(str(exercise.get("exercise_name") or exercise.get("name") or ""))
    if resolved is not None and not _catalog_entry_matches_exercise(resolved, exercise):
        resolved = None
    if resolved is not None:
        return resolved.id
    raw_id = str(exercise.get("spec_exercise_id") or exercise.get("exercise_id") or "").strip()
    if raw_id:
        return f"spec_{raw_id}" if not raw_id.startswith("spec_") else raw_id
    normalized = re.sub(r"[^a-z0-9]+", "_", str(exercise.get("exercise_name") or exercise.get("name") or "").lower()).strip("_")
    return f"name_{normalized or 'unknown_exercise'}"


def _canonical_id_from_history_row(row: Mapping[str, Any]) -> str:
    """Canonicalize a stored lift row without depending on its source schema."""
    return _canonical_exercise_id({
        "canonical_exercise_id": row.get("canonical_exercise_id"),
        "exercise_id": row.get("exercise_id"),
        "exercise_name": row.get("exercise_name") or row.get("name"),
    })


def _performance_history(snapshot: Mapping[str, Any]) -> Dict[str, List[Dict[str, Any]]]:
    """Index the most recent lift log rows by canonical exercise identity.

    ``lifts`` comes from the app's lift-set snapshot and can contain one row per
    set.  Intake ``recent_working_sets`` is accepted as a useful fallback for
    newer clients.  This intentionally consumes observations only; no target is
    inferred from a differently named exercise unless name normalization maps it
    to the same canonical catalog ID.
    """
    raw_rows: List[Mapping[str, Any]] = []
    lifts = snapshot.get("lifts")
    if isinstance(lifts, list):
        raw_rows.extend(row for row in lifts if isinstance(row, Mapping))
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), Mapping) else {}
    extra = intake.get("extra") if isinstance(intake.get("extra"), Mapping) else {}
    recent = extra.get("recent_working_sets")
    if isinstance(recent, list):
        raw_rows.extend(row for row in recent if isinstance(row, Mapping))

    out: Dict[str, List[Dict[str, Any]]] = {}
    for index, row in enumerate(raw_rows):
        canonical_id = _canonical_id_from_history_row(row)
        try:
            reps = int(row.get("reps"))
        except (TypeError, ValueError):
            reps = None
        try:
            load = float(row.get("weight_lbs") if row.get("weight_lbs") is not None else row.get("weight"))
        except (TypeError, ValueError):
            load = None
        if reps is None and load is None:
            continue
        try:
            position = int(row.get("set_position") if row.get("set_position") is not None else row.get("set_number"))
        except (TypeError, ValueError):
            position = index + 1
        out.setdefault(canonical_id, []).append({
            "reps": reps,
            "load": load,
            "unit": str(row.get("unit") or row.get("load_unit") or "lb").lower(),
            "performed_at": row.get("performed_at") or row.get("created_at"),
            "set_position": position,
        })
    for rows in out.values():
        rows.sort(key=lambda item: (str(item.get("performed_at") or ""), int(item["set_position"])), reverse=True)
    return out


def _rep_bounds(reps: str) -> tuple[int, int]:
    values = [int(value) for value in re.findall(r"\d+", str(reps or ""))]
    if len(values) >= 2:
        return values[0], values[1]
    if len(values) == 1:
        return values[0], values[0]
    return 6, 10


def _previous_performance(history: Mapping[str, Sequence[Mapping[str, Any]]], canonical_id: str) -> Optional[Dict[str, Any]]:
    rows = list(history.get(canonical_id) or [])
    if not rows:
        return None
    latest_at = str(rows[0].get("performed_at") or "")
    exposure = [row for row in rows if str(row.get("performed_at") or "") == latest_at] if latest_at else rows
    exposure.sort(key=lambda row: int(row.get("set_position") or 0))
    # Only the most recent working exposure should drive this prescription.
    exposure = exposure[:4]
    set_reps = [int(row["reps"]) for row in exposure if row.get("reps") is not None]
    load_values = [float(row["load"]) for row in exposure if row.get("load") is not None]
    return {
        "set_reps": set_reps,
        "load": load_values[0] if load_values and len(set(load_values)) == 1 else None,
        "unit": str(exposure[0].get("unit") or "lb"),
        "performed_at": exposure[0].get("performed_at"),
    }


def _format_load(load: Optional[float], unit: str) -> str:
    if load is None:
        return "the same load"
    rendered = str(int(load)) if float(load).is_integer() else f"{load:g}"
    return f"{rendered} {unit}"


def _progression_target(previous: Optional[Mapping[str, Any]], reps: str) -> str:
    """Deterministic double-progression target for one exercise exposure."""
    lower, upper = _rep_bounds(reps)
    if not previous or not previous.get("set_reps"):
        return (
            f"Choose a load you can control for {lower}-{upper} reps; add reps before "
            "increasing the load."
        )
    set_reps = [int(rep) for rep in previous["set_reps"]]
    load = _format_load(previous.get("load"), str(previous.get("unit") or "lb"))
    if len(set_reps) >= 2 and all(rep >= upper for rep in set_reps[:2]):
        return (
            f"Increase from {load} by the smallest practical increment and aim for at least "
            f"{lower} reps per set with the same technique."
        )
    total = sum(set_reps)
    return f"Keep {load} and beat the previous {total} total reps while staying within {lower}-{upper}."


def _setup_fields(exercise: Mapping[str, Any]) -> Dict[str, Optional[str]]:
    text = _exercise_text(exercise)
    if "incline" in text:
        bench_angle: Optional[str] = "incline"
    elif "decline" in text:
        bench_angle = "decline"
    elif "flat bench" in text or "bench press" in text:
        bench_angle = "flat"
    else:
        bench_angle = None
    if "neutral" in text:
        grip: Optional[str] = "neutral"
    elif "underhand" in text or "supinated" in text:
        grip = "supinated"
    elif "wide" in text:
        grip = "wide"
    elif "close" in text:
        grip = "close"
    else:
        grip = None
    stance = "unilateral" if exercise.get("unilateral") else "bilateral"
    return {"bench_angle": bench_angle, "grip": grip, "stance": stance}


def _muscle_tokens(value: object) -> List[str]:
    return [
        token.strip().lower().replace(" ", "_")
        for token in re.split(r"[,/]", str(value or ""))
        if token.strip()
    ]


def _existing_program_rows(snapshot: Mapping[str, Any]) -> List[Mapping[str, Any]]:
    """Return prior programmed exercise rows when a rolling update supplies them."""
    current = snapshot.get("current_program") or snapshot.get("existing_program")
    if not isinstance(current, Mapping):
        return []
    rows: List[Mapping[str, Any]] = []
    for week in current.get("weeks") or []:
        if not isinstance(week, Mapping):
            continue
        for workout in week.get("workouts") or []:
            if not isinstance(workout, Mapping):
                continue
            rows.extend(row for row in workout.get("exercises") or [] if isinstance(row, Mapping))
    return rows


def _explicit_replacement_requests(snapshot: Mapping[str, Any]) -> Dict[str, str]:
    """Map canonical IDs to a user/coach-provided replacement reason.

    The public snapshot shape is deliberately small and transport-agnostic:
    ``exercise_replacements`` may contain ``exercise_id`` or ``exercise_name``
    plus a reason.  Unknown entries are ignored rather than triggering a broad
    exercise shuffle.
    """
    raw = snapshot.get("exercise_replacements")
    if not isinstance(raw, list):
        return {}
    out: Dict[str, str] = {}
    for item in raw:
        if not isinstance(item, Mapping):
            continue
        raw_id = item.get("exercise_id") or item.get("canonical_exercise_id") or item.get("exercise_name")
        if not raw_id:
            continue
        canonical_id = _canonical_exercise_id({
            "exercise_id": raw_id,
            "exercise_name": item.get("exercise_name") or raw_id,
        })
        reason = str(item.get("reason") or "coach_or_user_requested_replacement").strip()
        out[canonical_id] = reason or "coach_or_user_requested_replacement"
    return out


def _replacement_reason(
    previous: Mapping[str, Any],
    *,
    replacement_requests: Mapping[str, str],
    available: Optional[set[str]],
) -> str:
    canonical_id = _canonical_exercise_id(previous)
    if canonical_id in replacement_requests:
        return replacement_requests[canonical_id]
    entry = cat.get_by_id(canonical_id)
    if entry is not None and not _entry_equipment_ok(entry, available):
        return "required_equipment_unavailable"
    return "constraints_or_explicit_program_change"


def _title_keys(name: object) -> set[str]:
    """Week-dedupe keys for an exercise name.

    The rendered week uses the shared catalog's canonical label when one
    resolves (see ``_build_week``), so two spec names that canonicalize to the
    same catalog entry (e.g. "Wide-Grip Lat Pulldown" and "Lat Pulldown") would
    otherwise render as duplicates. Dedupe on both the stripped display title
    and the canonical catalog label the client will actually see.
    """
    raw = str(name or "")
    keys = {display_title(raw).lower()}
    entry = _resolve_catalog_entry(raw)
    if entry is not None:
        keys.add(str(entry.name or "").lower())
    keys.discard("")
    return keys


# ── Incline chest guarantee (FitFo rule 1) ───────────────────────────────────
#
# A chest-focused day must carry at least one incline press or incline chest
# movement — never only flat press, dips, or flys. We prefer swapping a non-main
# accessory chest slot to an incline variant so the heavy main press can keep
# rotating flat/incline across the block; only fall back to the main slot when no
# accessory can supply an incline option.

_CHEST_FAMILIES = frozenset({
    "CHEST_PRESS_INCLINE", "CHEST_PRESS_FLAT", "CHEST_PRESS_DECLINE_DIP", "CHEST_FLY",
})


def _is_incline_chest(exercise: Mapping[str, Any]) -> bool:
    """An incline press or an incline/low-to-high chest fly (rule 1)."""
    family = str(exercise.get("exercise_family") or "")
    if family == "CHEST_PRESS_INCLINE":
        return True
    name = str(exercise.get("exercise_name") or "").lower()
    return family == "CHEST_FLY" and ("incline" in name or "low-to-high" in name)


def _enforce_incline_chest(
    picks: List[tuple[Dict[str, Any], Dict[str, Any]]],
    profile: ctp.ClientTrainingProfile,
    available: Optional[set[str]],
    *,
    low_fatigue: bool,
    seed: str,
    week: int,
    used_names: set[str],
    week_exercises: Sequence[Mapping[str, Any]] = (),
) -> None:
    """Ensure the week has an incline chest movement when a chest day needs one.

    Mutates ``picks`` and ``used_names`` in place. No-op on days without chest
    work or days that already include an incline chest movement. Reusing the
    same incline press later in the week is intentional: it is the primary
    upper-chest progression anchor, not a duplicate to avoid.
    """
    chest_idx = [
        i for i, (_, ex) in enumerate(picks)
        if str(ex.get("exercise_family") or "") in _CHEST_FAMILIES
    ]
    if not chest_idx or any(_is_incline_chest(picks[i][1]) for i in chest_idx):
        return
    # Try accessory chest slots (slot_order != 1) before touching the main press.
    for i in sorted(chest_idx, key=lambda idx: (picks[idx][0]["slot_order"] == 1,
                                                picks[idx][0]["slot_order"])):
        slot, current = picks[i]
        incline_pool = [
            e for e in _slot_pool(slot, profile, available, low_fatigue=low_fatigue)
            if _is_incline_chest(e)
        ]
        if not incline_pool:
            continue
        old_keys = _title_keys(current["exercise_name"])
        # Let the replacement reuse the slot's own title but nothing else's.
        day_others = [ex for j, (_, ex) in enumerate(picks) if j != i]
        replacement = _pick_exercise(
            slot, incline_pool, seed=seed, week=week,
            used_names=used_names - old_keys,
            day_exercises=day_others,
            week_exercises=week_exercises,
        )
        if replacement is None:
            continue
        picks[i] = (slot, replacement)
        used_names -= old_keys
        used_names |= _title_keys(replacement["exercise_name"])
        return


# ── Abs frequency guarantee (FitFo rule 6) ───────────────────────────────────
#
# Abs are programmed ~2x/week, appended to the end of Lower, Legs, Full Body, or
# Pull days using common ab movements. The finisher is forced onto eligible days
# even when it pushes that day one exercise over the normal session budget, so
# the 2x/week rule holds literally every week (recovery weeks included).

_AB_STAPLES: tuple[str, ...] = (
    "Cable Crunch", "Hanging Knee Raise", "Hanging Leg Raise", "Machine Crunch",
    "Decline Sit-Up", "Plank", "Ab Wheel Rollout",
)
_AB_STAPLE_ORDER = {name.lower(): i for i, name in enumerate(_AB_STAPLES)}
_ABS_DAY_KEYWORDS = ("lower", "legs", "full body", "pull")
_ABS_TARGET_DAYS = 2


def _is_abs_day(day_type: str) -> bool:
    text = str(day_type or "").lower()
    return any(keyword in text for keyword in _ABS_DAY_KEYWORDS)


def _abs_slot(day_number: int) -> Dict[str, Any]:
    """Synthetic finisher slot for a forced ab movement (rule 6)."""
    return {
        "slot_id": f"ABS_FINISHER_D{day_number}",
        "slot_order": 99,
        "priority": "Recommended",
        "allowed_families": ["CORE"],
        "primary_target": "Abs/obliques",
        "day_type": "",
    }


def _core_pool(
    profile: ctp.ClientTrainingProfile, available: Optional[set[str]]
) -> List[Dict[str, Any]]:
    """Usable core exercises, common ab staples first (rule 6)."""
    pool = [
        ex for ex in _exercises_by_family().get("CORE", [])
        if _exercise_usable(ex, available)
        and not _is_avoided(ex, profile.exercises_to_avoid)
        and not _is_injury_blocked(ex, profile.pain_flags, profile.pain_severity)
    ]
    # Same contract as _prioritize_pool: rotate within the common ab staples;
    # the rehab-flavored tail (dead bugs, bird dogs, Pallof...) is only a
    # fallback when the client's filters leave fewer than two staples.
    staples = [e for e in pool if str(e.get("exercise_name") or "").lower()
               in _AB_STAPLE_ORDER]
    if len(staples) >= 2:
        pool = staples
    pool.sort(key=lambda e: _AB_STAPLE_ORDER.get(
        str(e.get("exercise_name") or "").lower(), len(_AB_STAPLE_ORDER)))
    return pool


def _assign_abs(
    records: List[Dict[str, Any]],
    profile: ctp.ClientTrainingProfile,
    available: Optional[set[str]],
    *,
    seed: str,
    week: int,
    used_names: set[str],
) -> None:
    """Force abs onto up to 2 eligible days/week (rule 6).

    Stores the chosen finisher on ``record["abs"]``; days that already train core
    count toward the 2x target and are left untouched. ``used_names`` is kept
    day-scoped here: a core movement may intentionally repeat on another day.
    """
    def _has_core(picks: List[tuple[Dict[str, Any], Dict[str, Any]]]) -> bool:
        return any(str(ex.get("exercise_family")) == "CORE" for _, ex in picks)

    needed = _ABS_TARGET_DAYS - sum(1 for r in records if _has_core(r["picks"]))
    if needed <= 0:
        return
    pool = _core_pool(profile, available)
    if not pool:
        return
    for record in records:
        if needed <= 0:
            break
        if not _is_abs_day(record["day_type"]) or _has_core(record["picks"]):
            continue
        slot = _abs_slot(record["day_number"])
        day_exercises = [ex for _, ex in record["picks"]]
        week_exercises = [
            ex
            for r in records
            for _, ex in r["picks"]
        ]
        pick = _pick_exercise(
            slot,
            pool,
            seed=seed,
            week=week,
            used_names=set(record.get("day_keys") or ()),
            day_exercises=day_exercises,
            week_exercises=week_exercises,
        )
        if pick is None:
            continue
        record.setdefault("day_keys", set()).update(_title_keys(pick["exercise_name"]))
        record["abs"] = (slot, pick)
        needed -= 1


# ── Week building ─────────────────────────────────────────────────────────────


@dataclass
class BuiltWeek:
    week_doc: Dict[str, Any]
    scheduled: List[Dict[str, Any]]
    slots_used: List[tuple[Dict[str, Any], Dict[str, Any]]] = field(default_factory=list)
    dropped_slots: List[Dict[str, Any]] = field(default_factory=list)


def _build_week(
    *,
    split_code: str,
    week: int,
    profile: ctp.ClientTrainingProfile,
    seed: str,
    simplify: bool = False,
    adjustment_notes: Optional[Sequence[str]] = None,
    snapshot: Optional[Mapping[str, Any]] = None,
) -> BuiltWeek:
    snapshot = snapshot or {}
    available = client_equipment_tokens(profile.equipment)
    recovery = profile.recovery or {}
    low_fatigue = (
        str(recovery.get("sleep") or "") in {"under_5", "five_to_6"}
        or str(recovery.get("stress") or "") == "high"
        or profile.recent_consistency in {"zero_per_week", "inconsistent_restart"}
    )
    minutes = _session_minutes(profile)
    slots = _slots_by_split()[split_code]

    days: Dict[int, List[Dict[str, Any]]] = {}
    for slot in slots:
        days.setdefault(slot["day_number"], []).append(slot)

    week_note = ""
    if simplify:
        week_note = "Recovery week — hold the loads, cut the extras, prioritize sleep and form."
    notes = list(adjustment_notes or [])

    workouts: List[Dict[str, Any]] = []
    scheduled: List[Dict[str, Any]] = []
    slots_used: List[tuple[Dict[str, Any], Dict[str, Any]]] = []
    dropped: List[Dict[str, Any]] = []

    day_numbers = sorted(days)
    training_days = list(profile.available_days or ())

    # Pass 1: pick each day. Dedupe is day-scoped; anchor reuse spans the week.
    records: List[Dict[str, Any]] = []
    week_exercises: List[Dict[str, Any]] = []
    existing_rows = _existing_program_rows(snapshot)
    retained_canonical_ids = frozenset(
        _canonical_exercise_id(row) for row in existing_rows
    )
    replacement_requests = _explicit_replacement_requests(snapshot)
    performance_history = _performance_history(snapshot)
    anchors: Dict[str, Dict[str, Any]] = {}
    for di, day_number in enumerate(day_numbers):
        day_type = days[day_number][0]["day_type"] if days[day_number] else f"Day {day_number}"
        cap = _max_exercises(profile, day_type)
        day_slots = _budget_day_slots(days[day_number], cap)
        dropped.extend(s for s in days[day_number] if s not in day_slots)
        if simplify:
            # Recovery week: drop trailing Optional work entirely.
            day_slots = [s for s in day_slots if s["priority"] != "Optional"]

        picks: List[tuple[Dict[str, Any], Dict[str, Any]]] = []
        # Exercise identity is deduped within a workout only.  The same canonical
        # movement on another day is a deliberate progression exposure.
        day_keys: set[str] = set()
        for slot in day_slots:
            pool = _slot_pool(slot, profile, available, low_fatigue=low_fatigue)
            pool = [
                ex for ex in pool
                if _canonical_exercise_id(ex) not in replacement_requests
            ]
            day_exercises = [ex for _, ex in picks]
            anchor_match = next(
                (
                    candidate
                    for candidate in pool
                    if (
                        (anchor_key := _anchor_key_for(slot, candidate)) is not None
                        and anchor_key in anchors
                        and _canonical_exercise_id(candidate)
                        == _canonical_exercise_id(anchors[anchor_key])
                        and not (_title_keys(candidate["exercise_name"]) | _movement_keys(candidate["exercise_name"])) & day_keys
                    )
                ),
                None,
            )
            if anchor_match is not None:
                picked = anchor_match
            else:
                # A normal rolling update retains an existing executable
                # movement before applying the first-program incline bias.
                # The bias establishes a new anchor; it must not overwrite a
                # comfortable movement that already has useful history.
                retained_pool = [
                    candidate for candidate in pool
                    if _canonical_exercise_id(candidate) in retained_canonical_ids
                ]
                picked = _pick_exercise(
                    slot,
                    retained_pool or _anchor_preferred_pool(slot, pool),
                    seed=seed,
                    week=week,
                    used_names=day_keys,
                    day_exercises=day_exercises,
                    week_exercises=week_exercises,
                    preferred_canonical_ids=retained_canonical_ids,
                )
            if picked is None:
                dropped.append(slot)
                continue
            anchor_key = _anchor_key_for(slot, picked)
            if anchor_key and anchor_key not in anchors:
                anchors[anchor_key] = picked
            day_keys |= _movement_keys(picked["exercise_name"])
            day_keys |= _title_keys(picked["exercise_name"])
            picks.append((slot, picked))
            week_exercises.append(picked)

        records.append({
            "day_number": day_number,
            "day_type": day_type,
            "weekday": training_days[di % len(training_days)] if training_days else di,
            "picks": picks,
            "day_keys": day_keys,
            "abs": None,
        })

    # Rule 6: guarantee abs land on ~2 eligible days across the week.
    _assign_abs(records, profile, available, seed=seed, week=week, used_names=set())

    # Pass 2: rule 1 (incline chest), rules 2-5 (ordering), abs finisher, format.
    confirmed_week: List[Dict[str, Any]] = []
    for record in records:
        picks = record["picks"]
        _enforce_incline_chest(
            picks, profile, available,
            low_fatigue=low_fatigue, seed=seed, week=week, used_names=record["day_keys"],
            week_exercises=confirmed_week,
        )
        ordered = _order_picks(picks, record["day_type"])
        if record["abs"]:
            ordered = list(ordered) + [record["abs"]]  # abs close the session
        confirmed_week.extend(ex for _, ex in ordered)

        ex_rows: List[Dict[str, Any]] = []
        day_muscles: set[str] = set()
        for j, (slot, picked) in enumerate(ordered):
            full_name = str(picked.get("exercise_name") or "")
            entry = _resolve_catalog_entry(full_name)
            if entry is not None and not _catalog_entry_matches_exercise(entry, picked):
                entry = None
            if entry is not None and not _entry_equipment_ok(entry, available):
                entry = None  # never relabel to gear the client doesn't have
            # Prefer the shared catalog label (media + client app) over the stripped
            # display title — e.g. "Low-Incline DB Press" → "Incline Dumbbell Press".
            title = entry.name if entry is not None else display_title(full_name)
            role = _role_for(slot, picked)
            canonical_id = _canonical_exercise_id(picked, entry=entry)
            anchor_key = _anchor_key_for(slot, picked)
            progression_anchor = bool(anchor_key or role == "main")
            previous = _previous_performance(performance_history, canonical_id)
            reps = _reps_for(slot, picked["exercise_family"])
            setup = _setup_fields(picked)
            note = _note_for(picked, title, week_note if j == 0 else "")
            if j == 0 and notes:
                note = f"{notes[0]} {note}".strip()
            ex_rows.append({
                "name": title,
                "exercise_name": title,
                "exercise_id": entry.id if entry is not None else None,
                "canonical_exercise_id": canonical_id,
                "progression_group_id": f"canonical:{canonical_id}",
                "sets": str(WORKING_SETS),
                "reps": reps,
                "rep_range_min": _rep_bounds(reps)[0],
                "rep_range_max": _rep_bounds(reps)[1],
                "rir_target": 0,
                "tempo": "controlled eccentric; full pain-free range",
                "rest_sec": _rest_for(role),
                "notes": note,
                "execution_cues": _form_cue(picked),
                "substitution_group": picked["exercise_family"].lower(),
                "movement_pattern": str(slot.get("movement_pattern") or ""),
                "primary_muscles": _muscle_tokens(picked.get("primary_muscle")),
                "secondary_muscles": _muscle_tokens(picked.get("secondary_muscles")),
                "equipment": str(picked.get("equipment") or ""),
                **setup,
                "role": role,
                "exercise_role": "progression_anchor" if progression_anchor else "supporting_accessory",
                "progression_anchor": progression_anchor,
                "previous_performance": previous,
                "progression_target": _progression_target(previous, reps),
                "replacement_reason": None,
                "source_workout_days": [],
                "slot_id": slot["slot_id"],
                "spec_exercise_id": picked["exercise_id"],
            })
            slots_used.append((slot, picked))
            for part in str(slot.get("primary_target") or "").split("/"):
                if part.strip():
                    day_muscles.add(part.strip())

        day_type = record["day_type"]
        weekday = record["weekday"]
        workouts.append({
            "day": record["day_number"],
            "name": day_type,
            "duration": minutes,
            "weekday": weekday,
            "exercises": ex_rows,
        })
        primary = ex_rows[0] if ex_rows else {"sets": "3", "reps": "8-12"}
        scheduled.append({
            "week": week,
            "day": record["day_number"],
            "weekday": weekday,
            "label": day_type,
            "muscles": sorted(day_muscles),
            "sets": int(str(primary["sets"]).split("-")[0] or "3"),
            "reps": primary["reps"],
            "duration": minutes,
            "exercises": ex_rows,
            "note": week_note or "Progress the top of every rep range before adding load.",
        })

    all_rows = [
        row
        for workout in workouts
        for row in workout.get("exercises") or []
    ]
    rows_by_canonical: Dict[str, List[Dict[str, Any]]] = {}
    for row in all_rows:
        rows_by_canonical.setdefault(str(row["canonical_exercise_id"]), []).append(row)
    for canonical_id, rows in rows_by_canonical.items():
        source_days = sorted({int(row_day["day"]) for row_day in workouts for row in row_day.get("exercises") or [] if row.get("canonical_exercise_id") == canonical_id})
        for row in rows:
            row["source_workout_days"] = source_days

    anchor_explanations: List[Dict[str, Any]] = []
    for canonical_id, rows in rows_by_canonical.items():
        anchor_rows = [row for row in rows if row.get("progression_anchor")]
        if not anchor_rows:
            continue
        exemplar = anchor_rows[0]
        days = exemplar["source_workout_days"]
        repeated = len(days) > 1
        anchor_explanations.append({
            "canonical_exercise_id": canonical_id,
            "exercise_name": exemplar["name"],
            "progression_group_id": exemplar["progression_group_id"],
            "source_workout_days": days,
            "repeats_across_week": repeated,
            "reason": (
                f"Appears on days {', '.join(str(day) for day in days)} so each exposure shares one progression history."
                if repeated
                else "Kept stable as a progression anchor across future program updates."
            ),
            "progression": exemplar["progression_target"],
            "replacement_conditions": (
                "Replace only for pain, unavailable equipment, limitations, persistent stalled progress, excessive fatigue, or an explicit coach/client change."
            ),
        })

    generated_ids = set(rows_by_canonical)
    replacement_audit: List[Dict[str, Any]] = []
    seen_replacements: set[str] = set()
    for previous in existing_rows:
        previous_id = _canonical_exercise_id(previous)
        if previous_id in generated_ids or previous_id in seen_replacements:
            continue
        if previous_id not in replacement_requests:
            entry = cat.get_by_id(previous_id)
            if entry is None or _entry_equipment_ok(entry, available):
                continue
        replacement = next(
            (row for row in all_rows if row.get("slot_id") == previous.get("slot_id")),
            None,
        )
        if replacement is None:
            continue
        reason = _replacement_reason(
            previous,
            replacement_requests=replacement_requests,
            available=available,
        )
        replacement["replacement_reason"] = reason
        replacement_audit.append({
            "previous_canonical_exercise_id": previous_id,
            "replacement_canonical_exercise_id": replacement["canonical_exercise_id"],
            "previous_exercise_name": previous.get("name") or previous.get("exercise_name"),
            "replacement_exercise_name": replacement["name"],
            "reason": reason,
            "preserves_movement_function": (
                str(previous.get("substitution_group") or "") == str(replacement.get("substitution_group") or "")
            ),
        })
        seen_replacements.add(previous_id)

    week_doc = {
        "week": week,
        "label": f"Week {week}" + (" · Recovery" if simplify else ""),
        "status": WEEK_STATUS_GENERATED,
        "workouts": workouts,
        "programming_explanation": {
            "progression_anchors": anchor_explanations,
            "intentionally_repeated_exercises": [
                item for item in anchor_explanations if item["repeats_across_week"]
            ],
            "replacement_audit": replacement_audit,
        },
    }
    return BuiltWeek(week_doc, scheduled, slots_used, dropped)


def _placeholder_week(week: int) -> Dict[str, Any]:
    return {
        "week": week,
        "label": f"Week {week} — unlocks after check-in",
        "status": WEEK_STATUS_LOCKED,
        "workouts": [],
    }


# ── Validation (Validation sheet) ─────────────────────────────────────────────

_MUSCLE_KEYWORDS: Dict[str, tuple[str, ...]] = {
    "chest": ("chest",),
    "back": ("lat", "back"),
    "quads": ("quad",),
    "hamstrings": ("hamstring",),
    "delts": ("delt",),
    "biceps": ("bicep", "brachialis"),
    "triceps": ("tricep",),
}

_PRESS_FAMILIES = frozenset({
    "CHEST_PRESS_INCLINE", "CHEST_PRESS_FLAT", "CHEST_PRESS_DECLINE_DIP",
    "SHOULDER_PRESS", "TRICEP_COMPOUND",
})
_PULL_FAMILIES = frozenset({
    "VERTICAL_PULL", "HORIZONTAL_ROW", "ROW_LAT_BIAS", "REAR_DELT_FACEPULL", "PULLOVER",
})
_QUAD_FAMILIES = frozenset({"SQUAT", "LEG_PRESS_HACK", "LUNGE_SPLIT", "QUAD_ISO"})
_HAM_FAMILIES = frozenset({"HINGE", "HAM_CURL"})
_LOWER_BACK_FAMILIES = frozenset({"SQUAT", "HINGE", "HORIZONTAL_ROW"})

_CBS_SPLITS = frozenset({"5_CBSLUL", "6_PPLCBSL", "6_CBSLCBSL"})


def _family_credits(family: str) -> str:
    fam = _families().get(family, {})
    return f"{fam.get('primary_credit', '')} {fam.get('secondary_credit', '')}".lower()


def _muscle_hit(family: str, muscle: str) -> bool:
    credits = _family_credits(family)
    return any(k in credits for k in _MUSCLE_KEYWORDS[muscle])


def validate_week(built: BuiltWeek, profile: ctp.ClientTrainingProfile, split_code: str) -> Dict[str, Any]:
    """Run the spec's Validation-sheet rules over one built week."""
    warnings: List[str] = []
    days = max(1, min(6, int(profile.days_per_week or 3)))
    families_by_day: List[List[tuple[str, int]]] = []
    for wo in built.week_doc["workouts"]:
        families_by_day.append([
            (str(row.get("substitution_group") or "").upper(), int(str(row.get("sets") or "3").split("-")[0]))
            for row in wo["exercises"]
        ])
    all_rows = [item for day in families_by_day for item in day]

    # 1. Major muscle 2x/week frequency (days >= 3).
    frequency: Dict[str, bool] = {}
    for muscle in _MUSCLE_KEYWORDS:
        count = sum(1 for fam, _ in all_rows if _muscle_hit(fam, muscle))
        ok = count >= 2 if days >= 3 else count >= 1
        frequency[f"{muscle}_2x"] = ok
        if not ok:
            warnings.append(f"{muscle} is trained {count}x this week — below the 2x/week target.")

    # 2. Push/pull balance: pulling sets >= pressing sets * 0.85.
    press_sets = sum(sets for fam, sets in all_rows if fam in _PRESS_FAMILIES)
    pull_sets = sum(sets for fam, sets in all_rows if fam in _PULL_FAMILIES)
    balance_ok = pull_sets >= press_sets * 0.85
    if not balance_ok:
        warnings.append(
            f"Pulling volume ({pull_sets} sets) trails pressing ({press_sets} sets) beyond the 0.85 balance rule."
        )

    # 3. Quad/ham balance.
    quad_slots = sum(1 for fam, _ in all_rows if fam in _QUAD_FAMILIES)
    ham_slots = sum(1 for fam, _ in all_rows if fam in _HAM_FAMILIES)
    if quad_slots < 2 or ham_slots < 2:
        warnings.append(
            f"Leg balance: {quad_slots} quad slots / {ham_slots} hamstring-hinge slots (need 2 of each)."
        )

    # 4. Lower-back fatigue stacking: <= 2 high-fatigue lower-back lifts in 72h.
    fatigue_flags: List[str] = []
    high_by_day: List[int] = []
    by_id = {e["exercise_id"]: e for fam in _exercises_by_family().values() for e in fam}
    for wo in built.week_doc["workouts"]:
        count = 0
        for row in wo["exercises"]:
            fam = str(row.get("substitution_group") or "").upper()
            if fam not in _LOWER_BACK_FAMILIES:
                continue
            spec_ex = by_id.get(str(row.get("spec_exercise_id") or ""))
            if spec_ex and int(spec_ex.get("fatigue") or 3) >= 4:
                count += 1
        high_by_day.append(count)
    for i in range(len(high_by_day) - 1):
        if high_by_day[i] + high_by_day[i + 1] > 2:
            fatigue_flags.append(
                f"Days {i + 1}-{i + 2} stack {high_by_day[i] + high_by_day[i + 1]} high-fatigue lower-back lifts."
            )
    warnings.extend(fatigue_flags)

    # 5. Repeated canonical exercises are intentional across workout days.
    # Only a duplicated movement inside one workout is a programming error.
    seen_by_day: Dict[tuple[int, str], int] = {}
    repeated_across_days: Dict[str, set[int]] = {}
    for wo in built.week_doc["workouts"]:
        for row in wo["exercises"]:
            canonical_id = str(row.get("canonical_exercise_id") or row.get("exercise_id") or row["name"])
            day = int(wo.get("day") or 0)
            key = (day, canonical_id)
            seen_by_day[key] = seen_by_day.get(key, 0) + 1
            repeated_across_days.setdefault(canonical_id, set()).add(day)
    duplicates = sorted(
        canonical_id
        for (day, canonical_id), count in seen_by_day.items()
        if count > 1
    )
    if duplicates:
        warnings.append(f"Duplicate exercises inside one workout: {', '.join(duplicates)}.")

    # 6. Session length: exercise count within day-type budget. A forced ab
    # finisher (rule 6) is allowed to push its day one exercise over the budget.
    for wo in built.week_doc["workouts"]:
        day_cap = _max_exercises(profile, wo.get("name"))
        has_abs_finisher = any(
            str(ex.get("slot_id") or "").startswith("ABS_FINISHER")
            for ex in wo["exercises"]
        )
        allowed = day_cap + 1 if has_abs_finisher else day_cap
        if len(wo["exercises"]) > allowed:
            warnings.append(
                f"'{wo['name']}' has {len(wo['exercises'])} exercises (budget {day_cap})."
            )

    # 7. Bodybuilding bias for CB/SHARMS splits.
    if split_code in _CBS_SPLITS:
        direct = {
            "side delt": sum(1 for fam, _ in all_rows if fam == "LATERAL_RAISE"),
            "rear delt": sum(1 for fam, _ in all_rows if fam == "REAR_DELT_FACEPULL"),
            "biceps": sum(1 for fam, _ in all_rows if fam in {"BICEP_CURL", "PREACHER_CURL", "HAMMER_REVERSE_CURL"}),
            "triceps": sum(1 for fam, _ in all_rows if fam in {"TRICEP_PRESSDOWN", "TRICEP_OVERHEAD", "TRICEP_COMPOUND"}),
        }
        for label, count in direct.items():
            if count < 2:
                warnings.append(f"Aesthetic split needs 2+ direct {label} slots; week has {count}.")

    return {
        **frequency,
        "push_pull_balance": balance_ok,
        "quad_ham_balance": quad_slots >= 2 and ham_slots >= 2,
        "duplicates": duplicates,
        "intentional_repeats": sorted(
            canonical_id for canonical_id, days_seen in repeated_across_days.items()
            if len(days_seen) > 1
        ),
        "fatigue_flags": fatigue_flags,
        "warnings": warnings,
    }


def validate_weeks_lite(weeks: Sequence[Mapping[str, Any]]) -> List[str]:
    """Spec-level warnings for externally edited weeks (AI-edit preview).

    Maps exercise names back to spec families by name; unknown exercises are
    skipped so hand-written rows never produce false alarms.
    """
    by_name: Dict[str, str] = {}
    for fam_list in _exercises_by_family().values():
        for e in fam_list:
            by_name[e["exercise_name"].lower()] = e["exercise_family"]
            # Rows produced by the engine carry clean display titles; map those
            # too (title collisions stay within the same balance bucket).
            by_name.setdefault(display_title(e["exercise_name"]).lower(), e["exercise_family"])
    warnings: List[str] = []
    for week in weeks or []:
        workouts = week.get("workouts") or []
        if not workouts:
            continue
        rows: List[tuple[str, int]] = []
        for wo in workouts:
            for row in wo.get("exercises") or []:
                fam = by_name.get(str(row.get("name") or "").lower())
                if fam:
                    rows.append((fam, int(str(row.get("sets") or "3").split("-")[0] or 3)))
        if not rows:
            continue
        press = sum(s for f, s in rows if f in _PRESS_FAMILIES)
        pull = sum(s for f, s in rows if f in _PULL_FAMILIES)
        if press and pull < press * 0.85:
            warnings.append(
                f"Week {week.get('week')}: pulling volume ({pull} sets) trails pressing ({press} sets) — spec wants ≥85% balance."
            )
        quad = sum(1 for f, _ in rows if f in _QUAD_FAMILIES)
        ham = sum(1 for f, _ in rows if f in _HAM_FAMILIES)
        if (quad or ham) and (quad < 2 or ham < 2):
            warnings.append(
                f"Week {week.get('week')}: leg balance is {quad} quad / {ham} hamstring-hinge slots — spec wants 2 of each."
            )
    return warnings


# ── Public API ────────────────────────────────────────────────────────────────


def _seed_for(snapshot: Mapping[str, Any], split_code: str) -> str:
    prof = snapshot.get("profile") if isinstance(snapshot.get("profile"), dict) else {}
    key = str(prof.get("username") or prof.get("name") or "client")
    seed = f"{key}:{split_code}"
    # A regenerate bumps generation_variant in the job snapshot: same client,
    # different (still deterministic) exercise rotation. The variant persists on
    # the job so later rolling weeks stay consistent with the approved draft.
    try:
        variant = int(snapshot.get("generation_variant") or 0)
    except (TypeError, ValueError):
        variant = 0
    return f"{seed}:v{variant}" if variant else seed


_GOAL_LABELS = {
    "build_muscle": "Muscle Building",
    "lose_fat_keep_muscle": "Fat Loss",
    "recomp": "Recomposition",
    "get_stronger": "Strength",
    "strength_and_size": "Strength & Size",
    "athletic_performance": "Athletic Performance",
    "weak_point": "Weak-Point Focus",
}

# Human labels for UI (spec ``split_name`` stays shorthand for engine logs).
_SPLIT_DISPLAY_LABELS = {
    "2_FBFB": "Full Body × 2",
    "3_ULFB": "Upper / Lower / Full Body",
    "4_ULUL": "Upper / Lower",
    "5_PPLUL": "Push / Pull / Legs / Upper / Lower",
    "5_CBSLUL": "Chest-Back / Shoulders-Arms / Legs",
    "6_PPLPPL": "Push / Pull / Legs × 2",
    "6_PPLCBSL": "Push / Pull / Legs / Chest-Back / Shoulders-Arms",
    "6_CBSLCBSL": "Chest-Back / Shoulders-Arms / Legs × 2",
}


def _split_display_label(split_code: str, fallback: str = "") -> str:
    return _SPLIT_DISPLAY_LABELS.get(split_code) or fallback or split_code


def _program_headline(goal_label: str) -> str:
    """Client-facing program title — goal only, no duplicated split shorthand."""
    return (goal_label or "Training").strip() or "Training"


def _program_description_parts(
    *,
    days: int,
    split_label: str,
    minutes: Optional[int] = None,
    total_weeks: Optional[int] = None,
) -> List[str]:
    """Ordered meta chips for description — each fact once, no marketing fluff."""
    parts: List[str] = []
    if total_weeks and total_weeks > 0:
        parts.append(f"{int(total_weeks)}-week program")
    if days > 0:
        parts.append(f"{days} days/week")
    split = (split_label or "").strip()
    if split:
        parts.append(split)
    if minutes and minutes > 0:
        parts.append(f"{int(minutes)} min sessions")
    return parts


def _join_program_description(parts: Sequence[str]) -> str:
    return " · ".join(p for p in parts if p)


def build_spec_program(
    snapshot: Mapping[str, Any],
    *,
    rolling: bool = True,
    through_week: Optional[int] = None,
    simplify_next: bool = False,
    adjustment_notes: Optional[Sequence[str]] = None,
) -> tuple[Dict[str, Any], Dict[str, Any]]:
    """Build a program payload from a client snapshot using the spec engine.

    Mirrors ``coaching_dynamic_program.build_dynamic_program`` exactly in
    signature and output shape so plan delivery / review / rolling weeks work
    unchanged. Fully deterministic for a given snapshot.
    """
    profile = ctp.build_client_training_profile(snapshot)
    split_rotation = select_split_rotation(profile)
    primary_split_code, split_reason = split_rotation[0]
    split = _splits_by_code()[primary_split_code]
    seed = _seed_for(snapshot, primary_split_code)

    generate_through = through_week if through_week is not None else (1 if rolling else PLANNED_WEEKS)
    generate_through = max(1, min(PLANNED_WEEKS, generate_through))

    weeks: List[Dict[str, Any]] = []
    scheduled: List[Dict[str, Any]] = []
    validation: Dict[str, Any] = {}
    warnings: List[str] = []
    for week in range(1, PLANNED_WEEKS + 1):
        if week > generate_through:
            weeks.append(_placeholder_week(week))
            continue
        split_code, _ = split_rotation[(week - 1) % len(split_rotation)]
        built = _build_week(
            split_code=split_code,
            week=week,
            profile=profile,
            seed=seed,
            simplify=simplify_next and week == generate_through,
            adjustment_notes=adjustment_notes,
            snapshot=snapshot,
        )
        weeks.append(built.week_doc)
        scheduled.extend(built.scheduled)
        if week == 1:
            validation = validate_week(built, profile, split_code)
            warnings.extend(validation.get("warnings", []))

    goal_label = _GOAL_LABELS.get(profile.goal, "Training")
    split_label = _split_display_label(
        primary_split_code, fallback=str(split.get("split_name") or "")
    )
    if len(split_rotation) > 1:
        rotation_labels = [
            _split_display_label(code, fallback=_splits_by_code()[code]["split_name"])
            for code, _ in split_rotation
        ]
        split_reason = (
            f"Alternating {' ↔ '.join(rotation_labels)} week by week from your split rotation."
        )
        split_label = " ↔ ".join(rotation_labels)
    days = len({s["day_number"] for s in _slots_by_split()[primary_split_code]})
    minutes = _session_minutes(profile)
    description_parts = _program_description_parts(
        days=days, split_label=split_label, minutes=minutes
    )
    first_explanation = (
        weeks[0].get("programming_explanation", {})
        if weeks and isinstance(weeks[0], Mapping)
        else {}
    )

    program_metadata = {
        "generation_mode": GENERATION_MODE,
        "selected_split": primary_split_code,
        "selected_split_label": split_label,
        "selected_splits": [code for code, _ in split_rotation],
        "why_this_split": split_reason,
        "match_reason": split_reason,
        "goal_overlay": profile.goal,
        "goal_overlay_label": goal_label,
        "personalization_summary": [
            f"{days}-day {split_label} split chosen for your schedule.",
            f"Sessions budgeted at {minutes} minutes.",
        ],
        "validation": {k: v for k, v in validation.items() if k != "warnings"},
        "validation_warnings": list(dict.fromkeys(warnings)),
        "warnings": list(dict.fromkeys(warnings)),
        "adaptation_summary": [],
        "programming_philosophy": "consistency_first_progressive_overload",
        "progression_anchors": list(first_explanation.get("progression_anchors") or []),
        "intentionally_repeated_exercises": list(
            first_explanation.get("intentionally_repeated_exercises") or []
        ),
        "replacement_audit": list(first_explanation.get("replacement_audit") or []),
        "adapted_days": days,
        "reference_library": "fitfo_workout_programming_spec",
    }

    payload = {
        "name": _program_headline(goal_label),
        "description": _join_program_description(description_parts),
        "weeks": weeks,
        "scheduled_workouts": scheduled,
        "sessions_per_week": days,
        "time_per_session": minutes,
        "equipment": ", ".join(profile.equipment) if profile.equipment else None,
        "metadata": {
            "source": GENERATION_MODE,
            "split_type": primary_split_code,
            "training_days": list(profile.available_days or ()),
            "program_metadata": program_metadata,
            "generation": {
                "mode": "rolling" if rolling else "full",
                "planned_weeks": PLANNED_WEEKS,
                "generated_through": generate_through,
                "engine": GENERATION_MODE,
                "seed": seed,
            },
            "progression_rules": {
                "method": "double_progression",
                "rule": "Keep the load until the top of the assigned rep range is reached with appropriate technique, then use the smallest practical load increase.",
                "shared_history": "All occurrences with the same canonical_exercise_id use one progression_group_id.",
            },
        },
    }
    info = {
        "generation_mode": GENERATION_MODE,
        "selected_split": primary_split_code,
        "selected_split_label": split_label,
        "split_reason": split_reason,
        "validation": {k: v for k, v in validation.items() if k != "warnings"},
        "warnings": list(dict.fromkeys(warnings)),
    }
    return payload, info


# ── Coach wizard entry point ──────────────────────────────────────────────────

_SESSION_TEXT_TO_TOKEN = {
    "under_45": "under_45", "45": "fortyfive_to_60", "45-60": "fortyfive_to_60",
    "60": "fortyfive_to_60", "60-75": "sixty_to_75", "75": "sixty_to_75",
    "75-90": "seventyfive_to_90", "90": "seventyfive_to_90",
}


def _session_token_from_text(text: Optional[str]) -> str:
    t = str(text or "").strip().lower()
    if t in _SESSION_MINUTES:
        return t
    for key, token in _SESSION_TEXT_TO_TOKEN.items():
        if key in t:
            return token
    m = re.search(r"(\d+)", t)
    if m:
        minutes = int(m.group(1))
        if minutes < 45:
            return "under_45"
        if minutes <= 60:
            return "fortyfive_to_60"
        if minutes <= 75:
            return "sixty_to_75"
        return "seventyfive_to_90"
    return "sixty_to_75"


_EQUIPMENT_TEXT_TOKENS = (
    ("full", "full_commercial_gym"), ("gym", "full_commercial_gym"),
    ("barbell", "barbell"), ("dumbbell", "dumbbells"), ("machine", "machines"),
    ("cable", "cables"), ("bench", "bench"), ("pull", "pullup_bar"),
    ("band", "bands"), ("bodyweight", "bodyweight_only"),
)


def _equipment_tokens_from_text(text: Optional[str]) -> tuple[str, ...]:
    t = str(text or "").strip().lower()
    if not t:
        return ()
    found = [token for key, token in _EQUIPMENT_TEXT_TOKENS if key in t]
    return tuple(dict.fromkeys(found))


def _split_hint(text: Optional[str]) -> Optional[str]:
    """Normalize a coach's free-text split preference to an intake split token."""
    t = str(text or "").strip().lower()
    if not t:
        return None
    if "arnold" in t:
        return "arnold_split"
    if "bro" in t or ("chest" in t and "back" in t):
        return "bro_split"
    if "push" in t or "ppl" in t:
        return "ppl"
    if "upper" in t or "u/l" in t or "ul" == t.replace(" ", ""):
        return "upper_lower"
    if "full" in t:
        return "full_body"
    return None


_EXPERIENCE_TEXT = (
    ("new", "zero_to_three_months"), ("novice", "zero_to_three_months"),
    ("returning", "returning_after_layoff"), ("beginner", "three_to_twelve_months"),
    ("intermediate", "one_to_three_years"), ("advanced", "three_plus_years"),
)


def _experience_from_text(text: Optional[str]) -> Optional[str]:
    t = str(text or "").strip().lower()
    if not t:
        return None
    normalized = t.replace(" ", "_")
    if normalized in {"zero_to_three_months", "three_to_twelve_months",
                      "one_to_three_years", "three_plus_years", "returning_after_layoff"}:
        return normalized
    for key, token in _EXPERIENCE_TEXT:
        if key in t:
            return token
    return None


def generate_program_from_brief(
    *,
    goal: str,
    days_per_week: int = 3,
    weeks: int = 4,
    split: Optional[str] = None,
    equipment: Optional[str] = None,
    session_length: Optional[str] = None,
    experience_level: Optional[str] = None,
    program_name: Optional[str] = None,
    client_snapshot: Optional[Mapping[str, Any]] = None,
    variant: Optional[int] = None,
) -> Dict[str, Any]:
    """Coach-wizard generation: a launch brief in, a full validated draft out.

    When ``client_snapshot`` is provided the client's intake constraints
    (equipment, avoid list, pain flags…) apply on top of the brief. ``variant``
    shifts the exercise rotation so clicking Generate again yields a fresh
    (still spec-valid) draft instead of the identical program.
    """
    if client_snapshot:
        profile = ctp.build_client_training_profile(client_snapshot)
    else:
        profile = ctp.ClientTrainingProfile()
    # The brief overrides whatever the profile defaulted to.
    overrides: Dict[str, Any] = {
        "goal": ctp.build_client_training_profile(
            {"intake": {"primary_goal": goal, "extra": {}}, "profile": {}}
        ).goal,
        "days_per_week": max(1, min(6, int(days_per_week or 3))),
        "session_length": _session_token_from_text(session_length),
    }
    experience_token = _experience_from_text(experience_level)
    if experience_token:
        overrides["experience_level"] = experience_token
    brief_equipment = _equipment_tokens_from_text(equipment)
    if brief_equipment:
        overrides["equipment"] = brief_equipment
    split_token = _split_hint(split)
    if split_token:
        overrides["current_split"] = split_token
        overrides["keep_current_split"] = True
    from dataclasses import replace

    profile = replace(profile, **overrides)

    split_rotation = select_split_rotation(profile)
    primary_split_code, split_reason = split_rotation[0]
    split_row = _splits_by_code()[primary_split_code]
    seed = f"{program_name or goal}:{primary_split_code}"
    if variant:
        seed = f"{seed}:v{int(variant)}"

    total_weeks = max(1, min(16, int(weeks or 4)))
    out_weeks: List[Dict[str, Any]] = []
    warnings: List[str] = []
    validation: Dict[str, Any] = {}
    for week in range(1, total_weeks + 1):
        split_code, _ = split_rotation[(week - 1) % len(split_rotation)]
        built = _build_week(
            split_code=split_code,
            week=week,
            profile=profile,
            seed=seed,
            snapshot=client_snapshot,
        )
        out_weeks.append(built.week_doc)
        if week == 1:
            validation = validate_week(built, profile, split_code)
            warnings.extend(validation.get("warnings", []))

    goal_label = _GOAL_LABELS.get(profile.goal, "Training")
    days = len({s["day_number"] for s in _slots_by_split()[primary_split_code]})
    split_label = _split_display_label(
        primary_split_code, fallback=str(split_row.get("split_name") or "")
    )
    if len(split_rotation) > 1:
        rotation_labels = [
            _split_display_label(code, fallback=_splits_by_code()[code]["split_name"])
            for code, _ in split_rotation
        ]
        split_label = " ↔ ".join(rotation_labels)
        split_reason = (
            f"Alternating {' ↔ '.join(rotation_labels)} "
            "week by week from your split rotation."
        )
    description_parts = _program_description_parts(
        days=days,
        split_label=split_label,
        total_weeks=total_weeks,
    )
    return {
        "name": (program_name or "").strip() or _program_headline(goal_label),
        "description": _join_program_description(description_parts),
        "coach_notes": split_row.get("notes") or split_row.get("best_use_case") or "",
        "weeks": out_weeks,
        "warnings": list(dict.fromkeys(warnings)),
        "model": GENERATION_MODE,
        "recommended_split": primary_split_code,
        "split_reason": split_reason,
        "validation": {k: v for k, v in validation.items() if k != "warnings"},
    }
