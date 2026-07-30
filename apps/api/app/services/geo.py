"""Coarse geo helpers shared by the location pin and the feed's post pins.

FitFo never stores a raw device fix. Everything that lands in the database goes
through :func:`coarsen` first, which snaps a coordinate to a grid roughly the
size of a city (2 decimal places, ~1.1 km) or a region (1 dp, ~11 km). That is
deliberately too blunt to identify a home or a specific gym while still being
plenty precise for "who trains near me".

See sql/210_viral_social_feed.sql (profiles.location_precision).
"""

from __future__ import annotations

import math
from typing import Any, Optional, Tuple

# Decimal places kept per precision level.
_PRECISION_DP = {"city": 2, "region": 1}
DEFAULT_PRECISION = "city"

EARTH_RADIUS_KM = 6371.0

# A degree of latitude is ~111 km everywhere; longitude shrinks with latitude.
_KM_PER_DEG_LAT = 111.0


def precision_dp(precision: Optional[str]) -> int:
    return _PRECISION_DP.get(str(precision or DEFAULT_PRECISION), _PRECISION_DP["city"])


def to_float(value: Any) -> Optional[float]:
    """Parse a coordinate-ish value, rejecting NaN / inf / non-numeric input."""
    if value is None or isinstance(value, bool):
        return None
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out if math.isfinite(out) else None


def coarsen(
    lat: Any, lng: Any, *, precision: str = DEFAULT_PRECISION
) -> Optional[Tuple[float, float]]:
    """Round a coordinate pair down to the configured grid.

    Returns None when either value is missing or out of range, so callers can
    treat "no usable location" as one case.
    """
    lat_f = to_float(lat)
    lng_f = to_float(lng)
    if lat_f is None or lng_f is None:
        return None
    if not (-90.0 <= lat_f <= 90.0) or not (-180.0 <= lng_f <= 180.0):
        return None
    dp = precision_dp(precision)
    return (round(lat_f, dp), round(lng_f, dp))


def distance_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle distance in kilometres (haversine)."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    d_lat = p2 - p1
    d_lng = math.radians(lng2 - lng1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(p1) * math.cos(p2) * math.sin(d_lng / 2) ** 2
    )
    return 2 * EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(a)))


def bounding_box(
    lat: float, lng: float, radius_km: float
) -> Tuple[float, float, float, float]:
    """(min_lat, max_lat, min_lng, max_lng) covering a radius around a point.

    Used to pre-filter rows in SQL before the exact haversine pass in Python —
    a bounding box is a cheap index range scan, haversine is not.
    """
    d_lat = radius_km / _KM_PER_DEG_LAT
    # Guard the poles, where a degree of longitude collapses to nothing.
    cos_lat = max(0.01, math.cos(math.radians(lat)))
    d_lng = radius_km / (_KM_PER_DEG_LAT * cos_lat)
    return (
        max(-90.0, lat - d_lat),
        min(90.0, lat + d_lat),
        max(-180.0, lng - d_lng),
        min(180.0, lng + d_lng),
    )


def format_distance(km: float) -> str:
    """Human distance for the Nearby list — deliberately vague up close."""
    if km < 1.5:
        return "Right here"
    if km < 10:
        return f"{round(km)} km away"
    if km < 100:
        return f"{round(km / 5) * 5} km away"
    return f"{round(km / 50) * 50} km away"
