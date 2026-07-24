"""Best-effort server-side PostHog capture for authoritative product events."""

from __future__ import annotations

import logging
import os
from typing import Any, Mapping

import httpx

_LOG = logging.getLogger(__name__)


def _config() -> tuple[str, str] | None:
    project_token = (os.environ.get("POSTHOG_PROJECT_TOKEN") or "").strip()
    host = (os.environ.get("POSTHOG_HOST") or "").strip().rstrip("/")
    if not project_token or not host:
        return None
    return project_token, host


def capture(
    event: str,
    *,
    distinct_id: str,
    properties: Mapping[str, Any] | None = None,
    insert_id: str | None = None,
) -> bool:
    """Send one event without ever breaking the product flow that emitted it."""

    config = _config()
    if config is None:
        return False

    project_token, host = config
    event_properties: dict[str, Any] = {
        "distinct_id": distinct_id,
        "$lib": "fitfo-api",
        **dict(properties or {}),
    }
    if insert_id:
        event_properties["$insert_id"] = insert_id

    try:
        response = httpx.post(
            f"{host}/i/v0/e/",
            json={
                "api_key": project_token,
                "event": event,
                "properties": event_properties,
            },
            timeout=5.0,
        )
        response.raise_for_status()
        return True
    except Exception as exc:
        _LOG.warning("PostHog capture failed event=%s error=%s", event, exc)
        return False
