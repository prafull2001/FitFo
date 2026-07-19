"""Daily rotating coach tips for the workout rest overlay (internal ads).

Tips are drawn from Creator Brain section points/evidence for discover-listed
coaches, with static fallbacks when brain is empty. Selection is deterministic
per user + US Eastern calendar day (+ optional rest seed for variety between
sets).
"""

from __future__ import annotations

import hashlib
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from zoneinfo import ZoneInfo

from app.services import coaching_creator_brain, coaching_public, stripe_billing

_ET = ZoneInfo("America/New_York")

_TIP_SECTION_KEYS = (
    "progression_rules",
    "programming_philosophy",
    "nutrition_philosophy",
    "exercise_preferences",
    "beginner_vs_advanced",
    "communication_tone",
)

_JACOB_NUNO_SLUG = "jacob-and-nuno"

# Short coaching tips when Creator Brain has not been built yet.
_FALLBACK_BY_HANDLE: Dict[str, List[str]] = {
    "jesse": [
        "Progressive overload beats perfect programming — add weight or reps when you can.",
        "Track your lifts. What gets measured gets improved.",
        "Consistency for 12 weeks beats a perfect 4-week blast every time.",
    ],
    "jacob": [
        "Train hard, recover harder — sleep is part of the program.",
        "Hit your protein target before you worry about the perfect split.",
        "Leave 1–2 reps in the tank on most sets so you can show up tomorrow.",
    ],
    "nuno": [
        "Form first, then load. Ego lifting is the fastest way to stall progress.",
        "Full range of motion builds muscle you can actually use.",
        "If a joint hurts every session, swap the exercise — don't push through.",
    ],
    "jacob-and-nuno": [
        "Two coaches, one community — programming and accountability in one place.",
        "Log every set. Your future self will know exactly what to beat.",
    ],
}

_GENERIC_FALLBACKS = [
    "Rest is part of the workout — use it to breathe and set up the next set.",
    "Progressive overload: add a rep or a little weight when you earn it.",
    "Train with intent. Every set should have a reason.",
]


def _today_et() -> str:
    return datetime.now(timezone.utc).astimezone(_ET).date().isoformat()


def _hash_index(key: str, modulo: int) -> int:
    if modulo <= 0:
        return 0
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()
    return int(digest[:12], 16) % modulo


def _clean_tip(text: str) -> Optional[str]:
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if not cleaned:
        return None
    if len(cleaned) < 12:
        return None
    if len(cleaned) > 180:
        cleaned = cleaned[:177].rstrip() + "…"
    return cleaned


def _tips_from_brain_sections(sections: Any) -> List[str]:
    if not isinstance(sections, dict):
        return []
    out: List[str] = []
    seen: set[str] = set()
    for key in _TIP_SECTION_KEYS:
        block = sections.get(key)
        if not isinstance(block, dict):
            continue
        for raw in (block.get("points") or []) + (block.get("evidence") or []):
            tip = _clean_tip(str(raw))
            if not tip:
                continue
            key_norm = tip.lower()
            if key_norm in seen:
                continue
            seen.add(key_norm)
            out.append(tip)
    return out


def _fallback_tips(handle: Optional[str], community_name: Optional[str]) -> List[str]:
    h = (handle or "").strip().lower().lstrip("@")
    if h in _FALLBACK_BY_HANDLE:
        return list(_FALLBACK_BY_HANDLE[h])
    comm = (community_name or "").lower()
    if "jacob" in comm and "nuno" in comm:
        return list(_FALLBACK_BY_HANDLE[_JACOB_NUNO_SLUG])
    return list(_GENERIC_FALLBACKS)


def _tips_for_coach(coach: Dict[str, Any]) -> List[str]:
    coach_id = str(coach.get("id") or "")
    brain = coaching_creator_brain.get_brain(coach_id) if coach_id else {}
    sections = brain.get("sections") if isinstance(brain, dict) else None
    tips = _tips_from_brain_sections(sections)
    if tips:
        return tips
    return _fallback_tips(coach.get("handle"), coach.get("community_name"))


def _checkout_url(coach: Dict[str, Any]) -> str:
    base = stripe_billing.public_web_url().rstrip("/")
    handle = str(coach.get("handle") or "").strip().lower().lstrip("@")
    comm = str(coach.get("community_name") or "").lower()
    duo_urls = coach.get("duo_avatar_urls") or []
    if (
        handle in {"jacob", "nuno", "jacob-and-nuno"}
        or ("jacob" in comm and "nuno" in comm)
        or (isinstance(duo_urls, list) and len(duo_urls) >= 2 and "jacob" in comm)
    ):
        return f"{base}/coaching/{_JACOB_NUNO_SLUG}"
    if handle:
        return f"{base}/{handle}/checkout"
    return base


def _cta_label(coach: Dict[str, Any]) -> str:
    comm = (coach.get("community_name") or "").strip()
    if comm:
        return "Join now"
    name = (coach.get("name") or coach.get("handle") or "Coach").strip()
    first = name.split()[0] if name else "Coach"
    return f"Join {first}'s community"


def get_rest_tip(
    *,
    profile_id: Optional[str] = None,
    rest_seed: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Return one coach tip + join CTA for the rest overlay, or None."""
    coaches = coaching_public.list_public_coaches()
    if not coaches:
        return None

    date = _today_et()
    user_key = (profile_id or "anonymous").strip() or "anonymous"
    seed = (rest_seed or "").strip()

    coach_idx = _hash_index(f"{date}|{user_key}|coach", len(coaches))
    coach = coaches[coach_idx]
    tips = _tips_for_coach(coach)
    if not tips:
        return None

    tip_idx = _hash_index(f"{date}|{user_key}|{coach.get('id')}|{seed}|tip", len(tips))
    tip_text = tips[tip_idx]

    name = coach.get("name") or coach.get("handle") or "Coach"
    return {
        "tip": tip_text,
        "coach": {
            "id": coach.get("id"),
            "name": name,
            "handle": coach.get("handle"),
            "avatar_url": coach.get("avatar_url"),
            "community_name": coach.get("community_name"),
        },
        "checkout_url": _checkout_url(coach),
        "cta_label": _cta_label(coach),
        "date": date,
    }
