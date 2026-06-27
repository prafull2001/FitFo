"""Canonical FitFo launch coach roster.

These are the coaches on the homepage creator board. ``ensure_launch_creators``
upserts them into the ``creators`` table automatically — no manual admin step.
"""

from __future__ import annotations

from typing import Any, TypedDict


class LaunchCreatorSeed(TypedDict, total=False):
    handle: str
    display_name: str
    role: str
    avatar_path: str
    instagram: str
    tiktok: str
    sort_order: int
    featured: bool


LAUNCH_CREATOR_ROSTER: list[LaunchCreatorSeed] = [
    {
        "handle": "jacoboestreichercoaching",
        "display_name": "Jacob Oestreicher",
        "role": "Hypertrophy Coach",
        "avatar_path": "/assets/team/jacob1.jpeg",
        "instagram": "https://www.instagram.com/jacoboestreichercoaching/",
        "tiktok": "https://www.tiktok.com/@jacoboestreichercoaching",
        "sort_order": 0,
        "featured": True,
    },
    {
        "handle": "jesse_wilson7",
        "display_name": "Jesse Wilson",
        "role": "Physique Coach",
        "avatar_path": "/assets/team/jesse.jpg",
        "instagram": "https://www.instagram.com/jesse_wilson7/",
        "tiktok": "https://www.tiktok.com/@jesse_wilson7",
        "sort_order": 1,
        "featured": True,
    },
    {
        "handle": "nirvdoesfitness",
        "display_name": "Nirv",
        "role": "Fitness Creator",
        "avatar_path": "/assets/team/nirv.png",
        "instagram": "https://www.instagram.com/nirvdoesfitness/",
        "tiktok": "https://www.tiktok.com/@nirvdoesfitness",
        "sort_order": 2,
    },
    {
        "handle": "justinpf951",
        "display_name": "Justin",
        "role": "Strength & Conditioning",
        "avatar_path": "/assets/team/justin.jpg",
        "instagram": "https://www.instagram.com/justinpf951/",
        "tiktok": "https://www.tiktok.com/@justinpf951",
        "sort_order": 3,
        "featured": True,
    },
    {
        "handle": "surajravuri",
        "display_name": "Suraj Ravuri",
        "role": "Fitness Creator",
        "avatar_path": "/assets/team/suraj.jpg",
        "instagram": "https://www.instagram.com/surajravuri/",
        "tiktok": "https://www.tiktok.com/@surajravuri",
        "sort_order": 4,
        "featured": True,
    },
    {
        "handle": "nunoliftz",
        "display_name": "Nuno",
        "role": "Strength Coach",
        "avatar_path": "/assets/team/nuno1.jpeg",
        "instagram": "https://www.instagram.com/nunoliftz/",
        "tiktok": "https://www.tiktok.com/@nunoliftz",
        "sort_order": 5,
    },
]


def normalize_handle(handle: str) -> str:
    return handle.lstrip("@").strip().lower()


def seed_profile(seed: LaunchCreatorSeed) -> dict[str, Any]:
    social = {
        "tiktok": seed.get("tiktok"),
        "instagram": seed.get("instagram"),
        "youtube": None,
        "website": None,
    }
    profile: dict[str, Any] = {
        "tagline": seed.get("role"),
        "social_links": social,
        "sort_order": seed.get("sort_order", 0),
        "featured": bool(seed.get("featured")),
    }
    avatar_path = seed.get("avatar_path")
    if avatar_path:
        profile["avatar_url"] = avatar_path
    return profile


def roster_handles() -> set[str]:
    return {normalize_handle(s["handle"]) for s in LAUNCH_CREATOR_ROSTER}
