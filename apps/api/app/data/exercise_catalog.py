"""Curated exercise catalog + matcher used by the voice-workout pipeline.

This is the **server-side source of truth** for which exercises the app
recognises. The LLM that converts a spoken request into a workout draft may
only use exercises from this catalog: it is given a filtered candidate list and
returns a ``matchedExerciseId``; the backend then re-resolves that id (or the
free-text ``requestedName``) against this catalog before anything is written
into a native ``WorkoutPlan``.

We deliberately store only the catalog's canonical *name* into the workout plan
(the rest of the app is name-based — see ``WorkoutPlan`` in the mobile types and
``recovery_map``/``workout_parser`` muscle inference), while the id/metadata here
power validation, normalization, equipment/muscle tagging, and default rest.
"""

from __future__ import annotations

import logging
import os
import re
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from typing import Iterable, Optional, Sequence

# Coarse muscle groups mirror the app's `MuscleGroup` union
# (chest | back | shoulders | arms | legs). "core" is tracked here for filtering
# and warnings but is intentionally NOT a plan muscle group — core-only work maps
# to an empty muscle_groups list, exactly like the existing workout parser.
CoarseGroup = str
PLAN_MUSCLE_GROUPS: tuple[str, ...] = ("chest", "back", "shoulders", "arms", "legs")

# Canonical equipment tokens. Inputs (from the user transcript / profile) are
# normalized into this vocabulary so availability checks are apples-to-apples.
KNOWN_EQUIPMENT: tuple[str, ...] = (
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

_EQUIPMENT_ALIASES: dict[str, str] = {
    "db": "dumbbell",
    "dumbbells": "dumbbell",
    "dbs": "dumbbell",
    "barbells": "barbell",
    "bb": "barbell",
    "kettlebells": "kettlebell",
    "kb": "kettlebell",
    "cables": "cable",
    "cable machine": "cable",
    "machines": "machine",
    "smith": "smith machine",
    "ez-bar": "ez bar",
    "ezbar": "ez bar",
    "ez curl bar": "ez bar",
    "flat bench": "bench",
    "incline bench": "bench",
    "benches": "bench",
    "pullup bar": "pull-up bar",
    "pull up bar": "pull-up bar",
    "chin-up bar": "pull-up bar",
    "dip bars": "dip station",
    "dips station": "dip station",
    "bands": "resistance band",
    "band": "resistance band",
    "resistance bands": "resistance band",
    "body weight": "bodyweight",
    "no equipment": "bodyweight",
    "none": "bodyweight",
    "calisthenics": "bodyweight",
}


@dataclass(frozen=True)
class ExerciseEntry:
    id: str
    name: str
    coarse_group: CoarseGroup
    equipment: tuple[str, ...]
    aliases: tuple[str, ...] = field(default_factory=tuple)
    movement: str = "isolation"  # "compound" | "isolation"
    default_sets: int = 3
    default_reps: int = 10
    default_rest_sec: int = 90
    unilateral: bool = False
    primary_muscles: tuple[str, ...] = field(default_factory=tuple)
    secondary_muscles: tuple[str, ...] = field(default_factory=tuple)


@dataclass(frozen=True)
class ExerciseMatch:
    entry: ExerciseEntry
    score: float
    method: str  # "id" | "exact" | "fuzzy"


# ── Catalog data ──────────────────────────────────────────────────────────────
# Kept intentionally focused on common, well-known movements. Default rest follows
# the existing app convention (compound ~120s, isolation ~75-90s).

_CATALOG: tuple[ExerciseEntry, ...] = (
    # ── Chest ──
    ExerciseEntry("bb_bench_press", "Barbell Bench Press", "chest", ("barbell", "bench"),
                  ("bench press", "flat bench press", "barbell bench", "flat barbell press"),
                  "compound", 4, 8, 120),
    ExerciseEntry("db_bench_press", "Dumbbell Bench Press", "chest", ("dumbbell", "bench"),
                  ("db bench press", "dumbbell press", "flat dumbbell press", "db chest press",
                   "flat db press", "flat dumbbell bench"),
                  "compound", 3, 10, 90),
    ExerciseEntry("incline_bb_press", "Incline Barbell Press", "chest", ("barbell", "bench"),
                  ("incline bench press", "incline barbell bench"), "compound", 4, 8, 120),
    ExerciseEntry("incline_db_press", "Incline Dumbbell Press", "chest", ("dumbbell", "bench"),
                  ("incline dumbbell press", "incline db press", "incline dumbbell bench",
                   "low incline db press", "low-incline db press", "low incline dumbbell press",
                   "high incline db press", "high-incline db press"),
                  "compound", 3, 10, 90),
    ExerciseEntry("decline_db_press", "Decline Dumbbell Press", "chest", ("dumbbell", "bench"),
                  ("decline dumbbell press", "decline db press", "decline dumbbell bench",
                   "decline db bench press"),
                  "compound", 3, 10, 90),
    ExerciseEntry("smith_bench_press", "Smith Machine Bench Press", "chest", ("smith machine", "bench"),
                  ("smith machine press", "smith press", "smith flat press", "smith bench"),
                  "compound", 3, 10, 90),
    ExerciseEntry("smith_incline_bench_press", "Smith Machine Incline Bench Press", "chest",
                  ("smith machine", "bench"),
                  ("smith incline press", "incline smith bench", "smith machine incline press"),
                  "compound", 3, 10, 90),
    ExerciseEntry("smith_squat", "Smith Machine Squat", "legs", ("smith machine",),
                  ("smith squats", "smith machine back squat", "smith bar squat"),
                  "compound", 3, 10, 120),
    ExerciseEntry("smith_shoulder_press", "Smith Machine Shoulder Press", "shoulders", ("smith machine",),
                  ("smith overhead press", "smith machine ohp", "smith military press"),
                  "compound", 3, 10, 90),
    ExerciseEntry("smith_bent_over_row", "Smith Machine Bent-Over Row", "back", ("smith machine",),
                  ("smith row", "smith machine row", "bent over smith row"),
                  "compound", 3, 10, 90),
    ExerciseEntry("single_arm_db_row", "Single-Arm Dumbbell Row", "back", ("dumbbell", "bench"),
                  ("one arm dumbbell row", "single arm row", "one arm db row", "unilateral dumbbell row"),
                  "compound", 3, 10, 90, unilateral=True),
    ExerciseEntry("single_arm_lateral_raise", "Single-Arm Lateral Raise", "shoulders", ("dumbbell",),
                  ("one arm lateral raise", "unilateral lateral raise", "single arm side raise"),
                  "isolation", 3, 12, 60, unilateral=True),
    ExerciseEntry("db_fly", "Dumbbell Fly", "chest", ("dumbbell", "bench"),
                  ("dumbbell flye", "db fly", "chest fly", "flat fly", "dumbbell flies"),
                  "isolation", 3, 12, 75),
    ExerciseEntry("cable_fly", "Cable Fly", "chest", ("cable",),
                  ("cable flye", "cable crossover", "cable chest fly"), "isolation", 3, 12, 75),
    ExerciseEntry("pec_deck", "Pec Deck", "chest", ("machine",),
                  ("pec deck fly", "machine fly", "chest fly machine", "butterfly"),
                  "isolation", 3, 12, 75),
    ExerciseEntry("machine_chest_press", "Machine Chest Press", "chest", ("machine",),
                  ("chest press machine", "seated chest press"), "compound", 3, 10, 90),
    ExerciseEntry("push_up", "Push-Up", "chest", ("bodyweight",),
                  ("push up", "pushup", "push-ups", "pressup"), "compound", 3, 15, 60),
    ExerciseEntry("chest_dip", "Chest Dip", "chest", ("dip station", "bodyweight"),
                  ("chest dips", "dips", "weighted dip"), "compound", 3, 10, 90),

    # ── Back ──
    ExerciseEntry("deadlift", "Barbell Deadlift", "back", ("barbell",),
                  ("deadlift", "conventional deadlift", "barbell deadlifts"),
                  "compound", 4, 5, 180),
    ExerciseEntry("romanian_deadlift", "Romanian Deadlift", "back", ("barbell",),
                  ("rdl", "romanian deadlifts", "stiff leg deadlift"), "compound", 3, 8, 120),
    ExerciseEntry("bent_over_row", "Bent-Over Barbell Row", "back", ("barbell",),
                  ("barbell row", "bent over row", "bent-over row", "pendlay row"),
                  "compound", 4, 8, 120),
    ExerciseEntry("db_row", "Dumbbell Row", "back", ("dumbbell", "bench"),
                  ("single arm row", "one arm dumbbell row", "db row", "single-arm row"),
                  "compound", 3, 10, 90, unilateral=True),
    ExerciseEntry("seated_cable_row", "Seated Cable Row", "back", ("cable", "machine"),
                  ("cable row", "seated row", "low row"), "compound", 3, 10, 90),
    ExerciseEntry("lat_pulldown", "Lat Pulldown", "back", ("cable", "machine"),
                  ("pulldown", "lat pull down", "lat pulldowns", "wide grip pulldown"),
                  "compound", 3, 10, 90),
    ExerciseEntry("pull_up", "Pull-Up", "back", ("pull-up bar", "bodyweight"),
                  ("pull up", "pullup", "pull-ups", "wide grip pull up"), "compound", 3, 8, 120),
    ExerciseEntry("chin_up", "Chin-Up", "back", ("pull-up bar", "bodyweight"),
                  ("chin up", "chinup", "chin-ups"), "compound", 3, 8, 120),
    ExerciseEntry("t_bar_row", "T-Bar Row", "back", ("barbell", "machine"),
                  ("t bar row", "tbar row", "landmine row"), "compound", 3, 10, 90),
    ExerciseEntry("face_pull", "Face Pull", "back", ("cable",),
                  ("face pulls", "cable face pull", "rope face pull"), "isolation", 3, 15, 60),
    ExerciseEntry("back_extension", "Back Extension", "back", ("bodyweight", "machine"),
                  ("hyperextension", "back extensions", "hyper extension"), "isolation", 3, 12, 60),
    ExerciseEntry("barbell_shrug", "Barbell Shrug", "back", ("barbell",),
                  ("shrug", "shrugs", "dumbbell shrug", "trap shrug"), "isolation", 3, 12, 60),

    # ── Shoulders ──
    ExerciseEntry("overhead_press", "Overhead Press", "shoulders", ("barbell",),
                  ("ohp", "military press", "barbell shoulder press", "strict press",
                   "standing press"), "compound", 4, 8, 120),
    ExerciseEntry("db_shoulder_press", "Dumbbell Shoulder Press", "shoulders", ("dumbbell",),
                  ("dumbbell press", "seated dumbbell press", "db shoulder press",
                   "dumbbell overhead press"), "compound", 3, 10, 90),
    ExerciseEntry("arnold_press", "Arnold Press", "shoulders", ("dumbbell",),
                  ("arnold presses",), "compound", 3, 10, 90),
    ExerciseEntry("lateral_raise", "Lateral Raise", "shoulders", ("dumbbell",),
                  ("lateral raises", "side raise", "side lateral raise", "db lateral raise",
                   "lat raise"), "isolation", 3, 15, 60),
    ExerciseEntry("front_raise", "Front Raise", "shoulders", ("dumbbell",),
                  ("front raises", "dumbbell front raise"), "isolation", 3, 12, 60),
    ExerciseEntry("rear_delt_fly", "Rear Delt Fly", "shoulders", ("dumbbell",),
                  ("reverse fly", "rear delt raise", "bent over lateral raise",
                   "reverse pec deck"), "isolation", 3, 15, 60),
    ExerciseEntry("cable_lateral_raise", "Cable Lateral Raise", "shoulders", ("cable",),
                  ("cable side raise", "cable lat raise"), "isolation", 3, 15, 60),
    ExerciseEntry("upright_row", "Upright Row", "shoulders", ("barbell", "dumbbell"),
                  ("upright rows", "barbell upright row"), "compound", 3, 12, 75),
    ExerciseEntry("machine_shoulder_press", "Machine Shoulder Press", "shoulders", ("machine",),
                  ("shoulder press machine", "seated machine press"), "compound", 3, 10, 90),

    # ── Arms (biceps + triceps) ──
    ExerciseEntry("barbell_curl", "Barbell Curl", "arms", ("barbell",),
                  ("bicep curl", "biceps curl", "barbell bicep curl", "ez bar curl"),
                  "isolation", 3, 10, 75),
    ExerciseEntry("db_curl", "Dumbbell Curl", "arms", ("dumbbell",),
                  ("dumbbell bicep curl", "db curl", "alternating curl", "standing curl"),
                  "isolation", 3, 12, 60),
    ExerciseEntry("hammer_curl", "Hammer Curl", "arms", ("dumbbell",),
                  ("hammer curls", "neutral grip curl"), "isolation", 3, 12, 60),
    ExerciseEntry("preacher_curl", "Preacher Curl", "arms", ("barbell", "ez bar", "machine"),
                  ("preacher curls", "machine preacher curl"), "isolation", 3, 10, 60),
    ExerciseEntry("concentration_curl", "Concentration Curl", "arms", ("dumbbell",),
                  ("concentration curls",), "isolation", 3, 12, 60, unilateral=True),
    ExerciseEntry("cable_curl", "Cable Curl", "arms", ("cable",),
                  ("cable bicep curl", "rope curl"), "isolation", 3, 12, 60),
    ExerciseEntry("tricep_pushdown", "Tricep Pushdown", "arms", ("cable",),
                  ("triceps pushdown", "tricep pushdowns", "cable pushdown",
                   "rope pushdown", "pushdown"), "isolation", 3, 12, 60),
    ExerciseEntry("overhead_tricep_extension", "Overhead Tricep Extension", "arms",
                  ("dumbbell", "cable"),
                  ("overhead triceps extension", "tricep extension", "french press",
                   "overhead extension"), "isolation", 3, 12, 60),
    ExerciseEntry("skull_crusher", "Skull Crusher", "arms", ("ez bar", "barbell"),
                  ("skull crushers", "lying tricep extension", "lying triceps extension"),
                  "isolation", 3, 10, 75),
    ExerciseEntry("tricep_dip", "Tricep Dip", "arms", ("dip station", "bodyweight"),
                  ("tricep dips", "bench dip", "triceps dip"), "compound", 3, 12, 75),
    ExerciseEntry("tricep_kickback", "Tricep Kickback", "arms", ("dumbbell",),
                  ("kickback", "kickbacks", "dumbbell kickback"), "isolation", 3, 15, 45),
    ExerciseEntry("close_grip_bench", "Close-Grip Bench Press", "arms", ("barbell", "bench"),
                  ("close grip bench", "close grip bench press", "cgbp"), "compound", 3, 8, 120),

    # ── Legs ──
    ExerciseEntry("back_squat", "Barbell Back Squat", "legs", ("barbell",),
                  ("squat", "barbell squat", "back squat", "squats"), "compound", 4, 8, 150),
    ExerciseEntry("front_squat", "Front Squat", "legs", ("barbell",),
                  ("front squats",), "compound", 3, 8, 150),
    ExerciseEntry("leg_press", "Leg Press", "legs", ("machine",),
                  ("leg press machine", "45 degree leg press"), "compound", 3, 12, 120),
    ExerciseEntry("hack_squat", "Hack Squat", "legs", ("machine",),
                  ("hack squats", "machine hack squat"), "compound", 3, 10, 120),
    ExerciseEntry("goblet_squat", "Goblet Squat", "legs", ("dumbbell", "kettlebell"),
                  ("goblet squats",), "compound", 3, 12, 90),
    ExerciseEntry("bulgarian_split_squat", "Bulgarian Split Squat", "legs",
                  ("dumbbell", "bodyweight"),
                  ("split squat", "bulgarian split squats", "rear foot elevated split squat"),
                  "compound", 3, 10, 90, unilateral=True),
    ExerciseEntry("walking_lunge", "Walking Lunge", "legs", ("dumbbell", "bodyweight"),
                  ("lunge", "lunges", "walking lunges", "dumbbell lunge"),
                  "compound", 3, 12, 90, unilateral=True),
    ExerciseEntry("leg_extension", "Leg Extension", "legs", ("machine",),
                  ("leg extensions", "quad extension"), "isolation", 3, 15, 60),
    ExerciseEntry("leg_curl", "Leg Curl", "legs", ("machine",),
                  ("hamstring curl", "lying leg curl", "seated leg curl", "leg curls"),
                  "isolation", 3, 12, 60),
    ExerciseEntry("nordic_curl", "Nordic Curl", "legs", ("bodyweight", "bench"),
                  ("nordic curls", "nordic hamstring curl", "nordic ham curl",
                   "nordic hamstring curls", "natural leg curl"),
                  "isolation", 3, 8, 90),
    ExerciseEntry("hip_thrust", "Hip Thrust", "legs", ("barbell", "bench"),
                  ("hip thrusts", "barbell hip thrust", "glute bridge"), "compound", 3, 10, 90),
    ExerciseEntry("calf_raise", "Calf Raise", "legs", ("machine", "bodyweight"),
                  ("calf raises", "standing calf raise", "seated calf raise"),
                  "isolation", 4, 15, 45),
    ExerciseEntry("hip_adduction", "Hip Adduction", "legs", ("machine",),
                  ("adductor machine", "inner thigh machine", "hip adductor"),
                  "isolation", 3, 15, 45),
    ExerciseEntry("hip_abduction", "Hip Abduction", "legs", ("machine",),
                  ("abductor machine", "outer thigh machine", "hip abductor"),
                  "isolation", 3, 15, 45),
    ExerciseEntry("step_up", "Step-Up", "legs", ("dumbbell", "bodyweight"),
                  ("step ups", "step up", "box step up"), "compound", 3, 12, 75, unilateral=True),

    # ── Core ── (coarse_group "core" → maps to empty plan muscle group, like the parser)
    ExerciseEntry("plank", "Plank", "core", ("bodyweight",),
                  ("planks", "front plank"), "isolation", 3, 1, 45),
    ExerciseEntry("hanging_leg_raise", "Hanging Leg Raise", "core", ("pull-up bar", "bodyweight"),
                  ("hanging leg raises", "leg raise", "knee raise"), "isolation", 3, 12, 45),
    ExerciseEntry("cable_crunch", "Cable Crunch", "core", ("cable",),
                  ("kneeling cable crunch", "rope crunch"), "isolation", 3, 15, 45),
    ExerciseEntry("crunch", "Crunch", "core", ("bodyweight",),
                  ("crunches", "sit up", "sit-ups", "situp"), "isolation", 3, 20, 30),
    ExerciseEntry("russian_twist", "Russian Twist", "core", ("bodyweight", "dumbbell"),
                  ("russian twists", "twist"), "isolation", 3, 20, 30),
    ExerciseEntry("ab_wheel", "Ab Wheel Rollout", "core", ("bodyweight",),
                  ("ab rollout", "ab wheel rollout", "rollout"), "isolation", 3, 10, 45),
)


# ── Normalization helpers ─────────────────────────────────────────────────────

_WORD_RE = re.compile(r"[a-z0-9]+")


def normalize_name(value: object) -> str:
    """Lowercase, strip punctuation, collapse whitespace. Used for matching."""
    if not isinstance(value, str):
        return ""
    return " ".join(_WORD_RE.findall(value.lower()))


def _tokens(value: str) -> set[str]:
    return set(normalize_name(value).split())


def normalize_equipment(value: object) -> Optional[str]:
    """Map a free-text equipment string to a canonical token, or None."""
    norm = normalize_name(value)
    if not norm:
        return None
    if norm in _EQUIPMENT_ALIASES:
        return _EQUIPMENT_ALIASES[norm]
    if norm in KNOWN_EQUIPMENT:
        return norm
    # Singularize a trailing plural ("dumbbells" handled above, but be lenient).
    if norm.endswith("s") and norm[:-1] in KNOWN_EQUIPMENT:
        return norm[:-1]
    return None


def normalize_equipment_list(values: Iterable[object]) -> list[str]:
    out: list[str] = []
    for value in values or []:
        token = normalize_equipment(value)
        if token and token not in out:
            out.append(token)
    return out


_log = logging.getLogger(__name__)

# ── Mutable catalog state (supports DB-backed loading) ────────────────────────

_active_catalog: tuple[ExerciseEntry, ...] | None = None
_index_by_id: dict[str, ExerciseEntry] | None = None
_index_by_norm: dict[str, ExerciseEntry] | None = None


def _build_indexes(catalog: tuple[ExerciseEntry, ...]) -> tuple[
    dict[str, ExerciseEntry], dict[str, ExerciseEntry]
]:
    by_id: dict[str, ExerciseEntry] = {e.id: e for e in catalog}
    by_norm: dict[str, ExerciseEntry] = {}
    for entry in catalog:
        by_norm.setdefault(normalize_name(entry.name), entry)
        for alias in entry.aliases:
            by_norm.setdefault(normalize_name(alias), entry)
    return by_id, by_norm


def _load_db_catalog() -> tuple[ExerciseEntry, ...]:
    """Lazy import to avoid circular imports; fallback path stays pure."""
    from app.services.exercise_catalog_db import load_approved_catalog
    return load_approved_catalog()


def _ensure_catalog() -> tuple[ExerciseEntry, ...]:
    global _active_catalog, _index_by_id, _index_by_norm

    if _active_catalog is not None:
        return _active_catalog

    use_db = os.environ.get("EXERCISE_CATALOG_FROM_DB", "").strip() == "1"
    if use_db:
        try:
            catalog = _load_db_catalog()
            if catalog:
                _active_catalog = catalog
                _index_by_id, _index_by_norm = _build_indexes(catalog)
                return _active_catalog
            _log.warning("exercise_catalog: DB returned empty catalog; using hardcoded fallback")
        except Exception as exc:
            _log.warning("exercise_catalog: DB load failed (%s); using hardcoded fallback", exc)

    _active_catalog = _CATALOG
    _index_by_id, _index_by_norm = _build_indexes(_CATALOG)
    return _active_catalog


def _reset_catalog_state() -> None:
    """Reset loaded state. For testing and explicit cache invalidation."""
    global _active_catalog, _index_by_id, _index_by_norm
    _active_catalog = None
    _index_by_id = None
    _index_by_norm = None


def get_catalog() -> tuple[ExerciseEntry, ...]:
    return _ensure_catalog()


def get_by_id(exercise_id: object) -> Optional[ExerciseEntry]:
    _ensure_catalog()
    if not isinstance(exercise_id, str) or _index_by_id is None:
        return None
    return _index_by_id.get(exercise_id.strip())


def _by_id() -> dict[str, ExerciseEntry]:
    _ensure_catalog()
    return _index_by_id or {}


def _by_norm() -> dict[str, ExerciseEntry]:
    _ensure_catalog()
    return _index_by_norm or {}


# ── Matching ──────────────────────────────────────────────────────────────────

def _fuzzy_score(query_norm: str, entry: ExerciseEntry) -> float:
    """Best similarity of the query against the entry's name + aliases.

    Combines token-set overlap (robust to word order / extra words) with a
    character-level ratio (robust to small typos), taking the max across the
    canonical name and every alias.
    """
    q_tokens = set(query_norm.split())
    if not q_tokens:
        return 0.0
    best = 0.0
    candidates = [normalize_name(entry.name)] + [normalize_name(a) for a in entry.aliases]
    for cand in candidates:
        if not cand:
            continue
        c_tokens = set(cand.split())
        overlap = len(q_tokens & c_tokens) / len(q_tokens | c_tokens)
        ratio = SequenceMatcher(None, query_norm, cand).ratio()
        best = max(best, 0.6 * overlap + 0.4 * ratio)
    return best


def match_exercise(query: object, *, threshold: float = 0.5) -> Optional[ExerciseMatch]:
    # DEPRECATED: use ExerciseResolver.resolve_exercise() from app.services.exercise_resolver.
    # This function uses the static hardcoded catalog, not the DB-backed 200-exercise catalog.
    # Kept for backwards compatibility with voice_workout and ingest pipelines.
    """Resolve a free-text exercise name to a catalog entry.

    Resolution order: exact id → exact normalized name/alias → fuzzy best match
    above ``threshold``. Returns ``None`` when nothing is confident enough.
    """
    if isinstance(query, str):
        direct = get_by_id(query.strip())
        if direct is not None:
            return ExerciseMatch(direct, 1.0, "id")

    norm = normalize_name(query)
    if not norm:
        return None

    exact = _by_norm().get(norm)
    if exact is not None:
        return ExerciseMatch(exact, 1.0, "exact")

    best_entry: Optional[ExerciseEntry] = None
    best_score = 0.0
    for entry in get_catalog():
        score = _fuzzy_score(norm, entry)
        if score > best_score:
            best_entry, best_score = entry, score

    if best_entry is not None and best_score >= threshold:
        return ExerciseMatch(best_entry, round(best_score, 4), "fuzzy")
    return None


# ── Candidate filtering (for the LLM prompt) ──────────────────────────────────

def filter_candidates(
    *,
    muscle_groups: Sequence[str] | None = None,
    equipment: Sequence[str] | None = None,
    limit: int = 60,
) -> list[ExerciseEntry]:
    """Pick a focused candidate list to hand the LLM.

    Filtering keeps the prompt small and steers the model toward relevant
    movements. We never *hard*-filter to empty: if the requested muscles/equipment
    don't match anything we fall back to the full catalog so the model still has
    options. Equipment availability is treated as a soft preference here — strict
    enforcement happens later in validation.
    """
    groups = {normalize_name(g) for g in (muscle_groups or []) if normalize_name(g)}
    allowed_equipment = set(normalize_equipment_list(equipment or []))

    selected: list[ExerciseEntry]
    if groups:
        # "arms" in the app == biceps+triceps; "core"/"abs" map to our core group.
        wanted = set(groups)
        if "abs" in wanted or "core" in wanted:
            wanted.update({"core"})
        catalog = get_catalog()
        selected = [e for e in catalog if e.coarse_group in wanted]
        if not selected:
            selected = list(catalog)
    else:
        selected = list(get_catalog())

    if allowed_equipment:
        usable = [
            e for e in selected
            if not e.equipment or any(eq in allowed_equipment for eq in e.equipment)
        ]
        if usable:
            selected = usable

    return selected[:limit]


def candidate_prompt_lines(entries: Sequence[ExerciseEntry]) -> str:
    """Render candidates as compact lines for the LLM user prompt."""
    lines = []
    for e in entries:
        equip = ", ".join(e.equipment) if e.equipment else "none"
        lines.append(f"- {e.id} | {e.name} | group:{e.coarse_group} | equipment:{equip}")
    return "\n".join(lines)


def plan_muscle_groups_for(entries: Iterable[ExerciseEntry]) -> list[str]:
    """Map resolved entries to the app's 5-group muscle list (drops 'core')."""
    seen: list[str] = []
    for e in entries:
        if e.coarse_group in PLAN_MUSCLE_GROUPS and e.coarse_group not in seen:
            seen.append(e.coarse_group)
    return seen
