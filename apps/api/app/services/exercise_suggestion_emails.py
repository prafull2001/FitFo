"""Emails for community exercise suggestion follow-up."""

from __future__ import annotations

import html as _html
import logging

from app.services import email_send
from app.services.coaching_emails import (
    _fitfo_body_paragraph,
    _fitfo_email_shell,
)

_LOG = logging.getLogger(__name__)


def added_confirmation_plain_text(*, exercise_name: str) -> str:
    clean_name = (exercise_name or "your exercise").strip() or "your exercise"
    return "\n".join(
        [
            f'We\'ve added "{clean_name}" to our database.',
            "",
            "It should appear in the app within 2–3 days.",
            "",
            "Thank you for your suggestion.",
            "",
            "— FitFo",
        ]
    )


def send_added_confirmation(*, to_email: str, exercise_name: str) -> bool:
    """Notify a submitter that their suggested exercise was added.

    Best-effort: returns False and logs on skip/failure; never raises.
    """
    clean_email = (to_email or "").strip().lower()
    if not clean_email or "@" not in clean_email:
        return False
    if not email_send.email_configured():
        _LOG.info("exercise suggestion email skipped: RESEND_API_KEY not configured")
        return False

    clean_name = _html.escape((exercise_name or "your exercise").strip() or "your exercise")
    html = _fitfo_email_shell(
        eyebrow="Exercise suggestion",
        title="We added your exercise.",
        body_html=_fitfo_body_paragraph(
            f'We\'ve added <strong style="color:#fff8f5;">{clean_name}</strong> to our database. '
            "It should appear in the app within 2–3 days."
        )
        + _fitfo_body_paragraph("Thank you for your suggestion."),
        footer="FitFo · Train smarter.",
    )

    try:
        email_send.send_email(
            to=clean_email,
            subject=f"Your exercise suggestion was added — {(exercise_name or 'Exercise').strip()}",
            html=html,
            text=added_confirmation_plain_text(exercise_name=exercise_name),
            reply_to="support@fitfo.app",
        )
        _LOG.info("exercise suggestion added email sent to %s", clean_email)
        return True
    except Exception as exc:  # noqa: BLE001
        _LOG.warning(
            "exercise suggestion added email failed (%s): %s",
            clean_email,
            exc,
        )
        return False
