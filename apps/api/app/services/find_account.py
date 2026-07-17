"""Public account recovery lookup — many ways in, masked ways out.

Resolves a profile from email, username/alias, phone, or name, then returns
which sign-in paths exist without exposing raw contact details.
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Literal, Optional

from app.services import profile_login_credentials, supabase_db

FindChannel = Literal["auto", "email", "username", "phone", "name"]

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_USERNAME_RE = re.compile(r"^[a-z0-9](?:[a-z0-9_]{1,18}[a-z0-9])$")
_PHONE_DIGIT_RE = re.compile(r"\D+")
_NAME_SAFE_RE = re.compile(r"[^a-zA-Z0-9\s\-'.]")


def mask_email(email: str) -> str:
    clean = (email or "").strip().lower()
    if "@" not in clean:
        return "***"
    local, _, domain = clean.partition("@")
    if len(local) <= 1:
        masked_local = "*"
    elif len(local) == 2:
        masked_local = f"{local[0]}*"
    else:
        masked_local = f"{local[0]}***{local[-1]}"
    return f"{masked_local}@{domain}"


def mask_phone(phone: str) -> str:
    digits = _PHONE_DIGIT_RE.sub("", phone or "")
    if len(digits) < 4:
        return "••••"
    return f"••••{digits[-4:]}"


def mask_username(username: str) -> str:
    clean = (username or "").strip().lower()
    if not clean:
        return ""
    if len(clean) <= 2:
        return f"{clean[0]}*"
    if len(clean) <= 4:
        return f"{clean[:2]}**"
    return f"{clean[:2]}***{clean[-1]}"


def detect_channel(query: str) -> FindChannel:
    raw = (query or "").strip()
    if not raw:
        return "auto"
    if "@" in raw and _EMAIL_RE.match(raw.lower()):
        return "email"
    digits = _PHONE_DIGIT_RE.sub("", raw)
    if len(digits) >= 7 and (raw.startswith("+") or sum(c.isdigit() for c in raw) >= 7):
        return "phone"
    cleaned_username = raw.lstrip("@").strip().lower()
    if _USERNAME_RE.match(cleaned_username):
        return "username"
    if " " in raw or len(raw) >= 4:
        return "name"
    return "username"


def _profile_email(profile: Dict[str, Any]) -> Optional[str]:
    primary = (profile.get("email") or "").strip().lower()
    if primary and "@" in primary:
        return primary
    profile_id = str(profile.get("id") or "")
    if not profile_id:
        return None
    for cred in profile_login_credentials.list_login_credentials(profile_id):
        if cred.get("consumed"):
            continue
        cred_email = str(cred.get("email") or "").strip().lower()
        if cred_email and "@" in cred_email:
            return cred_email
    return None


def _build_paths(profile: Dict[str, Any]) -> List[Dict[str, str]]:
    paths: List[Dict[str, str]] = []
    phone = (profile.get("phone") or "").strip()
    email = _profile_email(profile)
    username = (profile.get("username") or "").strip().lower()
    has_password = bool(profile.get("password_set_at"))
    apple = bool(profile.get("apple_user_id"))
    google = bool(profile.get("google_user_id"))

    if phone:
        paths.append(
            {
                "method": "phone",
                "action": "phone_otp",
                "label": "Text me a login code",
                "detail": f"Phone ending in {mask_phone(phone)}",
            }
        )
    if email and has_password:
        paths.append(
            {
                "method": "email",
                "action": "email_password",
                "label": "Sign in with email + password",
                "detail": mask_email(email),
            }
        )
    if username and has_password:
        paths.append(
            {
                "method": "username",
                "action": "username_password",
                "label": "Sign in with username + password",
                "detail": f"@{username}",
            }
        )
    if email:
        paths.append(
            {
                "method": "password_reset",
                "action": "password_reset",
                "label": "Email me a password reset",
                "detail": mask_email(email),
            }
        )
    if apple:
        paths.append(
            {
                "method": "apple",
                "action": "apple",
                "label": "Continue with Apple",
                "detail": "Same Apple ID you used before",
            }
        )
    if google:
        paths.append(
            {
                "method": "google",
                "action": "google",
                "label": "Continue with Google",
                "detail": "Same Google account you used before",
            }
        )
    if not paths:
        paths.append(
            {
                "method": "support",
                "action": "support",
                "label": "Contact support",
                "detail": "We'll help you get back in",
            }
        )
    return paths


def _match_from_profile(
    profile: Dict[str, Any],
    *,
    matched_via: str,
    reveal_username: bool,
) -> Dict[str, Any]:
    username = (profile.get("username") or "").strip().lower() or None
    full_name = (profile.get("full_name") or "").strip() or None
    return {
        "matched_via": matched_via,
        "username": username if reveal_username else (mask_username(username) if username else None),
        "username_exact": username if reveal_username else None,
        "name_hint": full_name,
        "avatar_url": (profile.get("avatar_url") or None),
        "paths": _build_paths(profile),
    }


def _resolve_by_email(query: str) -> Optional[Dict[str, Any]]:
    clean = query.strip().lower()
    profile_id = profile_login_credentials.resolve_profile_id_for_password_reset(clean)
    if not profile_id:
        return None
    return supabase_db.get_profile_by_id(profile_id)


def _resolve_by_username(query: str) -> Optional[Dict[str, Any]]:
    clean = query.lstrip("@").strip().lower()
    if not clean:
        return None
    profile_id = supabase_db.resolve_profile_id_by_username_or_alias(clean)
    if not profile_id:
        return None
    return supabase_db.get_profile_by_id(profile_id)


def _resolve_by_phone(query: str, *, country_code: Optional[str] = None) -> Optional[Dict[str, Any]]:
    raw = (query or "").strip()
    if not raw:
        return None
    try:
        if country_code and not raw.startswith("+"):
            normalized = supabase_db.normalize_phone_number(
                raw, country_code=country_code
            )
            return supabase_db.get_profile_by_phone(normalized)
    except ValueError:
        pass
    try:
        return supabase_db.get_profile_by_phone(raw)
    except ValueError:
        return None


def _search_by_name(query: str, *, limit: int = 5) -> List[Dict[str, Any]]:
    clean = _NAME_SAFE_RE.sub("", (query or "").strip())
    clean = re.sub(r"\s+", " ", clean).strip()
    if len(clean) < 3:
        return []
    # Escape PostgREST filter wildcards in user input.
    escaped = clean.replace("%", "").replace(",", " ").replace(".", " ")
    if len(escaped) < 3:
        return []
    try:
        rows = (
            supabase_db.get_supabase()
            .table("profiles")
            .select(
                "id, username, full_name, avatar_url, phone, email, "
                "apple_user_id, google_user_id, password_set_at"
            )
            .ilike("full_name", f"%{escaped}%")
            .order("created_at", desc=True)
            .limit(limit)
            .execute()
            .data
            or []
        )
    except Exception:
        return []
    return [row for row in rows if row.get("id")]


def find_accounts(
    *,
    query: str,
    channel: FindChannel = "auto",
    country_code: Optional[str] = None,
) -> Dict[str, Any]:
    raw = (query or "").strip()
    if len(raw) < 2:
        return {
            "found": False,
            "matched_via": None,
            "matches": [],
            "message": "Enter a little more so we can search.",
        }

    resolved_channel: FindChannel = detect_channel(raw) if channel == "auto" else channel
    matches: List[Dict[str, Any]] = []

    if resolved_channel == "email":
        profile = _resolve_by_email(raw)
        if profile:
            matches.append(
                _match_from_profile(profile, matched_via="email", reveal_username=True)
            )
    elif resolved_channel == "username":
        profile = _resolve_by_username(raw)
        if profile:
            matches.append(
                _match_from_profile(
                    profile, matched_via="username", reveal_username=True
                )
            )
    elif resolved_channel == "phone":
        profile = _resolve_by_phone(raw, country_code=country_code)
        if profile:
            matches.append(
                _match_from_profile(profile, matched_via="phone", reveal_username=True)
            )
    elif resolved_channel == "name":
        for profile in _search_by_name(raw):
            matches.append(
                _match_from_profile(profile, matched_via="name", reveal_username=True)
            )

    if not matches:
        return {
            "found": False,
            "matched_via": resolved_channel,
            "matches": [],
            "message": (
                "No account matched that. Try another detail — email, @username, "
                "phone, or the name on the account."
            ),
        }

    return {
        "found": True,
        "matched_via": resolved_channel,
        "matches": matches,
        "message": (
            "We found a match. Pick any way back in — you don't have to remember "
            "which one you used originally."
            if len(matches) == 1
            else f"We found {len(matches)} possible accounts. Pick yours, then a way back in."
        ),
    }
