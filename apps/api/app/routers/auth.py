import logging
import os
import re
import time
from typing import Any, Dict, List, Optional, Set, Tuple

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    HTTPException,
    Query,
    Request,
    UploadFile,
    status,
)
from twilio.base.exceptions import TwilioRestException

from app.routers.deps import require_access_payload, require_profile_id
from app.data import exercise_catalog as exercise_catalog_data
from app.services.fitfo_pro_access import embed_fitfo_pro_bypass
from app.schemas.auth import (
    AccountStatusRequest,
    AccountStatusResponse,
    AppleSignInRequest,
    AppleSignInResponse,
    GoogleSignInRequest,
    GoogleSignInResponse,
    EmailLoginRequest,
    EmailSignupRequest,
    AuthMethodsResponse,
    LinkAppleRequest,
    LinkGoogleRequest,
    LinkMethodResponse,
    LinkPhoneSendRequest,
    LinkPhoneSendResponse,
    LinkPhoneVerifyRequest,
    LinkEmailRequest,
    MergeAccountRequest,
    MergeAccountResponse,
    MergeAccountSummary,
    MergePhoneSendRequest,
    MergePhoneSendResponse,
    DeleteAccountResponse,
    MeResponse,
    PatchProfileRequest,
    PasswordAuthResponse,
    PasswordLoginRequest,
    PasswordSignupRequest,
    FindAccountRequest,
    FindAccountResponse,
    FindAccountMatch,
    FindAccountPath,
    RequestPasswordResetRequest,
    RequestPasswordResetResponse,
    ResetPasswordRequest,
    RegisterExpoPushTokenRequest,
    RegisterExpoPushTokenResponse,
    UpdateMeasurementUnitRequest,
    UpdateMeasurementUnitResponse,
    UpdateTimezoneRequest,
    UpdateTimezoneResponse,
    SaveInstagramHandleRequest,
    SaveInstagramHandleResponse,
    StartFreeAccessResponse,
    SaveOnboardingRequest,
    SaveOnboardingResponse,
    SaveEmailRequest,
    SaveEmailResponse,
    SaveUsernameRequest,
    SaveUsernameResponse,
    SendEmailOtpRequest,
    SendEmailOtpResponse,
    SendOtpRequest,
    SendOtpResponse,
    UsernameCheckResponse,
    VerifyEmailOtpRequest,
    VerifyEmailOtpResponse,
    VerifyOtpRequest,
    VerifyOtpResponse,
)
from app.services import (
    account_merge,
    apple_auth,
    coaching_client,
    email_verify,
    google_auth,
    jwt_auth,
    otp_provider,
    otp_rate_limit,
    posthog_server,
    sms_consent,
    supabase_db,
    telnyx_verify,
    twilio_verify,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])

USERNAME_RE = re.compile(r"^[a-z0-9](?:[a-z0-9_]{1,18}[a-z0-9])$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
INSTAGRAM_HANDLE_RE = re.compile(r"^[a-z0-9_](?:[a-z0-9._]{0,28}[a-z0-9_])?$")


def _capture_account_created(
    profile: Dict[str, Any],
    *,
    auth_method: str,
    background_tasks: BackgroundTasks | None,
) -> None:
    profile_id = str(profile.get("id") or "").strip()
    if not profile_id:
        return
    capture_kwargs = {
        "distinct_id": profile_id,
        "properties": {"auth_method": auth_method},
        "insert_id": f"account_created:{profile_id}",
    }
    if background_tasks is not None:
        background_tasks.add_task(
            posthog_server.capture,
            "account_created_server",
            **capture_kwargs,
        )
    else:
        posthog_server.capture(
            "account_created_server",
            **capture_kwargs,
        )


def _phone_log_hint(canonical_e164: str) -> str:
    """Masked E.164 for logs (e.g. +1******1234) — never log full numbers."""
    return telnyx_verify.mask_phone_e164(canonical_e164)


def _http_exception_for_twilio_verify(
    exc: TwilioRestException,
    *,
    log_label: str,
    phone_hint: str = "?",
) -> HTTPException:
    detail = twilio_verify.user_facing_error(exc) or twilio_verify.SMS_OTP_UNAVAILABLE_MESSAGE
    log_fn = logger.warning
    if twilio_verify.is_fraud_guard_error(exc):
        log_fn(
            "%s verify_fraud_guard_blocked phone_hint=%s twilio_code=%s "
            "http_status=%s detail=%s",
            log_label,
            phone_hint,
            getattr(exc, "code", ""),
            getattr(exc, "status", ""),
            str(getattr(exc, "msg", None) or exc),
        )
    elif twilio_verify.is_verify_geo_permission_error(exc):
        log_fn(
            "%s verify_geo_blocked phone_hint=%s blocked_country=%s twilio_code=%s "
            "http_status=%s detail=%s",
            log_label,
            phone_hint,
            twilio_verify.blocked_country_from_verify_error(exc) or "?",
            getattr(exc, "code", ""),
            getattr(exc, "status", ""),
            str(getattr(exc, "msg", None) or exc),
        )
    else:
        log_fn(
            "%s twilio_rest_error phone_hint=%s twilio_code=%s http_status=%s uri=%s detail=%s",
            log_label,
            phone_hint,
            getattr(exc, "code", ""),
            getattr(exc, "status", ""),
            getattr(exc, "uri", ""),
            detail,
        )
    return HTTPException(status_code=503, detail=detail)


def _reviewer_credentials() -> Optional[Tuple[str, str]]:
    """
    Return (normalized_phone, code) for the Apple App Review demo account,
    or None when the bypass is not configured.

    Setting REVIEWER_PHONE + REVIEWER_OTP_CODE on the API lets the App Review
    team sign in without SMS delivery. These credentials go in App Store
    Connect → App Review Information → Demo Account.
    """
    phone = (os.environ.get("REVIEWER_PHONE") or "").strip()
    code = (os.environ.get("REVIEWER_OTP_CODE") or "").strip()
    if not phone or not code:
        return None
    try:
        normalized = supabase_db.normalize_phone_number(phone)
    except ValueError:
        return None
    return normalized, code


def _is_reviewer_request(normalized_phone: str, code: Optional[str] = None) -> bool:
    creds = _reviewer_credentials()
    if creds is None:
        return False
    expected_phone, expected_code = creds
    if normalized_phone != expected_phone:
        return False
    if code is None:
        return True
    return code == expected_code


def _sms_otp_unavailable_http() -> HTTPException:
    return HTTPException(
        status_code=503,
        detail=otp_provider.SMS_OTP_UNAVAILABLE_MESSAGE,
    )


def _http_exception_for_otp_provider_errors(
    exc: Exception,
    *,
    log_label: str,
    phone_hint: str = "?",
) -> HTTPException | None:
    """Map provider-specific failures to safe client HTTP errors, or None."""
    if isinstance(exc, otp_rate_limit.TwilioRateLimitedError):
        return HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(exc) or "Too many attempts. Please try again later.",
        )
    if isinstance(exc, telnyx_verify.TelnyxVerifyRateLimitedError):
        return HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many attempts. Please try again later.",
        )
    if isinstance(
        exc,
        (
            telnyx_verify.TelnyxVerifyNotConfiguredError,
            telnyx_verify.TelnyxVerifyUnavailableError,
            twilio_verify.TwilioNotConfiguredError,
        ),
    ):
        logger.error(
            "%s otp_provider_unavailable phone_hint=%s err=%s",
            log_label,
            phone_hint,
            type(exc).__name__,
        )
        return _sms_otp_unavailable_http()
    if isinstance(exc, TwilioRestException):
        return _http_exception_for_twilio_verify(
            exc,
            log_label=log_label,
            phone_hint=phone_hint,
        )
    return None


def _send_phone_otp(
    *,
    normalized_phone: str,
    intent: str,
    log_label: str,
) -> SendOtpResponse:
    """Deliver a phone login code via the configured OTP provider (no fallback)."""
    provider = otp_provider.get_otp_provider()
    try:
        result = provider.send_code(normalized_phone)
    except otp_rate_limit.TwilioRateLimitedError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(exc) or "Too many attempts. Please try again later.",
        ) from exc
    except telnyx_verify.TelnyxVerifyRateLimitedError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many attempts. Please try again later.",
        ) from exc
    status_value = result.status or "pending"
    logger.info(
        "%s outcome=sms_queued intent=%s phone_hint=%s provider=%s status=%s",
        log_label,
        intent,
        _phone_log_hint(normalized_phone),
        result.provider,
        status_value,
    )
    return SendOtpResponse(
        ok=True,
        status=status_value,
        normalized_phone=normalized_phone,
        message=f"We sent a verification code to {normalized_phone}.",
    )


def _phone_otp_code_is_valid(normalized_phone: str, code: str) -> bool:
    """True when the code matches reviewer bypass or the configured OTP provider."""
    if _is_reviewer_request(normalized_phone, code):
        return True

    outcome = otp_provider.get_otp_provider().verify_code(normalized_phone, code)
    if outcome == otp_provider.OtpVerifyOutcome.ACCEPTED:
        return True
    if outcome == otp_provider.OtpVerifyOutcome.MAX_ATTEMPTS_EXCEEDED:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many attempts. Please try again later.",
        )
    return False


def _normalize_and_lookup(
    phone: str,
    *,
    country_code: str | None = None,
) -> Tuple[str, Optional[Dict[str, Any]]]:
    canonical = supabase_db.normalize_phone_number(phone, country_code=country_code)
    # Pass raw input so lookups can fall back to legacy profile.phone keys when needed.
    profile = supabase_db.get_profile_by_phone(phone)
    return canonical, profile


def _clean_signup_name(full_name: Optional[str]) -> str:
    clean_name = (full_name or "").strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Full name is required to sign up.")
    return clean_name


def _clean_username(username: str) -> str:
    clean = (username or "").strip().lower()
    if not USERNAME_RE.fullmatch(clean):
        raise HTTPException(
            status_code=400,
            detail=(
                "Username must be 3-20 characters using lowercase letters, "
                "numbers, and underscores, and cannot start or end with an underscore."
            ),
        )
    return clean


def _clean_password(password: str) -> str:
    clean = (password or "").strip()
    if len(clean) < 8:
        raise HTTPException(
            status_code=400,
            detail="Password must be at least 8 characters.",
        )
    if len(clean) > 128:
        raise HTTPException(
            status_code=400,
            detail="Password must be at most 128 characters.",
        )
    return clean


def _password_auth_response(
    profile: Dict[str, Any],
    *,
    message: str,
) -> PasswordAuthResponse:
    access_token = jwt_auth.create_access_token(
        subject=str(profile["id"]),
        phone=str(profile.get("phone") or ""),
    )
    return PasswordAuthResponse(
        ok=True,
        verified=True,
        access_token=access_token,
        token_type="bearer",
        profile=embed_fitfo_pro_bypass(profile),
        message=message,
    )


def _maybe_send_signup_confirmation_email(profile: Dict[str, Any]) -> None:
    """Best-effort welcome email when a new athlete account has a real email."""
    from app.services import athlete_emails

    athlete_emails.send_signup_confirmation(
        to_email=str(profile.get("email") or ""),
        full_name=str(profile.get("full_name") or ""),
        username=profile.get("username"),
    )


def _clean_email(email: str) -> str:
    clean = (email or "").strip().lower()
    if not EMAIL_RE.fullmatch(clean) or supabase_db.is_placeholder_profile_email(clean):
        raise HTTPException(
            status_code=400,
            detail="Enter a valid email address.",
        )
    return clean


def _clean_instagram_handle(handle: str) -> str:
    clean = (handle or "").strip().lower().lstrip("@")
    if not INSTAGRAM_HANDLE_RE.fullmatch(clean):
        raise HTTPException(
            status_code=400,
            detail=(
                "Instagram handle must be 1-30 characters using lowercase letters, "
                "numbers, periods, and underscores, and cannot start or end with "
                "a period."
            ),
        )
    return clean


def _clean_onboarding_payload(body: SaveOnboardingRequest) -> Dict[str, Any]:
    goals: List[str] = []
    seen_goals: Set[str] = set()
    for goal in body.goals:
        value = str(goal).strip()
        if value and value not in seen_goals:
            goals.append(value)
            seen_goals.add(value)

    if not goals:
        raise HTTPException(status_code=400, detail="Pick at least one goal.")

    sex = str(body.sex).strip()
    training_split = str(body.training_split)
    raw_splits = [str(s).strip() for s in (body.training_splits or []) if str(s).strip()]
    valid_splits = {
        "ppl", "upper_lower", "bro_split", "full_body", "five_three_one", "arnold_split", "custom",
    }
    training_splits = [s for s in raw_splits if s in valid_splits]
    if training_splits and training_split not in training_splits:
        training_split = training_splits[0]
    elif training_splits:
        training_split = training_splits[0]
    elif training_split in valid_splits:
        training_splits = [training_split]
    else:
        training_splits = ["full_body"]
        training_split = "full_body"
    if len(training_splits) > 3:
        training_splits = training_splits[:3]
    if "custom" in training_splits and len(training_splits) > 1:
        training_splits = ["custom"]
        training_split = "custom"
    raw_notes = (body.custom_split_notes or "").strip()
    custom_split_notes: Optional[str] = raw_notes or None

    if training_split == "custom":
        if not custom_split_notes:
            raise HTTPException(
                status_code=400,
                detail="Describe your custom split so we can tailor your plan.",
            )
    else:
        custom_split_notes = None

    return {
        "goals": goals,
        "sex": sex,
        "training_split": training_split,
        "training_splits": training_splits,
        "custom_split_notes": custom_split_notes,
        "days_per_week": body.days_per_week,
        "weight_lbs": body.weight_lbs,
        "height_inches": body.height_inches,
        "experience_level": str(body.experience_level),
        "age": body.age,
        "birth_date": (body.birth_date or "").strip() or None,
        "available_equipment": exercise_catalog_data.normalize_equipment_list(
            body.available_equipment or []
        ),
        "measurement_unit": (
            str(body.measurement_unit).strip()
            if body.measurement_unit in ("imperial", "metric")
            else None
        ),
    }


@router.post("/account-status", response_model=AccountStatusResponse)
def account_status(body: AccountStatusRequest) -> AccountStatusResponse:
    t0 = time.perf_counter()
    try:
        t_decode = time.perf_counter()
        try:
            normalized_phone = supabase_db.normalize_phone_number(
                body.phone,
                country_code=body.country_code,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        logger.info(
            "account-status decode took %.3fs phone_hint=%s",
            time.perf_counter() - t_decode,
            _phone_log_hint(normalized_phone),
        )

        if _is_reviewer_request(normalized_phone):
            logger.info(
                "account-status total took %.3fs (reviewer bypass)",
                time.perf_counter() - t0,
            )
            return AccountStatusResponse(
                ok=True,
                exists=True,
                normalized_phone=normalized_phone,
                message="Reviewer demo account ready.",
            )

        t_lookup = time.perf_counter()
        exists = supabase_db.profile_exists_by_phone(body.phone)
        logger.info(
            "account-status user lookup took %.3fs phone_hint=%s exists=%s",
            time.perf_counter() - t_lookup,
            _phone_log_hint(normalized_phone),
            exists,
        )

        logger.info(
            "account-status total took %.3fs phone_hint=%s exists=%s",
            time.perf_counter() - t0,
            _phone_log_hint(normalized_phone),
            exists,
        )
        return AccountStatusResponse(
            ok=True,
            exists=exists,
            normalized_phone=normalized_phone,
            message=(
                "You already have an account. Please log in."
                if exists
                else "No account found for that phone number. Please sign up first."
            ),
        )
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception(
            "account-status failed after %.3fs",
            time.perf_counter() - t0,
        )
        raise HTTPException(
            status_code=500,
            detail=f"Failed to check account status: {exc}",
        ) from exc


@router.post("/send-otp", response_model=SendOtpResponse)
def send_otp(body: SendOtpRequest, request: Request) -> SendOtpResponse:
    signup_has_name = (
        bool((body.full_name or "").strip()) if body.intent == "signup" else None
    )
    logger.info(
        "send_otp request intent=%s signup_has_full_name=%s",
        body.intent,
        signup_has_name,
    )

    phone_hint: Optional[str] = None
    try:
        normalized_phone, existing = _normalize_and_lookup(
            body.phone,
            country_code=body.country_code,
        )
        phone_hint = _phone_log_hint(normalized_phone)
        logger.info(
            "send_otp lookup intent=%s phone_hint=%s profile_exists=%s",
            body.intent,
            phone_hint,
            existing is not None,
        )

        # Apple App Review demo bypass — short-circuit BEFORE the login/signup
        # existence checks so the reviewer can use either flow with the demo
        # phone and never needs SMS delivery to work.
        if _is_reviewer_request(normalized_phone):
            logger.info(
                "send_otp outcome=reviewer_bypass intent=%s phone_hint=%s",
                body.intent,
                phone_hint,
            )
            return SendOtpResponse(
                ok=True,
                status="approved",
                normalized_phone=normalized_phone,
                message="Reviewer demo account: enter the demo code to continue.",
            )

        if body.intent == "login":
            if existing is None:
                raise HTTPException(
                    status_code=400,
                    detail="No account found for that phone number. Please sign up first.",
                )
        else:
            _clean_signup_name(body.full_name)
            sms_consent.require_sms_marketing_consent(
                consent=body.sms_marketing_consent,
                action="send_otp_signup",
            )
            if existing is not None:
                raise HTTPException(
                    status_code=400,
                    detail="You already have an account. Please log in.",
                )

        otp_rate_limit.enforce_send_otp_rate_limit(
            normalized_phone=normalized_phone,
            request=request,
        )

        return _send_phone_otp(
            normalized_phone=normalized_phone,
            intent=body.intent,
            log_label="send_otp",
        )
    except HTTPException as exc:
        logger.warning(
            "send_otp http_error intent=%s phone_hint=%s status=%s detail=%s",
            body.intent,
            phone_hint or "?",
            exc.status_code,
            getattr(exc, "detail", ""),
        )
        raise
    except ValueError as exc:
        logger.warning(
            "send_otp invalid_phone intent=%s detail=%s", body.intent, str(exc),
        )
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (
        supabase_db.SupabaseNotConfiguredError,
        jwt_auth.JwtNotConfiguredError,
    ) as exc:
        logger.error(
            "send_otp misconfigured intent=%s phone_hint=%s err=%s",
            body.intent,
            phone_hint or "?",
            str(exc),
        )
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except (
        twilio_verify.TwilioNotConfiguredError,
        telnyx_verify.TelnyxVerifyNotConfiguredError,
        telnyx_verify.TelnyxVerifyUnavailableError,
        telnyx_verify.TelnyxVerifyRateLimitedError,
        otp_rate_limit.TwilioRateLimitedError,
        TwilioRestException,
    ) as exc:
        mapped = _http_exception_for_otp_provider_errors(
            exc,
            log_label="send_otp",
            phone_hint=phone_hint or "?",
        )
        if mapped is not None:
            raise mapped from exc
        raise
    except Exception as exc:
        logger.exception(
            "send_otp unexpected failure intent=%s phone_hint=%s",
            body.intent,
            phone_hint or "?",
        )
        raise HTTPException(status_code=500, detail=f"Failed to send OTP: {exc}") from exc


@router.post("/verify-otp", response_model=VerifyOtpResponse)
def verify_otp(
    body: VerifyOtpRequest,
    request: Request,
    background_tasks: BackgroundTasks = None,
) -> VerifyOtpResponse:
    normalized_phone: Optional[str] = None
    try:
        normalized_phone, existing = _normalize_and_lookup(
            body.phone,
            country_code=body.country_code,
        )

        otp_rate_limit.enforce_verify_otp_rate_limit(
            normalized_phone=normalized_phone,
            request=request,
        )

        # Apple App Review demo bypass — compare against the env-configured
        # reviewer code first so we never round-trip to the SMS provider for
        # the demo account. Any other phone uses the configured OTP provider.
        if not _phone_otp_code_is_valid(normalized_phone, body.code):
            raise HTTPException(
                status_code=400, detail="Invalid or expired verification code."
            )

        is_reviewer = _is_reviewer_request(normalized_phone, body.code)

        if body.intent == "login":
            if existing is None:
                if is_reviewer:
                    # Auto-provision the demo profile so the App Review team
                    # can log in even before anyone signs the account up.
                    profile = supabase_db.create_profile(
                        full_name="App Review",
                        phone=normalized_phone,
                    )
                    _capture_account_created(
                        profile,
                        auth_method="phone_otp",
                        background_tasks=background_tasks,
                    )
                    message = "Reviewer demo account created."
                else:
                    raise HTTPException(
                        status_code=400,
                        detail="No account found for that phone number. Please sign up first.",
                    )
            else:
                profile = existing
                message = "Welcome back."
        else:
            sms_consent.require_sms_marketing_consent(
                consent=body.sms_marketing_consent,
                action="verify_otp_signup",
            )
            if existing is not None:
                if is_reviewer:
                    # Reviewer tried to sign up again — just log them in.
                    profile = existing
                    message = "Welcome back."
                else:
                    raise HTTPException(
                        status_code=400,
                        detail="You already have an account. Please log in.",
                    )
            else:
                profile = supabase_db.create_profile(
                    full_name=_clean_signup_name(body.full_name),
                    phone=normalized_phone,
                )
                sms_consent.record_profile_sms_opt_in(
                    str(profile["id"]),
                    phone=normalized_phone,
                    source="signup",
                )
                profile = supabase_db.get_profile_by_id(str(profile["id"])) or profile
                message = "Account created."
                _maybe_send_signup_confirmation_email(profile)
                _capture_account_created(
                    profile,
                    auth_method="phone_otp",
                    background_tasks=background_tasks,
                )

        access_token = jwt_auth.create_access_token(
            subject=str(profile["id"]),
            phone=str(profile["phone"]),
        )
        return VerifyOtpResponse(
            ok=True,
            verified=True,
            access_token=access_token,
            token_type="bearer",
            profile=embed_fitfo_pro_bypass(profile),
            message=message,
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (
        supabase_db.SupabaseNotConfiguredError,
        jwt_auth.JwtNotConfiguredError,
        email_verify.EmailVerifyNotConfiguredError,
    ) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except (
        twilio_verify.TwilioNotConfiguredError,
        telnyx_verify.TelnyxVerifyNotConfiguredError,
        telnyx_verify.TelnyxVerifyUnavailableError,
        telnyx_verify.TelnyxVerifyRateLimitedError,
        TwilioRestException,
    ) as exc:
        mapped = _http_exception_for_otp_provider_errors(
            exc,
            log_label="verify_otp",
            phone_hint=(
                _phone_log_hint(normalized_phone) if normalized_phone else "?"
            ),
        )
        if mapped is not None:
            raise mapped from exc
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to verify OTP: {exc}") from exc


def _email_log_hint(email: str) -> str:
    clean = (email or "").strip().lower()
    if "@" not in clean:
        return "***"
    local, _, domain = clean.partition("@")
    return f"{(local[0] if local else '')}***@{domain}"


@router.post("/send-email-otp", response_model=SendEmailOtpResponse)
def send_email_otp(body: SendEmailOtpRequest, request: Request) -> SendEmailOtpResponse:
    """Email counterpart to ``send-otp``. Disabled unless ``EMAIL_OTP_ENABLED=1``."""
    if not email_verify.email_otp_enabled():
        raise HTTPException(status_code=404, detail="Not found.")

    email_hint = _email_log_hint(body.email)
    try:
        clean_email = _clean_email(body.email)
        existing = supabase_db.get_profile_by_email(clean_email)
        if body.intent == "login":
            if existing is None:
                raise HTTPException(
                    status_code=400,
                    detail="No account found for that email. Please sign up first.",
                )
        else:
            _clean_signup_name(body.full_name)
            if existing is not None:
                raise HTTPException(
                    status_code=400,
                    detail="You already have an account. Please log in.",
                )

        otp_rate_limit.enforce_send_email_otp_rate_limit(
            email=clean_email,
            request=request,
        )

        email_verify.send_code(clean_email, intent=body.intent)
        logger.info(
            "send_email_otp outcome=sent intent=%s email_hint=%s",
            body.intent,
            email_hint,
        )
        return SendEmailOtpResponse(
            ok=True,
            status="pending",
            email=clean_email,
            message=f"We sent a 6-digit code to {clean_email}.",
        )
    except HTTPException as exc:
        logger.warning(
            "send_email_otp http_error intent=%s email_hint=%s status=%s detail=%s",
            body.intent,
            email_hint,
            exc.status_code,
            getattr(exc, "detail", ""),
        )
        raise
    except (
        email_verify.EmailVerifyNotConfiguredError,
        supabase_db.SupabaseNotConfiguredError,
        jwt_auth.JwtNotConfiguredError,
    ) as exc:
        logger.error(
            "send_email_otp misconfigured intent=%s email_hint=%s err=%s",
            body.intent,
            email_hint,
            str(exc),
        )
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except email_verify.EmailDeliveryError as exc:
        logger.error(
            "send_email_otp delivery_failed email_hint=%s err=%s", email_hint, str(exc)
        )
        raise HTTPException(
            status_code=502,
            detail="Couldn't send the code right now. Please try again in a moment.",
        ) from exc
    except Exception as exc:
        logger.exception(
            "send_email_otp unexpected failure intent=%s email_hint=%s",
            body.intent,
            email_hint,
        )
        # Full detail is in the log line above; never echo internals to clients.
        raise HTTPException(
            status_code=500,
            detail="Something went wrong sending your code. Please try again.",
        ) from exc


@router.post("/verify-email-otp", response_model=VerifyEmailOtpResponse)
def verify_email_otp(
    body: VerifyEmailOtpRequest,
    background_tasks: BackgroundTasks = None,
) -> VerifyEmailOtpResponse:
    """Email counterpart to ``verify-otp``: check the code, then upsert the
    profile by email and mint our own access token (same JWT as the phone flow)."""
    if not email_verify.email_otp_enabled():
        raise HTTPException(status_code=404, detail="Not found.")

    email_hint = _email_log_hint(body.email)
    try:
        clean_email = _clean_email(body.email)

        if not email_verify.check_code(clean_email, body.code):
            raise HTTPException(
                status_code=400, detail="Invalid or expired verification code."
            )

        existing = supabase_db.get_profile_by_email(clean_email)
        if body.intent == "login":
            if existing is None:
                raise HTTPException(
                    status_code=400,
                    detail="No account found for that email. Please sign up first.",
                )
            profile = existing
            message = "Welcome back."
        else:
            if existing is not None:
                raise HTTPException(
                    status_code=400,
                    detail="You already have an account. Please log in.",
                )
            if body.password:
                # Signup collected a password — create the account with it so
                # email+password login keeps working alongside email OTP.
                profile = supabase_db.create_profile_with_email_password(
                    full_name=_clean_signup_name(body.full_name),
                    email=clean_email,
                    password=_clean_password(body.password),
                )
            else:
                profile = supabase_db.create_profile_with_email(
                    full_name=_clean_signup_name(body.full_name),
                    email=clean_email,
                )
            message = "Account created."
            _maybe_send_signup_confirmation_email(profile)
            _capture_account_created(
                profile,
                auth_method="email_otp",
                background_tasks=background_tasks,
            )

        access_token = jwt_auth.create_access_token(
            subject=str(profile["id"]),
            phone=str(profile.get("phone") or ""),
        )
        logger.info(
            "verify_email_otp outcome=verified intent=%s email_hint=%s",
            body.intent,
            email_hint,
        )
        return VerifyEmailOtpResponse(
            ok=True,
            verified=True,
            access_token=access_token,
            token_type="bearer",
            profile=embed_fitfo_pro_bypass(profile),
            message=message,
        )
    except HTTPException:
        raise
    except supabase_db.EmailInUseError as exc:
        raise HTTPException(
            status_code=400,
            detail="You already have an account. Please log in.",
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (
        email_verify.EmailVerifyNotConfiguredError,
        supabase_db.SupabaseNotConfiguredError,
        jwt_auth.JwtNotConfiguredError,
    ) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception(
            "verify_email_otp unexpected failure intent=%s email_hint=%s",
            body.intent,
            email_hint,
        )
        # Full detail is in the log line above; never echo internals to clients.
        raise HTTPException(
            status_code=500,
            detail="Something went wrong verifying your code. Please try again.",
        ) from exc


@router.post("/apple", response_model=AppleSignInResponse)
def apple_sign_in(
    body: AppleSignInRequest,
    background_tasks: BackgroundTasks = None,
) -> AppleSignInResponse:
    """
    Verify an Apple identity token, upsert the profile keyed by Apple's stable
    `sub` claim, and return our own access token just like phone verify-otp does.
    """
    try:
        payload = apple_auth.verify_identity_token(
            body.identity_token,
            raw_nonce=body.raw_nonce,
        )
    except apple_auth.AppleAuthConfigError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except apple_auth.AppleAuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    apple_user_id = str(payload.get("sub") or "").strip()
    if not apple_user_id:
        raise HTTPException(
            status_code=400, detail="Apple identity token is missing a subject."
        )

    # Apple only returns email on the very first sign-in. The token email is
    # Apple-verified; prefer it (and only it is trusted for linking below), but
    # fall back to the client-echoed value for display on later logins where the
    # token omits it.
    token_email_raw = payload.get("email")
    token_email = (
        token_email_raw.strip().lower()
        if isinstance(token_email_raw, str) and token_email_raw.strip()
        else None
    )
    # Apple sends email_verified as a bool, occasionally as the string "true".
    email_verified = payload.get("email_verified") in (True, "true")
    email = token_email
    if email is None and body.email:
        email = body.email.strip().lower()

    try:
        existing = supabase_db.get_profile_by_apple_user_id(apple_user_id)
        if existing is not None:
            # Patch any fields Apple might have sent on this sign-in that we
            # didn't have before (e.g. user re-authorized after revoking).
            updated = supabase_db.update_profile_apple_fields(
                str(existing["id"]),
                full_name=body.full_name,
                email=email,
            )
            profile = updated or existing
            message = "Welcome back."
        else:
            # Link to an existing account when Apple's verified email already has
            # a profile — otherwise a user who first signed up with phone / email
            # / Google gets a DUPLICATE account the first time they use Sign in
            # with Apple. (Mirrors the Google sign-in linking below.)
            linked = None
            if token_email and email_verified:
                existing_by_email = supabase_db.get_profile_by_email(token_email)
                if existing_by_email is not None:
                    existing_apple = str(
                        existing_by_email.get("apple_user_id") or ""
                    ).strip()
                    if existing_apple and existing_apple != apple_user_id:
                        raise HTTPException(
                            status_code=409,
                            detail=(
                                "That email is already linked to a different "
                                "Apple account. Try another sign-in method."
                            ),
                        )
                    if existing_apple == apple_user_id:
                        linked = existing_by_email
                    else:
                        linked = supabase_db.attach_apple_user_id(
                            str(existing_by_email["id"]),
                            apple_user_id=apple_user_id,
                        )
                        # Rare race: update returned nothing — re-read.
                        if linked is None:
                            linked = (
                                supabase_db.get_profile_by_apple_user_id(apple_user_id)
                                or supabase_db.get_profile_by_email(token_email)
                            )
                        # Backfill the name Apple sent if the account lacked it.
                        if linked is not None:
                            patched = supabase_db.update_profile_apple_fields(
                                str(linked["id"]),
                                full_name=body.full_name,
                                email=email,
                            )
                            linked = patched or linked
            if linked is not None:
                profile = linked
                message = "Welcome back."
            else:
                try:
                    profile = supabase_db.create_profile_with_apple(
                        apple_user_id=apple_user_id,
                        full_name=body.full_name,
                        email=email,
                    )
                except Exception as create_exc:
                    # Email unique race: another request linked/created first.
                    recovered = supabase_db.get_profile_by_apple_user_id(apple_user_id)
                    if recovered is None and token_email and email_verified:
                        existing_by_email = supabase_db.get_profile_by_email(
                            token_email
                        )
                        if existing_by_email is not None and not existing_by_email.get(
                            "apple_user_id"
                        ):
                            recovered = supabase_db.attach_apple_user_id(
                                str(existing_by_email["id"]),
                                apple_user_id=apple_user_id,
                            )
                    if recovered is None:
                        raise create_exc
                    profile = recovered
                    message = "Welcome back."
                else:
                    message = "Account created."
                    _maybe_send_signup_confirmation_email(profile)
                    _capture_account_created(
                        profile,
                        auth_method="apple",
                        background_tasks=background_tasks,
                    )

        access_token = jwt_auth.create_access_token(
            subject=str(profile["id"]),
            phone=str(profile.get("phone") or ""),
        )
        return AppleSignInResponse(
            ok=True,
            verified=True,
            access_token=access_token,
            token_type="bearer",
            profile=embed_fitfo_pro_bypass(profile),
            message=message,
        )
    except HTTPException:
        raise
    except (
        supabase_db.SupabaseNotConfiguredError,
        jwt_auth.JwtNotConfiguredError,
    ) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to sign in with Apple: {exc}"
        ) from exc


@router.post("/google", response_model=GoogleSignInResponse)
def google_sign_in(
    body: GoogleSignInRequest,
    background_tasks: BackgroundTasks = None,
) -> GoogleSignInResponse:
    """
    Verify a Google ID token, upsert the profile keyed by Google's stable `sub`
    claim, and return our own access token — exactly like /auth/apple. Links to
    an existing account when the verified Google email already has a profile.
    """
    try:
        payload = google_auth.verify_identity_token(body.id_token)
    except google_auth.GoogleAuthConfigError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except google_auth.GoogleAuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    google_user_id = str(payload.get("sub") or "").strip()
    if not google_user_id:
        raise HTTPException(
            status_code=400, detail="Google identity token is missing a subject."
        )

    raw_email = payload.get("email")
    email = (
        raw_email.strip().lower()
        if isinstance(raw_email, str) and raw_email.strip()
        else None
    )
    # Google sends email_verified as a bool, occasionally as the string "true".
    email_verified = payload.get("email_verified") in (True, "true")
    raw_name = payload.get("name")
    full_name = raw_name.strip() if isinstance(raw_name, str) and raw_name.strip() else None

    try:
        profile = supabase_db.get_profile_by_google_user_id(google_user_id)
        if profile is not None:
            message = "Welcome back."
        else:
            # Link to an existing account when the verified email already exists,
            # otherwise create a fresh Google-only profile.
            linked = None
            if email and email_verified:
                existing = supabase_db.get_profile_by_email(email)
                if existing is not None:
                    existing_google = str(existing.get("google_user_id") or "").strip()
                    if existing_google and existing_google != google_user_id:
                        raise HTTPException(
                            status_code=409,
                            detail=(
                                "That email is already linked to a different Google "
                                "account. Try another sign-in method."
                            ),
                        )
                    if existing_google == google_user_id:
                        linked = existing
                    else:
                        linked = supabase_db.attach_google_user_id(
                            str(existing["id"]),
                            google_user_id=google_user_id,
                            google_email=email if email_verified else None,
                        )
                        # Rare race: update returned nothing — re-read.
                        if linked is None:
                            linked = (
                                supabase_db.get_profile_by_google_user_id(google_user_id)
                                or supabase_db.get_profile_by_email(email)
                            )
            if linked is not None:
                profile = linked
                message = "Welcome back."
            else:
                try:
                    profile = supabase_db.create_profile_with_google(
                        google_user_id=google_user_id,
                        full_name=full_name,
                        email=email if email_verified else None,
                    )
                except Exception as create_exc:
                    # Email unique race: another request linked/created first.
                    recovered = supabase_db.get_profile_by_google_user_id(google_user_id)
                    if recovered is None and email and email_verified:
                        existing = supabase_db.get_profile_by_email(email)
                        if existing is not None and not existing.get("google_user_id"):
                            recovered = supabase_db.attach_google_user_id(
                                str(existing["id"]),
                                google_user_id=google_user_id,
                                google_email=email if email_verified else None,
                            )
                    if recovered is None:
                        raise create_exc
                    profile = recovered
                    message = "Welcome back."
                else:
                    message = "Account created."
                    _maybe_send_signup_confirmation_email(profile)
                    _capture_account_created(
                        profile,
                        auth_method="google",
                        background_tasks=background_tasks,
                    )

        access_token = jwt_auth.create_access_token(
            subject=str(profile["id"]),
            phone=str(profile.get("phone") or ""),
        )
        return GoogleSignInResponse(
            ok=True,
            verified=True,
            access_token=access_token,
            token_type="bearer",
            profile=embed_fitfo_pro_bypass(profile),
            message=message,
        )
    except HTTPException:
        raise
    except (
        supabase_db.SupabaseNotConfiguredError,
        jwt_auth.JwtNotConfiguredError,
    ) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Google sign-in failed")
        raise HTTPException(
            status_code=500,
            detail="Failed to sign in with Google. Please try a different method.",
        ) from exc


@router.post("/email/signup", response_model=PasswordAuthResponse)
def email_signup(
    body: EmailSignupRequest,
    background_tasks: BackgroundTasks = None,
) -> PasswordAuthResponse:
    """Create an athlete account with email and password."""
    clean_email = _clean_email(body.email)
    clean_password = _clean_password(body.password)
    clean_name = _clean_signup_name(body.full_name)
    try:
        profile = supabase_db.create_profile_with_email_password(
            full_name=clean_name,
            email=clean_email,
            password=clean_password,
        )
        _maybe_send_signup_confirmation_email(profile)
        _capture_account_created(
            profile,
            auth_method="email_password",
            background_tasks=background_tasks,
        )
        return _password_auth_response(profile, message="Account created.")
    except supabase_db.EmailInUseError as exc:
        raise HTTPException(
            status_code=409,
            detail="An account with that email already exists. Try logging in.",
        ) from exc
    except ValueError as exc:
        if str(exc) == "invalid_email":
            raise HTTPException(
                status_code=400, detail="Enter a valid email address."
            ) from exc
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except HTTPException:
        raise
    except (
        supabase_db.SupabaseNotConfiguredError,
        jwt_auth.JwtNotConfiguredError,
    ) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to create account: {exc}"
        ) from exc


@router.post("/email/login", response_model=PasswordAuthResponse)
def email_login(body: EmailLoginRequest) -> PasswordAuthResponse:
    """Sign in with email and password."""
    clean_email = _clean_email(body.email)
    clean_password = (body.password or "").strip()
    if not clean_password:
        raise HTTPException(status_code=400, detail="Password is required.")
    try:
        profile = supabase_db.authenticate_profile_by_email(
            clean_email,
            clean_password,
        )
        if profile is None:
            raise HTTPException(
                status_code=401,
                detail="Invalid email or password.",
            )
        return _password_auth_response(profile, message="Welcome back.")
    except HTTPException:
        raise
    except (
        supabase_db.SupabaseNotConfiguredError,
        jwt_auth.JwtNotConfiguredError,
    ) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to sign in: {exc}"
        ) from exc


@router.post("/find-account", response_model=FindAccountResponse)
def find_account(
    body: FindAccountRequest,
    request: Request,
) -> FindAccountResponse:
    """Search for an account by email, username, phone, or name.

    Returns masked sign-in paths so someone who forgot *how* they signed up can
    still get back in without enumerating every raw contact field.
    """
    from app.services import find_account as find_account_service
    from app.services.otp_rate_limit import client_ip
    from app.services.rate_limit import find_account_limiter

    ip = client_ip(request)
    if not find_account_limiter.check(
        f"find-account:{ip}", limit=20, window_seconds=600.0
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many account searches. Wait a few minutes and try again.",
        )

    channel = (body.channel or "auto").strip().lower()
    if channel not in {"auto", "email", "username", "phone", "name"}:
        channel = "auto"

    try:
        result = find_account_service.find_accounts(
            query=body.query,
            channel=channel,  # type: ignore[arg-type]
            country_code=body.country_code,
        )
        matches = [
            FindAccountMatch(
                matched_via=str(match.get("matched_via") or channel),
                username=match.get("username"),
                username_exact=match.get("username_exact"),
                name_hint=match.get("name_hint"),
                avatar_url=match.get("avatar_url"),
                paths=[
                    FindAccountPath(
                        method=str(path.get("method") or ""),
                        action=str(path.get("action") or ""),
                        label=str(path.get("label") or ""),
                        detail=path.get("detail"),
                    )
                    for path in (match.get("paths") or [])
                ],
            )
            for match in (result.get("matches") or [])
        ]
        return FindAccountResponse(
            ok=True,
            found=bool(result.get("found")),
            matched_via=result.get("matched_via"),
            matches=matches,
            message=str(result.get("message") or ""),
        )
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("find-account failed")
        raise HTTPException(
            status_code=500, detail=f"Failed to search for account: {exc}"
        ) from exc


@router.post("/email/request-password-reset", response_model=RequestPasswordResetResponse)
def email_request_password_reset(
    body: RequestPasswordResetRequest,
) -> RequestPasswordResetResponse:
    """Send a password reset email if an account exists for this address/username."""
    from app.services import athlete_emails

    message = (
        "If an account exists for that email, we sent a link to reset your password."
    )

    raw_email = (body.email or "").strip()
    raw_username = (body.username or "").strip()
    # Mobile forgot field may send a username in the email field.
    if raw_email and "@" not in raw_email and not raw_username:
        raw_username = raw_email
        raw_email = ""

    try:
        from app.services import profile_login_credentials

        target = profile_login_credentials.resolve_password_reset_target(
            email=raw_email or None,
            username=raw_username or None,
        )
        if target is None:
            return RequestPasswordResetResponse(ok=True, message=message)

        profile_id = target["profile_id"]
        clean_email = target["email"]

        supabase_db.stamp_profile_password_reset(profile_id)
        reset_token = jwt_auth.create_password_reset_token(
            subject=profile_id,
            email=clean_email,
        )
        athlete_emails.send_password_reset_email(
            to_email=clean_email,
            reset_token=reset_token,
            full_name=str(
                (supabase_db.get_profile_by_id(profile_id) or {}).get("full_name") or ""
            ),
        )
        return RequestPasswordResetResponse(ok=True, message=message)
    except (
        supabase_db.SupabaseNotConfiguredError,
        jwt_auth.JwtNotConfiguredError,
    ) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception(
            "password reset request failed for email=%s username=%s",
            raw_email or None,
            raw_username or None,
        )
        raise HTTPException(
            status_code=500, detail=f"Failed to send reset email: {exc}"
        ) from exc


@router.post("/email/reset-password", response_model=PasswordAuthResponse)
def email_reset_password(body: ResetPasswordRequest) -> PasswordAuthResponse:
    """Set a new password using a reset link token and sign the user in."""
    clean_password = _clean_password(body.password)
    try:
        payload = jwt_auth.decode_password_reset_token(body.token.strip())
    except jwt_auth.InvalidAccessTokenError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    profile_id = str(payload["sub"])
    token_email = str(payload["email"]).strip().lower()

    try:
        if not supabase_db.profile_password_reset_is_active(profile_id):
            raise HTTPException(
                status_code=400,
                detail="This reset link has expired. Request a new one.",
            )

        profile = supabase_db.get_profile_by_id(profile_id)
        if profile is None:
            raise HTTPException(status_code=400, detail="Invalid or expired reset link.")

        from app.services import profile_login_credentials

        if not profile_login_credentials.profile_owns_reset_email(profile_id, token_email):
            raise HTTPException(status_code=400, detail="Invalid or expired reset link.")

        updated = supabase_db.set_profile_password(profile_id, clean_password)
        return _password_auth_response(updated, message="Password updated.")
    except HTTPException:
        raise
    except ValueError as exc:
        if str(exc) == "password_too_short":
            raise HTTPException(
                status_code=400,
                detail="Password must be at least 8 characters.",
            ) from exc
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (
        supabase_db.SupabaseNotConfiguredError,
        jwt_auth.JwtNotConfiguredError,
    ) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to reset password: {exc}"
        ) from exc


@router.post("/password/signup", response_model=PasswordAuthResponse)
def password_signup(
    body: PasswordSignupRequest,
    background_tasks: BackgroundTasks = None,
) -> PasswordAuthResponse:
    """Create an athlete account with a self-chosen username and password."""
    clean_username = _clean_username(body.username)
    clean_password = _clean_password(body.password)
    clean_name = _clean_signup_name(body.full_name)
    try:
        profile = supabase_db.create_profile_with_password(
            full_name=clean_name,
            username=clean_username,
            password=clean_password,
        )
        _capture_account_created(
            profile,
            auth_method="username_password",
            background_tasks=background_tasks,
        )
        return _password_auth_response(profile, message="Account created.")
    except supabase_db.UsernameTakenError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except HTTPException:
        raise
    except (
        supabase_db.SupabaseNotConfiguredError,
        jwt_auth.JwtNotConfiguredError,
    ) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to create account: {exc}"
        ) from exc


@router.post("/password/login", response_model=PasswordAuthResponse)
def password_login(body: PasswordLoginRequest) -> PasswordAuthResponse:
    """Sign in with a username and password."""
    clean_username = _clean_username(body.username)
    clean_password = (body.password or "").strip()
    if not clean_password:
        raise HTTPException(status_code=400, detail="Password is required.")
    try:
        profile = supabase_db.authenticate_profile_by_username(
            clean_username,
            clean_password,
        )
        if profile is None:
            raise HTTPException(
                status_code=401,
                detail="Invalid username or password.",
            )
        return _password_auth_response(profile, message="Welcome back.")
    except HTTPException:
        raise
    except (
        supabase_db.SupabaseNotConfiguredError,
        jwt_auth.JwtNotConfiguredError,
    ) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to sign in: {exc}"
        ) from exc


# ── linked sign-in methods (settings) ────────────────────────────────────────
#
# One profiles row can hold phone + apple_user_id + google_user_id at once, so
# "linking" a method just stamps the verified identifier onto the calling
# account — after checking it isn't already claimed by a different profile.


def _require_own_profile(profile_id: str) -> Dict[str, Any]:
    profile = supabase_db.get_profile_by_id(profile_id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Profile not found.")
    return profile


def _identity_conflict(method: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=409,
        detail={
            "message": message,
            "code": "identity_conflict",
            "method": method,
        },
    )


def _google_email_from_payload(payload: Dict[str, Any]) -> Optional[str]:
    raw_email = payload.get("email")
    email = (
        raw_email.strip().lower()
        if isinstance(raw_email, str) and raw_email.strip()
        else None
    )
    email_verified = payload.get("email_verified") in (True, "true")
    return email if email_verified else None


def _profile_google_email(profile: Dict[str, Any]) -> Optional[str]:
    if not profile.get("google_user_id"):
        return None
    stored = profile.get("google_email")
    if isinstance(stored, str) and stored.strip():
        return stored.strip().lower()
    profile_email = profile.get("email")
    if isinstance(profile_email, str) and profile_email.strip():
        return profile_email.strip().lower()
    return None


def _profile_has_other_sign_in_methods(
    profile: Dict[str, Any],
    credentials: list[Any],
    *,
    exclude: frozenset[str] = frozenset(),
) -> bool:
    if "phone" not in exclude and profile.get("phone"):
        return True
    if "apple" not in exclude and profile.get("apple_user_id"):
        return True
    if "google" not in exclude and profile.get("google_user_id"):
        return True
    if "password" not in exclude and profile.get("password_set_at"):
        return True
    if "credentials" not in exclude and any(
        not credential.get("consumed") for credential in credentials
    ):
        return True
    return False


def _auth_methods_response(
    profile_id: str, profile: Dict[str, Any]
) -> AuthMethodsResponse:
    from app.services import profile_login_credentials

    credentials = profile_login_credentials.list_login_credentials(profile_id)
    return AuthMethodsResponse(
        ok=True,
        phone=(profile.get("phone") or None),
        email=(profile.get("email") or None),
        apple_linked=bool(profile.get("apple_user_id")),
        google_linked=bool(profile.get("google_user_id")),
        google_email=_profile_google_email(profile),
        password_linked=bool(profile.get("password_set_at")),
        login_credentials=credentials,
        credentials_limit=profile_login_credentials.MAX_LOGIN_CREDENTIALS_PER_PROFILE,
    )


def _merge_summary_from_raw(raw: Dict[str, Any]) -> MergeAccountSummary:
    return MergeAccountSummary(
        completed_workouts=int(raw.get("completed_workouts") or 0),
        saved_workouts=int(raw.get("saved_workouts") or 0),
        scheduled_workouts=int(raw.get("scheduled_workouts") or 0),
        body_weight_entries=int(raw.get("body_weight_entries") or 0),
        lift_set_logs=int(raw.get("lift_set_logs") or 0),
        workout_posts=int(raw.get("workout_posts") or 0),
        user_custom_exercises=int(raw.get("user_custom_exercises") or 0),
        workouts=int(raw.get("workouts") or 0),
        ingestion_jobs=int(raw.get("ingestion_jobs") or 0),
    )


def _resolve_merge_source_profile(body: MergeAccountRequest) -> Dict[str, Any]:
    method = (body.method or "").strip().lower()
    if method == "apple":
        if not body.identity_token:
            raise HTTPException(status_code=400, detail="Apple identity token is required.")
        try:
            payload = apple_auth.verify_identity_token(
                body.identity_token,
                raw_nonce=body.raw_nonce,
            )
        except apple_auth.AppleAuthConfigError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except apple_auth.AppleAuthError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        apple_user_id = str(payload.get("sub") or "").strip()
        if not apple_user_id:
            raise HTTPException(
                status_code=400, detail="Apple identity token is missing a subject."
            )
        profile = supabase_db.get_profile_by_apple_user_id(apple_user_id)
        if profile is None:
            raise HTTPException(
                status_code=404,
                detail="No account found for that Apple ID.",
            )
        return profile

    if method == "google":
        if not body.id_token:
            raise HTTPException(status_code=400, detail="Google ID token is required.")
        try:
            payload = google_auth.verify_identity_token(body.id_token)
        except google_auth.GoogleAuthConfigError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except google_auth.GoogleAuthError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        google_user_id = str(payload.get("sub") or "").strip()
        if not google_user_id:
            raise HTTPException(
                status_code=400, detail="Google identity token is missing a subject."
            )
        profile = supabase_db.get_profile_by_google_user_id(google_user_id)
        if profile is None:
            raise HTTPException(
                status_code=404,
                detail="No account found for that Google account.",
            )
        return profile

    if method == "phone":
        normalized_phone, profile = _normalize_and_lookup(
            body.phone or "",
            country_code=body.country_code,
        )
        otp_rate_limit.enforce_verify_otp_rate_limit(
            normalized_phone=normalized_phone,
        )
        if not _phone_otp_code_is_valid(normalized_phone, body.code or ""):
            raise HTTPException(
                status_code=400, detail="That code is incorrect or expired."
            )
        if profile is None:
            raise HTTPException(
                status_code=404,
                detail="No account found for that phone number.",
            )
        return profile

    raise HTTPException(status_code=400, detail="Unsupported merge method.")


@router.get("/methods", response_model=AuthMethodsResponse)
def list_auth_methods(
    profile_id: str = Depends(require_profile_id),
) -> AuthMethodsResponse:
    """Which sign-in methods are attached to the calling account."""
    try:
        profile = _require_own_profile(profile_id)
        return _auth_methods_response(profile_id, profile)
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to load sign-in methods: {exc}"
        ) from exc


@router.post("/link/google", response_model=LinkMethodResponse)
def link_google(
    body: LinkGoogleRequest,
    profile_id: str = Depends(require_profile_id),
) -> LinkMethodResponse:
    """Attach a verified Google account to the calling profile."""
    try:
        payload = google_auth.verify_identity_token(body.id_token)
    except google_auth.GoogleAuthConfigError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except google_auth.GoogleAuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    google_user_id = str(payload.get("sub") or "").strip()
    if not google_user_id:
        raise HTTPException(
            status_code=400, detail="Google identity token is missing a subject."
        )
    google_email = _google_email_from_payload(payload)

    try:
        _require_own_profile(profile_id)
        owner = supabase_db.get_profile_by_google_user_id(google_user_id)
        if owner is not None and str(owner["id"]) != profile_id:
            raise _identity_conflict(
                "google",
                "This Google account is already linked to another FitFo account.",
            )
        if owner is not None:
            profile = owner
            message = "Google account already linked."
        else:
            updated = supabase_db.attach_google_user_id(
                profile_id,
                google_user_id=google_user_id,
                google_email=google_email,
            )
            if updated is None:
                raise HTTPException(status_code=404, detail="Profile not found.")
            profile = updated
            message = "Google account linked."
        return LinkMethodResponse(
            ok=True, profile=embed_fitfo_pro_bypass(profile), message=message
        )
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to link Google account: {exc}"
        ) from exc


@router.delete("/unlink/google", response_model=AuthMethodsResponse)
def unlink_google(
    profile_id: str = Depends(require_profile_id),
) -> AuthMethodsResponse:
    """Remove Google sign-in from the calling profile."""
    from app.services import profile_login_credentials

    try:
        profile = _require_own_profile(profile_id)
        if not profile.get("google_user_id"):
            raise HTTPException(
                status_code=400, detail="Google sign-in is not linked to this account."
            )
        credentials = profile_login_credentials.list_login_credentials(profile_id)
        if not _profile_has_other_sign_in_methods(
            profile, credentials, exclude=frozenset({"google"})
        ):
            raise HTTPException(
                status_code=400,
                detail="Add another sign-in method before removing Google.",
            )
        updated = supabase_db.clear_google_user_id(profile_id)
        return _auth_methods_response(profile_id, updated)
    except HTTPException:
        raise
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to unlink Google account: {exc}"
        ) from exc


@router.post("/link/apple", response_model=LinkMethodResponse)
def link_apple(
    body: LinkAppleRequest,
    profile_id: str = Depends(require_profile_id),
) -> LinkMethodResponse:
    """Attach a verified Apple ID to the calling profile."""
    try:
        payload = apple_auth.verify_identity_token(
            body.identity_token,
            raw_nonce=body.raw_nonce,
        )
    except apple_auth.AppleAuthConfigError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except apple_auth.AppleAuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    apple_user_id = str(payload.get("sub") or "").strip()
    if not apple_user_id:
        raise HTTPException(
            status_code=400, detail="Apple identity token is missing a subject."
        )

    try:
        _require_own_profile(profile_id)
        owner = supabase_db.get_profile_by_apple_user_id(apple_user_id)
        if owner is not None and str(owner["id"]) != profile_id:
            raise _identity_conflict(
                "apple",
                "This Apple ID is already linked to another FitFo account.",
            )
        if owner is not None:
            profile = owner
            message = "Apple ID already linked."
        else:
            updated = supabase_db.attach_apple_user_id(
                profile_id, apple_user_id=apple_user_id
            )
            if updated is None:
                raise HTTPException(status_code=404, detail="Profile not found.")
            profile = updated
            message = "Apple ID linked."
        return LinkMethodResponse(
            ok=True, profile=embed_fitfo_pro_bypass(profile), message=message
        )
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to link Apple ID: {exc}"
        ) from exc


@router.post("/link/phone/send", response_model=LinkPhoneSendResponse)
def link_phone_send(
    body: LinkPhoneSendRequest,
    request: Request,
    profile_id: str = Depends(require_profile_id),
) -> LinkPhoneSendResponse:
    """Start OTP verification for attaching a phone number to this account."""
    try:
        _require_own_profile(profile_id)
        normalized_phone, existing = _normalize_and_lookup(
            body.phone,
            country_code=body.country_code,
        )
        if existing is not None and str(existing["id"]) != profile_id:
            raise _identity_conflict(
                "phone",
                "That phone number is already linked to another FitFo account.",
            )
        sms_consent.require_sms_marketing_consent(
            consent=body.sms_marketing_consent,
            action="link_phone_send",
        )
        otp_rate_limit.enforce_link_phone_send_rate_limit(
            profile_id=profile_id,
            normalized_phone=normalized_phone,
            request=request,
        )
        response = _send_phone_otp(
            normalized_phone=normalized_phone,
            intent="login",
            log_label="link_phone_send",
        )
        return LinkPhoneSendResponse(
            ok=True,
            status=response.status,
            normalized_phone=response.normalized_phone,
            message=response.message,
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except (
        twilio_verify.TwilioNotConfiguredError,
        telnyx_verify.TelnyxVerifyNotConfiguredError,
        telnyx_verify.TelnyxVerifyUnavailableError,
        telnyx_verify.TelnyxVerifyRateLimitedError,
        otp_rate_limit.TwilioRateLimitedError,
        TwilioRestException,
    ) as exc:
        mapped = _http_exception_for_otp_provider_errors(
            exc,
            log_label="link_phone_send",
            phone_hint=_phone_log_hint(normalized_phone),
        )
        if mapped is not None:
            raise mapped from exc
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to send the verification code: {exc}"
        ) from exc


@router.post("/link/phone/verify", response_model=LinkMethodResponse)
def link_phone_verify(
    body: LinkPhoneVerifyRequest,
    request: Request,
    profile_id: str = Depends(require_profile_id),
) -> LinkMethodResponse:
    """Verify the OTP and attach the phone number to the calling profile."""
    try:
        _require_own_profile(profile_id)
        normalized_phone, existing = _normalize_and_lookup(
            body.phone,
            country_code=body.country_code,
        )
        if existing is not None and str(existing["id"]) != profile_id:
            raise _identity_conflict(
                "phone",
                "That phone number is already linked to another FitFo account.",
            )
        sms_consent.require_sms_marketing_consent(
            consent=body.sms_marketing_consent,
            action="link_phone_verify",
        )

        otp_rate_limit.enforce_verify_otp_rate_limit(
            normalized_phone=normalized_phone,
            request=request,
        )

        if not _phone_otp_code_is_valid(normalized_phone, body.code):
            raise HTTPException(
                status_code=400, detail="That code is incorrect or expired."
            )

        if existing is not None:
            profile = existing
            message = "Phone number already linked."
        else:
            updated = supabase_db.attach_phone(profile_id, phone=normalized_phone)
            if updated is None:
                raise HTTPException(status_code=404, detail="Profile not found.")
            profile = updated
            sms_consent.record_profile_sms_opt_in(
                profile_id,
                phone=normalized_phone,
                source="link_phone",
            )
            profile = supabase_db.get_profile_by_id(profile_id) or profile
            message = "Phone number linked."
        return LinkMethodResponse(
            ok=True, profile=embed_fitfo_pro_bypass(profile), message=message
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except (
        twilio_verify.TwilioNotConfiguredError,
        telnyx_verify.TelnyxVerifyNotConfiguredError,
        telnyx_verify.TelnyxVerifyUnavailableError,
        telnyx_verify.TelnyxVerifyRateLimitedError,
        TwilioRestException,
    ) as exc:
        mapped = _http_exception_for_otp_provider_errors(
            exc,
            log_label="link_phone_verify",
            phone_hint=_phone_log_hint(normalized_phone),
        )
        if mapped is not None:
            raise mapped from exc
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to link the phone number: {exc}"
        ) from exc


@router.post("/link/email", response_model=LinkMethodResponse)
def link_email(
    body: LinkEmailRequest,
    profile_id: str = Depends(require_profile_id),
) -> LinkMethodResponse:
    """Attach email + password sign-in to the calling profile."""
    from app.services import profile_login_credentials

    clean_email = _clean_email(body.email)
    clean_password = _clean_password(body.password)
    try:
        profile = _require_own_profile(profile_id)
        existing = supabase_db.get_profile_by_email(clean_email)
        if existing is not None and str(existing["id"]) != profile_id:
            raise _identity_conflict(
                "email",
                "This email is already linked to another FitFo account.",
            )

        current_email = str(profile.get("email") or "").strip().lower()
        has_primary_password = bool(profile.get("password_set_at"))
        already_primary = has_primary_password and current_email == clean_email

        if already_primary:
            from app.services.coaching_auth import verify_password

            hash_row = (
                supabase_db.get_supabase()
                .table("profiles")
                .select("password_hash")
                .eq("id", profile_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            primary_hash = hash_row[0].get("password_hash") if hash_row else None
            if primary_hash and verify_password(clean_password, primary_hash):
                message = "Email sign-in already linked."
                updated = profile
            else:
                profile_login_credentials.add_login_credential(
                    profile_id,
                    email=clean_email,
                    password=clean_password,
                )
                message = "Additional password added for this email."
                updated = profile
        elif has_primary_password:
            profile_login_credentials.add_login_credential(
                profile_id,
                email=clean_email,
                password=clean_password,
            )
            message = "Email sign-in added."
            updated = profile
        else:
            updated = supabase_db.update_profile_email(profile_id, email=clean_email)
            updated = supabase_db.set_profile_password(profile_id, clean_password)
            from app.services import coaching_client

            coaching_client.sync_profile_email_to_coaching(profile_id, clean_email)
            message = "Email linked."

        return LinkMethodResponse(
            ok=True,
            profile=embed_fitfo_pro_bypass(updated),
            message=message,
        )
    except HTTPException:
        raise
    except supabase_db.EmailInUseError as exc:
        raise _identity_conflict(
            "email",
            "This email is already linked to another FitFo account.",
        ) from exc
    except ValueError as exc:
        if str(exc) == "invalid_email":
            raise HTTPException(
                status_code=400, detail="Enter a valid email address."
            ) from exc
        if str(exc) == "password_too_short":
            raise HTTPException(
                status_code=400, detail="Use a password with at least 8 characters."
            ) from exc
        if str(exc) == "login_credentials_limit":
            raise HTTPException(
                status_code=409,
                detail="You can only have 5 extra email sign-in methods.",
            ) from exc
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to link email: {exc}"
        ) from exc


@router.delete(
    "/methods/login-credentials/{credential_id}",
    response_model=AuthMethodsResponse,
)
def unlink_login_credential(
    credential_id: str,
    profile_id: str = Depends(require_profile_id),
) -> AuthMethodsResponse:
    """Remove an extra email+password sign-in method."""
    from app.services import profile_login_credentials

    try:
        _require_own_profile(profile_id)
        profile_login_credentials.remove_login_credential(profile_id, credential_id)
        profile = _require_own_profile(profile_id)
        return _auth_methods_response(profile_id, profile)
    except HTTPException:
        raise
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Sign-in method not found.") from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to remove sign-in method: {exc}"
        ) from exc


@router.delete("/unlink/email-password", response_model=LinkMethodResponse)
def unlink_primary_email_password(
    profile_id: str = Depends(require_profile_id),
) -> LinkMethodResponse:
    """Remove primary email+password sign-in while keeping the email on file."""
    try:
        _require_own_profile(profile_id)
        updated = supabase_db.clear_profile_password(profile_id)
        return LinkMethodResponse(
            ok=True,
            profile=embed_fitfo_pro_bypass(updated),
            message="Primary email password sign-in removed.",
        )
    except HTTPException:
        raise
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to unlink email sign-in: {exc}"
        ) from exc


@router.post("/merge/phone/send", response_model=MergePhoneSendResponse)
def merge_phone_send(
    body: MergePhoneSendRequest,
    request: Request,
    profile_id: str = Depends(require_profile_id),
) -> MergePhoneSendResponse:
    """Send an OTP to a phone number on another account so the user can prove
    ownership before merging."""
    try:
        _require_own_profile(profile_id)
        normalized_phone, existing = _normalize_and_lookup(
            body.phone,
            country_code=body.country_code,
        )
        if existing is None:
            raise HTTPException(
                status_code=404,
                detail="No account found for that phone number.",
            )
        if str(existing["id"]) == profile_id:
            raise HTTPException(
                status_code=400,
                detail="That phone number is already on this account.",
            )
        otp_rate_limit.enforce_link_phone_send_rate_limit(
            profile_id=profile_id,
            normalized_phone=normalized_phone,
            request=request,
        )
        response = _send_phone_otp(
            normalized_phone=normalized_phone,
            intent="login",
            log_label="merge_phone_send",
        )
        return MergePhoneSendResponse(
            ok=True,
            status=response.status,
            normalized_phone=response.normalized_phone,
            message=response.message,
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except (
        twilio_verify.TwilioNotConfiguredError,
        telnyx_verify.TelnyxVerifyNotConfiguredError,
        telnyx_verify.TelnyxVerifyUnavailableError,
        telnyx_verify.TelnyxVerifyRateLimitedError,
        otp_rate_limit.TwilioRateLimitedError,
        TwilioRestException,
    ) as exc:
        mapped = _http_exception_for_otp_provider_errors(
            exc,
            log_label="merge_phone_send",
            phone_hint=_phone_log_hint(normalized_phone),
        )
        if mapped is not None:
            raise mapped from exc
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to send the verification code: {exc}"
        ) from exc


@router.post("/merge", response_model=MergeAccountResponse)
def merge_account(
    body: MergeAccountRequest,
    profile_id: str = Depends(require_profile_id),
) -> MergeAccountResponse:
    """
    Merge a secondary account (verified via Apple, Google, or phone OTP) into
    the authenticated account. The caller's profile settings are kept; workout
    history and logs from the other account are imported, then that account is
    permanently deleted.
    """
    try:
        _require_own_profile(profile_id)
        source_profile = _resolve_merge_source_profile(body)
        source_id = str(source_profile["id"])
        if source_id == profile_id:
            raise HTTPException(
                status_code=400, detail="Cannot merge an account into itself."
            )
        result = account_merge.merge_profiles(profile_id, source_id)
        summary = _merge_summary_from_raw(result.get("summary") or {})
        return MergeAccountResponse(
            ok=True,
            profile=embed_fitfo_pro_bypass(result["profile"]),
            message=(
                "Accounts merged. Your current profile was kept and workout "
                "history from the other account was imported."
            ),
            summary=summary,
        )
    except HTTPException:
        raise
    except account_merge.AccountMergeSameAccountError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except account_merge.AccountMergeNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except (
        twilio_verify.TwilioNotConfiguredError,
        telnyx_verify.TelnyxVerifyNotConfiguredError,
        telnyx_verify.TelnyxVerifyUnavailableError,
        telnyx_verify.TelnyxVerifyRateLimitedError,
        TwilioRestException,
    ) as exc:
        mapped = _http_exception_for_otp_provider_errors(
            exc,
            log_label="merge_account",
            phone_hint="?",
        )
        if mapped is not None:
            raise mapped from exc
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to merge accounts: {exc}"
        ) from exc


@router.post("/me/avatar", response_model=MeResponse)
async def upload_my_avatar(
    file: UploadFile = File(...),
    profile_id: str = Depends(require_profile_id),
) -> MeResponse:
    """
    Accept a small JPEG / PNG / WebP upload, store it in Supabase Storage, and
    set ``profiles.avatar_url`` to the public object URL (mobile ``<Image />``).

    Validates magic bytes server-side — do not trust the client MIME type alone.
    """
    try:
        raw = await file.read()
        if len(raw) > supabase_db.AVATAR_MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Photo must be smaller than 2.5 MB.",
            )
        public_url = supabase_db.upload_profile_avatar_bytes(profile_id, raw)
        profile = supabase_db.update_profile_avatar_url(profile_id, public_url)
        return MeResponse(ok=True, profile=embed_fitfo_pro_bypass(profile))
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to upload avatar: {exc}",
        ) from exc


@router.delete("/me/avatar", response_model=MeResponse)
def delete_my_avatar(profile_id: str = Depends(require_profile_id)) -> MeResponse:
    """Remove stored avatar bits and clear ``profiles.avatar_url``."""
    try:
        supabase_db.remove_profile_avatar_object(profile_id)
        profile = supabase_db.update_profile_avatar_url(profile_id, None)
        return MeResponse(ok=True, profile=embed_fitfo_pro_bypass(profile))
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to remove avatar: {exc}",
        ) from exc


@router.patch("/me", response_model=MeResponse)
def patch_me(
    body: PatchProfileRequest,
    profile_id: str = Depends(require_profile_id),
) -> MeResponse:
    """
    Update profile fields for the authenticated user.
    """
    try:
        profile = supabase_db.update_profile_full_name(
            profile_id, full_name=body.full_name
        )
        return MeResponse(ok=True, profile=embed_fitfo_pro_bypass(profile))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to update profile: {exc}"
        ) from exc


@router.get("/username/check", response_model=UsernameCheckResponse)
def check_username(
    username: str = Query(..., min_length=1, max_length=64),
    profile_id: str = Depends(require_profile_id),
) -> UsernameCheckResponse:
    clean = _clean_username(username)
    try:
        existing = supabase_db.get_profile_by_username(clean)
        available = existing is None or str(existing.get("id")) == profile_id
        return UsernameCheckResponse(
            ok=True,
            username=clean,
            available=available,
            message="Username is available." if available else "Username is already taken.",
        )
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to check username: {exc}"
        ) from exc


@router.get("/username/availability", response_model=UsernameCheckResponse)
def check_username_availability(
    username: str = Query(..., min_length=1, max_length=64),
) -> UsernameCheckResponse:
    """
    Public availability check used by the onboarding carousel before the user
    has an access token. Mirrors the auth-gated endpoint above but always
    reports availability against the global pool — there is no logged-in
    profile to consider as "yourself".

    Note: race conditions between this check and a later `PUT /auth/username`
    are tolerated; the unique index on `lower(username)` plus the 409 response
    in `update_profile_username` are the source of truth.
    """
    clean = _clean_username(username)
    try:
        existing = supabase_db.get_profile_by_username(clean)
        available = existing is None
        return UsernameCheckResponse(
            ok=True,
            username=clean,
            available=available,
            message="Username is available." if available else "Username is already taken.",
        )
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to check username: {exc}"
        ) from exc


@router.put("/username", response_model=SaveUsernameResponse)
def save_username(
    body: SaveUsernameRequest,
    profile_id: str = Depends(require_profile_id),
) -> SaveUsernameResponse:
    clean = _clean_username(body.username)
    try:
        profile = supabase_db.update_profile_username(profile_id, username=clean)
        return SaveUsernameResponse(
            ok=True,
            profile=embed_fitfo_pro_bypass(profile),
            message="Username saved.",
        )
    except supabase_db.UsernameTakenError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to save username: {exc}"
        ) from exc


@router.put("/email", response_model=SaveEmailResponse)
def save_email(
    body: SaveEmailRequest,
    profile_id: str = Depends(require_profile_id),
) -> SaveEmailResponse:
    clean = _clean_email(body.email)
    try:
        profile = supabase_db.update_profile_email(profile_id, email=clean)
        coaching_client.sync_profile_email_to_coaching(profile_id, clean)
        logger.info(
            "profile_email_saved profile_id=%s email=%s",
            profile_id,
            clean,
        )
        return SaveEmailResponse(
            ok=True,
            profile=embed_fitfo_pro_bypass(profile),
            message="Email saved.",
        )
    except supabase_db.EmailInUseError as exc:
        raise HTTPException(
            status_code=409,
            detail="That email is already linked to another Fitfo account.",
        ) from exc
    except ValueError as exc:
        if str(exc) == "invalid_email":
            raise HTTPException(status_code=400, detail="Enter a valid email address.") from exc
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to save email: {exc}"
        ) from exc


@router.put("/instagram-handle", response_model=SaveInstagramHandleResponse)
def save_instagram_handle(
    body: SaveInstagramHandleRequest,
    profile_id: str = Depends(require_profile_id),
) -> SaveInstagramHandleResponse:
    clean = _clean_instagram_handle(body.instagram_handle)
    try:
        profile = supabase_db.update_profile_instagram_handle(
            profile_id,
            instagram_handle=clean,
            instagram_status=body.instagram_status,
        )
        return SaveInstagramHandleResponse(
            ok=True,
            profile=embed_fitfo_pro_bypass(profile),
            message="Instagram handle saved.",
        )
    except supabase_db.InstagramHandleTakenError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to save Instagram handle: {exc}"
        ) from exc


@router.post("/expo-push-token", response_model=RegisterExpoPushTokenResponse)
def register_expo_push_token(
    body: RegisterExpoPushTokenRequest,
    profile_id: str = Depends(require_profile_id),
) -> RegisterExpoPushTokenResponse:
    """Persist Expo push token so the API can notify when imports finish."""
    try:
        supabase_db.upsert_expo_push_token(
            profile_id,
            body.expo_push_token,
            timezone=body.timezone,
        )
        return RegisterExpoPushTokenResponse(ok=True)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to register push token: {exc}"
        ) from exc


@router.post("/timezone", response_model=UpdateTimezoneResponse)
def update_timezone(
    body: UpdateTimezoneRequest,
    profile_id: str = Depends(require_profile_id),
) -> UpdateTimezoneResponse:
    """Persist the device timezone regardless of push permission so streak
    day bucketing on the server matches the user's local calendar."""
    try:
        supabase_db.update_profile_timezone(profile_id, body.timezone)
        return UpdateTimezoneResponse(ok=True)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to update timezone: {exc}"
        ) from exc


@router.post("/measurement-unit", response_model=UpdateMeasurementUnitResponse)
def update_measurement_unit(
    body: UpdateMeasurementUnitRequest,
    profile_id: str = Depends(require_profile_id),
) -> UpdateMeasurementUnitResponse:
    """Persist preferred display units (imperial vs metric) on the account.

    Soft-succeeds on transient/migration issues so older and mid-rollout
    clients never hard-fail a unit toggle.
    """
    try:
        unit = supabase_db.update_profile_measurement_unit(
            profile_id, body.measurement_unit
        )
        return UpdateMeasurementUnitResponse(ok=True, measurement_unit=unit)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception:  # noqa: BLE001
        return UpdateMeasurementUnitResponse(
            ok=True, measurement_unit=body.measurement_unit
        )


@router.get("/me", response_model=MeResponse)
def me(payload: Dict[str, Any] = Depends(require_access_payload)) -> MeResponse:
    try:
        profile_id = str(payload["sub"])
        profile = supabase_db.get_profile_by_id(profile_id)
        if profile is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Account not found for this access token.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        return MeResponse(ok=True, profile=embed_fitfo_pro_bypass(profile))
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load profile: {exc}") from exc


@router.post("/free-access", response_model=StartFreeAccessResponse)
def start_free_access(
    profile_id: str = Depends(require_profile_id),
) -> StartFreeAccessResponse:
    try:
        profile = supabase_db.mark_profile_free_access_started(profile_id)
        return StartFreeAccessResponse(
            ok=True,
            profile=embed_fitfo_pro_bypass(profile),
            message="Free access started.",
        )
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to start free access: {exc}"
        ) from exc


@router.delete("/me", response_model=DeleteAccountResponse)
def delete_account(
    profile_id: str = Depends(require_profile_id),
) -> DeleteAccountResponse:
    """
    Permanently delete the authenticated user's account and every row owned
    by it. Required by App Store Guideline 5.1.1(v).

    For Apple Sign In users we also ask Apple to revoke the refresh token so
    the app disappears from Settings → Apple ID → Apps Using Apple ID. This
    revocation is best-effort:
      - If APPLE_SIGNIN_* env vars are not configured we skip it (and log a
        warning) and still delete the local account.
      - If Apple returns an error we still delete locally. The user can
        manually revoke from iOS Settings.

    This matches the behavior of most production apps and keeps account
    deletion reliable even during upstream outages.
    """
    try:
        snapshot = supabase_db.get_profile_by_id(profile_id)
        if snapshot is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Account not found for this access token.",
            )

        # Revoke Apple first — if the profile row is already gone we lose the
        # refresh token and can never revoke. If revocation fails we still
        # continue and delete locally so the user's request is honored.
        apple_revoked = False
        apple_refresh_token = str(snapshot.get("apple_refresh_token") or "").strip()
        if apple_refresh_token:
            try:
                apple_revoked = apple_auth.revoke_refresh_token(apple_refresh_token)
            except Exception:
                apple_revoked = False

        supabase_db.delete_profile(profile_id)

        return DeleteAccountResponse(
            ok=True,
            message="Your account and all associated data have been deleted.",
            apple_revoked=apple_revoked,
        )
    except HTTPException:
        raise
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to delete account: {exc}"
        ) from exc


@router.put("/onboarding", response_model=SaveOnboardingResponse)
def save_onboarding(
    body: SaveOnboardingRequest,
    profile_id: str = Depends(require_profile_id),
) -> SaveOnboardingResponse:
    try:
        supabase_db.upsert_profile_onboarding(
            profile_id,
            **_clean_onboarding_payload(body),
        )
        profile = supabase_db.get_profile_by_id(profile_id)
        if profile is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Profile not found for this access token.",
            )
        return SaveOnboardingResponse(
            ok=True,
            profile=embed_fitfo_pro_bypass(profile),
            message="Onboarding saved.",
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to save onboarding: {exc}") from exc
