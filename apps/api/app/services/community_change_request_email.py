"""Support email for member-submitted $30 program change requests."""

from __future__ import annotations

from html import escape
from typing import Any, Mapping, Sequence

from app.services.email_send import send_email

SUPPORT_EMAIL = "support@fitfo.app"


def _clean(value: Any, fallback: str = "Not provided") -> str:
    text = str(value or "").strip()
    return text or fallback


def _program_text(snapshot: Mapping[str, Any]) -> str:
    lines = [
        f"Program: {_clean(snapshot.get('split_name'))}",
        f"Template: {_clean(snapshot.get('template_id'))}",
        f"Split code: {_clean(snapshot.get('split_code'))}",
        f"Completed sessions: {int(snapshot.get('completed_sessions') or 0)}",
        f"Deload active: {'Yes' if snapshot.get('deload_active') else 'No'}",
        "",
        "Current workout days:",
    ]
    for day in snapshot.get("days") or []:
        exercises = day.get("exercises") or []
        lines.append(
            f"- {_clean(day.get('scheduled_weekday')).title()}: "
            f"{_clean(day.get('day_name'))}"
        )
        for exercise in exercises:
            weight = exercise.get("prescribed_weight")
            weight_text = f", {weight} lb" if weight is not None else ""
            paused = " [PAUSED]" if exercise.get("disabled") else ""
            lines.append(
                f"  • {_clean(exercise.get('name'))}: "
                f"{int(exercise.get('sets') or 2)} sets, "
                f"{_clean(exercise.get('rep_range'))} reps"
                f"{weight_text}{paused}"
            )
    return "\n".join(lines)


def _program_html(snapshot: Mapping[str, Any]) -> str:
    day_blocks: list[str] = []
    for day in snapshot.get("days") or []:
        exercise_items = []
        for exercise in day.get("exercises") or []:
            weight = exercise.get("prescribed_weight")
            weight_text = f" · {escape(str(weight))} lb" if weight is not None else ""
            paused = " · PAUSED" if exercise.get("disabled") else ""
            exercise_items.append(
                "<li>"
                f"<strong>{escape(_clean(exercise.get('name')))}</strong>"
                f" — {int(exercise.get('sets') or 2)} sets · "
                f"{escape(_clean(exercise.get('rep_range')))} reps"
                f"{weight_text}{paused}</li>"
            )
        day_blocks.append(
            "<li style=\"margin-bottom:12px\">"
            f"<strong>{escape(_clean(day.get('scheduled_weekday')).title())}: "
            f"{escape(_clean(day.get('day_name')))}</strong>"
            f"<ul>{''.join(exercise_items)}</ul></li>"
        )
    return (
        "<ul>"
        f"<li>Program: {escape(_clean(snapshot.get('split_name')))}</li>"
        f"<li>Template: {escape(_clean(snapshot.get('template_id')))}</li>"
        f"<li>Split code: {escape(_clean(snapshot.get('split_code')))}</li>"
        f"<li>Completed sessions: {int(snapshot.get('completed_sessions') or 0)}</li>"
        f"<li>Deload active: {'Yes' if snapshot.get('deload_active') else 'No'}</li>"
        "</ul>"
        "<h3>Current workout days</h3>"
        f"<ol>{''.join(day_blocks)}</ol>"
    )


def send_community_change_request_email(
    *,
    request_row: Mapping[str, Any],
    profile: Mapping[str, Any],
) -> None:
    """Email support the trusted member profile, request, photos, and program."""
    snapshot = request_row.get("program_snapshot") or {}
    photo_urls: Sequence[str] = request_row.get("photo_urls") or []
    full_name = _clean(profile.get("full_name"), "Unknown member")
    username = _clean(profile.get("username"))
    email = _clean(profile.get("email"))
    phone = _clean(profile.get("phone"))
    profile_id = _clean(request_row.get("user_id"))
    request_id = _clean(request_row.get("id"))
    created_at = _clean(request_row.get("created_at"))
    message = _clean(request_row.get("message"))

    photo_text = (
        "\n".join(f"- Photo {index + 1}: {url}" for index, url in enumerate(photo_urls))
        if photo_urls
        else "No photos attached."
    )
    text = (
        "New $30 Community Programming change request\n\n"
        "MEMBER\n"
        f"Name: {full_name}\n"
        f"Username: {username}\n"
        f"Email: {email}\n"
        f"Phone: {phone}\n"
        f"Profile ID: {profile_id}\n"
        f"Request ID: {request_id}\n"
        f"Submitted: {created_at}\n\n"
        "REQUESTED CHANGES\n"
        f"{message}\n\n"
        "ATTACHED PHOTOS\n"
        f"{photo_text}\n\n"
        "CURRENT PROGRAM\n"
        f"{_program_text(snapshot)}"
    )

    photo_html = (
        "".join(
            (
                f"<a href=\"{escape(url, quote=True)}\" "
                "style=\"display:inline-block;margin:0 10px 10px 0\">"
                f"<img src=\"{escape(url, quote=True)}\" alt=\"Attachment {index + 1}\" "
                "style=\"width:180px;height:180px;object-fit:cover;"
                "border-radius:10px;border:1px solid #ddd\"></a>"
            )
            for index, url in enumerate(photo_urls)
        )
        if photo_urls
        else "<p>No photos attached.</p>"
    )
    html = (
        "<div style=\"font-family:Arial,sans-serif;max-width:760px;color:#171717\">"
        "<h1>New $30 program change request</h1>"
        "<h2>Member</h2>"
        "<ul>"
        f"<li>Name: {escape(full_name)}</li>"
        f"<li>Username: {escape(username)}</li>"
        f"<li>Email: {escape(email)}</li>"
        f"<li>Phone: {escape(phone)}</li>"
        f"<li>Profile ID: {escape(profile_id)}</li>"
        f"<li>Request ID: {escape(request_id)}</li>"
        f"<li>Submitted: {escape(created_at)}</li>"
        "</ul>"
        "<h2>Requested changes</h2>"
        f"<div style=\"white-space:pre-wrap;padding:16px;border-radius:10px;"
        f"background:#f5f5f5\">{escape(message)}</div>"
        "<h2>Attached photos</h2>"
        f"{photo_html}"
        "<h2>Current program</h2>"
        f"{_program_html(snapshot)}"
        "</div>"
    )
    reply_to = (
        str(profile.get("email") or "").strip()
        if "@" in str(profile.get("email") or "")
        else None
    )
    send_email(
        to=SUPPORT_EMAIL,
        subject=f"[Program change] {full_name} · $30 Community",
        text=text,
        html=html,
        reply_to=reply_to,
    )
