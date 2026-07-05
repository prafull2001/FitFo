"""Apply client cardio preference to program cardio guidance."""
from __future__ import annotations

from typing import Any, Mapping

from app.services.client_training_profile import ClientTrainingProfile

_STRUCTURED_CARDIO_KEYS = (
    "sessions",
    "conditioning",
    "incline_walk",
    "intervals",
)


def apply_cardio_preference(
    cardio: Mapping[str, Any],
    profile: ClientTrainingProfile,
) -> dict[str, Any]:
    """Tune cardio rules from intake `cardio_preference` without changing the split."""
    rules = dict(cardio)
    pref = (profile.cardio_preference or "ten_k_steps_only").strip()

    if profile.current_steps == "under_3k" and pref != "no_cardio":
        rules["steps_per_day"] = "start 6000-8000 and build up"

    if pref == "no_cardio":
        for key in _STRUCTURED_CARDIO_KEYS:
            rules.pop(key, None)
        rules["note"] = "Client declined structured cardio; daily steps still recommended."
        return rules

    if pref == "ten_k_steps_only":
        for key in _STRUCTURED_CARDIO_KEYS:
            rules.pop(key, None)
        rules["steps_per_day"] = "10000"
        rules["note"] = "Daily 10k steps as cardio — no structured cardio sessions."
        return rules

    if pref == "incline_treadmill_after_lifting":
        rules["steps_per_day"] = rules.get("steps_per_day") or "8000-10000"
        rules["incline_walk"] = "20-30 min incline walk after lifting only — not before."
        rules.pop("conditioning", None)
        rules.pop("intervals", None)
        rules.pop("sessions", None)
        return rules

    if pref == "zone_2_cardio":
        rules["steps_per_day"] = rules.get("steps_per_day") or "8000-10000"
        rules["sessions"] = "2-4 zone-2 sessions/week after lifting"
        rules.pop("conditioning", None)
        rules.pop("intervals", None)
        return rules

    if pref == "short_conditioning_finishers":
        rules["steps_per_day"] = rules.get("steps_per_day") or "7000-9000"
        rules["conditioning"] = "5-12 min conditioning finisher after lifting, 2-3x/week"
        rules.pop("intervals", None)
        return rules

    if pref == "running":
        rules["steps_per_day"] = rules.get("steps_per_day") or "8000+"
        rules["sessions"] = "2-4 runs/week — easy runs on rest days or after upper-body lifting"
        rules.pop("conditioning", None)
        return rules

    if pref == "cycling":
        rules["steps_per_day"] = rules.get("steps_per_day") or "7000-9000"
        rules["sessions"] = "2-4 bike sessions/week — mostly zone 2, after lifting when paired"
        rules.pop("conditioning", None)
        return rules

    return rules
