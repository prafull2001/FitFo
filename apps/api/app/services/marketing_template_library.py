"""Reusable message templates (`marketing_email_templates`, migration 238).

`marketing_templates.py` is seed *content* for the four community 31-day
arcs — a fixed Python constant (`EMAIL_ARC`) consumed only by `POST /seed`.
It has no concept of "save this block layout I just built, browse a
gallery, drop it onto a different step" — that is what §6-G4 asked for, and
what this module is. The table is deliberately named
`marketing_email_templates`, not `marketing_templates`, to stay
distinguishable from that Python module (same reasoning as the migration's
own comment on the table).

A ``source='builtin'`` template ships with the product and can never be
deleted; only a ``source='custom'`` one — saved from a real message via
:func:`save_step_as_template` — can be removed, so a bad delete never quietly
empties out the gallery's starting set.
"""

from __future__ import annotations

import logging
import re
from typing import Any, Dict, List, Optional

from app.services import marketing_campaigns, marketing_db as mdb
from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

_KEY_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,60}$")
_CHANNELS = ("email", "sms")
_SOURCES = ("builtin", "custom")

_TEMPLATE_FIELDS = (
    "id, key, name, description, channel, blocks, theme, subject, preheader, "
    "sms_body, source, category, coach_id, usage_count, created_by, created_at, updated_at"
)

# The fields a template hands to a step. Kept as its own tuple so
# _template_patch (the payload-shape logic) and the create/update field
# allow-lists cannot silently drift apart.
_APPLIABLE_FIELDS = ("blocks", "subject", "preheader", "sms_body")


def _slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", str(name or "").lower()).strip("-")[:60] or "template"


def _template_patch(template: Dict[str, Any]) -> Dict[str, Any]:
    """The subset of a template's content that actually gets copied onto a
    step — only the fields the template set to something non-blank, so
    applying an SMS template to an email step's ``preheader`` doesn't clobber
    it with ``None``.
    """
    return {
        field: template.get(field)
        for field in _APPLIABLE_FIELDS
        if template.get(field) not in (None, "")
    }


def _require_patch(patch: Dict[str, Any]) -> Dict[str, Any]:
    """Refuse to 'apply' a template that would change nothing on the step."""
    if not patch:
        raise ValueError("This template has no content to apply.")
    return patch


def _assert_deletable(template: Dict[str, Any]) -> None:
    """A ``source='builtin'`` template ships with the product — refuse to let
    it be deleted rather than let one wrong click empty out the gallery's
    starting set."""
    if template.get("source") == "builtin":
        raise ValueError("Built-in templates cannot be deleted.")


# ---------------------------------------------------------------------------
# Reads
# ---------------------------------------------------------------------------

def list_templates(
    *, channel: Optional[str] = None, coach_id: Optional[str] = None
) -> List[Dict[str, Any]]:
    query = get_supabase().table(mdb.T_EMAIL_TEMPLATES).select(_TEMPLATE_FIELDS)
    if channel:
        query = query.eq("channel", channel)
    if coach_id:
        query = query.eq("coach_id", coach_id)
    try:
        return query.order("created_at", desc=True).execute().data or []
    except Exception:
        _LOG.info("marketing: templates table unavailable, treating as empty")
        return []


def get_template(template_id: str) -> Optional[Dict[str, Any]]:
    return mdb.fetch_one(mdb.T_EMAIL_TEMPLATES, _TEMPLATE_FIELDS, filters=[("eq", "id", template_id)])


def get_template_by_key(key: str) -> Optional[Dict[str, Any]]:
    return mdb.fetch_one(
        mdb.T_EMAIL_TEMPLATES, _TEMPLATE_FIELDS, filters=[("eq", "key", str(key).strip().lower())]
    )


def require_template(template_id: str) -> Dict[str, Any]:
    template = get_template(template_id)
    if not template:
        raise ValueError("Template not found.")
    return template


# ---------------------------------------------------------------------------
# Writes
# ---------------------------------------------------------------------------

def create_template(
    *,
    key: Optional[str] = None,
    name: str,
    channel: str = "email",
    blocks: Optional[List[Dict[str, Any]]] = None,
    theme: Optional[Dict[str, Any]] = None,
    subject: Optional[str] = None,
    preheader: Optional[str] = None,
    sms_body: Optional[str] = None,
    description: Optional[str] = None,
    category: Optional[str] = None,
    coach_id: Optional[str] = None,
    source: str = "custom",
    actor: Optional[str] = None,
) -> Dict[str, Any]:
    nm = str(name or "").strip()
    if not nm:
        raise ValueError("A template needs a name.")
    if channel not in _CHANNELS:
        raise ValueError(f"channel must be one of {_CHANNELS}")
    if source not in _SOURCES:
        raise ValueError(f"source must be one of {_SOURCES}")
    slug = str(key or "").strip().lower() or _slugify(nm)
    if not _KEY_RE.match(slug):
        raise ValueError("Key must be lowercase letters, numbers, dots, dashes or underscores.")
    if get_template_by_key(slug):
        raise ValueError(f"A template with key {slug!r} already exists.")

    row = {
        "key": slug,
        "name": nm,
        "description": description,
        "channel": channel,
        "blocks": blocks or [],
        "theme": theme,
        "subject": subject,
        "preheader": preheader,
        "sms_body": sms_body,
        "source": source,
        "category": category,
        "coach_id": coach_id,
        "created_by": actor,
    }
    created = get_supabase().table(mdb.T_EMAIL_TEMPLATES).insert(row).execute().data or []
    result = created[0] if created else row
    mdb.record_audit(
        actor=actor,
        action="template.create",
        entity_type="template",
        entity_id=result.get("id"),
        summary=nm,
    )
    return result


def update_template(
    template_id: str, patch: Dict[str, Any], *, actor: Optional[str] = None
) -> Dict[str, Any]:
    before = require_template(template_id)
    allowed = {
        "name", "description", "channel", "blocks", "theme", "subject",
        "preheader", "sms_body", "category", "coach_id",
    }
    clean = {k: v for k, v in patch.items() if k in allowed}
    if "channel" in clean and clean["channel"] not in _CHANNELS:
        raise ValueError(f"channel must be one of {_CHANNELS}")
    if "name" in clean and not str(clean["name"] or "").strip():
        raise ValueError("A template needs a name.")
    if not clean:
        raise ValueError("Nothing to update.")
    clean["updated_at"] = mdb.utc_now_iso()
    rows = (
        get_supabase().table(mdb.T_EMAIL_TEMPLATES).update(clean).eq("id", template_id).execute().data
        or []
    )
    mdb.record_audit(
        actor=actor,
        action="template.update",
        entity_type="template",
        entity_id=template_id,
        summary=", ".join(sorted(clean)),
        before={k: before.get(k) for k in clean if k in before and k != "blocks"},
        after={k: v for k, v in clean.items() if k != "blocks"},
    )
    return rows[0] if rows else {}


def delete_template(template_id: str, *, actor: Optional[str] = None) -> Dict[str, Any]:
    template = require_template(template_id)
    _assert_deletable(template)
    get_supabase().table(mdb.T_EMAIL_TEMPLATES).delete().eq("id", template_id).execute()
    mdb.record_audit(
        actor=actor,
        action="template.delete",
        entity_type="template",
        entity_id=template_id,
        summary=str(template.get("name")),
    )
    return {"deleted": True, "id": template_id}


def _increment_usage(template_id: str) -> None:
    template = get_template(template_id)
    if not template:
        return
    try:
        get_supabase().table(mdb.T_EMAIL_TEMPLATES).update(
            {
                "usage_count": int(template.get("usage_count") or 0) + 1,
                "updated_at": mdb.utc_now_iso(),
            }
        ).eq("id", template_id).execute()
    except Exception:
        _LOG.warning("marketing: could not bump usage_count for %s", template_id, exc_info=True)


def apply_to_step(template_id: str, step_id: str, *, actor: Optional[str] = None) -> Dict[str, Any]:
    """Copy a template's content onto a step, and count the use.

    Goes through ``marketing_campaigns.update_step`` rather than writing the
    step row directly, so this gets the same block validation, audit trail,
    and "nothing to update" guard every other step edit gets.
    """
    template = require_template(template_id)
    patch = _require_patch(_template_patch(template))

    step = marketing_campaigns.update_step(step_id, patch, actor=actor)
    _increment_usage(template_id)
    mdb.record_audit(
        actor=actor,
        action="template.apply",
        entity_type="template",
        entity_id=template_id,
        summary=f"applied to step {step_id}",
    )
    return {"step": step, "template_id": template_id}


def save_step_as_template(
    step_id: str,
    name: str,
    *,
    key: Optional[str] = None,
    description: Optional[str] = None,
    category: Optional[str] = None,
    coach_id: Optional[str] = None,
    actor: Optional[str] = None,
) -> Dict[str, Any]:
    """The "Save as template" button (campaigns spec §2.4.1): freeze one
    step's current content into a new, reusable template."""
    step = marketing_campaigns.get_step(step_id)
    if not step:
        raise ValueError("Step not found.")
    return create_template(
        key=key,
        name=name,
        channel=step.get("channel") or "email",
        blocks=step.get("blocks"),
        subject=step.get("subject"),
        preheader=step.get("preheader"),
        sms_body=step.get("sms_body"),
        description=description,
        category=category,
        coach_id=coach_id,
        source="custom",
        actor=actor,
    )
