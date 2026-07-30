"""Admin data board — every metric family FitFo tracks, behind one router.

Design notes for anyone adding a section:

* Each section is a module `app.services.board_<slug>` exposing a single
  ``get_<slug>_board(days: int) -> dict`` entry point. It is imported lazily
  inside the handler, so a module that fails to import (bad deploy, half-landed
  branch) degrades that one card instead of taking down the whole API at
  startup.
* Section modules must never raise: they return ``{"available": False, ...}``
  when their SQL function or table is missing. The wrapper below is a
  belt-and-braces backstop, not the primary error path — a board that blanks a
  page because migration N+1 hasn't been applied is worse than useless.
* Every response carries ``days`` and ``generated_at`` so the UI can state the
  window it is describing rather than implying "now".
"""

from __future__ import annotations

import importlib
import logging
from datetime import datetime, timezone
from typing import Any, Callable, Dict

from fastapi import APIRouter, Depends, Query

from app.routers.admin_auth import require_admin_users_access
from app.services.board_window import BOARD_ALL_TIME_DAYS, is_board_all_time, normalize_board_days

_LOG = logging.getLogger(__name__)

router = APIRouter(
    prefix="/admin/board",
    tags=["admin-board"],
    dependencies=[Depends(require_admin_users_access)],
)

# slug -> (module suffix, entry function name). Keep in sync with
# apps/web/src/components/admin/board/sections/*.
_SECTIONS: Dict[str, tuple[str, str]] = {
    "daily": ("board_daily", "get_daily_board"),
    "executive": ("board_executive", "get_executive_board"),
    "growth": ("board_growth", "get_growth_board"),
    "retention": ("board_retention", "get_retention_board"),
    "churn": ("board_churn", "get_churn_board"),
    "screens": ("board_screens", "get_screens_board"),
    "engagement": ("board_engagement", "get_engagement_board"),
    "monetization": ("board_monetization", "get_monetization_board"),
    "coaching": ("board_coaching", "get_coaching_board"),
    "community": ("board_community", "get_community_board"),
    "reliability": ("board_reliability", "get_reliability_board"),
}


def _resolve(slug: str) -> Callable[..., Dict[str, Any]] | None:
    module_suffix, func_name = _SECTIONS[slug]
    try:
        module = importlib.import_module(f"app.services.{module_suffix}")
    except Exception as exc:  # module missing or import-time failure
        _LOG.warning("board section %s unavailable: %s", slug, exc)
        return None
    func = getattr(module, func_name, None)
    if not callable(func):
        _LOG.warning("board section %s has no %s()", slug, func_name)
        return None
    return func


def _render(slug: str, days: int) -> Dict[str, Any]:
    """Run a section and guarantee a JSON-serialisable, always-200 payload."""
    all_time = is_board_all_time(days)
    window = normalize_board_days(days)
    envelope: Dict[str, Any] = {
        "section": slug,
        "days": BOARD_ALL_TIME_DAYS if all_time else window,
        "all_time": all_time,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }

    func = _resolve(slug)
    if func is None:
        return {
            **envelope,
            "available": False,
            "unavailable_reason": "This metric family is not deployed on the API yet.",
        }

    try:
        payload = func(days=window)
    except Exception as exc:
        # Section modules are contractually non-raising; if one does, report it
        # on the card rather than 500-ing the page.
        _LOG.exception("board section %s crashed", slug)
        return {
            **envelope,
            "available": False,
            "unavailable_reason": f"{type(exc).__name__}: {exc}",
        }

    if not isinstance(payload, dict):
        _LOG.warning("board section %s returned %s, not a dict", slug, type(payload))
        return {
            **envelope,
            "available": False,
            "unavailable_reason": "Section returned a malformed payload.",
        }

    # Section-provided keys win, except the envelope's window/timestamp facts.
    return {**payload, **envelope, "available": payload.get("available", True)}


_DAYS = Query(default=30, ge=0, le=9999, description="Trailing window in days; 0 = all time.")


@router.get("/daily")
def daily_board(days: int = _DAYS) -> Dict[str, Any]:
    """The daily ledger: sales per provider, users, churn, community joins."""
    return _render("daily", days)


@router.get("/executive")
def executive_board(days: int = _DAYS) -> Dict[str, Any]:
    """North-star KPIs: the investor-legible top of the board."""
    return _render("executive", days)


@router.get("/growth")
def growth_board(days: int = _DAYS) -> Dict[str, Any]:
    """Signups, activation funnel, acquisition mix, and referral loops."""
    return _render("growth", days)


@router.get("/retention")
def retention_board(days: int = _DAYS) -> Dict[str, Any]:
    """Cohort retention curves, D1/D7/D30, resurrection, streak survival."""
    return _render("retention", days)


@router.get("/churn")
def churn_board(days: int = _DAYS) -> Dict[str, Any]:
    """Why users leave: cancellation reasons, involuntary churn, at-risk list."""
    return _render("churn", days)


@router.get("/screens")
def screens_board(days: int = _DAYS) -> Dict[str, Any]:
    """Page-by-page app usage and the dead ends inside each flow."""
    return _render("screens", days)


@router.get("/engagement")
def engagement_board(days: int = _DAYS) -> Dict[str, Any]:
    """Depth of use: workouts, volume, cardio, streaks, session length."""
    return _render("engagement", days)


@router.get("/monetization")
def monetization_board(days: int = _DAYS) -> Dict[str, Any]:
    """MRR/ARR, trial conversion, plan mix, refunds, ARPU, coaching GMV."""
    return _render("monetization", days)


@router.get("/coaching")
def coaching_board(days: int = _DAYS) -> Dict[str, Any]:
    """Per-coach operating table: clients, adherence, latency, payouts."""
    return _render("coaching", days)


@router.get("/coaching/coach/{coach_id}")
def coaching_coach_drilldown(coach_id: str, days: int = _DAYS) -> Dict[str, Any]:
    """Single-coach drilldown: live subscriptions, offers, MRR, escrow.

    Same always-200 contract as the section endpoints, but parameterised by
    coach — the coaching section fetches this when a coach is selected.
    """
    all_time = is_board_all_time(days)
    window = normalize_board_days(days)
    envelope: Dict[str, Any] = {
        "section": "coaching-coach",
        "coach_id": coach_id,
        "days": BOARD_ALL_TIME_DAYS if all_time else window,
        "all_time": all_time,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }
    try:
        from app.services.board_coach_drilldown import get_coach_drilldown

        payload = get_coach_drilldown(coach_id, days=days)
    except Exception as exc:  # noqa: BLE001 — same backstop as _render
        _LOG.exception("coach drilldown crashed")
        return {
            **envelope,
            "available": False,
            "unavailable_reason": f"{type(exc).__name__}: {exc}",
        }
    if not isinstance(payload, dict):
        return {
            **envelope,
            "available": False,
            "unavailable_reason": "Drilldown returned a malformed payload.",
        }
    return {**payload, **envelope, "available": payload.get("available", True)}


@router.get("/community")
def community_board(days: int = _DAYS) -> Dict[str, Any]:
    """Social graph, feed velocity, challenges, DMs, moderation load."""
    return _render("community", days)


@router.get("/reliability")
def reliability_board(days: int = _DAYS) -> Dict[str, Any]:
    """Crashes, API health, push delivery, and the developer punchlist."""
    return _render("reliability", days)


@router.get("/sections")
def board_sections() -> Dict[str, Any]:
    """Which sections are actually wired up on this deploy (for diagnostics)."""
    return {
        "sections": [
            {"slug": slug, "deployed": _resolve(slug) is not None}
            for slug in _SECTIONS
        ]
    }
