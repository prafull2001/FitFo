"""Support email when someone applies to coach on FitFo."""

from __future__ import annotations

from html import escape
from typing import Any, Mapping, Optional

from app.services.email_send import send_email

SUPPORT_EMAIL = "support@fitfo.app"


def _clean(value: Any, fallback: str = "Not provided") -> str:
    text = str(value or "").strip()
    return text or fallback


def _section_lines(fields: list[tuple[str, Any]]) -> list[str]:
    lines: list[str] = []
    for label, value in fields:
        text = str(value or "").strip()
        if text:
            lines.append(f"{label}: {text}")
    return lines


def _section_html(fields: list[tuple[str, Any]]) -> str:
    items = []
    for label, value in fields:
        text = str(value or "").strip()
        if text:
            items.append(
                f"<li><strong>{escape(label)}:</strong> "
                f"{escape(text).replace(chr(10), '<br>')}</li>"
            )
    return f"<ul>{''.join(items)}</ul>" if items else "<p>Not provided.</p>"


def _form_label(application: Mapping[str, Any]) -> str:
    source = str(application.get("source") or "").strip()
    if source == "applications_v2":
        return "Coach application (fitfo.app/coaching/applications)"
    return "Coach partner application (fitfo.app/coaching/apply)"


def send_coach_application_email(*, application: Mapping[str, Any]) -> None:
    """Email support the coach application details with reply-to set to the applicant."""
    full_name = _clean(application.get("full_name"), "Unknown applicant")
    email = _clean(application.get("email"))
    application_id = _clean(application.get("id"))
    created_at = _clean(application.get("created_at"))
    form_label = _form_label(application)

    contact_fields = [
        ("Name", full_name),
        ("Email", email),
        ("Phone", application.get("phone")),
        ("Application ID", application_id),
        ("Submitted", created_at),
        ("Form", form_label),
    ]

    if application.get("source") == "applications_v2" or application.get("handle"):
        profile_fields = [
            ("Primary handle", application.get("handle")),
            ("Other handles", application.get("other_handles")),
            ("Combined following", application.get("combined_following")),
            ("Interest level", application.get("interest_level")),
            ("Est. people/month", application.get("monthly_estimate")),
        ]
        story_fields = [
            ("Plans offered", application.get("plans_offered")),
            ("Unique value", application.get("unique_value")),
            ("Anything else", application.get("anything_else")),
        ]
    else:
        profile_fields = [
            ("Instagram", application.get("instagram")),
            ("TikTok", application.get("tiktok")),
            ("YouTube", application.get("youtube")),
            ("Website", application.get("website_url")),
            ("Niche", application.get("niche")),
            ("Community size", application.get("community_size")),
            ("Current monetization", application.get("current_monetization")),
        ]
        story_fields = [
            ("Why FitFo", application.get("why_fitfo")),
            ("Community plan", application.get("community_plan")),
            ("Anything else", application.get("anything_else")),
        ]

    text = "\n".join(
        [
            "New coach application",
            "",
            "CONTACT",
            *_section_lines(contact_fields),
            "",
            "PROFILE",
            *_section_lines(profile_fields),
            "",
            "DETAILS",
            *_section_lines(story_fields),
        ]
    )

    html = (
        "<div style=\"font-family:Arial,sans-serif;max-width:760px;color:#171717\">"
        "<h1>New coach application</h1>"
        "<h2>Contact</h2>"
        f"{_section_html(contact_fields)}"
        "<h2>Profile</h2>"
        f"{_section_html(profile_fields)}"
        "<h2>Details</h2>"
        f"{_section_html(story_fields)}"
        "</div>"
    )

    reply_to: Optional[str] = email if "@" in email else None
    send_email(
        to=SUPPORT_EMAIL,
        subject=f"[Coach application] {full_name}",
        text=text,
        html=html,
        reply_to=reply_to,
    )
