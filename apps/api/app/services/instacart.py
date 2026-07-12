"""Instacart Developer Platform: turn a grocery list into a shoppable link.

Port of culin-backend's ``instacartService.ts`` (with the API key moved to the
``INSTACART_API_KEY`` env var instead of source). One call to IDP's recipe
endpoint returns a hosted ``products_link_url`` where the client sees every
ingredient pre-matched to purchasable products and checks out via Instacart.

Everything degrades gracefully: no key / API error → ``None`` and the
nutrition plan ships without a link.
"""

from __future__ import annotations

import logging
import os
from typing import Any, Dict, List, Mapping, Optional, Sequence

import httpx

_LOG = logging.getLogger(__name__)

PROD_BASE_URL = "https://connect.instacart.com"
DEV_BASE_URL = "https://connect.dev.instacart.tools"

# Instacart accepts a fixed unit vocabulary; anything unmapped ships as "each".
_UNIT_MAP = {
    "g": "gram",
    "gram": "gram",
    "grams": "gram",
    "kg": "kilogram",
    "kilogram": "kilogram",
    "kilograms": "kilogram",
    "ml": "milliliter",
    "milliliter": "milliliter",
    "milliliters": "milliliter",
    "l": "liter",
    "liter": "liter",
    "liters": "liter",
    "tsp": "teaspoon",
    "teaspoon": "teaspoon",
    "teaspoons": "teaspoon",
    "tbsp": "tablespoon",
    "tablespoon": "tablespoon",
    "tablespoons": "tablespoon",
    "oz": "ounce",
    "ounce": "ounce",
    "ounces": "ounce",
    "lb": "pound",
    "lbs": "pound",
    "pound": "pound",
    "pounds": "pound",
    "cup": "cup",
    "cups": "cup",
    "each": "each",
    "count": "each",
    "unit": "each",
}


def _api_key() -> str:
    return (os.environ.get("INSTACART_API_KEY") or "").strip()


def is_configured() -> bool:
    return bool(_api_key())


def _base_urls() -> List[str]:
    override = (os.environ.get("INSTACART_API_BASE") or "").strip().rstrip("/")
    if override:
        return [override]
    # Dev keys only work against the dev host; culin's ordering kept both.
    return [PROD_BASE_URL, DEV_BASE_URL]


def _normalize_unit(unit: Optional[str]) -> Optional[str]:
    if not unit:
        return None
    return _UNIT_MAP.get(str(unit).strip().lower())


def _line_item(item: Mapping[str, Any]) -> Optional[Dict[str, Any]]:
    name = str(item.get("item") or item.get("name") or "").strip()
    if not name:
        return None
    unit = _normalize_unit(item.get("unit"))
    try:
        quantity = float(item.get("quantity") or item.get("amount") or 0)
    except (TypeError, ValueError):
        quantity = 0.0
    if quantity <= 0:
        quantity, unit = 1.0, "each"
    measurements = [{"quantity": quantity, "unit": unit or "each"}]
    return {"name": name[:120], "display_text": name[:120], "measurements": measurements}


async def create_shopping_list_link(
    *,
    title: str,
    items: Sequence[Mapping[str, Any]],
    instructions: Optional[Sequence[str]] = None,
    servings: Optional[int] = None,
    linkback_url: Optional[str] = None,
    timeout: float = 20.0,
) -> Optional[str]:
    """Create a hosted Instacart page for ``items`` and return its URL.

    ``items`` rows are ``{item|name, quantity|amount, unit}``. Returns None
    when unconfigured, the list is empty, or Instacart errors — callers ship
    the plan without a link rather than failing.
    """
    if not is_configured():
        return None
    line_items = [li for li in (_line_item(item) for item in items) if li]
    if not line_items:
        return None

    payload: Dict[str, Any] = {
        "title": (title or "FitFo grocery list").strip()[:140],
        "ingredients": line_items[:80],
        "landing_page_configuration": {
            "enable_pantry_items": True,
            **({"partner_linkback_url": linkback_url} if linkback_url else {}),
        },
    }
    if servings:
        payload["servings"] = int(servings)
    if instructions:
        payload["instructions"] = [str(step)[:300] for step in instructions][:20]

    headers = {
        "Accept": "application/json",
        "Authorization": f"Bearer {_api_key()}",
        "Content-Type": "application/json",
    }
    async with httpx.AsyncClient(timeout=timeout) as client:
        for base_url in _base_urls():
            try:
                resp = await client.post(
                    f"{base_url}/idp/v1/products/recipe", headers=headers, json=payload
                )
            except httpx.HTTPError as exc:
                _LOG.info("instacart request failed on %s: %s", base_url, exc)
                continue
            if resp.status_code in (401, 403):
                # Wrong environment for this key — try the other host.
                _LOG.info("instacart auth %s on %s, trying next host", resp.status_code, base_url)
                continue
            if resp.status_code >= 400:
                _LOG.info(
                    "instacart error %s on %s: %s", resp.status_code, base_url, resp.text[:200]
                )
                return None
            try:
                url = str((resp.json() or {}).get("products_link_url") or "").strip()
            except ValueError:
                return None
            return url or None
    return None
