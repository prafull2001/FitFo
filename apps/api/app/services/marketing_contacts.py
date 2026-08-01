"""Contacts and lead lists: who we can contact, on which channel, and why.

A *contact* is a person, not an address — it carries an email and/or a phone,
so the same human is one row whether a campaign reaches them by email today
and SMS next week. Uniqueness is enforced per identifier (partial unique
indexes on ``lower(email)`` and ``phone``), which is what stops an import from
quietly creating a duplicate that then receives every message twice.

A *list* is a named audience. Lists are additive and ongoing: ``sync_sources``
pulls newly-arrived leads in from the underlying tables on every scheduler
tick, so a campaign that has been running for a month still picks up somebody
who signed up an hour ago. Removals are recorded (``status='removed'`` with a
reason), never deleted — "why did this person stop getting emails" has to be
answerable a year later.

Suppression is never stored here twice. ``email_opt_outs`` / ``sms_opt_outs``
remain the single source of truth; the ``*_status`` columns are a denormalised
mirror kept in step by :func:`refresh_suppression_status`.
"""

from __future__ import annotations

import csv
import io
import logging
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set, Tuple

from app.services import campaigns as blast_campaigns
from app.services import marketing_db as mdb
from app.services import sms_marketing
from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

_CONTACT_FIELDS = (
    "id, email, phone, first_name, last_name, full_name, profile_id, country, region, "
    "city, timezone, source, source_detail, coach_id, coach_source, attributes, tags, "
    "email_status, sms_status, email_status_reason, sms_status_reason, converted_at, "
    "conversion_source, created_at, updated_at"
)

# Lead tables the engine knows how to pull from, and how to read them.
LEAD_SOURCES: Dict[str, Dict[str, Any]] = {
    "coaching_presale_leads": {
        "label": "Coach storefront leads",
        "table": "coaching_presale_leads",
        "fields": "email, phone, name, coach_id, source, kind, created_at",
        "name_field": "name",
        "coach_scoped": True,
    },
    # Webinar/live RSVPs are not a separate table — they are presale-lead rows
    # carrying a live-stream source or kind. Exposing them as their own source
    # is what lets a webinar funnel pull only the people who RSVP'd, rather
    # than every lead the coach has ever had.
    "coaching_webinar_rsvps": {
        "label": "Webinar / live RSVPs",
        "table": "coaching_presale_leads",
        "fields": "email, phone, name, coach_id, source, kind, created_at",
        "name_field": "name",
        "coach_scoped": True,
        "rsvp_only": True,
    },
    "coaching_2on1_presale_leads": {
        "label": "Jacob & Nuno 2:1 leads",
        "table": "coaching_2on1_presale_leads",
        "fields": "email, phone, name, created_at",
        "name_field": "name",
        "coach_scoped": False,
    },
    "profiles": {
        "label": "App signups",
        "table": "profiles",
        "fields": "id, email, phone, full_name, username, sms_opt_in_at, created_at",
        "name_field": "full_name",
        "coach_scoped": False,
    },
}

# Mirrors coaching_public.LIVE_RSVP_SOURCES, plus the kind values a webinar
# RSVP can carry. Imported lazily at call time so a rename there surfaces as a
# failed sync rather than an import error at boot.
_RSVP_KINDS = frozenset({"live_rsvp", "webinar_rsvp"})


def _is_rsvp_row(row: Dict[str, Any]) -> bool:
    if str(row.get("kind") or "").strip().lower() in _RSVP_KINDS:
        return True
    try:
        from app.services.coaching_public import is_live_rsvp_source

        return bool(is_live_rsvp_source(row.get("source")))
    except Exception:
        _LOG.warning("marketing: RSVP predicate unavailable, treating row as non-RSVP")
        return False


# ---------------------------------------------------------------------------
# Name helpers
# ---------------------------------------------------------------------------

def split_name(full: Optional[str]) -> Tuple[Optional[str], Optional[str]]:
    parts = [p for p in str(full or "").strip().split() if p]
    if not parts:
        return None, None
    if len(parts) == 1:
        return parts[0], None
    return parts[0], " ".join(parts[1:])


# ---------------------------------------------------------------------------
# Contacts
# ---------------------------------------------------------------------------

def find_contact(
    *, email: Optional[str] = None, phone: Optional[str] = None
) -> Optional[Dict[str, Any]]:
    address = mdb.clean_email(email)
    number = mdb.clean_phone(phone)
    if address:
        row = mdb.fetch_one(mdb.T_CONTACTS, _CONTACT_FIELDS, filters=[("eq", "email", address)])
        if row:
            return row
    if number:
        return mdb.fetch_one(mdb.T_CONTACTS, _CONTACT_FIELDS, filters=[("eq", "phone", number)])
    return None


def upsert_contact(
    *,
    email: Optional[str] = None,
    phone: Optional[str] = None,
    name: Optional[str] = None,
    first_name: Optional[str] = None,
    last_name: Optional[str] = None,
    profile_id: Optional[str] = None,
    source: str = "manual",
    source_detail: Optional[str] = None,
    country: Optional[str] = None,
    timezone_name: Optional[str] = None,
    attributes: Optional[Dict[str, Any]] = None,
    tags: Optional[List[str]] = None,
    coach_id: Optional[str] = None,
    coach_source: Optional[str] = None,
) -> Dict[str, Any]:
    """Create or enrich a contact. Existing values win over blank new ones.

    Enrichment is one-directional on purpose: a later import that happens to
    carry no first name must not blank out one an earlier import supplied.
    """
    address = mdb.clean_email(email)
    number = mdb.clean_phone(phone)
    if not address and not number:
        raise ValueError("A contact needs an email address or a phone number.")

    if not first_name and not last_name:
        first_name, last_name = split_name(name)
    full_name = (name or " ".join(p for p in (first_name, last_name) if p)).strip() or None

    existing = find_contact(email=address, phone=number)
    supa = get_supabase()

    if existing:
        patch: Dict[str, Any] = {"updated_at": mdb.utc_now_iso()}
        for column, value in (
            ("email", address),
            ("phone", number),
            ("first_name", first_name),
            ("last_name", last_name),
            ("full_name", full_name),
            ("profile_id", profile_id),
            ("country", (country or "").upper() or None),
            ("timezone", timezone_name),
            ("source_detail", source_detail),
            # First attribution wins. A lead who turns up through two creators
            # keeps the one who actually found them, rather than flip-flopping
            # every sync and taking their campaign membership with it.
            ("coach_id", coach_id),
            ("coach_source", coach_source),
        ):
            if value and not existing.get(column):
                patch[column] = value
        if attributes:
            merged = dict(existing.get("attributes") or {})
            merged.update({k: v for k, v in attributes.items() if v not in (None, "")})
            patch["attributes"] = merged
        if tags:
            merged_tags = sorted({*(existing.get("tags") or []), *tags})
            patch["tags"] = merged_tags
        if len(patch) > 1:
            supa.table(mdb.T_CONTACTS).update(patch).eq("id", existing["id"]).execute()
            existing.update(patch)
        return existing

    row = {
        "email": address,
        "phone": number,
        "first_name": first_name,
        "last_name": last_name,
        "full_name": full_name,
        "profile_id": profile_id,
        "country": (country or "").upper() or None,
        "timezone": timezone_name,
        "source": source,
        "source_detail": mdb.truncate(source_detail, 200),
        "coach_id": coach_id,
        "coach_source": coach_source,
        "attributes": attributes or {},
        "tags": tags or [],
        "email_status": "unsubscribed" if (address and mdb.is_email_suppressed(address)) else "subscribed",
        "sms_status": "unsubscribed" if (number and mdb.is_phone_suppressed(number)) else "unknown",
    }
    try:
        created = supa.table(mdb.T_CONTACTS).insert(row).execute().data or []
    except Exception as exc:
        # Two workers racing the same lead is normal, not exceptional.
        if "duplicate key" in str(exc).lower() or "23505" in str(exc):
            found = find_contact(email=address, phone=number)
            if found:
                return found
        raise
    return created[0] if created else row


def update_contact(contact_id: str, patch: Dict[str, Any], *, actor: Optional[str] = None) -> Dict[str, Any]:
    allowed = {
        "email", "phone", "first_name", "last_name", "full_name", "country", "region",
        "city", "timezone", "attributes", "tags", "source_detail",
    }
    clean: Dict[str, Any] = {}
    for key, value in patch.items():
        if key not in allowed:
            continue
        if key == "email":
            value = mdb.clean_email(value)
            if patch.get("email") and not value:
                raise ValueError("Enter a valid email address.")
        if key == "phone":
            value = mdb.clean_phone(value)
            if patch.get("phone") and not value:
                raise ValueError("Enter a valid phone number.")
        clean[key] = value
    if not clean:
        raise ValueError("Nothing to update.")
    clean["updated_at"] = mdb.utc_now_iso()
    rows = (
        get_supabase().table(mdb.T_CONTACTS).update(clean).eq("id", contact_id).execute().data or []
    )
    mdb.record_audit(
        actor=actor,
        action="contact.update",
        entity_type="contact",
        entity_id=contact_id,
        summary=", ".join(sorted(clean)),
        after=clean,
    )
    return rows[0] if rows else {}


def _normalize_tags(tags: Optional[Sequence[str]]) -> List[str]:
    """Trim and drop blanks. Order doesn't matter — this only ever feeds an
    'any of these' match, never a display list."""
    return [str(t).strip() for t in (tags or []) if str(t).strip()]


def _normalize_attributes(attributes: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Drop blank keys/values so an empty form field doesn't become a filter
    that matches nothing."""
    return {
        str(k): v
        for k, v in (attributes or {}).items()
        if k not in (None, "") and v not in (None, "")
    }


def _matches_contact_filters(
    row: Dict[str, Any],
    *,
    search: Optional[str] = None,
    email_status: Optional[str] = None,
    sms_status: Optional[str] = None,
    tags: Optional[Sequence[str]] = None,
    country: Optional[str] = None,
    source: Optional[str] = None,
    coach_id: Optional[str] = None,
    attributes: Optional[Dict[str, Any]] = None,
) -> bool:
    """The in-Python equivalent of the Postgres filter chain below, used for
    the >300-id scope where a single ``in_`` query would exceed PostgREST's
    URL length limit. Kept as one function so the two code paths (query
    builder vs. Python list comprehension) cannot silently diverge on what a
    filter means.
    """
    if email_status and row.get("email_status") != email_status:
        return False
    if sms_status and row.get("sms_status") != sms_status:
        return False
    tag_set = {str(t) for t in (tags or [])}
    if tag_set and not tag_set.intersection(row.get("tags") or []):
        return False
    if country and str(row.get("country") or "").upper() != str(country).upper():
        return False
    if source and row.get("source") != source:
        return False
    if coach_id and str(row.get("coach_id") or "") != str(coach_id):
        return False
    row_attrs = row.get("attributes") or {}
    if any(str(row_attrs.get(k)) != str(v) for k, v in (attributes or {}).items()):
        return False
    term = (search or "").strip().lower()
    if term:
        haystacks = (
            str(row.get("email") or ""),
            str(row.get("phone") or ""),
            str(row.get("full_name") or ""),
        )
        if not any(term in h.lower() for h in haystacks):
            return False
    return True


def list_contacts(
    *,
    list_id: Optional[str] = None,
    campaign_id: Optional[str] = None,
    search: Optional[str] = None,
    email_status: Optional[str] = None,
    sms_status: Optional[str] = None,
    tags: Optional[Sequence[str]] = None,
    country: Optional[str] = None,
    source: Optional[str] = None,
    coach_id: Optional[str] = None,
    attributes: Optional[Dict[str, Any]] = None,
    limit: int = 50,
    offset: int = 0,
) -> Dict[str, Any]:
    """Paged contact browser. ``list_id``/``campaign_id`` scope it to an audience.

    ``tags`` is match-any (a Postgres array overlap, not "has every tag") —
    the Audience workspace's Filter rail (§2.6 of the campaigns spec) reads as
    "any of these tags", the same way an email client's label filter does.
    ``attributes`` is an exact key/value match against the contact's merge-tag
    data, e.g. ``{"plan": "annual"}``.
    """
    supa = get_supabase()
    scoped_ids: Optional[List[str]] = None
    tag_list = _normalize_tags(tags)
    attrs = _normalize_attributes(attributes)
    country_norm = (country or "").strip().upper() or None

    if list_id:
        member_rows = mdb.page_rows(
            mdb.T_LIST_MEMBERS,
            "contact_id",
            filters=[("eq", "list_id", list_id), ("eq", "status", "active")],
        )
        scoped_ids = [str(r["contact_id"]) for r in member_rows if r.get("contact_id")]
    elif campaign_id:
        enrollment_rows = mdb.page_rows(
            mdb.T_ENROLLMENTS, "contact_id", filters=[("eq", "campaign_id", campaign_id)]
        )
        scoped_ids = [str(r["contact_id"]) for r in enrollment_rows if r.get("contact_id")]

    if scoped_ids is not None and not scoped_ids:
        return {"total": 0, "rows": []}

    query = supa.table(mdb.T_CONTACTS).select(_CONTACT_FIELDS, count="exact")
    if scoped_ids is not None:
        # PostgREST caps URL length; a very large scope is filtered in Python.
        if len(scoped_ids) <= 300:
            query = query.in_("id", scoped_ids)
        else:
            return _filter_large_scope(
                scoped_ids,
                search=search,
                email_status=email_status,
                sms_status=sms_status,
                tags=tag_list,
                country=country_norm,
                source=source,
                coach_id=coach_id,
                attributes=attrs,
                limit=limit,
                offset=offset,
            )
    if search:
        pattern = f"%{search.strip()}%"
        query = query.or_(
            ",".join(
                [
                    f"email.ilike.{pattern}",
                    f"phone.ilike.{pattern}",
                    f"full_name.ilike.{pattern}",
                    f"first_name.ilike.{pattern}",
                ]
            )
        )
    if email_status:
        query = query.eq("email_status", email_status)
    if sms_status:
        query = query.eq("sms_status", sms_status)
    if tag_list:
        query = query.overlaps("tags", tag_list)
    if country_norm:
        query = query.eq("country", country_norm)
    if source:
        query = query.eq("source", source)
    if coach_id:
        query = query.eq("coach_id", coach_id)
    for key, value in attrs.items():
        query = query.eq(f"attributes->>{key}", str(value))

    result = (
        query.order("created_at", desc=True).range(offset, offset + limit - 1).execute()
    )
    return {"total": result.count or 0, "rows": result.data or []}


def _filter_large_scope(
    scoped_ids: List[str],
    *,
    search: Optional[str],
    email_status: Optional[str],
    sms_status: Optional[str],
    tags: Optional[Sequence[str]] = None,
    country: Optional[str] = None,
    source: Optional[str] = None,
    coach_id: Optional[str] = None,
    attributes: Optional[Dict[str, Any]] = None,
    limit: int,
    offset: int,
) -> Dict[str, Any]:
    wanted = set(scoped_ids)
    rows: List[Dict[str, Any]] = []
    for chunk in mdb.chunks(scoped_ids, 200):
        found = (
            get_supabase()
            .table(mdb.T_CONTACTS)
            .select(_CONTACT_FIELDS)
            .in_("id", list(chunk))
            .execute()
            .data
            or []
        )
        rows.extend(found)
    filtered = [
        r
        for r in rows
        if str(r.get("id")) in wanted
        and _matches_contact_filters(
            r,
            search=search,
            email_status=email_status,
            sms_status=sms_status,
            tags=tags,
            country=country,
            source=source,
            coach_id=coach_id,
            attributes=attributes,
        )
    ]
    filtered.sort(key=lambda r: str(r.get("created_at") or ""), reverse=True)
    return {"total": len(filtered), "rows": filtered[offset : offset + limit]}


def get_contact(contact_id: str) -> Optional[Dict[str, Any]]:
    return mdb.fetch_one(mdb.T_CONTACTS, _CONTACT_FIELDS, filters=[("eq", "id", contact_id)])


def contacts_by_ids(ids: Sequence[str]) -> Dict[str, Dict[str, Any]]:
    out: Dict[str, Dict[str, Any]] = {}
    for chunk in mdb.chunks(list(ids), 200):
        rows = (
            get_supabase()
            .table(mdb.T_CONTACTS)
            .select(_CONTACT_FIELDS)
            .in_("id", list(chunk))
            .execute()
            .data
            or []
        )
        for row in rows:
            out[str(row["id"])] = row
    return out


# ---------------------------------------------------------------------------
# Suppression mirror
# ---------------------------------------------------------------------------

def mark_unsubscribed(
    *,
    contact_id: Optional[str] = None,
    email: Optional[str] = None,
    phone: Optional[str] = None,
    channel: str = "email",
    reason: str = "unsubscribe",
) -> None:
    """Suppress a person on one channel, everywhere.

    Writes the shared opt-out list first — that is the list every sender reads,
    including the old blast pages — then mirrors it onto the contact row so the
    dashboard can show state without a join.
    """
    contact = None
    if contact_id:
        contact = get_contact(contact_id)
    if contact is None:
        contact = find_contact(email=email, phone=phone)

    address = mdb.clean_email(email or (contact or {}).get("email"))
    number = mdb.clean_phone(phone or (contact or {}).get("phone"))

    if channel == "email" and address:
        blast_campaigns.record_email_opt_out(address, source="unsubscribe", reason=reason)
    elif channel == "sms" and number:
        sms_marketing.record_opt_out(number, source="manual", last_message=reason)

    if contact:
        patch = (
            {"email_status": "unsubscribed", "email_status_reason": mdb.truncate(reason, 200)}
            if channel == "email"
            else {"sms_status": "unsubscribed", "sms_status_reason": mdb.truncate(reason, 200)}
        )
        patch["updated_at"] = mdb.utc_now_iso()
        get_supabase().table(mdb.T_CONTACTS).update(patch).eq("id", contact["id"]).execute()


def mark_status(
    contact_id: str,
    *,
    channel: str,
    status: str,
    reason: Optional[str] = None,
) -> None:
    column = "email_status" if channel == "email" else "sms_status"
    reason_column = f"{column}_reason"
    get_supabase().table(mdb.T_CONTACTS).update(
        {
            column: status,
            reason_column: mdb.truncate(reason, 200),
            "updated_at": mdb.utc_now_iso(),
        }
    ).eq("id", contact_id).execute()


def mark_converted(contact_id: str, *, source: str = "purchase") -> None:
    get_supabase().table(mdb.T_CONTACTS).update(
        {
            "converted_at": mdb.utc_now_iso(),
            "conversion_source": mdb.truncate(source, 200),
            "updated_at": mdb.utc_now_iso(),
        }
    ).eq("id", contact_id).execute()


def refresh_suppression_status(*, limit: int = 20_000) -> Dict[str, int]:
    """Re-mirror the shared opt-out lists onto contact rows.

    Runs on a slow tick. Someone can be suppressed by a path that never touches
    this module (a STOP reply hitting the Telnyx webhook, an unsubscribe from a
    legacy blast), and without this the dashboard would keep showing them as
    subscribed even though every send correctly skips them.
    """
    suppressed_emails = mdb.suppressed_emails()
    suppressed_phones = mdb.suppressed_phones()
    updated = {"email": 0, "sms": 0, "resubscribed": 0}

    rows = mdb.page_rows(
        mdb.T_CONTACTS, "id, email, phone, email_status, sms_status", max_rows=limit
    )
    supa = get_supabase()
    for row in rows:
        patch: Dict[str, Any] = {}
        address = mdb.clean_email(row.get("email"))
        number = mdb.clean_phone(row.get("phone"))

        if address:
            should_be = "unsubscribed" if address in suppressed_emails else None
            if should_be and row.get("email_status") != "unsubscribed":
                patch["email_status"] = "unsubscribed"
                updated["email"] += 1
            elif not should_be and row.get("email_status") == "unsubscribed":
                # A START/resubscribe cleared the shared list; follow it.
                patch["email_status"] = "subscribed"
                updated["resubscribed"] += 1

        if number:
            if number in suppressed_phones and row.get("sms_status") != "unsubscribed":
                patch["sms_status"] = "unsubscribed"
                updated["sms"] += 1
            elif number not in suppressed_phones and row.get("sms_status") == "unsubscribed":
                patch["sms_status"] = "unknown"
                updated["resubscribed"] += 1

        if patch:
            patch["updated_at"] = mdb.utc_now_iso()
            try:
                supa.table(mdb.T_CONTACTS).update(patch).eq("id", row["id"]).execute()
            except Exception:
                _LOG.warning("marketing: suppression mirror failed for %s", row.get("id"))
    return updated


# ---------------------------------------------------------------------------
# Lists
# ---------------------------------------------------------------------------

def create_list(
    *,
    key: str,
    name: str,
    description: Optional[str] = None,
    campaign_id: Optional[str] = None,
    funnel_key: Optional[str] = None,
    auto_sources: Optional[List[str]] = None,
    segment_key: Optional[str] = None,
    segment_spec: Optional[Dict[str, Any]] = None,
    segment_channel: str = "email",
    actor: Optional[str] = None,
) -> Dict[str, Any]:
    slug = str(key or "").strip().lower()
    if not slug:
        raise ValueError("A list needs a key.")
    row = {
        "key": slug,
        "name": name.strip(),
        "description": description,
        "campaign_id": campaign_id,
        "funnel_key": funnel_key,
        "auto_sources": [s for s in (auto_sources or []) if s in LEAD_SOURCES],
        "segment_key": (segment_key or "").strip() or None,
        "segment_spec": segment_spec or {},
        "segment_channel": segment_channel if segment_channel in ("email", "sms") else "email",
        "created_by": actor,
    }
    # Deliberately not an upsert. marketing_lists' uniqueness is a FUNCTIONAL
    # index on lower(key) (235_marketing_engine.sql), and Postgres cannot infer
    # an expression index from `on_conflict="key"` — it raises 42P10, "no unique
    # or exclusion constraint matching the ON CONFLICT specification". That made
    # every seed run fail outright, which is why no campaign ever got created.
    #
    # Read-then-write instead, so this needs no migration. The race window is a
    # concurrent create of the same key, which the functional index still
    # rejects; we treat that as "someone else just made it" and re-read.
    supa = get_supabase()
    existing = get_list_by_key(slug)
    if existing:
        result = (
            supa.table(mdb.T_LISTS)
            .update({k: v for k, v in row.items() if k not in ("key", "created_by")})
            .eq("id", existing["id"])
            .execute()
            .data
            or [existing]
        )[0]
    else:
        try:
            created = supa.table(mdb.T_LISTS).insert(row).execute().data or []
            result = created[0] if created else row
        except Exception:
            re_read = get_list_by_key(slug)
            if not re_read:
                raise
            result = re_read
    mdb.record_audit(
        actor=actor, action="list.create", entity_type="list", entity_id=result.get("id"), summary=name
    )
    return result


def update_list(list_id: str, patch: Dict[str, Any], *, actor: Optional[str] = None) -> Dict[str, Any]:
    allowed = {
        "name", "description", "campaign_id", "funnel_key", "auto_sources",
        "segment_key", "segment_spec", "segment_channel",
    }
    clean = {k: v for k, v in patch.items() if k in allowed}
    if "auto_sources" in clean:
        clean["auto_sources"] = [s for s in (clean["auto_sources"] or []) if s in LEAD_SOURCES]
    if "segment_key" in clean:
        clean["segment_key"] = (str(clean["segment_key"] or "").strip()) or None
    if "segment_channel" in clean and clean["segment_channel"] not in ("email", "sms"):
        raise ValueError("segment_channel must be 'email' or 'sms'.")
    if not clean:
        raise ValueError("Nothing to update.")
    clean["updated_at"] = mdb.utc_now_iso()
    rows = get_supabase().table(mdb.T_LISTS).update(clean).eq("id", list_id).execute().data or []
    mdb.record_audit(
        actor=actor, action="list.update", entity_type="list", entity_id=list_id, after=clean
    )
    return rows[0] if rows else {}


def list_lists(*, campaign_id: Optional[str] = None) -> List[Dict[str, Any]]:
    query = get_supabase().table(mdb.T_LISTS).select("*")
    if campaign_id:
        query = query.eq("campaign_id", campaign_id)
    rows = query.order("created_at", desc=True).execute().data or []
    for row in rows:
        row["member_count"] = count_members(str(row["id"]))
    return rows


def get_list(list_id: str) -> Optional[Dict[str, Any]]:
    return mdb.fetch_one(mdb.T_LISTS, "*", filters=[("eq", "id", list_id)])


def get_list_by_key(key: str) -> Optional[Dict[str, Any]]:
    return mdb.fetch_one(mdb.T_LISTS, "*", filters=[("eq", "key", str(key).strip().lower())])


def count_members(list_id: str, *, status: str = "active") -> int:
    try:
        return mdb.count_rows(
            mdb.T_LIST_MEMBERS,
            filters=[("eq", "list_id", list_id), ("eq", "status", status)],
        )
    except Exception:
        return 0


def add_to_list(
    list_id: str,
    contact_ids: Sequence[str],
    *,
    source: str = "manual",
    actor: Optional[str] = None,
) -> Dict[str, int]:
    """Add contacts to a list. Re-adding a previously removed member
    reactivates their row rather than creating a second one."""
    if not contact_ids:
        return {"added": 0, "reactivated": 0}
    supa = get_supabase()
    added = reactivated = 0
    for chunk in mdb.chunks(list(contact_ids), 100):
        existing = {
            str(r["contact_id"]): r
            for r in (
                supa.table(mdb.T_LIST_MEMBERS)
                .select("id, contact_id, status")
                .eq("list_id", list_id)
                .in_("contact_id", list(chunk))
                .execute()
                .data
                or []
            )
        }
        fresh = []
        for contact_id in chunk:
            row = existing.get(str(contact_id))
            if row is None:
                fresh.append(
                    {
                        "list_id": list_id,
                        "contact_id": contact_id,
                        "status": "active",
                        "source": source,
                        "added_by": actor,
                    }
                )
            elif row.get("status") != "active":
                supa.table(mdb.T_LIST_MEMBERS).update(
                    {
                        "status": "active",
                        "removed_at": None,
                        "removed_by": None,
                        "removed_reason": None,
                        "added_at": mdb.utc_now_iso(),
                        "added_by": actor,
                    }
                ).eq("id", row["id"]).execute()
                reactivated += 1
        if fresh:
            supa.table(mdb.T_LIST_MEMBERS).upsert(
                fresh, on_conflict="list_id,contact_id", ignore_duplicates=True
            ).execute()
            added += len(fresh)
    mdb.record_audit(
        actor=actor,
        action="list.add_members",
        entity_type="list",
        entity_id=list_id,
        summary=f"added={added} reactivated={reactivated}",
    )
    return {"added": added, "reactivated": reactivated}


def remove_from_list(
    list_id: str,
    contact_ids: Sequence[str],
    *,
    reason: str = "removed by admin",
    actor: Optional[str] = None,
) -> int:
    if not contact_ids:
        return 0
    supa = get_supabase()
    removed = 0
    for chunk in mdb.chunks(list(contact_ids), 100):
        result = (
            supa.table(mdb.T_LIST_MEMBERS)
            .update(
                {
                    "status": "removed",
                    "removed_at": mdb.utc_now_iso(),
                    "removed_by": actor,
                    "removed_reason": mdb.truncate(reason, 300),
                }
            )
            .eq("list_id", list_id)
            .in_("contact_id", list(chunk))
            .execute()
        )
        removed += len(result.data or [])
    mdb.record_audit(
        actor=actor,
        action="list.remove_members",
        entity_type="list",
        entity_id=list_id,
        summary=f"removed={removed} reason={reason}",
    )
    return removed


def active_member_ids(list_id: str) -> List[str]:
    rows = mdb.page_rows(
        mdb.T_LIST_MEMBERS,
        "contact_id",
        filters=[("eq", "list_id", list_id), ("eq", "status", "active")],
    )
    return [str(r["contact_id"]) for r in rows if r.get("contact_id")]


def removed_members(list_id: str, *, limit: int = 100) -> List[Dict[str, Any]]:
    rows = (
        get_supabase()
        .table(mdb.T_LIST_MEMBERS)
        .select("contact_id, removed_at, removed_by, removed_reason")
        .eq("list_id", list_id)
        .eq("status", "removed")
        .order("removed_at", desc=True)
        .limit(limit)
        .execute()
        .data
        or []
    )
    contacts = contacts_by_ids([str(r["contact_id"]) for r in rows])
    for row in rows:
        row["contact"] = contacts.get(str(row["contact_id"]))
    return rows


# ---------------------------------------------------------------------------
# Importing
# ---------------------------------------------------------------------------

def import_contacts(
    entries: Iterable[Dict[str, Any]],
    *,
    list_id: Optional[str] = None,
    source: str = "csv_import",
    actor: Optional[str] = None,
) -> Dict[str, Any]:
    """Bulk add. Returns per-row outcomes so a bad paste is diagnosable."""
    created: List[str] = []
    skipped: List[Dict[str, str]] = []
    for index, entry in enumerate(entries, start=1):
        try:
            contact = upsert_contact(
                email=entry.get("email"),
                phone=entry.get("phone"),
                name=entry.get("name") or entry.get("full_name"),
                first_name=entry.get("first_name"),
                last_name=entry.get("last_name"),
                country=entry.get("country"),
                source=source,
                source_detail=entry.get("source_detail"),
                attributes={
                    k: v
                    for k, v in entry.items()
                    if k
                    not in {
                        "email", "phone", "name", "full_name", "first_name",
                        "last_name", "country", "source_detail",
                    }
                },
            )
            created.append(str(contact["id"]))
        except ValueError as exc:
            skipped.append({"row": str(index), "reason": str(exc)})
        except Exception as exc:  # pragma: no cover - provider hiccup
            skipped.append({"row": str(index), "reason": f"import failed: {exc}"})

    result: Dict[str, Any] = {
        "imported": len(created),
        "skipped": len(skipped),
        "errors": skipped[:50],
    }
    if list_id and created:
        result["list"] = add_to_list(list_id, created, source=source, actor=actor)
    mdb.record_audit(
        actor=actor,
        action="contacts.import",
        entity_type="list",
        entity_id=list_id,
        summary=f"imported={len(created)} skipped={len(skipped)} source={source}",
    )
    return result


def parse_contact_text(raw: str) -> List[Dict[str, Any]]:
    """Parse pasted contacts: CSV with headers, or one address/number per line.

    Accepting both matters because the realistic input is either an export
    somebody downloaded or a column copied straight out of a spreadsheet.
    """
    text = (raw or "").strip()
    if not text:
        return []

    first_line = text.splitlines()[0].lower()
    looks_like_csv = "," in first_line and any(
        header in first_line for header in ("email", "phone", "name")
    )
    if looks_like_csv:
        reader = csv.DictReader(io.StringIO(text))
        out: List[Dict[str, Any]] = []
        for row in reader:
            entry = {
                (key or "").strip().lower().replace(" ", "_"): (value or "").strip()
                for key, value in row.items()
                if key
            }
            if any(entry.values()):
                out.append(entry)
        return out

    entries: List[Dict[str, Any]] = []
    for line in text.replace(";", "\n").replace(",", "\n").splitlines():
        token = line.strip()
        if not token:
            continue
        if "@" in token:
            entries.append({"email": token})
        else:
            entries.append({"phone": token})
    return entries


# ---------------------------------------------------------------------------
# Sync from the live lead tables
# ---------------------------------------------------------------------------

def sync_segment(
    *,
    list_id: str,
    segment_key: str,
    segment_spec: Optional[Dict[str, Any]] = None,
    channel: str = "email",
    limit: int = 25_000,
    actor: Optional[str] = None,
) -> Dict[str, Any]:
    """Materialise one of the app's live segments into a list.

    The blast service knows fourteen segments computed against the app's own
    tables — paid, power_users, never_activated, inactive_30d, a coach's
    roster. The engine's lists could only be fed from four fixed lead tables,
    so "run a five-email sequence to power users" was expressible in neither
    system. This bridges them.

    It is a **snapshot**, refreshed on every sync, not a live view: contacts
    are real rows with real suppression state, so somebody who leaves the
    segment stops being enrolled but is not deleted. ``segment_synced_at``
    records when the snapshot was taken so the dashboard can say so plainly.
    """
    from app.services import campaigns as blast_campaigns

    spec = {
        "segment": segment_key,
        "profile_ids": [],
        "recipients": [],
        **(segment_spec or {}),
    }
    try:
        resolved = blast_campaigns.resolve_recipients(channel, spec)
    except ValueError as exc:
        raise ValueError(f"Could not resolve segment {segment_key!r}: {exc}") from exc

    # Only coach-scoped segments carry a creator; "all paid users" belongs to
    # nobody in particular.
    segment_coach_id = (
        str(spec.get("coach_id") or "").strip() or None
        if segment_key in ("coach_clients", "coach_paying")
        else None
    )

    known = list_known_identifiers(list_id)
    added_ids: List[str] = []
    for entry in resolved[:limit]:
        recipient = str(entry.get("recipient") or "").strip()
        if not recipient or recipient in known:
            continue
        try:
            contact = upsert_contact(
                email=recipient if channel == "email" else None,
                phone=recipient if channel == "sms" else None,
                name=entry.get("name"),
                profile_id=entry.get("profile_id"),
                source=f"segment:{segment_key}",
                source_detail=blast_campaigns.describe_audience(spec),
                coach_id=segment_coach_id,
                coach_source=f"segment:{segment_key}" if segment_coach_id else None,
            )
        except Exception:
            _LOG.warning("marketing: could not upsert %s from segment", recipient, exc_info=True)
            continue
        added_ids.append(str(contact["id"]))
        known.add(recipient)

    result: Dict[str, Any] = {
        "segment": segment_key,
        "channel": channel,
        "resolved": len(resolved),
        "added": 0,
    }
    if added_ids:
        outcome = add_to_list(list_id, added_ids, source="segment_sync", actor=actor or "scheduler")
        result["added"] = outcome["added"] + outcome["reactivated"]

    try:
        get_supabase().table(mdb.T_LISTS).update(
            {
                "segment_synced_at": mdb.utc_now_iso(),
                "segment_last_count": len(resolved),
                "updated_at": mdb.utc_now_iso(),
            }
        ).eq("id", list_id).execute()
    except Exception:
        _LOG.debug("marketing: could not stamp segment sync", exc_info=True)
    return result


def sync_sources(
    *,
    list_id: str,
    sources: Sequence[str],
    coach_id: Optional[str] = None,
    exclude_customers: bool = True,
    limit: int = 2000,
    actor: Optional[str] = None,
) -> Dict[str, Any]:
    """Pull new leads out of the source tables and onto a list.

    This is what makes a list "adaptive and ongoing" — it runs on the scheduler
    tick, so anybody who signs up while a campaign is mid-flight joins it.

    ``exclude_customers`` reuses the drip engine's own gate (see
    :func:`coaching_lead_drip.ever_customer_emails`) rather than reimplementing
    it: cold-pitching a first-month discount to somebody who already pays is
    the single worst thing this system can do, so there is exactly one
    definition of who that is.
    """
    known = list_known_identifiers(list_id)
    excluded: Set[str] = set()
    if exclude_customers:
        try:
            from app.services import coaching_lead_drip

            excluded = coaching_lead_drip.ever_customer_emails()
        except Exception:
            # Fail closed: without a working exclusion set we do not add
            # anybody, because the failure mode is pitching paying customers.
            _LOG.exception("marketing: customer exclusion unavailable, skipping sync")
            return {"added": 0, "scanned": 0, "skipped_customers": 0, "error": "exclusion_unavailable"}

    added_ids: List[str] = []
    scanned = 0
    skipped_customers = 0

    for source in sources:
        meta = LEAD_SOURCES.get(source)
        if not meta:
            continue
        rows = mdb.safe_page_rows(meta["table"], meta["fields"], max_rows=50_000)
        for row in rows:
            if len(added_ids) >= limit:
                break
            scanned += 1
            # Coach scoping is what makes one webinar funnel per creator work:
            # Jesse's registrant list must not pull in Gabe's leads.
            if meta.get("coach_scoped") and coach_id:
                if str(row.get("coach_id") or "") != str(coach_id):
                    continue
            if meta.get("rsvp_only") and not _is_rsvp_row(row):
                continue
            address = mdb.clean_email(row.get("email"))
            number = mdb.clean_phone(row.get("phone"))
            if not address and not number:
                continue
            if address and address in excluded:
                skipped_customers += 1
                continue
            if (address and address in known) or (number and number in known):
                continue
            try:
                contact = upsert_contact(
                    email=address,
                    phone=number,
                    name=row.get(meta["name_field"]),
                    profile_id=row.get("id") if source == "profiles" else None,
                    source=source,
                    source_detail=meta["label"],
                    # Only a coach-scoped source can attribute a creator; an
                    # app signup belongs to FitFo, not to whoever happens to
                    # own the campaign pulling them in.
                    coach_id=coach_id if meta.get("coach_scoped") else None,
                    coach_source=f"lead_source:{source}" if meta.get("coach_scoped") else None,
                )
            except Exception:
                _LOG.warning("marketing: could not upsert lead from %s", source, exc_info=True)
                continue
            added_ids.append(str(contact["id"]))
            if address:
                known.add(address)
            if number:
                known.add(number)

    result: Dict[str, Any] = {
        "scanned": scanned,
        "added": 0,
        "skipped_customers": skipped_customers,
        "sources": list(sources),
    }
    if added_ids:
        outcome = add_to_list(list_id, added_ids, source="auto_sync", actor=actor or "scheduler")
        result["added"] = outcome["added"] + outcome["reactivated"]
    return result


def list_known_identifiers(list_id: str) -> Set[str]:
    """Emails and phones already on a list, for cheap dedupe during sync."""
    ids = active_member_ids(list_id)
    known: Set[str] = set()
    for chunk in mdb.chunks(ids, 200):
        rows = (
            get_supabase()
            .table(mdb.T_CONTACTS)
            .select("email, phone")
            .in_("id", list(chunk))
            .execute()
            .data
            or []
        )
        for row in rows:
            address = mdb.clean_email(row.get("email"))
            number = mdb.clean_phone(row.get("phone"))
            if address:
                known.add(address)
            if number:
                known.add(number)
    return known


def source_options() -> List[Dict[str, Any]]:
    return [
        {
            "key": key,
            "label": meta["label"],
            # The dashboard uses this to explain why picking a coach matters:
            # a coach-scoped source pulls only that creator's leads.
            "coach_scoped": bool(meta.get("coach_scoped")),
        }
        for key, meta in LEAD_SOURCES.items()
    ]
