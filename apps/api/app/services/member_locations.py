"""Member location pins — the "who trains near me" layer.

A pin is a *general* location: a label plus a coordinate snapped to a ~1 km grid
by :mod:`app.services.geo`. FitFo never persists a raw device fix, and nothing
here exposes a coordinate finer than what the owner chose to share. Visibility
is per-member:

- ``off``       — hidden everywhere; the pin is kept so re-enabling is one tap.
- ``friends``   — only accepted friends see it.
- ``community`` — discoverable by any signed-in member in Nearby (the default).

Nearby search is a bounding-box scan in SQL followed by an exact haversine pass
in Python: the box hits the ``profiles_location_idx`` index, haversine can't.

See sql/210_viral_social_feed.sql.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Set

from app.services import geo, supabase_db

_LOG = logging.getLogger(__name__)

VISIBILITY_VALUES = ("off", "friends", "community")
DEFAULT_VISIBILITY = "community"

_MAX_LABEL_LEN = 80
_MAX_PART_LEN = 60

# Nearby search bounds. The default radius is wide on purpose — a lifting
# partner two towns over is still a useful connection.
DEFAULT_RADIUS_KM = 50
MAX_RADIUS_KM = 500
MAX_RESULTS = 100

# Columns the pin lives in. Selected together so callers get a whole pin.
_LOCATION_COLUMNS = (
    "id, username, full_name, avatar_url, "
    "location_label, location_city, location_region, location_country, "
    "location_lat, location_lng, location_precision, location_visibility, "
    "location_updated_at"
)


class LocationError(Exception):
    """Base for expected failures the router maps to HTTP codes."""


class LocationValidation(LocationError):
    pass


def _supa():
    return supabase_db.get_supabase()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _clean(value: Any, *, limit: int = _MAX_PART_LEN) -> Optional[str]:
    text = str(value or "").strip()
    return text[:limit] if text else None


def _compose_label(
    label: Optional[str],
    city: Optional[str],
    region: Optional[str],
    country: Optional[str],
) -> Optional[str]:
    """Prefer the member's own words; otherwise build "City, Region"."""
    if label:
        return label[:_MAX_LABEL_LEN]
    parts = [p for p in (city, region or country) if p]
    return ", ".join(parts)[:_MAX_LABEL_LEN] if parts else None


# --- read ------------------------------------------------------------------

def _serialize_pin(
    row: Dict[str, Any], *, include_point: bool = True
) -> Optional[Dict[str, Any]]:
    """The pin as the client sees it, or None when nothing has been set."""
    label = row.get("location_label")
    lat = row.get("location_lat")
    if not label and lat is None:
        return None
    out: Dict[str, Any] = {
        "label": label,
        "city": row.get("location_city"),
        "region": row.get("location_region"),
        "country": row.get("location_country"),
        "precision": row.get("location_precision") or geo.DEFAULT_PRECISION,
        "visibility": row.get("location_visibility") or DEFAULT_VISIBILITY,
        "updated_at": row.get("location_updated_at"),
    }
    if include_point:
        out["lat"] = geo.to_float(row.get("location_lat"))
        out["lng"] = geo.to_float(row.get("location_lng"))
    return out


def get_my_location(profile_id: str) -> Dict[str, Any]:
    rows = (
        _supa()
        .table("profiles")
        .select(_LOCATION_COLUMNS + ", location_prompt_dismissed_at")
        .eq("id", profile_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    row = rows[0] if rows else {}
    return {
        "location": _serialize_pin(row),
        "prompt_dismissed": bool(row.get("location_prompt_dismissed_at")),
    }


# --- write -----------------------------------------------------------------

def set_my_location(
    profile_id: str,
    *,
    label: Optional[str] = None,
    city: Optional[str] = None,
    region: Optional[str] = None,
    country: Optional[str] = None,
    lat: Any = None,
    lng: Any = None,
    precision: str = geo.DEFAULT_PRECISION,
    visibility: str = DEFAULT_VISIBILITY,
) -> Dict[str, Any]:
    """Store a general location pin.

    A pin needs *something* identifiable: either a coordinate or a text label.
    Coordinates are coarsened to the requested precision before storage.
    """
    if visibility not in VISIBILITY_VALUES:
        visibility = DEFAULT_VISIBILITY
    if precision not in ("city", "region"):
        precision = geo.DEFAULT_PRECISION

    clean_label = _clean(label, limit=_MAX_LABEL_LEN)
    clean_city = _clean(city)
    clean_region = _clean(region)
    clean_country = _clean(country)
    point = geo.coarsen(lat, lng, precision=precision)

    if point is None and not (clean_label or clean_city):
        raise LocationValidation(
            "Add a city or share your location so people can find you."
        )

    patch: Dict[str, Any] = {
        "location_label": _compose_label(
            clean_label, clean_city, clean_region, clean_country
        ),
        "location_city": clean_city,
        "location_region": clean_region,
        "location_country": clean_country,
        "location_lat": point[0] if point else None,
        "location_lng": point[1] if point else None,
        "location_precision": precision,
        "location_visibility": visibility,
        "location_updated_at": _now().isoformat(),
        # Setting a pin answers the prompt for good.
        "location_prompt_dismissed_at": _now().isoformat(),
    }
    _supa().table("profiles").update(patch).eq("id", profile_id).execute()
    return get_my_location(profile_id)


def set_visibility(profile_id: str, visibility: str) -> Dict[str, Any]:
    """Change who can see the pin without discarding it."""
    if visibility not in VISIBILITY_VALUES:
        raise LocationValidation("Unknown location visibility.")
    _supa().table("profiles").update({"location_visibility": visibility}).eq(
        "id", profile_id
    ).execute()
    return get_my_location(profile_id)


def clear_my_location(profile_id: str) -> Dict[str, Any]:
    """Wipe the pin entirely (not just hide it)."""
    _supa().table("profiles").update(
        {
            "location_label": None,
            "location_city": None,
            "location_region": None,
            "location_country": None,
            "location_lat": None,
            "location_lng": None,
            "location_visibility": "off",
            "location_updated_at": _now().isoformat(),
        }
    ).eq("id", profile_id).execute()
    return get_my_location(profile_id)


def dismiss_prompt(profile_id: str) -> Dict[str, Any]:
    """Stop asking this member to add a location."""
    _supa().table("profiles").update(
        {"location_prompt_dismissed_at": _now().isoformat()}
    ).eq("id", profile_id).execute()
    return get_my_location(profile_id)


# --- nearby ----------------------------------------------------------------

def _friend_ids(profile_id: str) -> Set[str]:
    try:
        rows = (
            _supa()
            .table("user_friends")
            .select("friend_user_id")
            .eq("user_id", profile_id)
            .execute()
            .data
            or []
        )
    except Exception:  # noqa: BLE001 — degrade to "no friends" rather than 500
        _LOG.debug("nearby: friend lookup failed", exc_info=True)
        return set()
    return {str(r["friend_user_id"]) for r in rows if r.get("friend_user_id")}


def find_nearby(
    profile_id: str,
    *,
    lat: Any = None,
    lng: Any = None,
    radius_km: float = DEFAULT_RADIUS_KM,
    limit: int = 40,
) -> Dict[str, Any]:
    """Members with a visible pin within ``radius_km``, closest first.

    Centres on the caller's own pin unless explicit coordinates are passed (so
    "browse another city" works without moving your pin). Returns an empty list
    with ``needs_location=True`` when there is no centre to search from — the
    client turns that into the "add your location" prompt.
    """
    radius = max(1.0, min(float(radius_km or DEFAULT_RADIUS_KM), MAX_RADIUS_KM))
    capped = max(1, min(int(limit or 40), MAX_RESULTS))

    centre = geo.coarsen(lat, lng)
    if centre is None:
        mine = get_my_location(profile_id).get("location") or {}
        centre = geo.coarsen(mine.get("lat"), mine.get("lng"))
    if centre is None:
        return {
            "members": [],
            "needs_location": True,
            "radius_km": radius,
            "center": None,
        }

    c_lat, c_lng = centre
    min_lat, max_lat, min_lng, max_lng = geo.bounding_box(c_lat, c_lng, radius)

    # Over-fetch: the box is a superset of the circle, and friends-only pins get
    # filtered out below, so grabbing exactly `capped` rows would under-fill.
    rows = (
        _supa()
        .table("profiles")
        .select(_LOCATION_COLUMNS)
        .in_("location_visibility", ["community", "friends"])
        .not_.is_("location_lat", "null")
        .gte("location_lat", min_lat)
        .lte("location_lat", max_lat)
        .gte("location_lng", min_lng)
        .lte("location_lng", max_lng)
        .limit(min(MAX_RESULTS * 5, 500))
        .execute()
        .data
        or []
    )

    friends: Optional[Set[str]] = None
    out: List[Dict[str, Any]] = []
    for row in rows:
        user_id = str(row.get("id") or "")
        if not user_id or user_id == str(profile_id):
            continue
        row_lat = geo.to_float(row.get("location_lat"))
        row_lng = geo.to_float(row.get("location_lng"))
        if row_lat is None or row_lng is None:
            continue
        if (row.get("location_visibility") or DEFAULT_VISIBILITY) == "friends":
            if friends is None:
                friends = _friend_ids(profile_id)
            if user_id not in friends:
                continue
        km = geo.distance_km(c_lat, c_lng, row_lat, row_lng)
        if km > radius:
            continue
        out.append(
            {
                "user_id": user_id,
                "username": row.get("username"),
                "full_name": row.get("full_name"),
                "avatar_url": row.get("avatar_url"),
                "location_label": row.get("location_label"),
                "distance_km": round(km, 1),
                "distance_label": geo.format_distance(km),
            }
        )

    out.sort(key=lambda m: m["distance_km"])
    return {
        "members": out[:capped],
        "needs_location": False,
        "radius_km": radius,
        "center": {"lat": c_lat, "lng": c_lng},
    }


def top_cities(*, limit: int = 12) -> List[Dict[str, Any]]:
    """Busiest cities by member count — the discovery shelf above Nearby.

    Aggregated in Python because Supabase's REST layer has no GROUP BY. The row
    cap keeps it bounded; it is a "where is everyone" shelf, not analytics.
    """
    try:
        rows = (
            _supa()
            .table("profiles")
            .select("location_label, location_city, location_country")
            .eq("location_visibility", "community")
            .not_.is_("location_label", "null")
            .limit(2000)
            .execute()
            .data
            or []
        )
    except Exception:  # noqa: BLE001 — shelf is decorative, never fail the screen
        _LOG.debug("nearby: city rollup failed", exc_info=True)
        return []

    counts: Dict[str, Dict[str, Any]] = {}
    for row in rows:
        label = str(row.get("location_label") or "").strip()
        if not label:
            continue
        key = label.lower()
        entry = counts.setdefault(
            key,
            {
                "label": label,
                "city": row.get("location_city"),
                "country": row.get("location_country"),
                "member_count": 0,
            },
        )
        entry["member_count"] += 1

    ranked = sorted(counts.values(), key=lambda c: -c["member_count"])
    return ranked[: max(1, min(limit, 50))]
