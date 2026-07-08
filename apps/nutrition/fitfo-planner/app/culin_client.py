"""Client for the thin `culin-backend POST /api/internal/meal-plan` endpoint.

Deliberately does NOT reuse the full `/api/chat` graph (diagnostic codes,
vector search, Instacart, etc.) — this hits a purpose-built internal route
that takes macro targets per slot plus an ingredient allowlist and returns
strict recipe JSON. See culin-backend's `src/app/api/internal/meal-plan/route.ts`.
"""

import logging
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

import httpx

from app.config import CULIN_BACKEND_BASE_URL, CULIN_INTERNAL_API_KEY, FITFO_OPENAI_API_KEY

logger = logging.getLogger(__name__)


class CulinGenerationError(Exception):
    """Raised when Culin fails to produce usable recipe JSON."""


@dataclass
class SlotSpec:
    slot: str
    calories: float
    protein_g: float
    carbs_g: float
    fat_g: float


@dataclass
class GeneratedRecipe:
    slot: str
    name: str
    ingredients: List[Dict[str, Any]] = field(default_factory=list)
    instructions: List[str] = field(default_factory=list)
    servings: int = 1
    macros_estimate: Dict[str, float] = field(default_factory=dict)
    source: str = "culin"


def generate_recipes(
    *,
    slots: List[SlotSpec],
    restrictions: List[str],
    allowlist: List[str],
    client: Optional[httpx.Client] = None,
    timeout: float = 45.0,
) -> List[GeneratedRecipe]:
    """One call to Culin's thin internal endpoint for an entire bucket (one
    variant per requested slot). Raises CulinGenerationError on any failure
    so the caller can decide whether to retry, repair, or fall back."""
    if not CULIN_BACKEND_BASE_URL:
        raise CulinGenerationError("CULIN_BACKEND_BASE_URL is not configured")
    if not CULIN_INTERNAL_API_KEY:
        raise CulinGenerationError("CULIN_INTERNAL_API_KEY is not configured")

    payload = {
        "slots": [
            {
                "slot": s.slot,
                "target_calories": s.calories,
                "target_protein_g": s.protein_g,
                "target_carbs_g": s.carbs_g,
                "target_fat_g": s.fat_g,
            }
            for s in slots
        ],
        "restrictions": restrictions,
        "allowlist": allowlist,
    }
    headers = {"X-Internal-API-Key": CULIN_INTERNAL_API_KEY, "Content-Type": "application/json"}
    if FITFO_OPENAI_API_KEY:
        # Bills generation to FitFo's own OpenAI account rather than Culin's.
        headers["X-Client-OpenAI-Key"] = FITFO_OPENAI_API_KEY
    url = f"{CULIN_BACKEND_BASE_URL}/api/internal/meal-plan"

    owns_client = client is None
    http_client = client or httpx.Client(timeout=timeout)
    try:
        resp = http_client.post(url, json=payload, headers=headers)
    except httpx.HTTPError as exc:
        raise CulinGenerationError(f"Culin request failed: {exc}") from exc
    finally:
        if owns_client:
            http_client.close()

    if resp.status_code >= 400:
        raise CulinGenerationError(f"Culin returned {resp.status_code}: {resp.text[:500]}")

    try:
        data = resp.json()
    except ValueError as exc:
        raise CulinGenerationError(f"Culin returned non-JSON response: {exc}") from exc

    recipes_raw = data.get("recipes")
    if not isinstance(recipes_raw, list) or not recipes_raw:
        raise CulinGenerationError("Culin response missing 'recipes' list")

    recipes = []
    for r in recipes_raw:
        try:
            recipes.append(
                GeneratedRecipe(
                    slot=str(r["slot"]),
                    name=str(r["name"]),
                    ingredients=list(r.get("ingredients") or []),
                    instructions=list(r.get("instructions") or []),
                    servings=int(r.get("servings") or 1),
                    macros_estimate=dict(r.get("macros_estimate") or {}),
                )
            )
        except (KeyError, TypeError, ValueError) as exc:
            logger.warning("Skipping malformed recipe from Culin: %s (%s)", r, exc)

    if not recipes:
        raise CulinGenerationError("Culin response contained no well-formed recipes")

    return recipes
