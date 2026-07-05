"""Athlete-facing transactional emails (mobile app sign-up, etc.)."""

from __future__ import annotations

import html as _html
import logging
from typing import Optional

from app.services import email_send
from app.services.coaching_emails import (
    _BRAND_APP_URL,
    _fitfo_body_html,
    _fitfo_body_paragraph,
    _fitfo_email_shell,
)
from app.services.supabase_db import is_placeholder_profile_email

_LOG = logging.getLogger(__name__)


def _first_name(full_name: Optional[str]) -> str:
    return ((full_name or "").strip().split(" ") or [""])[0].strip()


def signup_confirmation_plain_text(
    *,
    full_name: Optional[str] = None,
    username: Optional[str] = None,
) -> str:
    first = _first_name(full_name)
    greeting = f"Hey {first},\n\n" if first else "Hey,\n\n"
    lines = [
        greeting.rstrip(),
        "",
        "Your FitFo account is ready. Log workouts, track progress, and pick up where you left off anytime.",
        "",
    ]
    clean_username = (username or "").strip().lstrip("@")
    if clean_username:
        lines.extend([f"Your username: @{clean_username}", ""])
    lines.extend(
        [
            f"Open FitFo: {_BRAND_APP_URL}",
            "",
            "Questions? Email support@fitfo.app",
            "",
            "— FitFo",
        ]
    )
    return "\n".join(lines)


def send_signup_confirmation(
    *,
    to_email: Optional[str],
    full_name: Optional[str] = None,
    username: Optional[str] = None,
) -> bool:
    """Send a welcome email after a new athlete account is created.

    Best-effort: returns False and logs on skip/failure; never raises.
    """
    clean_email = (to_email or "").strip().lower()
    if not clean_email or "@" not in clean_email:
        return False
    if is_placeholder_profile_email(clean_email):
        return False
    if not email_send.email_configured():
        _LOG.info("signup confirmation skipped: RESEND_API_KEY not configured")
        return False

    first = _html.escape(_first_name(full_name))
    greeting = f"Hey {first}," if first else "Hey,"

    username_html = ""
    clean_username = (username or "").strip().lstrip("@")
    if clean_username:
        username_html = _fitfo_body_paragraph(
            'Your username is '
            f'<strong style="color:#fff8f5;">@{_html.escape(clean_username)}</strong>.'
        )

    html = _fitfo_email_shell(
        eyebrow="Account confirmed",
        title="You're in.",
        body_html=(
            _fitfo_body_paragraph(
                f"{greeting} your FitFo account is ready. Log workouts, track progress, "
                "and pick up where you left off anytime."
            )
            + username_html
            + _fitfo_body_html(
                "Questions? Email "
                '<a href="mailto:support@fitfo.app" '
                'style="color:#ff6a2c;text-decoration:none;">support@fitfo.app</a>.'
            )
        ),
        cta_href=_BRAND_APP_URL,
        cta_label="Open FitFo",
        footer="FitFo · Train smarter.",
    )

    try:
        email_send.send_email(
            to=clean_email,
            subject="Welcome to FitFo — your account is ready",
            html=html,
            text=signup_confirmation_plain_text(full_name=full_name, username=username),
            reply_to="support@fitfo.app",
        )
        _LOG.info("signup confirmation sent to %s", clean_email)
        return True
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("signup confirmation email failed (%s): %s", clean_email, exc)
        return False


def _password_reset_url(token: str) -> str:
    import os
    from urllib.parse import quote

    base = (
        os.environ.get("ATHLETE_PASSWORD_RESET_URL")
        or "https://www.fitfo.app/app/reset-password"
    ).strip().rstrip("/")
    return f"{base}?token={quote(token, safe='')}"


def password_reset_plain_text(*, reset_url: str, full_name: Optional[str] = None) -> str:
    first = _first_name(full_name)
    greeting = f"Hey {first},\n\n" if first else "Hey,\n\n"
    return "\n".join(
        [
            greeting.rstrip(),
            "",
            "We received a request to reset your FitFo password.",
            "",
            f"Reset your password: {reset_url}",
            "",
            "This link expires in 60 minutes. If you didn't request this, you can ignore this email.",
            "",
            "Questions? Email support@fitfo.app",
            "",
            "— FitFo",
        ]
    )


def send_password_reset_email(
    *,
    to_email: str,
    reset_token: str,
    full_name: Optional[str] = None,
) -> bool:
    """Email a password reset link. Best-effort; returns False on skip/failure."""
    clean_email = (to_email or "").strip().lower()
    if not clean_email or "@" not in clean_email:
        return False
    if is_placeholder_profile_email(clean_email):
        return False
    if not email_send.email_configured():
        _LOG.info("password reset skipped: RESEND_API_KEY not configured")
        return False

    reset_url = _password_reset_url(reset_token)
    first = _html.escape(_first_name(full_name))
    greeting = f"Hey {first}," if first else "Hey,"

    html = _fitfo_email_shell(
        eyebrow="Password reset",
        title="Reset your password.",
        body_html=(
            _fitfo_body_paragraph(
                f"{greeting} we received a request to reset your FitFo password. "
                "Tap the button below to choose a new one."
            )
            + _fitfo_body_paragraph(
                "This link expires in <strong style=\"color:#fff8f5;\">60 minutes</strong>. "
                "If you didn't request a reset, you can safely ignore this email."
            )
        ),
        cta_href=reset_url,
        cta_label="Reset password",
        footer="FitFo · Train smarter.",
    )

    try:
        email_send.send_email(
            to=clean_email,
            subject="Reset your FitFo password",
            html=html,
            text=password_reset_plain_text(reset_url=reset_url, full_name=full_name),
            reply_to="support@fitfo.app",
        )
        _LOG.info("password reset email sent to %s", clean_email)
        return True
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("password reset email failed (%s): %s", clean_email, exc)
        return False
