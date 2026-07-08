"""Thin client for the fitfo-planner meal-planning microservice.

fitfo-planner (apps/nutrition/fitfo-planner) exposes two server-to-server
contracts, authenticated with an ``X-API-Key``:

- ``POST /fitfo/v1/goals``  — sync daily macro targets (no LLM).
- ``POST /fitfo/v1/plans``  — async job that fills a weekly meal skeleton with
  Culin-generated, Layer1-scored recipes. The caller polls status/result.

Only the FitFo backend ever talks to fitfo-planner; the mobile app talks to us.
Everything here degrades gracefully: when ``FITFO_PLANNER_BASE_URL`` /
``FITFO_PLANNER_API_KEY`` are unset the service is considered *not configured*
and callers fall back to local nutrition math — the app must never break just
because meal-planning infra isn't deployed yet.
"""

from __future__ import annotations

import logging
import os
import time
from typing import Any, Dict, List, Mapping, Optional

import httpx

_LOG = logging.getLogger(__name__)

_DEFAULT_TIMEOUT = 20.0


class PlannerError(RuntimeError):
    """A fitfo-planner request failed (network, auth, or 5xx)."""


def _base_url() -> str:
    return (os.environ.get("FITFO_PLANNER_BASE_URL") or "").rstrip("/")


def _api_key() -> str:
    return (os.environ.get("FITFO_PLANNER_API_KEY") or "").strip()


def _goals_policy_version() -> str:
    return (os.environ.get("GOALS_POLICY_VERSION") or "1.0.0").strip()


def is_configured() -> bool:
    """True when both the base URL and API key are set."""
    return bool(_base_url() and _api_key())


def _headers() -> Dict[str, str]:
    return {"X-API-Key": _api_key(), "Content-Type": "application/json"}


def compute_goals(
    *,
    client_id: str,
    body: Mapping[str, Any],
    meals_per_day: Optional[int] = None,
    timeout: float = _DEFAULT_TIMEOUT,
) -> Optional[Dict[str, Any]]:
    """Call ``POST /fitfo/v1/goals`` for a single client.

    Returns the client's goals dict (calories/protein_g/carbs_g/fat_g/water_oz
    plus an optional ``suggested_split``) or ``None`` when the service isn't
    configured or the response carried a client-level error.
    """
    if not is_configured():
        return None

    payload_client: Dict[str, Any] = {"client_id": client_id, "body": dict(body)}
    if meals_per_day:
        payload_client["meals_per_day"] = int(meals_per_day)

    try:
        with httpx.Client(timeout=timeout) as client:
            resp = client.post(
                f"{_base_url()}/fitfo/v1/goals",
                headers=_headers(),
                json={"clients": [payload_client]},
            )
    except httpx.HTTPError as exc:
        raise PlannerError(f"goals request failed: {exc}") from exc

    if resp.status_code >= 400:
        raise PlannerError(f"goals request returned {resp.status_code}: {resp.text[:200]}")

    data = resp.json()
    clients = data.get("clients") or []
    if not clients:
        return None
    result = clients[0]
    if result.get("error"):
        _LOG.info("fitfo-planner goals error for %s: %s", client_id, result["error"])
        return None
    return result


def submit_plan(clients: List[Mapping[str, Any]], *, idempotency_key: Optional[str] = None,
                timeout: float = _DEFAULT_TIMEOUT) -> Optional[Dict[str, Any]]:
    """Call ``POST /fitfo/v1/plans``. Returns ``{job_id, status}`` or ``None``."""
    if not is_configured():
        return None

    body: Dict[str, Any] = {"clients": [dict(c) for c in clients]}
    if idempotency_key:
        body["idempotency_key"] = idempotency_key

    try:
        with httpx.Client(timeout=timeout) as client:
            resp = client.post(
                f"{_base_url()}/fitfo/v1/plans",
                headers=_headers(),
                json=body,
            )
    except httpx.HTTPError as exc:
        raise PlannerError(f"plans request failed: {exc}") from exc

    if resp.status_code >= 400:
        raise PlannerError(f"plans request returned {resp.status_code}: {resp.text[:300]}")
    return resp.json()


def get_job_status(job_id: str, *, timeout: float = _DEFAULT_TIMEOUT) -> Optional[Dict[str, Any]]:
    if not is_configured():
        return None
    try:
        with httpx.Client(timeout=timeout) as client:
            resp = client.get(
                f"{_base_url()}/fitfo/v1/plans/jobs/{job_id}",
                headers=_headers(),
            )
    except httpx.HTTPError as exc:
        raise PlannerError(f"job status request failed: {exc}") from exc
    if resp.status_code == 404:
        return None
    if resp.status_code >= 400:
        raise PlannerError(f"job status returned {resp.status_code}: {resp.text[:200]}")
    return resp.json()


def get_job_result(job_id: str, *, timeout: float = _DEFAULT_TIMEOUT) -> Optional[Dict[str, Any]]:
    if not is_configured():
        return None
    try:
        with httpx.Client(timeout=timeout) as client:
            resp = client.get(
                f"{_base_url()}/fitfo/v1/plans/jobs/{job_id}/result",
                headers=_headers(),
            )
    except httpx.HTTPError as exc:
        raise PlannerError(f"job result request failed: {exc}") from exc
    if resp.status_code == 404:
        return None
    if resp.status_code >= 400:
        raise PlannerError(f"job result returned {resp.status_code}: {resp.text[:200]}")
    return resp.json()


def wait_for_plan(
    job_id: str,
    *,
    max_wait_seconds: float = 90.0,
    poll_interval_seconds: float = 3.0,
) -> Optional[Dict[str, Any]]:
    """Poll a plan job to completion and return its result, or ``None`` on timeout.

    Meant for a background task, not the request path.
    """
    if not is_configured():
        return None
    deadline = time.monotonic() + max_wait_seconds
    while time.monotonic() < deadline:
        status = get_job_status(job_id)
        state = (status or {}).get("status")
        if state in ("completed", "partial", "failed"):
            return get_job_result(job_id)
        time.sleep(poll_interval_seconds)
    _LOG.info("fitfo-planner job %s did not finish within %ss", job_id, max_wait_seconds)
    return None


def goals_policy_version() -> str:
    return _goals_policy_version()
