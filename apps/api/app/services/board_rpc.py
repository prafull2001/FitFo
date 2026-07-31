"""Fail-fast caller for admin ``board_*`` SQL RPCs.

These functions scan large slices of product history. When they hit Postgres
``statement_timeout`` (57014) they still occupy a PostgREST pool slot until
cancel, which starves the rest of the app (and the SQL Editor).

This module:
* aborts the HTTP wait after ``BOARD_RPC_TIMEOUT_SECONDS`` so the API does not
  sit on a hung pool slot for the full Postgres cancel window
* opens a per-function circuit after a timeout so warm/refresh/admin retries
  cannot immediately re-hammer the database
"""

from __future__ import annotations

import logging
import os
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Mapping, Optional

import httpx
from dotenv import load_dotenv

_LOG = logging.getLogger(__name__)

# Client-side abort. Shorter than typical statement_timeout so we free the
# worker before Postgres finishes cancelling a runaway scan.
BOARD_RPC_TIMEOUT_SECONDS = float(os.environ.get("BOARD_RPC_TIMEOUT_SECONDS") or 12.0)
BOARD_RPC_CONNECT_SECONDS = 5.0
# After a timeout, refuse further calls to that RPC for this long.
BOARD_RPC_CIRCUIT_SECONDS = float(os.environ.get("BOARD_RPC_CIRCUIT_SECONDS") or 900.0)

_lock = threading.Lock()
_circuits: Dict[str, float] = {}


class BoardRpcError(RuntimeError):
    """Board RPC failed (timeout, HTTP error, or open circuit)."""


class BoardRpcTimeout(BoardRpcError):
    """Client or Postgres statement timeout."""


class BoardRpcCircuitOpen(BoardRpcError):
    """Skipped because this RPC recently timed out."""


@dataclass(frozen=True)
class BoardRpcResult:
    data: Any


def _load_env_if_missing() -> None:
    url = (os.environ.get("SUPABASE_URL") or "").strip()
    key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    if url and key:
        return
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=True)


def _normalize_supabase_url(url: str) -> str:
    clean = url.strip().rstrip("/")
    for suffix in ("/rest/v1", "/auth/v1", "/storage/v1"):
        if clean.endswith(suffix):
            clean = clean[: -len(suffix)]
            break
    return clean.rstrip("/")


def _credentials() -> tuple[str, str]:
    _load_env_if_missing()
    url = _normalize_supabase_url(os.environ.get("SUPABASE_URL") or "")
    key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    if not url or not key:
        raise BoardRpcError("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not configured")
    return url, key


def circuit_open_until(fn_name: str) -> Optional[float]:
    """Monotonic deadline while the circuit is open, else None."""
    with _lock:
        until = _circuits.get(fn_name)
    if until is None:
        return None
    if time.monotonic() >= until:
        with _lock:
            _circuits.pop(fn_name, None)
        return None
    return until


def open_circuit(fn_name: str, *, seconds: Optional[float] = None) -> None:
    ttl = BOARD_RPC_CIRCUIT_SECONDS if seconds is None else float(seconds)
    with _lock:
        _circuits[fn_name] = time.monotonic() + max(1.0, ttl)
    _LOG.warning(
        "board RPC circuit open fn=%s for %.0fs (timeout / statement cancel)",
        fn_name,
        ttl,
    )


def clear_circuits() -> None:
    """Test helper."""
    with _lock:
        _circuits.clear()


def is_timeout_error(exc: BaseException | str) -> bool:
    blob = str(exc).lower()
    if "57014" in blob or "statement timeout" in blob or "canceling statement" in blob:
        return True
    if "timed out" in blob or "timeout" in blob:
        # Circuit-open messages also contain "timeout"; treat as non-retryable.
        return True
    return False


def call(fn_name: str, params: Mapping[str, Any] | None = None) -> BoardRpcResult:
    """POST ``/rest/v1/rpc/<fn_name>`` with a short timeout. Never retries."""
    clean = (fn_name or "").strip()
    if not clean:
        raise BoardRpcError("board RPC name is required")

    until = circuit_open_until(clean)
    if until is not None:
        remaining = max(0, int(until - time.monotonic()))
        raise BoardRpcCircuitOpen(
            f"{clean} circuit open ({remaining}s remaining) after recent timeout"
        )

    base, key = _credentials()
    url = f"{base}/rest/v1/rpc/{clean}"
    headers = {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
        "Accept": "application/json",
        "Prefer": "return=representation",
    }
    body: Dict[str, Any] = dict(params or {})
    timeout = httpx.Timeout(BOARD_RPC_TIMEOUT_SECONDS, connect=BOARD_RPC_CONNECT_SECONDS)

    try:
        with httpx.Client(timeout=timeout, http2=False) as client:
            resp = client.post(url, json=body, headers=headers)
    except httpx.TimeoutException as exc:
        open_circuit(clean)
        raise BoardRpcTimeout(
            f"{clean} client timeout after {BOARD_RPC_TIMEOUT_SECONDS:.0f}s"
        ) from exc
    except httpx.HTTPError as exc:
        if is_timeout_error(exc):
            open_circuit(clean)
            raise BoardRpcTimeout(f"{clean} transport timeout: {exc}") from exc
        raise BoardRpcError(f"{clean} transport error: {exc}") from exc

    if resp.status_code >= 400:
        detail = (resp.text or "")[:500]
        if is_timeout_error(detail) or resp.status_code == 57014:
            open_circuit(clean)
            raise BoardRpcTimeout(f"{clean} Postgres timeout: {detail}")
        raise BoardRpcError(f"{clean} HTTP {resp.status_code}: {detail}")

    if not resp.content:
        return BoardRpcResult(data=None)

    try:
        return BoardRpcResult(data=resp.json())
    except ValueError as exc:
        raise BoardRpcError(f"{clean} returned non-JSON body") from exc
