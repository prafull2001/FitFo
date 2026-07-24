"""User cardio / conditioning activity logs."""

from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Any, Dict, List, Optional

from app.services.supabase_db import get_supabase

_MODALITIES = frozenset(
    {
        "run",
        "walk",
        "bike",
        "row",
        "elliptical",
        "swim",
        "hike",
        "jump_rope",
        "hiit",
        "stair_climber",
        "other",
    }
)
_INTENSITIES = frozenset({"easy", "moderate", "hard"})
_DISTANCE_UNITS = frozenset({"mi", "km"})
_SOURCES = frozenset({"manual", "timer", "gps", "healthkit", "whoop"})
_MAX_ROUTE_POINTS = 2500

# Rough MET values for calorie estimate when the user doesn't enter kcal.
_MET: Dict[str, Dict[str, float]] = {
    "run": {"easy": 7.0, "moderate": 9.8, "hard": 11.5},
    "walk": {"easy": 2.5, "moderate": 3.5, "hard": 4.5},
    "bike": {"easy": 4.0, "moderate": 6.8, "hard": 10.0},
    "row": {"easy": 4.8, "moderate": 7.0, "hard": 9.5},
    "elliptical": {"easy": 4.0, "moderate": 5.0, "hard": 7.0},
    "swim": {"easy": 5.0, "moderate": 7.0, "hard": 10.0},
    "hike": {"easy": 4.0, "moderate": 6.0, "hard": 8.0},
    "jump_rope": {"easy": 8.0, "moderate": 10.0, "hard": 12.0},
    "hiit": {"easy": 6.0, "moderate": 8.0, "hard": 11.0},
    "stair_climber": {"easy": 5.0, "moderate": 7.0, "hard": 9.0},
    "other": {"easy": 4.0, "moderate": 6.0, "hard": 8.0},
}


def normalize_modality(raw: str) -> str:
    key = (raw or "").strip().lower().replace(" ", "_").replace("-", "_")
    aliases = {
        "running": "run",
        "jogging": "run",
        "walking": "walk",
        "cycling": "bike",
        "biking": "bike",
        "rowing": "row",
        "swimming": "swim",
        "hiking": "hike",
        "jumprope": "jump_rope",
        "jump": "jump_rope",
        "stairs": "stair_climber",
        "stair": "stair_climber",
        "stepmill": "stair_climber",
    }
    key = aliases.get(key, key)
    if key not in _MODALITIES:
        raise ValueError("invalid_modality")
    return key


def estimate_calories(
    *,
    modality: str,
    duration_min: int,
    intensity: str = "moderate",
    body_weight_lbs: Optional[float] = None,
) -> int:
    """kcal ≈ MET * 3.5 * kg / 200 * minutes."""
    inten = intensity if intensity in _INTENSITIES else "moderate"
    met = _MET.get(modality, _MET["other"]).get(inten, 6.0)
    kg = (float(body_weight_lbs) * 0.453592) if body_weight_lbs and body_weight_lbs > 0 else 75.0
    kcal = met * 3.5 * kg / 200.0 * max(1, int(duration_min))
    return max(1, min(5000, int(round(kcal))))


def sanitize_route(raw: Any, *, max_points: int = _MAX_ROUTE_POINTS) -> Optional[List[List[float]]]:
    """Keep only well-formed [lat, lng] pairs; drop the trace if empty."""
    if not isinstance(raw, (list, tuple)):
        return None
    out: List[List[float]] = []
    for item in raw:
        if len(out) >= max_points:
            break
        if not isinstance(item, (list, tuple)) or len(item) < 2:
            continue
        try:
            lat = float(item[0])
            lng = float(item[1])
        except (TypeError, ValueError):
            continue
        if not (-90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0):
            continue
        out.append([round(lat, 5), round(lng, 5)])
    return out or None


def sanitize_metrics(raw: Any) -> Optional[Dict[str, Any]]:
    """Best-effort scrub of the tracker's metrics blob (bounded, jsonable)."""
    if not isinstance(raw, dict):
        return None
    out: Dict[str, Any] = {}
    for key, value in raw.items():
        if len(out) >= 24:
            break
        clean_key = str(key)[:40]
        if isinstance(value, (int, float, bool)) or value is None:
            out[clean_key] = value
        elif isinstance(value, str):
            out[clean_key] = value[:120]
        elif isinstance(value, list):
            out[clean_key] = value[:120]
    return out or None


def _parse_date(raw: Optional[str]) -> str:
    if not raw:
        return date.today().isoformat()
    text = str(raw).strip()[:10]
    date.fromisoformat(text)  # validate
    return text


def list_logs(user_id: str, *, limit: int = 60) -> List[Dict[str, Any]]:
    rows = (
        get_supabase()
        .table("user_cardio_logs")
        .select("*")
        .eq("user_id", user_id)
        .order("logged_on", desc=True)
        .order("created_at", desc=True)
        .limit(max(1, min(limit, 200)))
        .execute()
        .data
        or []
    )
    return list(rows)


def create_log(
    user_id: str,
    *,
    modality: str,
    duration_min: int,
    logged_on: Optional[str] = None,
    distance: Optional[float] = None,
    distance_unit: Optional[str] = None,
    intensity: Optional[str] = None,
    calories: Optional[int] = None,
    avg_hr: Optional[int] = None,
    notes: Optional[str] = None,
    body_weight_lbs: Optional[float] = None,
    metrics: Optional[Dict[str, Any]] = None,
    route: Optional[List[List[float]]] = None,
    source: Optional[str] = None,
) -> Dict[str, Any]:
    mod = normalize_modality(modality)
    mins = int(duration_min)
    if mins < 1 or mins > 24 * 60:
        raise ValueError("invalid_duration")

    inten = (intensity or "moderate").strip().lower()
    if inten and inten not in _INTENSITIES:
        raise ValueError("invalid_intensity")

    unit = (distance_unit or "").strip().lower() or None
    if distance is not None and unit and unit not in _DISTANCE_UNITS:
        raise ValueError("invalid_distance_unit")
    if distance is not None and distance < 0:
        raise ValueError("invalid_distance")

    kcal = calories
    if kcal is None:
        kcal = estimate_calories(
            modality=mod,
            duration_min=mins,
            intensity=inten or "moderate",
            body_weight_lbs=body_weight_lbs,
        )
    else:
        kcal = max(0, min(5000, int(kcal)))

    clean_source = (source or "").strip().lower()
    if clean_source not in _SOURCES:
        clean_source = "manual"

    row = {
        "user_id": user_id,
        "logged_on": _parse_date(logged_on),
        "modality": mod,
        "duration_min": mins,
        "distance": distance,
        "distance_unit": unit if distance is not None else None,
        "intensity": inten or None,
        "calories": kcal,
        "avg_hr": avg_hr,
        "notes": (notes or "").strip()[:1000] or None,
        "source": clean_source,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    clean_metrics = sanitize_metrics(metrics)
    clean_route = sanitize_route(route)
    if clean_metrics is not None:
        row["metrics"] = clean_metrics
    if clean_route is not None:
        row["route"] = clean_route

    try:
        created = get_supabase().table("user_cardio_logs").insert(row).execute().data or []
    except Exception:
        if "metrics" not in row and "route" not in row:
            raise
        # metrics/route columns may not be migrated yet (201) — save the rest.
        fallback = {k: v for k, v in row.items() if k not in ("metrics", "route")}
        created = (
            get_supabase().table("user_cardio_logs").insert(fallback).execute().data or []
        )
    if not created:
        raise RuntimeError("cardio_log_create_failed")
    return created[0]


def delete_log(user_id: str, log_id: str) -> bool:
    rows = (
        get_supabase()
        .table("user_cardio_logs")
        .delete()
        .eq("id", log_id)
        .eq("user_id", user_id)
        .execute()
        .data
        or []
    )
    return bool(rows)
