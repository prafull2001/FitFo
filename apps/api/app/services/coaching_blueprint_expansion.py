"""Expand the 9 core Jacob blueprints into the 29-program library.

Each entry is a flexible blueprint (metadata + native day structure). Programs
derived from the same movement pool share exercise slots; day-count variants are
materialized at import time via :mod:`coaching_split_adapter`.
"""
from __future__ import annotations

from dataclasses import fields, replace
from typing import Any

from app.services import coaching_split_adapter as split
from app.services import coaching_template_library as lib
from app.services.client_training_profile import ClientTrainingProfile

_CORE = (
    "foundation_hypertrophy",
    "upper_lower_hypertrophy",
    "push_pull_legs_hypertrophy",
    "advanced_hypertrophy_specialization",
    "home_dumbbell_hypertrophy",
    "minimalist_hypertrophy",
    "body_recomposition",
    "powerbuilding",
    "bodyweight_anywhere",
)


def clone_template(base: lib.Template, **overrides: Any) -> lib.Template:
    data = {f.name: getattr(base, f.name) for f in fields(base)}
    data.update(overrides)
    days = data["days"]
    dpw = int(data["days_per_week"])
    if len(days) != dpw:
        raise ValueError(f"{data.get('template_id')}: {len(days)} days != days_per_week {dpw}")
    return lib.Template(**data)


def _with_meta(base: lib.Template, **meta) -> lib.Template:
    """Apply adaptable range + descriptive metadata to a core blueprint."""
    dpw = base.days_per_week
    defaults = {
        "adaptable_days_min": max(3, dpw - 1) if dpw > 3 else dpw,
        "adaptable_days_max": min(6, dpw + 1),
        "experience_min": base.experience_levels[0] if base.experience_levels else "",
        "experience_max": base.experience_levels[-1] if base.experience_levels else "",
        "equipment_flexible": base.equipment_fallbacks,
        "best_for": base.goal_tags[:2],
        "source": "all_workout_programs_29_library",
    }
    defaults.update(meta)
    return clone_template(base, **defaults)


def _days_for(base: lib.Template, target_days: int) -> tuple[lib.TemplateDay, ...]:
    profile = ClientTrainingProfile(
        days_per_week=target_days,
        goal=base.goal_tags[0] if base.goal_tags else "build_muscle",
        equipment=base.equipment_required,
    )
    days, _, _ = split.adapt_days_to_client(base, profile)
    return days


def _variant(
    by_id: dict[str, lib.Template],
    base_id: str,
    *,
    template_id: str,
    name: str,
    days_per_week: int | None = None,
    **kwargs: Any,
) -> lib.Template:
    base = by_id[base_id]
    dpw = days_per_week if days_per_week is not None else base.days_per_week
    days = kwargs.pop("days", None)
    if days is None and dpw != base.days_per_week:
        days = _days_for(base, dpw)
    elif days is None:
        days = base.days
    return _with_meta(
        base,
        template_id=template_id,
        name=name,
        days_per_week=dpw,
        days=days,
        **kwargs,
    )


def build_expanded_library(core: tuple[lib.Template, ...]) -> tuple[lib.Template, ...]:
    """Return 29 blueprints: 9 enriched core + 20 structural/goal variants."""
    by_id = {t.template_id: t for t in core}
    # Re-register core with metadata during expansion pass
    enriched: list[lib.Template] = []
    meta_map = {
        "foundation_hypertrophy": {"adaptable_days_min": 3, "adaptable_days_max": 4,
                                   "best_for": ("build_muscle", "restart", "recomp")},
        "upper_lower_hypertrophy": {"adaptable_days_min": 3, "adaptable_days_max": 5,
                                    "best_for": ("build_muscle", "recomp", "get_stronger")},
        "push_pull_legs_hypertrophy": {"adaptable_days_min": 5, "adaptable_days_max": 6,
                                       "best_for": ("build_muscle",), "avoid_if": ("inconsistent_restart",)},
        "advanced_hypertrophy_specialization": {"adaptable_days_min": 4, "adaptable_days_max": 5,
                                              "best_for": ("weak_point", "build_muscle")},
        "home_dumbbell_hypertrophy": {"adaptable_days_min": 3, "adaptable_days_max": 4,
                                    "best_for": ("home_training", "build_muscle")},
        "minimalist_hypertrophy": {"adaptable_days_min": 3, "adaptable_days_max": 4,
                                   "best_for": ("limited_time", "lose_fat_keep_muscle")},
        "body_recomposition": {"adaptable_days_min": 3, "adaptable_days_max": 5,
                               "best_for": ("recomp", "lose_fat_keep_muscle")},
        "powerbuilding": {"adaptable_days_min": 4, "adaptable_days_max": 5,
                          "best_for": ("strength_and_size", "get_stronger")},
        "bodyweight_anywhere": {"adaptable_days_min": 3, "adaptable_days_max": 4,
                                "best_for": ("home_training", "athletic_performance")},
    }
    for t in core:
        enriched.append(_with_meta(t, **meta_map.get(t.template_id, {})))

    variants = [
        _variant(by_id, "foundation_hypertrophy", template_id="full_body_hypertrophy_4",
                 name="Full Body Hypertrophy (4-Day)", days_per_week=4,
                 goal_tags=("build_muscle", "recomp"), split_type="full_body"),
        _variant(by_id, "foundation_hypertrophy", template_id="full_body_hypertrophy_5",
                 name="Full Body Hypertrophy (5-Day)", days_per_week=5,
                 goal_tags=("build_muscle",), split_type="full_body"),
        _variant(by_id, "foundation_hypertrophy", template_id="full_body_recomp_3",
                 name="Full Body Recomposition (3-Day)", days_per_week=3,
                 goal_tags=("recomp", "lose_fat_keep_muscle"), split_type="full_body",
                 cardio_rules=lib._CARDIO_FAT_LOSS, nutrition_pairing=lib._NUTRITION_RECOMP),  # noqa: SLF001
        _variant(by_id, "upper_lower_hypertrophy", template_id="upper_lower_3_day",
                 name="Upper / Lower (3-Day)", days_per_week=3,
                 goal_tags=("build_muscle", "recomp", "limited_time")),
        _variant(by_id, "upper_lower_hypertrophy", template_id="upper_lower_5_day",
                 name="Upper / Lower (5-Day)", days_per_week=5,
                 goal_tags=("build_muscle", "weak_point")),
        _variant(by_id, "upper_lower_hypertrophy", template_id="upper_lower_strength_4",
                 name="Upper / Lower Strength (4-Day)", days_per_week=4,
                 goal_tags=("get_stronger", "strength_and_size"), split_type="upper_lower"),
        _variant(by_id, "body_recomposition", template_id="recomp_5_day",
                 name="Body Recomposition (5-Day)", days_per_week=5,
                 goal_tags=("recomp", "lose_fat_keep_muscle")),
        _variant(by_id, "body_recomposition", template_id="fat_loss_4_day",
                 name="Fat Loss Upper / Lower (4-Day)", days_per_week=4,
                 goal_tags=("lose_fat_keep_muscle",), split_type="upper_lower"),
        _variant(by_id, "body_recomposition", template_id="fat_loss_3_day",
                 name="Fat Loss Full Body (3-Day)", days_per_week=3,
                 goal_tags=("lose_fat_keep_muscle", "limited_time"), split_type="full_body"),
        _variant(by_id, "body_recomposition", template_id="fat_loss_5_day",
                 name="Fat Loss (5-Day)", days_per_week=5,
                 goal_tags=("lose_fat_keep_muscle",)),
        _variant(by_id, "minimalist_hypertrophy", template_id="recomp_4_day",
                 name="Recomposition (4-Day)", days_per_week=4,
                 goal_tags=("recomp", "lose_fat_keep_muscle")),
        _variant(by_id, "minimalist_hypertrophy", template_id="recomp_5_day",
                 name="Recomposition (5-Day)", days_per_week=5,
                 goal_tags=("recomp",)),
        _variant(by_id, "push_pull_legs_hypertrophy", template_id="ppl_5_day",
                 name="Push Pull Legs (5-Day)", days_per_week=5,
                 goal_tags=("build_muscle", "recomp"), split_type="push_pull_legs"),
        _variant(by_id, "push_pull_legs_hypertrophy", template_id="ppl_3_day",
                 name="Push Pull Legs (3-Day)", days_per_week=3,
                 goal_tags=("build_muscle", "limited_time"), split_type="push_pull_legs"),
        _variant(by_id, "powerbuilding", template_id="strength_4_day",
                 name="Strength Focus (4-Day)", days_per_week=4,
                 goal_tags=("get_stronger", "strength_and_size")),
        _variant(by_id, "body_recomposition", template_id="glute_lower_4_day",
                 name="Glute & Lower Focus (4-Day)", days_per_week=4,
                 goal_tags=("build_muscle", "weak_point"), split_type="upper_lower",
                 best_for=("glutes", "lower_body")),
        _variant(by_id, "body_recomposition", template_id="glute_lower_5_day",
                 name="Glute & Lower Focus (5-Day)", days_per_week=5,
                 goal_tags=("build_muscle", "weak_point"), best_for=("glutes",)),
        _variant(by_id, "minimalist_hypertrophy", template_id="athletic_3_day",
                 name="Athletic Performance (3-Day)", days_per_week=3,
                 goal_tags=("athletic_performance",), split_type="full_body"),
        _variant(by_id, "home_dumbbell_hypertrophy", template_id="home_dumbbell_3_day",
                 name="Home Dumbbell (3-Day)", days_per_week=3,
                 goal_tags=("home_training", "build_muscle", "recomp")),
        _variant(by_id, "upper_lower_hypertrophy", template_id="muscle_gain_5_day",
                 name="Muscle Gain (5-Day)", days_per_week=5,
                 goal_tags=("build_muscle",), nutrition_pairing=lib._NUTRITION_BUILD),
    ]

    all_templates = enriched + variants
    assert len(all_templates) == 29, f"expected 29 blueprints, got {len(all_templates)}"
    return tuple(all_templates)
