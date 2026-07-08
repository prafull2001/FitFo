"""Environment configuration. Read once at import time; no per-request env reads.

FitFo brings its own DATABASE_URL, LLM key (on the Culin side), and Culin/Layer1
URLs. This module documents and centralizes every environment variable the
service needs — see README.md for the full BYO checklist.
"""

import os


def _bool(name: str, default: bool) -> bool:
    val = os.environ.get(name)
    if val is None:
        return default
    return val.strip().lower() in ("1", "true", "yes", "on")


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, str(default)))
    except (TypeError, ValueError):
        return default


# ---------------------------------------------------------------------------
# Core
# ---------------------------------------------------------------------------
DATABASE_URL: str = os.environ.get("DATABASE_URL", "")

# Comma-separated list of accepted server-to-server API keys (X-API-Key).
FITFO_PLANNER_API_KEYS: frozenset = frozenset(
    k.strip() for k in os.environ.get("FITFO_PLANNER_API_KEYS", os.environ.get("API_KEY", "")).split(",") if k.strip()
)

RATE_LIMIT_RPM: int = _int("RATE_LIMIT_RPM", 60)

# ---------------------------------------------------------------------------
# Downstream services
# ---------------------------------------------------------------------------
CULIN_BACKEND_BASE_URL: str = os.environ.get("CULIN_BACKEND_BASE_URL", "").rstrip("/")
CULIN_INTERNAL_API_KEY: str = os.environ.get("CULIN_INTERNAL_API_KEY", "")

# Optional: FitFo's own OpenAI key, forwarded to culin-backend's internal
# meal-plan endpoint so generation is billed to FitFo's own OpenAI account
# instead of Culin's. If unset, Culin bills generations to its own key.
FITFO_OPENAI_API_KEY: str = os.environ.get("FITFO_OPENAI_API_KEY", "")

# Layer1's ingredient/nutrient Postgres. Ingredient parsing + macro
# calculation run locally in-process (app/layer1_vendored/) against this DB —
# no HTTP call to nutrition_engine. Use a READ-ONLY DB user scoped to just
# the ingredient/nutrient tables (ingredients, ingredient_synonyms,
# usda_foods, nutrients, food_nutrients, unit_conversions); this service
# never writes to it.
LAYER1_DATABASE_URL: str = os.environ.get("LAYER1_DATABASE_URL", "")

FLAVOR_RECOMMENDER_BASE_URL: str = os.environ.get("FLAVOR_RECOMMENDER_BASE_URL", "").rstrip("/")
FLAVOR_ENABLED: bool = _bool("FLAVOR_ENABLED", False)  # off for MVP per plan

# ---------------------------------------------------------------------------
# Policy / versioning (dual-source-of-truth goals contract)
# ---------------------------------------------------------------------------
GOALS_POLICY_VERSION: str = os.environ.get("GOALS_POLICY_VERSION", "1.0.0")
PROMPT_VERSION: str = os.environ.get("PROMPT_VERSION", "1.0.0")
ALLOWLIST_VERSION: str = os.environ.get("ALLOWLIST_VERSION", "1.0.0")

# ---------------------------------------------------------------------------
# Cost / safety caps
# ---------------------------------------------------------------------------
MAX_CLIENTS_PER_JOB: int = _int("MAX_CLIENTS_PER_JOB", 500)
MAX_LLM_CALLS_PER_JOB: int = _int("MAX_LLM_CALLS_PER_JOB", 60)
JOB_RESULT_TTL_DAYS: int = _int("JOB_RESULT_TTL_DAYS", 30)
BUCKET_MEMO_TTL_HOURS: int = _int("BUCKET_MEMO_TTL_HOURS", 24)

# Minimum fraction of a recipe's ingredients that must resolve to a Layer1
# ingredient_id before we accept it without triggering a repair pass.
RESOLVE_COVERAGE_THRESHOLD: float = float(os.environ.get("RESOLVE_COVERAGE_THRESHOLD", "0.9"))
MAX_REPAIR_ATTEMPTS_PER_RECIPE: int = _int("MAX_REPAIR_ATTEMPTS_PER_RECIPE", 1)
MAX_REGENERATE_ATTEMPTS_PER_BUCKET: int = _int("MAX_REGENERATE_ATTEMPTS_PER_BUCKET", 1)

# ---------------------------------------------------------------------------
# Worker
# ---------------------------------------------------------------------------
# Single-container deploys can run the worker loop in-process alongside the
# API. Multi-container deploys should set this False and run
# `python -m app.worker` as its own process/command.
RUN_WORKER_INPROCESS: bool = _bool("RUN_WORKER_INPROCESS", True)
WORKER_POLL_INTERVAL_SECONDS: float = float(os.environ.get("WORKER_POLL_INTERVAL_SECONDS", "2.0"))
WORKER_BATCH_SIZE: int = _int("WORKER_BATCH_SIZE", 1)

CORS_ORIGINS: str = os.environ.get("CORS_ORIGINS", "")


def required_env_errors() -> list:
    """Return a list of human-readable errors for missing required config.

    Called at startup (not per-request) so misconfiguration fails fast and
    loudly instead of surfacing as a mysterious 500 on the first request.
    """
    errors = []
    if not DATABASE_URL:
        errors.append("DATABASE_URL is not set")
    if not FITFO_PLANNER_API_KEYS:
        errors.append("FITFO_PLANNER_API_KEYS (or API_KEY) is not set — service would accept unauthenticated requests")
    if not CULIN_BACKEND_BASE_URL:
        errors.append("CULIN_BACKEND_BASE_URL is not set — /plans jobs will fail at the generation step")
    if not LAYER1_DATABASE_URL:
        errors.append("LAYER1_DATABASE_URL is not set — /plans jobs will fail at the ingredient-scoring step")
    return errors
