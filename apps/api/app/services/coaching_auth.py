"""Coaching auth — coach passcode model, ported from
apps/coaching/app/supabase/functions/_shared/auth.ts.

Two env paths (Jacob / Nuno / demo / shared) plus a DB-backed per-coach
passcode (coaching_coaches.passcode_hash = sha256 hex of the raw passcode) so a
new coach is just a row, no code edit. Exposes a FastAPI dependency,
`require_coach`, that authenticates the X-Coach-Passcode header and returns the
resolved coach ``{id, handle}``.
"""

from __future__ import annotations

import hashlib
import hmac
import os
from typing import Any, Dict, Optional

from fastapi import Header, HTTPException

from app.services.coaching_db import get_coaching_supabase


def _sha256_hex(message: str) -> str:
    return hashlib.sha256(message.encode("utf-8")).hexdigest()


def _eq(a: str, b: str) -> bool:
    """Constant-time compare; only a true match for non-empty equal strings."""
    if not a or not b:
        return False
    return hmac.compare_digest(a, b)


def _env(name: str) -> str:
    return (os.environ.get(name) or "").strip()


def _configured_env_passcodes() -> Dict[str, str]:
    return {
        "jacob": _env("JACOB_COACH_PASSCODE") or _env("JACOB_PASSCODE"),
        "nuno": _env("NUNO_COACH_PASSCODE"),
        "demo": _env("DEMO_PASSCODE"),
        "shared": _env("COACH_PASSCODE"),
    }


def _any_env_passcode_configured() -> bool:
    return any(_configured_env_passcodes().values())


def resolve_coach_handle_from_passcode(passcode: str) -> Optional[str]:
    """Map a passcode to a specific coach handle (jacob/nuno/demo), or None for
    the shared/legacy passcode."""
    env = _configured_env_passcodes()
    if _eq(passcode, env["jacob"]):
        return "jacob"
    if _eq(passcode, env["nuno"]):
        return "nuno"
    if _eq(passcode, env["demo"]):
        return "demo"
    return None


def _env_passcode_matches(passcode: str) -> bool:
    return any(_eq(passcode, v) for v in _configured_env_passcodes().values())


def coach_by_passcode_hash(passcode: str) -> Optional[Dict[str, Any]]:
    if not passcode:
        return None
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("id, handle")
            .eq("passcode_hash", _sha256_hex(passcode))
            .eq("active", True)
            .limit(1)
            .execute()
        )
        rows = res.data or []
        return rows[0] if rows else None
    except Exception:
        return None


def active_coach() -> Optional[Dict[str, Any]]:
    """First active named coach (prefer real rows over the legacy 'coach' seed)."""
    supa = get_coaching_supabase()
    try:
        named = (
            supa.table("coaching_coaches")
            .select("id, handle")
            .eq("active", True)
            .neq("handle", "coach")
            .order("created_at", desc=False)
            .limit(1)
            .execute()
        )
        if named.data:
            return named.data[0]
        any_active = (
            supa.table("coaching_coaches")
            .select("id, handle")
            .eq("active", True)
            .order("created_at", desc=False)
            .limit(1)
            .execute()
        )
        return any_active.data[0] if any_active.data else None
    except Exception:
        return None


def coach_from_request(passcode: str) -> Optional[Dict[str, Any]]:
    """Resolve the actual coach for an authenticated request: per-handle passcode
    → that coach; demo stays sandboxed; else DB-hash; else the active coach."""
    handle = resolve_coach_handle_from_passcode(passcode)
    if handle:
        try:
            res = (
                get_coaching_supabase()
                .table("coaching_coaches")
                .select("id, handle")
                .eq("handle", handle)
                .eq("active", True)
                .limit(1)
                .execute()
            )
            if res.data:
                return res.data[0]
        except Exception:
            pass
    by_hash = coach_by_passcode_hash(passcode)
    if by_hash:
        return by_hash
    return active_coach()


def require_coach(
    x_coach_passcode: str = Header(default="", alias="X-Coach-Passcode"),
) -> Dict[str, Any]:
    """FastAPI dependency: authenticate a coach request and return ``{id, handle}``.

    Accepts an env passcode (Jacob/Nuno/demo/shared) or a DB per-coach passcode.
    """
    passcode = (x_coach_passcode or "").strip()

    coach: Optional[Dict[str, Any]] = None
    if _env_passcode_matches(passcode):
        coach = coach_from_request(passcode)
    else:
        coach = coach_by_passcode_hash(passcode)

    if coach:
        return coach

    # Mirror the edge fn: a total lack of configured passcodes is a 500
    # (refuse rather than run open); otherwise the passcode was simply wrong.
    if not _any_env_passcode_configured() and coach_by_passcode_hash(passcode) is None:
        # Distinguish "nothing configured at all" from "bad passcode" only when
        # no env passcodes exist AND the header didn't match a DB coach.
        if not passcode:
            raise HTTPException(status_code=500, detail="coach_passcode_not_configured")
    raise HTTPException(status_code=401, detail="unauthorized_coach")
