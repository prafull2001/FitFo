"""Thin HTTP client for the WHOOP v2 data API (https://api.prod.whoop.com).

Stateless: every call takes a bearer access token. A 401 raises
:class:`WhoopUnauthorizedError` so the caller (``whoop_sync``) can refresh the
token once and retry. Collection endpoints are paginated with ``nextToken``.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

import httpx

API_BASE = "https://api.prod.whoop.com/developer"

# Safety cap so a runaway nextToken loop can't page forever during backfill.
_MAX_PAGES = 20


class WhoopUnauthorizedError(RuntimeError):
    """Raised on 401 — the access token is expired/invalid."""


class WhoopApiError(RuntimeError):
    pass


def _get(access_token: str, path: str, params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    try:
        response = httpx.get(
            f"{API_BASE}{path}",
            params=params,
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=30.0,
        )
    except httpx.HTTPError as exc:
        raise WhoopApiError(f"WHOOP API request failed: {exc}") from exc
    if response.status_code == 401:
        raise WhoopUnauthorizedError("WHOOP access token rejected (401).")
    if response.status_code >= 400:
        raise WhoopApiError(
            f"WHOOP GET {path} returned {response.status_code}: {response.text[:300]}"
        )
    body = response.json()
    if not isinstance(body, dict):
        raise WhoopApiError(f"WHOOP GET {path} returned a non-object body.")
    return body


def revoke_access(access_token: str) -> None:
    """DELETE /v2/user/access — tell WHOOP to drop this app's access + webhooks."""
    try:
        response = httpx.delete(
            f"{API_BASE}/v2/user/access",
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=30.0,
        )
    except httpx.HTTPError as exc:
        raise WhoopApiError(f"WHOOP revoke request failed: {exc}") from exc
    # 204 expected; 401 means already invalid which is fine for a revoke.
    if response.status_code not in (204, 200, 401):
        raise WhoopApiError(
            f"WHOOP revoke returned {response.status_code}: {response.text[:200]}"
        )


def get_profile(access_token: str) -> Dict[str, Any]:
    return _get(access_token, "/v2/user/profile/basic")


def get_sleep_by_id(access_token: str, sleep_id: str) -> Dict[str, Any]:
    return _get(access_token, f"/v2/activity/sleep/{sleep_id}")


def get_recovery_for_cycle(access_token: str, cycle_id: int) -> Dict[str, Any]:
    return _get(access_token, f"/v2/cycle/{cycle_id}/recovery")


def get_cycle_by_id(access_token: str, cycle_id: int) -> Dict[str, Any]:
    return _get(access_token, f"/v2/cycle/{cycle_id}")


def _collect(
    access_token: str,
    path: str,
    *,
    start: Optional[str] = None,
    limit: int = 25,
    max_pages: int = _MAX_PAGES,
) -> List[Dict[str, Any]]:
    """Page through a WHOOP collection endpoint and return all records."""
    records: List[Dict[str, Any]] = []
    next_token: Optional[str] = None
    for _ in range(max_pages):
        params: Dict[str, Any] = {"limit": limit}
        if start:
            params["start"] = start
        if next_token:
            params["nextToken"] = next_token
        body = _get(access_token, path, params)
        page = body.get("records")
        if isinstance(page, list):
            records.extend(r for r in page if isinstance(r, dict))
        next_token = body.get("next_token")
        if not next_token:
            break
    return records


def list_recovery(access_token: str, *, start: Optional[str] = None) -> List[Dict[str, Any]]:
    return _collect(access_token, "/v2/recovery", start=start)


def list_sleep(access_token: str, *, start: Optional[str] = None) -> List[Dict[str, Any]]:
    return _collect(access_token, "/v2/activity/sleep", start=start)


def list_cycles(access_token: str, *, start: Optional[str] = None) -> List[Dict[str, Any]]:
    return _collect(access_token, "/v2/cycle", start=start)
