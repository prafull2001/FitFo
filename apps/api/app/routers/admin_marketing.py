"""Admin endpoints for the marketing engine.

Auth mirrors every other admin router: ``X-Admin-Token`` checked against
``ADMIN_API_TOKEN`` (plus the ``ADMIN_USERS_ENABLED`` toggle).

Shape notes:
  * ``ValueError`` from the service layer means "the operator asked for
    something invalid" and becomes a 422 with the message shown verbatim in the
    dashboard — these strings are written to be read by a person, not parsed.
  * ``MarketingTablesMissing`` becomes a 503 naming the migration file, so a
    fresh environment says what to run instead of 500-ing.
  * Anything that sends is either explicitly gated (activation, test sends) or
    runs in the background with an idempotent batch key.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services import (
    email_send,
    marketing_analytics,
    marketing_blocks,
    marketing_campaigns,
    marketing_contacts,
    marketing_db as mdb,
    marketing_engine,
    marketing_inbound,
    marketing_pricing,
    marketing_promo,
    marketing_seed,
    marketing_systems,
    marketing_segments,
    marketing_template_library,
    telnyx_sms,
)

router = APIRouter(prefix="/admin/marketing", tags=["admin-marketing"])
_LOG = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Plumbing
# ---------------------------------------------------------------------------

def _actor(request: Request) -> str:
    return (request.headers.get("x-admin-actor") or "admin").strip()[:100] or "admin"


def _guard(func, *args, **kwargs):
    """Run a service call, translating its exceptions into HTTP responses."""
    try:
        return func(*args, **kwargs)
    except mdb.MarketingTablesMissing as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


def _require_tables() -> None:
    try:
        mdb.require_tables()
    except mdb.MarketingTablesMissing as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


# ---------------------------------------------------------------------------
# Request models
# ---------------------------------------------------------------------------

class CampaignCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    key: Optional[str] = Field(default=None, max_length=60)
    description: Optional[str] = None
    channel: str = "email"
    kind: str = "journey"
    funnel_key: Optional[str] = None
    coach_id: Optional[str] = None
    timezone: Optional[str] = None
    send_hour_local: Optional[int] = None
    settings: Optional[Dict[str, Any]] = None


class CampaignPatch(BaseModel):
    model_config = {"extra": "allow"}


class StatusRequest(BaseModel):
    status: str


class DuplicateRequest(BaseModel):
    name: Optional[str] = None
    key: Optional[str] = None


class StepCreate(BaseModel):
    model_config = {"extra": "allow"}
    channel: Optional[str] = None
    step_index: Optional[int] = None


class StepPatch(BaseModel):
    model_config = {"extra": "allow"}


class ReorderRequest(BaseModel):
    step_ids: List[str]


class PreviewRequest(BaseModel):
    campaign_id: str
    step_id: Optional[str] = None
    step: Optional[Dict[str, Any]] = None
    contact_id: Optional[str] = None


class TestSendRequest(BaseModel):
    campaign_id: str
    step_id: str
    email: Optional[str] = None
    phone: Optional[str] = None


class TickRequest(BaseModel):
    limit: int = Field(default=100, ge=1, le=2000)
    dry_run: bool = True


class ListCreate(BaseModel):
    key: str
    name: str
    description: Optional[str] = None
    campaign_id: Optional[str] = None
    funnel_key: Optional[str] = None
    auto_sources: List[str] = Field(default_factory=list)


class ListPatch(BaseModel):
    model_config = {"extra": "allow"}


class MembersRequest(BaseModel):
    contact_ids: List[str]
    reason: Optional[str] = None


class ImportRequest(BaseModel):
    text: Optional[str] = None
    rows: Optional[List[Dict[str, Any]]] = None
    source: str = "csv_import"


class ContactCreate(BaseModel):
    email: Optional[str] = None
    phone: Optional[str] = None
    name: Optional[str] = None
    country: Optional[str] = None
    list_id: Optional[str] = None
    attributes: Optional[Dict[str, Any]] = None


class ContactPatch(BaseModel):
    model_config = {"extra": "allow"}


class UnsubscribeRequest(BaseModel):
    channel: str = "email"
    reason: str = "admin removed"


class EnrollRequest(BaseModel):
    contact_ids: Optional[List[str]] = None
    list_id: Optional[str] = None


class SettingsPatch(BaseModel):
    model_config = {"extra": "allow"}


class RateUpsert(BaseModel):
    model_config = {"extra": "allow"}
    country_code: str


class TestRecipientCreate(BaseModel):
    label: str
    email: Optional[str] = None
    phone: Optional[str] = None


class MessageEstimateRequest(BaseModel):
    body: str = ""
    campaign_id: Optional[str] = None
    recipients: Optional[int] = None
    steps: int = 1
    message_type: str = "sms"


class HandledRequest(BaseModel):
    status: str = "closed"


class SeedRequest(BaseModel):
    dry_run: bool = True
    include_sms_template: bool = True
    include_webinar: bool = True
    include_evergreen: bool = True
    # Switch the community drips and the evergreen rotation on after creating
    # them. Still gated by the readiness check and by the engine master switch.
    activate_nurture: bool = False


class SeedResyncRequest(BaseModel):
    """Re-push template copy onto campaigns that were seeded from an older arc."""

    # None means "every community nurture campaign".
    campaign_keys: Optional[List[str]] = None


class SegmentCreate(BaseModel):
    key: Optional[str] = Field(default=None, max_length=60)
    name: str = Field(min_length=1, max_length=200)
    description: Optional[str] = None
    filters: Optional[Dict[str, Any]] = None


class SegmentPatch(BaseModel):
    model_config = {"extra": "allow"}


class TemplateCreate(BaseModel):
    key: Optional[str] = Field(default=None, max_length=60)
    name: str = Field(min_length=1, max_length=200)
    channel: str = "email"
    blocks: Optional[List[Dict[str, Any]]] = None
    theme: Optional[Dict[str, Any]] = None
    subject: Optional[str] = None
    preheader: Optional[str] = None
    sms_body: Optional[str] = None
    description: Optional[str] = None
    category: Optional[str] = None
    coach_id: Optional[str] = None
    source: str = "custom"


class TemplatePatch(BaseModel):
    model_config = {"extra": "allow"}


class TemplateApplyRequest(BaseModel):
    step_id: str


class SaveStepAsTemplateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    key: Optional[str] = Field(default=None, max_length=60)
    description: Optional[str] = None
    category: Optional[str] = None
    coach_id: Optional[str] = None


# ---------------------------------------------------------------------------
# Overview / settings
# ---------------------------------------------------------------------------

@router.get("/overview")
def overview(_: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    """Everything the landing tab needs: readiness, caps, and today's spend."""
    ready = mdb.tables_ready()
    payload: Dict[str, Any] = {
        "tables_ready": ready,
        "migration_file": mdb.MIGRATION_FILE,
        "channels": {
            "email": {
                "configured": email_send.email_configured(),
            },
            "sms": {
                "configured": telnyx_sms.sms_configured(),
            },
        },
        "caps": {
            "sms": marketing_pricing.cap_status("sms"),
            "email": marketing_pricing.cap_status("email"),
        },
        "allowed_prefixes": marketing_pricing.allowed_prefixes(),
    }
    payload["settings"] = mdb.get_settings()
    if ready:
        payload["summary"] = marketing_analytics.dashboard_summary()
        payload["inbox"] = marketing_inbound.inbound_summary()
    return payload


@router.get("/settings")
def get_settings(_: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    return {"settings": mdb.get_settings(), "defaults": mdb.DEFAULT_SETTINGS}


@router.patch("/settings")
def patch_settings(
    body: SettingsPatch, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    return {"settings": _guard(mdb.update_settings, body.model_dump(), actor=_actor(request))}


@router.get("/options")
def get_options(_: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    """Pickers the campaign editor needs: creators, communities, lead sources.

    Reuses the blast service's coach/community lookups rather than issuing its
    own — one definition of "which coaches exist and what are they called"
    keeps the two surfaces from disagreeing.
    """
    from app.services import campaigns as blast_campaigns

    try:
        coaches = blast_campaigns.list_coaches()
    except Exception:
        _LOG.warning("marketing: coach list failed", exc_info=True)
        coaches = []
    try:
        communities = blast_campaigns.list_communities()
    except Exception:
        _LOG.warning("marketing: community list failed", exc_info=True)
        communities = []
    return {
        "coaches": coaches,
        "communities": communities,
        "lead_sources": marketing_contacts.source_options(),
    }


@router.get("/systems")
def systems(_: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    """Every automated sender and whether it is actually on.

    Deliberately does NOT require the marketing tables: the most useful moment
    for this endpoint is a fresh environment where nothing is deployed and
    somebody needs to know why nothing is sending.
    """
    return marketing_systems.list_systems()


@router.get("/blocks/meta")
def blocks_meta(_: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    """Editor metadata: block palette, merge tags, theme defaults."""
    return {
        "block_types": list(marketing_blocks.BLOCK_TYPES),
        "merge_tags": list(marketing_blocks.MERGE_TAGS),
        "default_theme": marketing_blocks.DEFAULT_THEME,
        "lead_sources": marketing_contacts.source_options(),
    }


@router.get("/audit")
def audit(
    entity_type: Optional[str] = Query(default=None),
    entity_id: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    return {"rows": mdb.list_audit(entity_type=entity_type, entity_id=entity_id, limit=limit)}


# ---------------------------------------------------------------------------
# Campaigns
# ---------------------------------------------------------------------------

@router.get("/campaigns")
def list_campaigns(
    include_archived: bool = Query(default=False),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return {"campaigns": marketing_campaigns.list_campaigns(include_archived=include_archived)}


@router.post("/campaigns")
def create_campaign(
    body: CampaignCreate, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    payload = {k: v for k, v in body.model_dump().items() if v is not None}
    return {"campaign": _guard(marketing_campaigns.create_campaign, payload, actor=_actor(request))}


@router.get("/campaigns/{campaign_id}")
def get_campaign(
    campaign_id: str, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    return _guard(marketing_campaigns.campaign_summary, campaign_id)


@router.patch("/campaigns/{campaign_id}")
def patch_campaign(
    campaign_id: str,
    body: CampaignPatch,
    request: Request,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return {
        "campaign": _guard(
            marketing_campaigns.update_campaign,
            campaign_id,
            body.model_dump(),
            actor=_actor(request),
        )
    }


@router.delete("/campaigns/{campaign_id}")
def delete_campaign(
    campaign_id: str, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    return _guard(marketing_campaigns.delete_campaign, campaign_id, actor=_actor(request))


@router.post("/campaigns/{campaign_id}/status")
def set_campaign_status(
    campaign_id: str,
    body: StatusRequest,
    request: Request,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return {
        "campaign": _guard(
            marketing_campaigns.set_status, campaign_id, body.status, actor=_actor(request)
        )
    }


@router.post("/campaigns/{campaign_id}/duplicate")
def duplicate_campaign(
    campaign_id: str,
    body: DuplicateRequest,
    request: Request,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return {
        "campaign": _guard(
            marketing_campaigns.duplicate_campaign,
            campaign_id,
            name=body.name,
            key=body.key,
            actor=_actor(request),
        )
    }


@router.get("/campaigns/{campaign_id}/readiness")
def campaign_readiness(
    campaign_id: str, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    return _guard(marketing_campaigns.readiness, campaign_id)


@router.post("/campaigns/{campaign_id}/sync")
def sync_campaign(
    campaign_id: str, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    """Pull new leads onto this campaign's lists and enroll them, right now."""
    _require_tables()
    campaign = _guard(marketing_campaigns.require_campaign, campaign_id)
    return _guard(marketing_engine.sync_and_enroll, campaign, actor=_actor(request))


@router.post("/campaigns/{campaign_id}/tick")
def tick_campaign(
    campaign_id: str,
    body: TickRequest,
    background_tasks: BackgroundTasks,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    """Run this campaign's due sends now. Defaults to a dry run."""
    _require_tables()
    campaign = _guard(marketing_campaigns.require_campaign, campaign_id)
    if body.dry_run:
        return _guard(marketing_engine.run_campaign_tick, campaign, limit=body.limit, dry_run=True)
    background_tasks.add_task(
        _run_tick_bg, campaign_id=campaign_id, limit=body.limit
    )
    return {"queued": True, "campaign_id": campaign_id, "limit": body.limit}


def _run_tick_bg(*, campaign_id: str, limit: int) -> None:
    try:
        campaign = marketing_campaigns.require_campaign(campaign_id)
        marketing_engine.run_campaign_tick(campaign, limit=limit, dry_run=False)
    except Exception:
        _LOG.exception("marketing: manual tick failed for %s", campaign_id)


@router.post("/campaigns/{campaign_id}/enroll")
def enroll(
    campaign_id: str,
    body: EnrollRequest,
    request: Request,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    campaign = _guard(marketing_campaigns.require_campaign, campaign_id)
    contact_ids = body.contact_ids or []
    if body.list_id:
        contact_ids = contact_ids + marketing_contacts.active_member_ids(body.list_id)
    if not contact_ids:
        raise HTTPException(status_code=422, detail="Pick contacts or a list to enroll.")
    return _guard(
        marketing_engine.enroll_contacts,
        campaign,
        contact_ids,
        source="manual",
        actor=_actor(request),
    )


@router.get("/campaigns/{campaign_id}/enrollments")
def list_enrollments(
    campaign_id: str,
    status: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    from app.services.supabase_db import get_supabase

    query = (
        get_supabase()
        .table(mdb.T_ENROLLMENTS)
        .select(
            "id, contact_id, status, step_cursor, next_due_at, enrolled_at, last_sent_at, "
            "stop_reason, source",
            count="exact",
        )
        .eq("campaign_id", campaign_id)
    )
    if status:
        query = query.eq("status", status)
    result = query.order("enrolled_at", desc=True).range(offset, offset + limit - 1).execute()
    rows = result.data or []
    contacts = marketing_contacts.contacts_by_ids([str(r["contact_id"]) for r in rows])
    for row in rows:
        row["contact"] = contacts.get(str(row["contact_id"]))
    return {"total": result.count or 0, "rows": rows}


# ---------------------------------------------------------------------------
# Steps
# ---------------------------------------------------------------------------

@router.get("/campaigns/{campaign_id}/steps")
def list_steps(campaign_id: str, _: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    _require_tables()
    campaign = _guard(marketing_campaigns.require_campaign, campaign_id)
    steps = marketing_campaigns.list_steps(campaign_id)
    for step in steps:
        step["offer"] = marketing_promo.describe_offer(campaign, step)
        if step.get("channel") == "sms":
            step["message"] = marketing_pricing.describe_message(str(step.get("sms_body") or ""))
    return {"steps": steps}


@router.post("/campaigns/{campaign_id}/steps")
def create_step(
    campaign_id: str,
    body: StepCreate,
    request: Request,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    payload = {k: v for k, v in body.model_dump().items() if v is not None}
    return {
        "step": _guard(marketing_campaigns.create_step, campaign_id, payload, actor=_actor(request))
    }


@router.post("/campaigns/{campaign_id}/steps/reorder")
def reorder_steps(
    campaign_id: str,
    body: ReorderRequest,
    request: Request,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return {
        "steps": _guard(
            marketing_campaigns.reorder_steps, campaign_id, body.step_ids, actor=_actor(request)
        )
    }


@router.patch("/steps/{step_id}")
def patch_step(
    step_id: str,
    body: StepPatch,
    request: Request,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return {
        "step": _guard(marketing_campaigns.update_step, step_id, body.model_dump(), actor=_actor(request))
    }


@router.delete("/steps/{step_id}")
def delete_step(
    step_id: str, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    return _guard(marketing_campaigns.delete_step, step_id, actor=_actor(request))


@router.post("/preview")
def preview(body: PreviewRequest, _: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    """Render a step — saved or in-progress — exactly as it would send."""
    _require_tables()
    return _guard(
        marketing_engine.preview_step,
        campaign_id=body.campaign_id,
        step_id=body.step_id,
        step_payload=body.step,
        contact_id=body.contact_id,
    )


@router.post("/test-send")
def test_send(
    body: TestSendRequest, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    try:
        return marketing_engine.send_test(
            campaign_id=body.campaign_id,
            step_id=body.step_id,
            to_email=body.email,
            to_phone=body.phone,
            actor=_actor(request),
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Test send failed: {exc}") from exc


# ---------------------------------------------------------------------------
# Analytics
# ---------------------------------------------------------------------------

@router.get("/campaigns/{campaign_id}/analytics")
def analytics(
    campaign_id: str,
    days: int = Query(default=30, ge=1, le=365),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return {
        "overview": _guard(marketing_analytics.campaign_overview, campaign_id),
        "steps": marketing_analytics.step_performance(campaign_id),
        "links": marketing_analytics.link_performance(campaign_id),
        "geography": marketing_analytics.geography(campaign_id),
        "devices": marketing_analytics.devices(campaign_id),
        "timeline": marketing_analytics.timeline(campaign_id, days=days),
    }


@router.get("/reports")
def reports(
    days: int = Query(default=30, ge=1, le=365),
    coach_id: Optional[str] = Query(default=None),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    """Cross-campaign, cross-creator rollup (§6-G2) — Home and Reports both
    read this instead of one analytics() call per campaign."""
    _require_tables()
    return marketing_analytics.reports_overview(days=days, coach_id=coach_id)


@router.get("/campaigns/{campaign_id}/export.csv", response_class=PlainTextResponse)
def export_campaign(
    campaign_id: str, _: None = Depends(require_admin_users_access)
) -> PlainTextResponse:
    _require_tables()
    csv_text = _guard(marketing_analytics.export_sends_csv, campaign_id)
    return PlainTextResponse(
        csv_text,
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="campaign-{campaign_id}.csv"'},
    )


# ---------------------------------------------------------------------------
# Lists + contacts
# ---------------------------------------------------------------------------

@router.get("/lists")
def get_lists(
    campaign_id: Optional[str] = Query(default=None),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return {
        "lists": marketing_contacts.list_lists(campaign_id=campaign_id),
        "sources": marketing_contacts.source_options(),
    }


@router.post("/lists")
def create_list(
    body: ListCreate, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    return {
        "list": _guard(
            marketing_contacts.create_list,
            key=body.key,
            name=body.name,
            description=body.description,
            campaign_id=body.campaign_id,
            funnel_key=body.funnel_key,
            auto_sources=body.auto_sources,
            actor=_actor(request),
        )
    }


@router.patch("/lists/{list_id}")
def patch_list(
    list_id: str, body: ListPatch, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    return {
        "list": _guard(marketing_contacts.update_list, list_id, body.model_dump(), actor=_actor(request))
    }


@router.post("/lists/{list_id}/members")
def add_members(
    list_id: str,
    body: MembersRequest,
    request: Request,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return _guard(
        marketing_contacts.add_to_list, list_id, body.contact_ids, actor=_actor(request)
    )


@router.post("/lists/{list_id}/members/remove")
def remove_members(
    list_id: str,
    body: MembersRequest,
    request: Request,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    removed = _guard(
        marketing_contacts.remove_from_list,
        list_id,
        body.contact_ids,
        reason=body.reason or "removed by admin",
        actor=_actor(request),
    )
    return {"removed": removed}


@router.get("/lists/{list_id}/removed")
def list_removed(
    list_id: str,
    limit: int = Query(default=100, ge=1, le=500),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return {"rows": marketing_contacts.removed_members(list_id, limit=limit)}


@router.post("/lists/{list_id}/import")
def import_to_list(
    list_id: str,
    body: ImportRequest,
    request: Request,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    entries = body.rows or marketing_contacts.parse_contact_text(body.text or "")
    if not entries:
        raise HTTPException(status_code=422, detail="Nothing to import.")
    if len(entries) > 10_000:
        raise HTTPException(status_code=422, detail="Import at most 10,000 contacts at a time.")
    return _guard(
        marketing_contacts.import_contacts,
        entries,
        list_id=list_id,
        source=body.source,
        actor=_actor(request),
    )


@router.post("/lists/{list_id}/sync")
def sync_list(
    list_id: str, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    lst = marketing_contacts.get_list(list_id)
    if not lst:
        raise HTTPException(status_code=404, detail="List not found.")
    campaign = (
        marketing_campaigns.get_campaign(str(lst["campaign_id"])) if lst.get("campaign_id") else {}
    )
    return _guard(
        marketing_contacts.sync_sources,
        list_id=list_id,
        sources=lst.get("auto_sources") or [],
        coach_id=(campaign or {}).get("coach_id"),
        exclude_customers=bool((campaign or {}).get("exclude_customers", True)),
        actor=_actor(request),
    )


@router.get("/contacts")
def get_contacts(
    list_id: Optional[str] = Query(default=None),
    campaign_id: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    email_status: Optional[str] = Query(default=None),
    sms_status: Optional[str] = Query(default=None),
    tags: Optional[List[str]] = Query(default=None),
    country: Optional[str] = Query(default=None),
    source: Optional[str] = Query(default=None),
    coach_id: Optional[str] = Query(default=None),
    attribute_key: Optional[str] = Query(default=None),
    attribute_value: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    attributes = {attribute_key: attribute_value} if attribute_key else None
    return marketing_contacts.list_contacts(
        list_id=list_id,
        campaign_id=campaign_id,
        search=search,
        email_status=email_status,
        sms_status=sms_status,
        tags=tags,
        country=country,
        source=source,
        coach_id=coach_id,
        attributes=attributes,
        limit=limit,
        offset=offset,
    )


@router.post("/contacts")
def create_contact(
    body: ContactCreate, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    contact = _guard(
        marketing_contacts.upsert_contact,
        email=body.email,
        phone=body.phone,
        name=body.name,
        country=body.country,
        source="manual",
        attributes=body.attributes,
    )
    if body.list_id:
        marketing_contacts.add_to_list(
            body.list_id, [str(contact["id"])], source="manual", actor=_actor(request)
        )
    return {"contact": contact}


@router.patch("/contacts/{contact_id}")
def patch_contact(
    contact_id: str,
    body: ContactPatch,
    request: Request,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return {
        "contact": _guard(
            marketing_contacts.update_contact, contact_id, body.model_dump(), actor=_actor(request)
        )
    }


@router.get("/contacts/{contact_id}/activity")
def contact_activity(
    contact_id: str, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    contact = marketing_contacts.get_contact(contact_id)
    if not contact:
        raise HTTPException(status_code=404, detail="Contact not found.")
    return {"contact": contact, **marketing_analytics.contact_activity(contact_id)}


@router.post("/contacts/{contact_id}/unsubscribe")
def unsubscribe_contact(
    contact_id: str,
    body: UnsubscribeRequest,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    _guard(
        marketing_contacts.mark_unsubscribed,
        contact_id=contact_id,
        channel=body.channel,
        reason=body.reason,
    )
    return {"ok": True}


# ---------------------------------------------------------------------------
# Saved segments (§6-G3)
# ---------------------------------------------------------------------------

@router.get("/segments")
def get_segments(_: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    _require_tables()
    return {"segments": marketing_segments.list_segments()}


@router.post("/segments")
def create_segment(
    body: SegmentCreate, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    return {
        "segment": _guard(
            marketing_segments.create_segment,
            key=body.key,
            name=body.name,
            description=body.description,
            filters=body.filters,
            actor=_actor(request),
        )
    }


@router.patch("/segments/{segment_id}")
def patch_segment(
    segment_id: str,
    body: SegmentPatch,
    request: Request,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return {
        "segment": _guard(
            marketing_segments.update_segment, segment_id, body.model_dump(), actor=_actor(request)
        )
    }


@router.delete("/segments/{segment_id}")
def delete_segment(
    segment_id: str, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    return _guard(marketing_segments.delete_segment, segment_id, actor=_actor(request))


@router.post("/segments/{segment_id}/run")
def run_segment(
    segment_id: str,
    request: Request,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return _guard(
        marketing_segments.run_segment,
        segment_id,
        limit=limit,
        offset=offset,
        actor=_actor(request),
    )


# ---------------------------------------------------------------------------
# Template library (§6-G4)
# ---------------------------------------------------------------------------

@router.get("/templates")
def get_templates(
    channel: Optional[str] = Query(default=None),
    coach_id: Optional[str] = Query(default=None),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return {
        "templates": marketing_template_library.list_templates(channel=channel, coach_id=coach_id)
    }


@router.post("/templates")
def create_template(
    body: TemplateCreate, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    return {
        "template": _guard(
            marketing_template_library.create_template,
            key=body.key,
            name=body.name,
            channel=body.channel,
            blocks=body.blocks,
            theme=body.theme,
            subject=body.subject,
            preheader=body.preheader,
            sms_body=body.sms_body,
            description=body.description,
            category=body.category,
            coach_id=body.coach_id,
            source=body.source,
            actor=_actor(request),
        )
    }


@router.get("/templates/{template_id}")
def get_template(template_id: str, _: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    _require_tables()
    return {"template": _guard(marketing_template_library.require_template, template_id)}


@router.patch("/templates/{template_id}")
def patch_template(
    template_id: str,
    body: TemplatePatch,
    request: Request,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return {
        "template": _guard(
            marketing_template_library.update_template,
            template_id,
            body.model_dump(),
            actor=_actor(request),
        )
    }


@router.delete("/templates/{template_id}")
def delete_template(
    template_id: str, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    return _guard(marketing_template_library.delete_template, template_id, actor=_actor(request))


@router.post("/templates/{template_id}/apply")
def apply_template(
    template_id: str,
    body: TemplateApplyRequest,
    request: Request,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return _guard(
        marketing_template_library.apply_to_step,
        template_id,
        body.step_id,
        actor=_actor(request),
    )


@router.post("/steps/{step_id}/save-as-template")
def save_step_as_template(
    step_id: str,
    body: SaveStepAsTemplateRequest,
    request: Request,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return {
        "template": _guard(
            marketing_template_library.save_step_as_template,
            step_id,
            body.name,
            key=body.key,
            description=body.description,
            category=body.category,
            coach_id=body.coach_id,
            actor=_actor(request),
        )
    }


# ---------------------------------------------------------------------------
# Inbox
# ---------------------------------------------------------------------------

@router.get("/inbox")
def inbox(
    channel: Optional[str] = Query(default=None),
    handled_status: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    payload = marketing_inbound.list_inbound(
        channel=channel, handled_status=handled_status, search=search, limit=limit, offset=offset
    )
    payload["summary"] = marketing_inbound.inbound_summary()
    return payload


@router.post("/inbox/{inbound_id}/handled")
def set_handled(
    inbound_id: str,
    body: HandledRequest,
    request: Request,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return {"row": _guard(marketing_inbound.set_handled, inbound_id, status=body.status, actor=_actor(request))}


@router.post("/inbox/{inbound_id}/retry-forward")
def retry_forward(inbound_id: str, _: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    _require_tables()
    return marketing_inbound.retry_forward(inbound_id)


@router.post("/inbox/forward-pending")
def forward_pending(_: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    _require_tables()
    return marketing_inbound.forward_pending()


# ---------------------------------------------------------------------------
# Pricing / usage
# ---------------------------------------------------------------------------

@router.get("/rates")
def rates(
    enabled_only: bool = Query(default=False),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    return {
        "rates": marketing_pricing.list_country_rates(enabled_only=enabled_only),
        "allowed_prefixes": marketing_pricing.allowed_prefixes(),
        "email_cost_usd": marketing_pricing.EMAIL_COST_USD,
        "note": (
            "Telnyx publishes no per-country pricing API, so these are a maintained "
            "snapshot of their published list rates. Edit any row and stamp it with "
            "today's date once you have confirmed it in the portal."
        ),
    }


@router.post("/rates")
def upsert_rate(
    body: RateUpsert, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    return {"rate": _guard(marketing_pricing.upsert_country_rate, body.model_dump(), actor=_actor(request))}


@router.post("/rates/seed")
def seed_rates(
    overwrite: bool = Query(default=False),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_tables()
    return marketing_pricing.seed_country_rates(overwrite=overwrite)


@router.get("/usage")
def usage(
    days: int = Query(default=30, ge=1, le=180),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    return {
        "today": {
            "sms": marketing_pricing.cap_status("sms"),
            "email": marketing_pricing.cap_status("email"),
        },
        "history": marketing_pricing.usage_history(days=days),
    }


@router.post("/estimate")
def estimate(
    body: MessageEstimateRequest, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    """Segment math plus a cost projection, for the composer's footer."""
    message = marketing_pricing.describe_message(body.body)
    recipients: Optional[List[Dict[str, Any]]] = None
    recipient_count = body.recipients

    if body.campaign_id and mdb.tables_ready():
        rows = mdb.safe_page_rows(
            mdb.T_ENROLLMENTS,
            "contact_id",
            filters=[("eq", "campaign_id", body.campaign_id), ("eq", "status", "active")],
            max_rows=20_000,
        )
        contacts = marketing_contacts.contacts_by_ids([str(r["contact_id"]) for r in rows])
        recipients = [
            {"recipient": c.get("phone") or c.get("email"), "country": c.get("country")}
            for c in contacts.values()
        ]
        recipient_count = len(recipients)

    cost = marketing_pricing.estimate_campaign_cost(
        channel="sms" if body.message_type != "email" else "email",
        body=body.body,
        recipients=recipients,
        recipient_count=recipient_count,
        message_type=body.message_type if body.message_type != "email" else "sms",
        steps=max(1, body.steps),
    )
    return {"message": message, "cost": cost, "caps": marketing_pricing.cap_status("sms")}


# ---------------------------------------------------------------------------
# Test recipients
# ---------------------------------------------------------------------------

@router.get("/test-recipients")
def get_test_recipients(_: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    _require_tables()
    return {"recipients": marketing_engine.list_test_recipients()}


@router.post("/test-recipients")
def add_test_recipient(
    body: TestRecipientCreate, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    return {
        "recipient": _guard(
            marketing_engine.add_test_recipient,
            label=body.label,
            email=body.email,
            phone=body.phone,
            actor=_actor(request),
        )
    }


@router.delete("/test-recipients/{recipient_id}")
def remove_test_recipient(
    recipient_id: str, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    return marketing_engine.remove_test_recipient(recipient_id, actor=_actor(request))


# ---------------------------------------------------------------------------
# Seeding
# ---------------------------------------------------------------------------

@router.get("/seed/plan")
def seed_plan(_: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    """What the seeder would create, before it creates anything."""
    _require_tables()
    return marketing_seed.plan()


@router.post("/seed/resync")
def run_seed_resync(
    body: SeedResyncRequest, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    """Overwrite step copy on existing nurture campaigns from the template.

    Needed because /seed skips campaigns that already exist: without this, a
    campaign seeded before the template changed keeps the old emails forever and
    a re-seed silently reports "already exists". Destructive to hand edits on
    the copy fields, so it is a separate, explicit call.
    """
    _require_tables()
    return _guard(
        marketing_seed.resync_email_steps,
        campaign_keys=body.campaign_keys,
        actor=_actor(request),
    )


@router.post("/seed")
def run_seed(
    body: SeedRequest, request: Request, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    _require_tables()
    return _guard(
        marketing_seed.seed_all,
        dry_run=body.dry_run,
        include_sms_template=body.include_sms_template,
        include_webinar=body.include_webinar,
        include_evergreen=body.include_evergreen,
        activate_nurture=body.activate_nurture,
        actor=_actor(request),
    )
