"""Extra email+password login credentials and recovery access helpers."""

from __future__ import annotations

import secrets
import string
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.services.coaching_auth import hash_password, verify_password
from app.services.supabase_db import (
    ProfileNotFoundError,
    UsernameTakenError,
    add_profile_username_alias,
    get_profile_by_id,
    get_supabase,
    set_profile_password,
    username_handle_is_taken,
)

MAX_LOGIN_CREDENTIALS_PER_PROFILE = 5
_ALIAS_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"
_PASSWORD_ALPHABET = string.ascii_letters + string.digits


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _normalize_email(email: str) -> str:
    return (email or "").strip().lower()


def _normalize_alias(alias: str) -> str:
    return (alias or "").strip().lower().lstrip("@")


def generate_recovery_alias() -> str:
    suffix = "".join(secrets.choice(_ALIAS_ALPHABET) for _ in range(8))
    return f"rcvr_{suffix}"


def generate_recovery_password(length: int = 12) -> str:
    return "".join(secrets.choice(_PASSWORD_ALPHABET) for _ in range(length))


def list_login_credentials(profile_id: str) -> List[Dict[str, Any]]:
    try:
        rows = (
            get_supabase()
            .table("profile_login_credentials")
            .select("id, email, one_time, consumed_at, created_by_admin, created_at")
            .eq("profile_id", profile_id)
            .order("created_at", desc=False)
            .execute()
            .data
            or []
        )
    except Exception:
        return []
    return [
        {
            "id": str(row["id"]),
            "email": row.get("email"),
            "one_time": bool(row.get("one_time")),
            "consumed": bool(row.get("consumed_at")),
            "created_by_admin": bool(row.get("created_by_admin")),
            "created_at": row.get("created_at"),
        }
        for row in rows
    ]


def count_active_login_credentials(profile_id: str) -> int:
    try:
        rows = (
            get_supabase()
            .table("profile_login_credentials")
            .select("id, consumed_at")
            .eq("profile_id", profile_id)
            .execute()
            .data
            or []
        )
    except Exception:
        return 0
    return sum(1 for row in rows if not row.get("consumed_at"))


def add_login_credential(
    profile_id: str,
    *,
    email: str,
    password: str,
    one_time: bool = False,
    created_by_admin: bool = False,
) -> Dict[str, Any]:
    clean_email = _normalize_email(email)
    if not clean_email or "@" not in clean_email:
        raise ValueError("invalid_email")
    clean_password = (password or "").strip()
    if len(clean_password) < 8:
        raise ValueError("password_too_short")

    if count_active_login_credentials(profile_id) >= MAX_LOGIN_CREDENTIALS_PER_PROFILE:
        raise ValueError("login_credentials_limit")

    if get_profile_by_id(profile_id) is None:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")

    inserted = (
        get_supabase()
        .table("profile_login_credentials")
        .insert(
            {
                "profile_id": profile_id,
                "email": clean_email,
                "password_hash": hash_password(clean_password),
                "one_time": one_time,
                "created_by_admin": created_by_admin,
            }
        )
        .execute()
        .data
    )
    if not inserted:
        raise RuntimeError("Failed to create login credential")
    row = inserted[0]
    return {
        "id": str(row["id"]),
        "email": row.get("email"),
        "one_time": bool(row.get("one_time")),
        "consumed": False,
        "created_by_admin": bool(row.get("created_by_admin")),
        "created_at": row.get("created_at"),
        "password_plaintext": clean_password,
    }


def remove_login_credential(profile_id: str, credential_id: str) -> None:
    result = (
        get_supabase()
        .table("profile_login_credentials")
        .delete()
        .eq("id", credential_id)
        .eq("profile_id", profile_id)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError("Login credential not found")


def find_profile_by_login_credential(email: str, password: str) -> Optional[Dict[str, Any]]:
    """Match an extra login credential row (email + password)."""
    clean_email = _normalize_email(email)
    clean_password = password or ""
    if not clean_email or not clean_password:
        return None

    try:
        rows = (
            get_supabase()
            .table("profile_login_credentials")
            .select("id, profile_id, password_hash, one_time, consumed_at")
            .eq("email", clean_email)
            .is_("consumed_at", "null")
            .execute()
            .data
            or []
        )
    except Exception:
        return None

    for row in rows:
        if verify_password(clean_password, row.get("password_hash")):
            profile = get_profile_by_id(str(row["profile_id"]))
            if profile is None:
                return None
            return {
                "profile": profile,
                "credential_id": str(row["id"]),
                "one_time": bool(row.get("one_time")),
            }
    return None


def resolve_profile_id_for_password_reset(email: str) -> Optional[str]:
    """Find a profile that can receive a password reset at ``email``.

    Checks primary ``profiles.email`` first, then active login credentials.
    Returns None when unknown (callers keep the anti-enumeration response).
    """
    clean = _normalize_email(email)
    if not clean or "@" not in clean:
        return None

    from app.services.supabase_db import get_profile_by_email

    profile = get_profile_by_email(clean)
    if profile and profile.get("id"):
        return str(profile["id"])

    try:
        rows = (
            get_supabase()
            .table("profile_login_credentials")
            .select("profile_id")
            .eq("email", clean)
            .is_("consumed_at", "null")
            .order("created_at", desc=False)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        rows = []
    if rows and rows[0].get("profile_id"):
        return str(rows[0]["profile_id"])
    return None


def resolve_password_reset_target(
    *,
    email: Optional[str] = None,
    username: Optional[str] = None,
) -> Optional[Dict[str, str]]:
    """Resolve ``{profile_id, email}`` for a reset request.

    Accepts a primary/credential email, or a username/alias that has an email
    on file. Returns None when nothing can be emailed (anti-enumeration).
    """
    clean_email = _normalize_email(email or "")
    clean_username = _normalize_alias(username or "")

    if clean_email and "@" in clean_email:
        profile_id = resolve_profile_id_for_password_reset(clean_email)
        if not profile_id:
            return None
        return {"profile_id": profile_id, "email": clean_email}

    if not clean_username:
        return None

    from app.services.supabase_db import resolve_profile_id_by_username_or_alias

    profile_id = resolve_profile_id_by_username_or_alias(clean_username)
    if not profile_id:
        return None
    profile = get_profile_by_id(profile_id)
    if profile is None:
        return None

    primary = _normalize_email(str(profile.get("email") or ""))
    if primary and "@" in primary:
        return {"profile_id": profile_id, "email": primary}

    for cred in list_login_credentials(profile_id):
        if cred.get("consumed"):
            continue
        cred_email = _normalize_email(str(cred.get("email") or ""))
        if cred_email and "@" in cred_email:
            return {"profile_id": profile_id, "email": cred_email}
    return None


def profile_owns_reset_email(profile_id: str, email: str) -> bool:
    """True when ``email`` is the profile's primary email or a login credential."""
    clean = _normalize_email(email)
    if not clean or "@" not in clean or not profile_id:
        return False
    profile = get_profile_by_id(profile_id)
    if profile is None:
        return False
    if _normalize_email(str(profile.get("email") or "")) == clean:
        return True
    for cred in list_login_credentials(profile_id):
        if cred.get("consumed"):
            continue
        if _normalize_email(str(cred.get("email") or "")) == clean:
            return True
    return False


def consume_login_credential(credential_id: str) -> None:
    try:
        get_supabase().table("profile_login_credentials").update(
            {"consumed_at": _now_iso()}
        ).eq("id", credential_id).execute()
    except Exception:
        pass


def consume_username_alias(alias_id: str) -> None:
    try:
        get_supabase().table("profile_username_aliases").update(
            {"consumed_at": _now_iso()}
        ).eq("id", alias_id).execute()
    except Exception:
        pass


def resolve_active_alias(alias: str) -> Optional[Dict[str, Any]]:
    clean = _normalize_alias(alias)
    if not clean:
        return None
    try:
        rows = (
            get_supabase()
            .table("profile_username_aliases")
            .select("id, profile_id, alias, one_time, consumed_at")
            .eq("alias", clean)
            .is_("consumed_at", "null")
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        return None
    return rows[0] if rows else None


def list_username_aliases(profile_id: str) -> List[Dict[str, Any]]:
    from app.services.supabase_db import list_profile_username_aliases

    rows = list_profile_username_aliases(profile_id)
    try:
        full_rows = (
            get_supabase()
            .table("profile_username_aliases")
            .select("id, alias, created_at, one_time, consumed_at, created_by_admin")
            .eq("profile_id", profile_id)
            .order("created_at", desc=False)
            .execute()
            .data
            or []
        )
    except Exception:
        return rows
    return [
        {
            "id": str(row["id"]),
            "alias": row.get("alias"),
            "created_at": row.get("created_at"),
            "one_time": bool(row.get("one_time")),
            "consumed": bool(row.get("consumed_at")),
            "created_by_admin": bool(row.get("created_by_admin")),
        }
        for row in full_rows
    ]


def add_recovery_alias(
    profile_id: str,
    *,
    alias: Optional[str] = None,
    one_time: bool = True,
) -> Dict[str, Any]:
    clean = _normalize_alias(alias) if alias else generate_recovery_alias()
    if username_handle_is_taken(clean):
        if alias:
            raise UsernameTakenError("Username is already taken")
        clean = generate_recovery_alias()
        attempts = 0
        while username_handle_is_taken(clean) and attempts < 8:
            clean = generate_recovery_alias()
            attempts += 1
        if username_handle_is_taken(clean):
            raise UsernameTakenError("Could not allocate a recovery alias")

    supa = get_supabase()
    inserted = (
        supa.table("profile_username_aliases")
        .insert(
            {
                "profile_id": profile_id,
                "alias": clean,
                "one_time": one_time,
                "created_by_admin": True,
            }
        )
        .execute()
        .data
    )
    if not inserted:
        raise RuntimeError("Failed to create recovery alias")
    row = inserted[0]
    return {
        "id": str(row["id"]),
        "alias": row.get("alias"),
        "one_time": bool(row.get("one_time")),
        "consumed": False,
        "created_by_admin": True,
        "created_at": row.get("created_at"),
    }


def generate_temp_recovery_access(profile_id: str) -> Dict[str, Any]:
    """Mint a random @alias + password pair for one-time athlete recovery."""
    profile = get_profile_by_id(profile_id)
    if profile is None:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")

    password = generate_recovery_password()
    alias_row = add_recovery_alias(profile_id, one_time=True)
    set_profile_password(profile_id, password)

    email = _normalize_email(str(profile.get("email") or ""))
    credential = None
    if email and "@" in email and count_active_login_credentials(profile_id) < MAX_LOGIN_CREDENTIALS_PER_PROFILE:
        try:
            credential = add_login_credential(
                profile_id,
                email=email,
                password=password,
                one_time=True,
                created_by_admin=True,
            )
        except Exception:
            # Alias + profile password are enough for recovery; extra email
            # credential is optional (table may not exist yet in some envs).
            credential = None

    return {
        "alias": alias_row["alias"],
        "password": password,
        "one_time": True,
        "login_handles": [f"@{alias_row['alias']}", email] if email else [f"@{alias_row['alias']}"],
        "alias_id": alias_row["id"],
        "credential_id": credential["id"] if credential else None,
        "login_hint": (
            f"Log in with @{alias_row['alias']} + password"
            + (f", or {email} + password." if email else ".")
            + " Then open Settings → Sign-in methods to set up permanent access."
        ),
    }
