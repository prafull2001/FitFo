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
import secrets
from typing import Any, Dict, Optional

from fastapi import Header, HTTPException

from app.services.coaching_db import get_coaching_supabase

_PBKDF2_ITERATIONS = 200_000
_UUID_RE_OK = lambda s: bool(s) and len(s) >= 32  # noqa: E731 (cheap sanity, not validation)


def _sha256_hex(message: str) -> str:
    return hashlib.sha256(message.encode("utf-8")).hexdigest()


# ── Coach email + password ──────────────────────────────────────────────
# Stored on coaching_coaches.password_hash as "pbkdf2:<iter>:<salt_hex>:<hash_hex>"
# (same shape the coaching client auth uses), verified with a constant-time compare.


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    derived = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, _PBKDF2_ITERATIONS)
    return f"pbkdf2:{_PBKDF2_ITERATIONS}:{salt.hex()}:{derived.hex()}"


def verify_password(password: str, stored: Optional[str]) -> bool:
    if not password or not stored:
        return False
    try:
        scheme, iter_s, salt_hex, hash_hex = stored.split(":")
        if scheme != "pbkdf2":
            return False
        derived = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), int(iter_s)
        )
        return hmac.compare_digest(derived.hex(), hash_hex)
    except Exception:
        return False


# ── Coach session token (HMAC of coach_id) ──────────────────────────────
# Minted on email/password login, sent back as the X-Coach-Token header.


def _coach_token_secret() -> str:
    # Prefer an explicit secret; fall back to the always-present service-role key
    # so token signing works without extra config. Server-only, never shipped.
    return _env("COACHING_TOKEN_SECRET") or _env("SUPABASE_SERVICE_ROLE_KEY")


def _coach_token_sig(coach_id: str) -> str:
    return hmac.new(
        _coach_token_secret().encode("utf-8"), coach_id.encode("utf-8"), hashlib.sha256
    ).hexdigest()


def mint_coach_token(coach_id: str) -> str:
    return f"{coach_id}.{_coach_token_sig(coach_id)}"


def verify_coach_token(token: Optional[str]) -> Optional[str]:
    """Return the coach_id if the token's HMAC checks out, else None."""
    if not token or "." not in token or not _coach_token_secret():
        return None
    coach_id, _, sig = token.partition(".")
    if not _UUID_RE_OK(coach_id) or not sig:
        return None
    return coach_id if hmac.compare_digest(sig, _coach_token_sig(coach_id)) else None


def authenticate_coach(identifier: str, password: str) -> Optional[Dict[str, Any]]:
    """Verify a coach by email or handle + password. Returns the coach row or None."""
    raw = (identifier or "").strip()
    if not raw or not password:
        return None

    select_cols = (
        "id, name, handle, email, brand_name, photo_url, onboarded_at, "
        "password_hash, active"
    )
    try:
        supa = get_coaching_supabase()
        rows: list = []
        if "@" in raw:
            res = (
                supa.table("coaching_coaches")
                .select(select_cols)
                .eq("active", True)
                .ilike("email", raw.lower())
                .limit(1)
                .execute()
            )
            rows = res.data or []
        else:
            # Same normalization as storefront / signup handles.
            from app.services.coaching_public import normalize_handle

            handle = normalize_handle(raw)
            if not handle:
                return None
            res = (
                supa.table("coaching_coaches")
                .select(select_cols)
                .eq("active", True)
                .eq("handle", handle)
                .limit(1)
                .execute()
            )
            rows = res.data or []
    except Exception:
        return None
    if not rows:
        return None
    coach = rows[0]
    if not verify_password(password, coach.get("password_hash")):
        return None
    return coach


def coach_by_id(coach_id: str) -> Optional[Dict[str, Any]]:
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("id, handle, email, tiktok_url")
            .eq("id", coach_id)
            .eq("active", True)
            .limit(1)
            .execute()
        )
        rows = res.data or []
        return rows[0] if rows else None
    except Exception:
        return None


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
    x_coach_token: str = Header(default="", alias="X-Coach-Token"),
    x_coach_passcode: str = Header(default="", alias="X-Coach-Passcode"),
) -> Dict[str, Any]:
    """FastAPI dependency: authenticate a coach request and return ``{id, handle}``.

    Primary path is the email/password session token (X-Coach-Token). For
    backward compatibility it also accepts an env passcode (Jacob/Nuno/demo/
    shared) or a DB per-coach passcode via X-Coach-Passcode.
    """
    # Email/password session token first.
    token_coach_id = verify_coach_token((x_coach_token or "").strip())
    if token_coach_id:
        coach = coach_by_id(token_coach_id)
        if coach:
            return coach
        raise HTTPException(status_code=401, detail="unauthorized_coach")

    passcode = (x_coach_passcode or "").strip()

    coach: Optional[Dict[str, Any]] = None
    if _env_passcode_matches(passcode):
        coach = coach_from_request(passcode)
    else:
        coach = coach_by_passcode_hash(passcode)

    if coach:
        return coach

    # No valid token or passcode → unauthenticated. The dashboard shows its
    # email/password sign-in on a 401.
    raise HTTPException(status_code=401, detail="unauthorized_coach")
