"""Flat admin routes for athlete account recovery (avoids nested path 404s)."""

from __future__ import annotations

import re
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.routers.admin_users import (
    _admin_auth_summary,
    _admin_profile_view,
    _admin_recovery_response,
    _load_profile_row,
)
from app.services import jwt_auth, profile_login_credentials, supabase_db
from app.services.profile_login_credentials import MAX_LOGIN_CREDENTIALS_PER_PROFILE

router = APIRouter(prefix="/admin/users/recovery", tags=["admin-user-recovery"])

_USERNAME_RE = re.compile(r"^[a-z0-9](?:[a-z0-9_]{1,18}[a-z0-9])$")


class UserIdRequest(BaseModel):
    user_id: str = Field(..., min_length=1)


class SetPasswordRequest(BaseModel):
    user_id: str = Field(..., min_length=1)
    password: str = Field(..., min_length=8, max_length=128)


class PatchIdentityRequest(BaseModel):
    user_id: str = Field(..., min_length=1)
    email: Optional[str] = Field(default=None, max_length=320)
    phone: Optional[str] = Field(default=None, max_length=32)
    username: Optional[str] = Field(default=None, max_length=40)


class AddAliasRequest(BaseModel):
    user_id: str = Field(..., min_length=1)
    alias: Optional[str] = Field(default=None, max_length=40)


class RemoveAliasRequest(BaseModel):
    user_id: str = Field(..., min_length=1)
    alias_id: str = Field(..., min_length=1)


class AddLoginCredentialRequest(BaseModel):
    user_id: str = Field(..., min_length=1)
    email: str = Field(..., min_length=3, max_length=320)
    password: str = Field(..., min_length=8, max_length=128)
    one_time: bool = False


class RemoveLoginCredentialRequest(BaseModel):
    user_id: str = Field(..., min_length=1)
    credential_id: str = Field(..., min_length=1)


class MergeAccountsRequest(BaseModel):
    target_user_id: str = Field(..., min_length=1)
    source_user_id: str = Field(..., min_length=1)
    confirm: bool = False


def _subscription_hint(user_id: str) -> Dict[str, Any]:
    """Lightweight billing snapshot for merge preview."""
    try:
        from app.services.supabase_db import get_supabase

        supa = get_supabase()
        sub_rows = (
            supa.table("subscription_state")
            .select("status, product_id, current_period_end_at, last_event_at")
            .eq("user_id", user_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        rc_rows = (
            supa.table("revenuecat_users")
            .select("subscription_status, product_id, expires_at")
            .eq("supabase_user_id", user_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        sub = sub_rows[0] if sub_rows else None
        rc = rc_rows[0] if rc_rows else None
        status = None
        if sub and sub.get("status"):
            status = str(sub["status"])
        elif rc and rc.get("subscription_status"):
            status = str(rc["subscription_status"])
        return {
            "status": status,
            "product_id": (sub or {}).get("product_id")
            or (rc or {}).get("product_id"),
            "has_subscription_state": bool(sub),
            "has_revenuecat_user": bool(rc),
        }
    except Exception:
        return {
            "status": None,
            "product_id": None,
            "has_subscription_state": False,
            "has_revenuecat_user": False,
        }


@router.post("/merge-preview", dependencies=[Depends(require_admin_users_access)])
def recovery_merge_preview(body: MergeAccountsRequest) -> Dict[str, Any]:
    from app.services import account_merge

    try:
        preview = account_merge.preview_merge(body.target_user_id, body.source_user_id)
        preview["target"]["subscription"] = _subscription_hint(body.target_user_id)
        preview["source"]["subscription"] = _subscription_hint(body.source_user_id)
        target_status = str(
            (preview["target"]["subscription"] or {}).get("status") or ""
        ).lower()
        source_status = str(
            (preview["source"]["subscription"] or {}).get("status") or ""
        ).lower()
        paid = {"active", "trialing", "cancelled"}
        if source_status in paid and target_status not in paid:
            preview["warnings"].append(
                "Discarded account looks paid and kept account does not. "
                "Swap direction so the paid account is kept — RevenueCat stays "
                "tied to that profile UUID."
            )
        return {"ok": True, **preview}
    except account_merge.AccountMergeSameAccountError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except account_merge.AccountMergeNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/merge", dependencies=[Depends(require_admin_users_access)])
def recovery_merge_accounts(body: MergeAccountsRequest) -> Dict[str, Any]:
    """Merge source into target (admin). Target settings win; source is deleted."""
    from app.services import account_merge

    if not body.confirm:
        raise HTTPException(
            status_code=422,
            detail="confirm_required",
        )

    try:
        result = account_merge.merge_profiles(body.target_user_id, body.source_user_id)
        profile = result["profile"]
        summary = result.get("summary") or {}
        return {
            "ok": True,
            "message": (
                "Accounts merged. Kept account settings were preserved; "
                "sign-in methods and history from the discarded account were imported."
            ),
            "profile": _admin_profile_view(profile),
            "auth": _admin_auth_summary(profile),
            "summary": summary,
            "auth_transferred": result.get("auth_transferred") or [],
            "auth_discarded": result.get("auth_discarded") or [],
            "target_user_id": body.target_user_id,
            "source_user_id": body.source_user_id,
        }
    except account_merge.AccountMergeSameAccountError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except account_merge.AccountMergeNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to merge accounts: {exc}"
        ) from exc


@router.post("/set-password", dependencies=[Depends(require_admin_users_access)])
def recovery_set_password(body: SetPasswordRequest) -> Dict[str, Any]:
    try:
        supabase_db.set_profile_password(body.user_id, body.password)
        profile = _load_profile_row(body.user_id)
        return _admin_recovery_response(profile)
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="User not found") from exc
    except ValueError as exc:
        if str(exc) == "password_too_short":
            raise HTTPException(status_code=422, detail="password_too_short") from exc
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/send-password-reset", dependencies=[Depends(require_admin_users_access)])
def recovery_send_password_reset(body: UserIdRequest) -> Dict[str, Any]:
    from app.services import athlete_emails

    profile = _load_profile_row(body.user_id)
    email = (profile.get("email") or "").strip().lower()
    if not email or "@" not in email or supabase_db.is_placeholder_profile_email(email):
        raise HTTPException(status_code=422, detail="email_required")

    try:
        supabase_db.stamp_profile_password_reset(body.user_id)
        reset_token = jwt_auth.create_password_reset_token(
            subject=body.user_id,
            email=email,
        )
        sent = athlete_emails.send_password_reset_email(
            to_email=email,
            reset_token=reset_token,
            full_name=str(profile.get("full_name") or ""),
        )
        if not sent:
            raise HTTPException(status_code=502, detail="reset_email_failed")
        return {
            "ok": True,
            "email": email,
            "message": f"Password reset link sent to {email}.",
        }
    except jwt_auth.JwtNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.patch("/identity", dependencies=[Depends(require_admin_users_access)])
def recovery_patch_identity(body: PatchIdentityRequest) -> Dict[str, Any]:
    if body.email is None and body.phone is None and body.username is None:
        raise HTTPException(status_code=422, detail="no_fields")

    _load_profile_row(body.user_id)
    try:
        if body.email is not None:
            supabase_db.update_profile_email(body.user_id, email=body.email)
        if body.phone is not None:
            supabase_db.admin_update_profile_phone(body.user_id, phone=body.phone)
        if body.username is not None:
            clean = body.username.strip().lower().lstrip("@")
            if not _USERNAME_RE.fullmatch(clean):
                raise HTTPException(status_code=422, detail="invalid_username")
            supabase_db.update_profile_username(body.user_id, username=clean)
    except supabase_db.EmailInUseError as exc:
        raise HTTPException(status_code=409, detail="email_in_use") from exc
    except supabase_db.UsernameTakenError as exc:
        raise HTTPException(status_code=409, detail="username_taken") from exc
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="User not found") from exc
    except ValueError as exc:
        code = str(exc)
        if code in {"invalid_email", "invalid_phone", "phone_in_use"}:
            raise HTTPException(status_code=422, detail=code) from exc
        raise HTTPException(status_code=400, detail=code) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    profile = _load_profile_row(body.user_id)
    return _admin_recovery_response(profile)


@router.post("/add-alias", dependencies=[Depends(require_admin_users_access)])
def recovery_add_alias(body: AddAliasRequest) -> Dict[str, Any]:
    _load_profile_row(body.user_id)
    try:
        if body.alias and body.alias.strip():
            clean = body.alias.strip().lower().lstrip("@")
            if not _USERNAME_RE.fullmatch(clean):
                raise HTTPException(status_code=422, detail="invalid_username")
            alias = profile_login_credentials.add_recovery_alias(
                body.user_id,
                alias=clean,
                one_time=False,
            )
        else:
            alias = profile_login_credentials.add_recovery_alias(body.user_id, one_time=False)
        profile = _load_profile_row(body.user_id)
        return {**_admin_recovery_response(profile), "added_alias": alias}
    except supabase_db.UsernameTakenError as exc:
        raise HTTPException(status_code=409, detail="username_taken") from exc
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="User not found") from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/remove-alias", dependencies=[Depends(require_admin_users_access)])
def recovery_remove_alias(body: RemoveAliasRequest) -> Dict[str, Any]:
    try:
        supabase_db.remove_profile_username_alias(body.user_id, body.alias_id)
        profile = _load_profile_row(body.user_id)
        return _admin_recovery_response(profile)
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="alias_not_found") from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/generate-temp-access", dependencies=[Depends(require_admin_users_access)])
def recovery_generate_temp_access(body: UserIdRequest) -> Dict[str, Any]:
    try:
        kit = profile_login_credentials.generate_temp_recovery_access(body.user_id)
        profile = _load_profile_row(body.user_id)
        return {
            **_admin_recovery_response(profile),
            "temp_access": kit,
        }
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="User not found") from exc
    except supabase_db.UsernameTakenError as exc:
        raise HTTPException(status_code=409, detail="username_taken") from exc
    except ValueError as exc:
        code = str(exc)
        if code == "login_credentials_limit":
            raise HTTPException(status_code=409, detail=code) from exc
        raise HTTPException(status_code=400, detail=code) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/add-login-credential", dependencies=[Depends(require_admin_users_access)])
def recovery_add_login_credential(body: AddLoginCredentialRequest) -> Dict[str, Any]:
    _load_profile_row(body.user_id)
    try:
        cred = profile_login_credentials.add_login_credential(
            body.user_id,
            email=body.email,
            password=body.password,
            one_time=body.one_time,
            created_by_admin=True,
        )
        profile = _load_profile_row(body.user_id)
        return {
            **_admin_recovery_response(profile),
            "added_credential": cred,
            "credentials_limit": MAX_LOGIN_CREDENTIALS_PER_PROFILE,
        }
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="User not found") from exc
    except ValueError as exc:
        code = str(exc)
        if code in {"invalid_email", "password_too_short", "login_credentials_limit"}:
            raise HTTPException(status_code=422, detail=code) from exc
        raise HTTPException(status_code=400, detail=code) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/remove-login-credential", dependencies=[Depends(require_admin_users_access)])
def recovery_remove_login_credential(body: RemoveLoginCredentialRequest) -> Dict[str, Any]:
    try:
        profile_login_credentials.remove_login_credential(
            body.user_id, body.credential_id
        )
        profile = _load_profile_row(body.user_id)
        return _admin_recovery_response(profile)
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="credential_not_found") from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
