"""Flat admin routes for athlete account recovery (avoids nested path 404s)."""

from __future__ import annotations

import re
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.routers.admin_users import (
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
