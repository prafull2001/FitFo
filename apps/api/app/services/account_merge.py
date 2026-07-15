"""Merge a secondary FitFo profile into the authenticated (target) account."""

from __future__ import annotations

from typing import Any, Dict

from app.services import supabase_db


class AccountMergeError(Exception):
    """Base error for account merge failures."""


class AccountMergeNotFoundError(AccountMergeError):
    """One of the profiles does not exist."""


class AccountMergeSameAccountError(AccountMergeError):
    """Target and source profiles are the same."""


def merge_profiles(
    target_profile_id: str,
    source_profile_id: str,
) -> Dict[str, Any]:
    """
    Move historical data from ``source_profile_id`` into ``target_profile_id``,
    transfer any sign-in identifiers the target lacks, then delete the source
    account. Target profile settings (username, onboarding, avatar, etc.)
    always win.
    """
    target_id = str(target_profile_id or "").strip()
    source_id = str(source_profile_id or "").strip()
    if not target_id or not source_id:
        raise AccountMergeNotFoundError("Profile not found.")
    if target_id == source_id:
        raise AccountMergeSameAccountError("Cannot merge an account into itself.")

    target = supabase_db.get_profile_by_id(target_id)
    source = supabase_db.get_profile_by_id(source_id)
    if target is None or source is None:
        raise AccountMergeNotFoundError("Profile not found.")

    summary = supabase_db.reassign_profile_owned_data(source_id, target_id)
    auth_transfer = _auth_fields_to_transfer(target, source)
    auth_discarded = _auth_fields_discarded(target, source)
    supabase_db.delete_profile(source_id)
    if auth_transfer:
        supabase_db.apply_profile_auth_transfer(target_id, auth_transfer)

    merged_profile = supabase_db.get_profile_by_id(target_id)
    if merged_profile is None:
        raise AccountMergeNotFoundError("Profile not found after merge.")

    return {
        "profile": merged_profile,
        "summary": summary,
        "auth_transferred": sorted(auth_transfer.keys()),
        "auth_discarded": auth_discarded,
        "target_profile_id": target_id,
        "source_profile_id": source_id,
    }


def preview_merge(
    target_profile_id: str,
    source_profile_id: str,
) -> Dict[str, Any]:
    """Describe what a merge would do without mutating data."""
    target_id = str(target_profile_id or "").strip()
    source_id = str(source_profile_id or "").strip()
    if not target_id or not source_id:
        raise AccountMergeNotFoundError("Profile not found.")
    if target_id == source_id:
        raise AccountMergeSameAccountError("Cannot merge an account into itself.")

    target = supabase_db.get_profile_by_id(target_id)
    source = supabase_db.get_profile_by_id(source_id)
    if target is None or source is None:
        raise AccountMergeNotFoundError("Profile not found.")

    auth_transfer = _auth_fields_to_transfer(target, source)
    return {
        "target": _merge_profile_summary(target),
        "source": _merge_profile_summary(source),
        "auth_transferred": sorted(
            k for k in auth_transfer.keys() if k != "password_hash"
        ),
        "auth_discarded": _auth_fields_discarded(target, source),
        "warnings": _merge_warnings(target, source, auth_transfer),
    }


def _merge_profile_summary(profile: Dict[str, Any]) -> Dict[str, Any]:
    email = (profile.get("email") or "").strip() or None
    return {
        "id": str(profile.get("id") or ""),
        "username": profile.get("username"),
        "full_name": profile.get("full_name"),
        "email": email,
        "phone": profile.get("phone"),
        "has_apple": bool(profile.get("apple_user_id")),
        "has_google": bool(profile.get("google_user_id")),
        "has_password": bool(profile.get("password_hash")),
        "created_at": profile.get("created_at"),
    }


def _merge_warnings(
    target: Dict[str, Any],
    source: Dict[str, Any],
    auth_transfer: Dict[str, Any],
) -> list[str]:
    warnings: list[str] = []
    if source.get("apple_user_id") and target.get("apple_user_id"):
        warnings.append(
            "Both accounts have Apple Sign In. The discarded account's Apple ID "
            "will be deleted and will not move to the kept account."
        )
    if source.get("google_user_id") and target.get("google_user_id"):
        warnings.append(
            "Both accounts have Google Sign In. The discarded account's Google ID "
            "will be deleted and will not move to the kept account."
        )
    if source.get("phone") and target.get("phone"):
        warnings.append(
            "Both accounts have a phone number. The discarded account's phone "
            "will be deleted and will not move to the kept account."
        )
    if (
        not target.get("username")
        and source.get("username")
        and "username" not in auth_transfer
    ):
        warnings.append(
            "Kept account has no username; discarded account's username will only "
            "move if the kept account also has no password."
        )
    return warnings


def _auth_fields_to_transfer(
    target: Dict[str, Any],
    source: Dict[str, Any],
) -> Dict[str, Any]:
    """Collect sign-in identifiers from source that target is missing."""
    patch: Dict[str, Any] = {}
    for field in ("phone", "apple_user_id", "google_user_id", "email"):
        if target.get(field):
            continue
        value = source.get(field)
        if isinstance(value, str) and value.strip():
            patch[field] = value.strip()
    if not target.get("password_set_at") and source.get("password_set_at"):
        for field in ("password_hash", "password_set_at", "username"):
            value = source.get(field)
            if value:
                patch[field] = value
    return patch


def _auth_fields_discarded(
    target: Dict[str, Any],
    source: Dict[str, Any],
) -> list[str]:
    """Sign-in fields on source that will be lost because target already has them."""
    discarded: list[str] = []
    for field in ("phone", "apple_user_id", "google_user_id", "email"):
        source_val = source.get(field)
        if not (isinstance(source_val, str) and source_val.strip()):
            continue
        if target.get(field):
            discarded.append(field)
    return discarded
