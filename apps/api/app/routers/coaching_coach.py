"""Coach-authenticated coaching endpoints (read-only slice).

Ports `me-cohort` (the coach dashboard hydrator). Gated by the X-Coach-Passcode
header via `require_coach`. GET or POST (the SPA uses both); `?client_id=` switches
to the single-client deep dive.
"""

import asyncio
import contextlib
import json
import logging
from datetime import datetime, timezone
from typing import Any, AsyncIterator, Dict, List, Optional

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Body,
    Depends,
    File,
    Form,
    Header,
    HTTPException,
    Query,
    Request,
    UploadFile,
    status,
)
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field

from app.services import (
    coaching_chat,
    coaching_checkins,
    coaching_client,
    coaching_cohort,
    coaching_creator_brain,
    coaching_marketing_batches,
    coaching_nutrition_service,
    coaching_precall,
    coaching_program_notes,
    coaching_nurture_drafts,
    coaching_reply_suggest,
    coaching_live,
    coaching_live_notes,
    coaching_plan_delivery,
    coaching_program_ai,
    coaching_programs,
    coaching_public,
    coaching_spec_program,
    nutrition_ai,
    supabase_db,
)
from app.services.coaching_auth import hash_password, require_coach
from app.services.coaching_db import SupabaseNotConfiguredError, get_coaching_supabase
from app.services.rate_limit import coach_suggest_reply_limiter, nutrition_media_limiter
from app.services.schema_migrations import is_missing_table_error, missing_table_http_detail

_LOG = logging.getLogger(__name__)

router = APIRouter(prefix="/coaching", tags=["coaching"])


class ProgramCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    weeks: List[Dict[str, Any]] = Field(default_factory=list)
    client_id: Optional[str] = None
    is_template: bool = False
    status: str = Field(default="active")
    description: Optional[str] = Field(default=None, max_length=2000)
    start_date: Optional[str] = None
    metadata: Optional[Dict[str, Any]] = None
    # Vertical discriminator ('lift' | 'swim'). Omitted for lift so inserts stay
    # byte-identical; swim coaches stamp this so the member UI picks SwimPlanScreen.
    sport: Optional[str] = Field(default=None, max_length=16)


class ProgramUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    weeks: Optional[List[Dict[str, Any]]] = None
    status: Optional[str] = None
    description: Optional[str] = Field(default=None, max_length=2000)
    metadata: Optional[Dict[str, Any]] = None
    sport: Optional[str] = Field(default=None, max_length=16)


class PlanReviewEditRequest(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    weeks: Optional[List[Dict[str, Any]]] = None
    nutrition_markdown: Optional[str] = None
    nutrition_plan: Optional[Dict[str, Any]] = None
    nutrition_skeleton: Optional[Dict[str, Any]] = None
    meal_plan: Optional[Dict[str, Any]] = None
    meal_plan_fingerprint: Optional[str] = None


class PlanReviewNutritionAiEditRequest(BaseModel):
    instruction: str = Field(..., min_length=1, max_length=4000)
    chat_history: Optional[List[Dict[str, str]]] = None
    # Optional live editor state (preview without saving first)
    nutrition_plan: Optional[Dict[str, Any]] = None
    nutrition_skeleton: Optional[Dict[str, Any]] = None
    nutrition_notes: Optional[str] = Field(default=None, max_length=20_000)


class PlanReviewNutritionAiApplyRequest(BaseModel):
    nutrition_plan: Dict[str, Any]
    nutrition_skeleton: Dict[str, Any]
    nutrition_notes: str = Field(..., min_length=1, max_length=20_000)
    meal_plan_fingerprint: Optional[str] = None


class PlanReviewRegenerateRequest(BaseModel):
    overrides: Optional[Dict[str, Any]] = None


class MealRerollRequest(BaseModel):
    day: str = Field(..., min_length=3, max_length=3)
    meal_id: Optional[str] = Field(default=None, max_length=240)
    slot: Optional[str] = Field(default=None, max_length=40)


class OutreachSuggestRequest(BaseModel):
    reason: str = Field(default="no_workouts", max_length=40)


class NurtureDraftBodyRequest(BaseModel):
    body: Optional[str] = Field(default=None, max_length=2000)


class ProgramGenerateRequest(BaseModel):
    """A coach's launch brief — the inputs the AI turns into a full program."""

    goal: str = Field(..., min_length=1, max_length=80)
    audience: Optional[str] = Field(default=None, max_length=600)
    experience_level: Optional[str] = Field(default=None, max_length=40)
    days_per_week: int = Field(default=3, ge=1, le=7)
    weeks: int = Field(default=4, ge=1, le=16)
    split: Optional[str] = Field(default=None, max_length=80)
    equipment: Optional[str] = Field(default=None, max_length=120)
    session_length: Optional[str] = Field(default=None, max_length=40)
    coaching_style: Optional[str] = Field(default=None, max_length=2000)
    extra_notes: Optional[str] = Field(default=None, max_length=4000)
    program_name: Optional[str] = Field(default=None, max_length=200)
    client_id: Optional[str] = Field(default=None, min_length=1, max_length=64)


class ProgramAiEditRequest(BaseModel):
    """A coach's natural-language edit against an existing program's ``weeks``.

    Exactly one source of truth for the current weeks is used, in priority order:
    ``plan_review_job_id`` (draft awaiting review) → ``program_id`` (a saved
    program) → the inline ``weeks`` from the editor. Preview only — nothing is
    persisted; the coach applies the returned ``proposed_weeks`` through the
    existing PATCH / approve / publish paths.
    """

    program_id: Optional[str] = Field(default=None, max_length=64)
    plan_review_job_id: Optional[str] = Field(default=None, max_length=64)
    client_id: Optional[str] = Field(default=None, max_length=64)
    weeks: Optional[List[Dict[str, Any]]] = None
    instruction: str = Field(..., min_length=1, max_length=4000)
    apply_scope: str = Field(default="all_weeks", max_length=40)
    equipment: Optional[str] = Field(default=None, max_length=120)


class ProgramAssignRequest(BaseModel):
    """Assign an existing template to a client — the clone happens server-side."""

    template_id: str = Field(..., min_length=1)
    client_id: str = Field(..., min_length=1)
    start_date: Optional[str] = None
    name: Optional[str] = Field(default=None, max_length=200)


class ProgramBulkAssignRequest(BaseModel):
    """Broadcast one plan to many clients (the whole community by default).

    Source is either an existing template (``template_id``) or an inline plan
    from the editor (``name`` + ``weeks``). When ``client_ids`` is omitted the
    plan goes to every active client on the coach's roster.
    """

    template_id: Optional[str] = Field(default=None)
    name: Optional[str] = Field(default=None, max_length=200)
    weeks: Optional[List[Dict[str, Any]]] = None
    description: Optional[str] = Field(default=None, max_length=2000)
    client_ids: Optional[List[str]] = None
    start_date: Optional[str] = None


class NotificationsReadRequest(BaseModel):
    ids: Optional[List[str]] = None


class SocialImportRequest(BaseModel):
    platform: str = Field(..., min_length=1, max_length=20)
    handle: str = Field(..., min_length=1, max_length=200)


class LinkInBioRequest(BaseModel):
    url: str = Field(..., min_length=4, max_length=2000)


class LinkClientRequest(BaseModel):
    username: Optional[str] = Field(default=None, max_length=40)
    profile_id: Optional[str] = None


class CreateClientRequest(BaseModel):
    username: Optional[str] = Field(default=None, max_length=40)
    profile_id: Optional[str] = None


class InviteClientRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=320)
    name: Optional[str] = Field(default=None, max_length=200)
    # See CreateAccessCodeRequest: explicit pick, else inferred from origin.
    client_type: Optional[str] = Field(default=None, max_length=32)
    origin: Optional[str] = Field(default=None, max_length=200)
    # Which coaching flow the code opens: 'low_tier' (community) | 'high_tier'
    # (full 1:1). Resolved to one of the coach's published offers of that tier.
    tier: Optional[str] = Field(default=None, max_length=16)
    # Explicit package to attach; wins over `tier` when both are given.
    offer_id: Optional[str] = Field(default=None, max_length=64)


class ClientAccessCodeRequest(BaseModel):
    """Optional real email to send the access code to (imported clients often lack one)."""

    email: Optional[str] = Field(default=None, max_length=320)
    tier: Optional[str] = Field(default=None, max_length=16)
    offer_id: Optional[str] = Field(default=None, max_length=64)


class CreateAccessCodeRequest(BaseModel):
    """Mint a new access code the coach can text/DM. Name and email optional."""

    name: Optional[str] = Field(default=None, max_length=200)
    email: Optional[str] = Field(default=None, max_length=320)
    # Which product they're joining. Omit to infer from `origin`, which is the
    # entry point they arrived through (a community page marks them community).
    client_type: Optional[str] = Field(default=None, max_length=32)
    origin: Optional[str] = Field(default=None, max_length=200)
    # Which coaching flow the code opens: 'low_tier' (community) | 'high_tier'
    # (full 1:1). Resolved to one of the coach's published offers of that tier.
    tier: Optional[str] = Field(default=None, max_length=16)
    # Explicit package to attach; wins over `tier` when both are given.
    offer_id: Optional[str] = Field(default=None, max_length=64)


class ClientSettingsPatch(BaseModel):
    """Coach-editable client roster fields (identity + coaching meta)."""

    name: Optional[str] = Field(default=None, max_length=120)
    preferred_name: Optional[str] = Field(default=None, max_length=80)
    email: Optional[str] = Field(default=None, max_length=254)
    phone: Optional[str] = Field(default=None, max_length=40)
    status: Optional[str] = Field(default=None, max_length=32)
    tier: Optional[str] = Field(default=None, max_length=64)
    goal_statement: Optional[str] = Field(default=None, max_length=500)
    instagram_handle: Optional[str] = Field(default=None, max_length=80)
    timezone: Optional[str] = Field(default=None, max_length=64)
    check_in_interval_days: Optional[int] = Field(default=None, ge=1, le=30)


class ClientDietPatch(BaseModel):
    """Coach Diet panel — send goal_tier to recompute, or explicit macros to override."""

    goal_tier: Optional[str] = Field(default=None, max_length=20)
    calories: Optional[int] = Field(default=None, ge=500, le=20000)
    protein_g: Optional[int] = Field(default=None, ge=0, le=1000)
    carbs_g: Optional[int] = Field(default=None, ge=0, le=2000)
    fat_g: Optional[int] = Field(default=None, ge=0, le=500)


class ClientNutritionPlanPatch(BaseModel):
    nutrition_markdown: Optional[str] = Field(default=None, max_length=50000)
    nutrition_document: Optional[Dict[str, Any]] = None
    calories: Optional[int] = Field(default=None, ge=500, le=20000)
    protein_g: Optional[int] = Field(default=None, ge=0, le=1000)
    carbs_g: Optional[int] = Field(default=None, ge=0, le=2000)
    fat_g: Optional[int] = Field(default=None, ge=0, le=500)
    water_oz: Optional[int] = Field(default=None, ge=0, le=500)
    steps: Optional[int] = Field(default=None, ge=0, le=100000)
    meals_per_day: Optional[int] = Field(default=None, ge=1, le=8)


class NutritionAiEditRequest(BaseModel):
    """Natural-language structure edit against a client's live nutrition (preview)."""

    client_id: str = Field(..., min_length=1, max_length=64)
    instruction: str = Field(..., min_length=1, max_length=4000)
    chat_history: Optional[List[Dict[str, str]]] = None
    nutrition_plan: Optional[Dict[str, Any]] = None
    nutrition_skeleton: Optional[Dict[str, Any]] = None
    nutrition_notes: Optional[str] = Field(default=None, max_length=20_000)
    # Legacy markdown preview fields (ignored by structure agent)
    nutrition_markdown: Optional[str] = Field(default=None, max_length=50000)


class ClientNutritionAiApplyRequest(BaseModel):
    nutrition_plan: Dict[str, Any]
    nutrition_skeleton: Dict[str, Any]
    nutrition_notes: str = Field(..., min_length=1, max_length=20_000)


class ClientMessageRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=4000)


class CoachSelfUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    email: Optional[str] = Field(default=None, min_length=3, max_length=320)
    handle: Optional[str] = Field(default=None, max_length=40)
    brand_name: Optional[str] = Field(default=None, max_length=200)
    bio: Optional[str] = Field(default=None, max_length=4000)
    pitch: Optional[str] = Field(default=None, max_length=280)
    instagram_url: Optional[str] = Field(default=None, max_length=500)
    tiktok_url: Optional[str] = Field(default=None, max_length=500)
    youtube_url: Optional[str] = Field(default=None, max_length=500)
    proof_line: Optional[str] = Field(default=None, max_length=500)
    years_training: Optional[int] = Field(default=None, ge=0, le=80)
    years_coaching: Optional[int] = Field(default=None, ge=0, le=80)
    clients_helped: Optional[int] = Field(default=None, ge=0, le=1_000_000)
    ideal_client: Optional[str] = Field(default=None, max_length=2000)
    website_url: Optional[str] = Field(default=None, max_length=500)
    legal_name: Optional[str] = Field(default=None, max_length=200)
    presale_enabled: Optional[bool] = None
    # Presale charge date (ISO 8601). When set + presale on, the storefront runs
    # card-reserve checkout (charged on this date). Empty string clears it.
    launch_at: Optional[str] = Field(default=None, max_length=40)
    # Calls setup: coach pastes any booking link + a short cadence note.
    calls_enabled: Optional[bool] = None
    calls_booking_url: Optional[str] = Field(default=None, max_length=500)
    calls_note: Optional[str] = Field(default=None, max_length=280)
    # Webinar landing (fitfo.app/<handle>/webinar) — empty strings clear text/date.
    webinar_enabled: Optional[bool] = None
    webinar_title: Optional[str] = Field(default=None, max_length=200)
    webinar_description: Optional[str] = Field(default=None, max_length=4000)
    webinar_starts_at: Optional[str] = Field(default=None, max_length=40)
    webinar_location: Optional[str] = Field(default=None, max_length=500)
    webinar_cta_label: Optional[str] = Field(default=None, max_length=80)


class CoachOnboardingRequest(BaseModel):
    """Answers captured by the first-run onboarding wizard. All fields optional
    so the wizard can save progress step-by-step; `complete` flips
    coaching_coaches.onboarded_at when the coach finishes."""

    # Legacy audience & platform (optional; v2 uses direct social URLs on coach)
    primary_platform: Optional[str] = Field(default=None, max_length=40)
    other_platforms: Optional[List[str]] = None
    audience_size: Optional[str] = Field(default=None, max_length=40)
    audience_asks: Optional[str] = Field(default=None, max_length=2000)
    # Legacy niche fields
    specialties: Optional[List[str]] = None
    experience_level: Optional[str] = Field(default=None, max_length=40)
    who_you_help: Optional[str] = Field(default=None, max_length=2000)
    coaching_style: Optional[str] = Field(default=None, max_length=2000)
    # Legacy offer fields (kept for backward compatibility)
    offer_goal: Optional[str] = Field(default=None, max_length=60)
    offer_level: Optional[str] = Field(default=None, max_length=40)
    offer_length_weeks: Optional[int] = Field(default=None, ge=1, le=52)
    offer_days_per_week: Optional[int] = Field(default=None, ge=1, le=7)
    offer_is_paid: Optional[bool] = None
    offer_price_cents: Optional[int] = Field(default=None, ge=0, le=1_000_000)
    # Step 1: Brand + proof
    testimonials: Optional[List[str]] = None
    # Step 2: Client + promise
    primary_result: Optional[str] = Field(default=None, max_length=60)
    one_line_promise: Optional[str] = Field(default=None, max_length=500)
    ideal_client: Optional[str] = Field(default=None, max_length=2000)
    best_for: Optional[List[str]] = None
    not_best_for: Optional[List[str]] = None
    # Step 3: First program
    program_name: Optional[str] = Field(default=None, max_length=200)
    program_description: Optional[str] = Field(default=None, max_length=2000)
    main_goal: Optional[str] = Field(default=None, max_length=60)
    program_experience_level: Optional[str] = Field(default=None, max_length=40)
    training_days_per_week: Optional[int] = Field(default=None, ge=1, le=7)
    equipment: Optional[str] = Field(default=None, max_length=60)
    workout_length: Optional[str] = Field(default=None, max_length=40)
    split_type: Optional[str] = Field(default=None, max_length=60)
    body_focus: Optional[List[str]] = None
    first_program_id: Optional[str] = None
    # Step 4: Personalization + coaching
    personalization_enabled: Optional[bool] = None
    personalization_inputs: Optional[List[str]] = None
    allowed_substitutions: Optional[List[str]] = None
    progression_style: Optional[str] = Field(default=None, max_length=60)
    check_in_type: Optional[str] = Field(default=None, max_length=60)
    weekly_check_in_questions: Optional[List[str]] = None
    client_questions_enabled: Optional[bool] = None
    broadcasts_enabled: Optional[bool] = None
    fit_check_config: Optional[Dict[str, Any]] = None
    # Step 5: Offer + publish
    offer_type: Optional[str] = Field(default=None, max_length=40)
    free_sample_workout_enabled: Optional[bool] = None
    cta_text: Optional[str] = Field(default=None, max_length=60)
    publish_status: Optional[str] = Field(default=None, max_length=20)
    # v3 structured onboarding blobs
    coach_public_profile: Optional[Dict[str, Any]] = None
    coach_private_profile: Optional[Dict[str, Any]] = None
    coach_offer: Optional[Dict[str, Any]] = None  # legacy single offer (v3)
    onboarding_step: Optional[int] = Field(default=None, ge=0, le=9)
    # v4 multi-offer: a coach sells a stack (1:1 / group / programs / hybrid).
    offer_types: Optional[List[str]] = None
    offers: Optional[List[Dict[str, Any]]] = None
    client_intake: Optional[Dict[str, Any]] = None
    policies: Optional[Dict[str, Any]] = None
    raw: Optional[Dict[str, Any]] = None
    complete: bool = False


class CoachPasswordRequest(BaseModel):
    password: str = Field(..., min_length=6, max_length=128)


class GrowthLeadTextedRequest(BaseModel):
    kind: str = Field(..., min_length=1, max_length=32)
    texted: bool


_COACH_PROFILE_SELECT = (
    "id, name, email, handle, brand_name, bio, pitch, photo_url, timezone, "
    "instagram_url, tiktok_url, youtube_url, website_url, legal_name, proof_line, "
    "years_training, years_coaching, clients_helped, ideal_client, presale_enabled, "
    "launch_at, calls_enabled, calls_booking_url, calls_note, "
    "webinar_enabled, webinar_title, webinar_description, webinar_starts_at, "
    "webinar_location, webinar_cta_label, "
    "sport, "
    "onboarded_at, created_at"
)

# Columns added in later migrations — stripped on retry when prod hasn't run them yet.
_COACH_PROFILE_OPTIONAL_COLS = (
    "presale_enabled",
    "launch_at",
    "calls_enabled",
    "calls_booking_url",
    "calls_note",
    "webinar_enabled",
    "webinar_title",
    "webinar_description",
    "webinar_starts_at",
    "webinar_location",
    "webinar_cta_label",
    "sport",
)

_COACH_PROFILE_KEYS = [k.strip() for k in _COACH_PROFILE_SELECT.split(",")]


def _coach_profile_select_variants() -> List[str]:
    """Progressively narrower selects so /me loads before every migration ships."""
    variants: List[str] = []
    cols = list(_COACH_PROFILE_KEYS)
    while cols:
        variants.append(", ".join(cols))
        if not _COACH_PROFILE_OPTIONAL_COLS:
            break
        removed = False
        for opt in _COACH_PROFILE_OPTIONAL_COLS:
            if opt in cols:
                cols = [c for c in cols if c != opt]
                removed = True
                break
        if not removed:
            break
    return variants


def _normalize_coach_profile_row(row: Dict[str, Any]) -> Dict[str, Any]:
    out = dict(row)
    for key in _COACH_PROFILE_KEYS:
        out.setdefault(key, None)
    return out


def _fetch_coach_profile_row(supa: Any, coach_id: str) -> Dict[str, Any]:
    last_exc: Optional[Exception] = None
    for columns in _coach_profile_select_variants():
        try:
            res = (
                supa.table("coaching_coaches")
                .select(columns)
                .eq("id", coach_id)
                .limit(1)
                .execute()
            )
            if res.data:
                return _normalize_coach_profile_row(res.data[0])
        except Exception as exc:
            last_exc = exc
            continue
    if last_exc:
        raise last_exc
    raise HTTPException(status_code=404, detail="Coach not found.")


def _update_coach_profile_row(
    supa: Any, coach_id: str, patch: Dict[str, Any]
) -> Dict[str, Any]:
    """PATCH coaching_coaches; drop optional columns if the migration isn't live yet."""
    attempt = dict(patch)
    optional = set(_COACH_PROFILE_OPTIONAL_COLS)
    last_exc: Optional[Exception] = None
    while attempt:
        try:
            res = (
                supa.table("coaching_coaches")
                .update(attempt)
                .eq("id", coach_id)
                .execute()
            )
            if not res.data:
                raise HTTPException(status_code=404, detail="Coach not found.")
            return _normalize_coach_profile_row(res.data[0])
        except HTTPException:
            raise
        except Exception as exc:
            last_exc = exc
            msg = str(exc).lower()
            missing_col = "column" in msg or "42703" in msg
            drop_key = next((k for k in attempt if k in optional), None)
            if missing_col and drop_key:
                _LOG.warning(
                    "coach profile update: dropping %s (migration pending?)", drop_key
                )
                attempt.pop(drop_key, None)
                continue
            raise
    if last_exc:
        raise last_exc
    raise HTTPException(status_code=404, detail="Coach not found.")

_ONBOARDING_SELECT = (
    "coach_id, primary_platform, other_platforms, audience_size, audience_asks, "
    "specialties, experience_level, who_you_help, coaching_style, offer_goal, "
    "offer_level, offer_length_weeks, offer_days_per_week, offer_is_paid, "
    "offer_price_cents, testimonials, primary_result, one_line_promise, ideal_client, "
    "best_for, not_best_for, program_name, program_description, main_goal, "
    "program_experience_level, training_days_per_week, equipment, workout_length, "
    "split_type, body_focus, first_program_id, personalization_enabled, "
    "personalization_inputs, allowed_substitutions, progression_style, check_in_type, "
    "weekly_check_in_questions, client_questions_enabled, broadcasts_enabled, "
    "fit_check_config, offer_type, free_sample_workout_enabled, cta_text, "
    "publish_status, coach_public_profile, coach_private_profile, coach_offer, "
    "onboarding_step, offer_types, offers, client_intake, policies, "
    "raw, created_at, updated_at"
)


def _sync_coach_from_onboarding(
    body: "CoachOnboardingRequest",
) -> Dict[str, Any]:
    """Map structured onboarding blobs onto coaching_coaches columns."""
    patch: Dict[str, Any] = {}
    pub = body.coach_public_profile or {}
    priv = body.coach_private_profile or {}

    if pub.get("display_name"):
        patch["name"] = str(pub["display_name"]).strip()
    if pub.get("brand_name"):
        patch["brand_name"] = str(pub["brand_name"]).strip()
    elif pub.get("display_name"):
        patch["brand_name"] = str(pub["display_name"]).strip()
    if pub.get("handle"):
        patch["handle"] = str(pub["handle"]).strip().lower().lstrip("@")
    if pub.get("one_line_promise"):
        patch["pitch"] = str(pub["one_line_promise"]).strip()
    if pub.get("ideal_client"):
        patch["ideal_client"] = str(pub["ideal_client"]).strip()
    if pub.get("proof_line"):
        patch["proof_line"] = str(pub["proof_line"]).strip()
    for key in ("years_training", "years_coaching", "clients_helped"):
        if pub.get(key) is not None:
            patch[key] = pub[key]

    links = pub.get("social_links") or {}
    for col, link_key in (
        ("instagram_url", "instagram_url"),
        ("tiktok_url", "tiktok_url"),
        ("youtube_url", "youtube_url"),
        ("website_url", "website_url"),
    ):
        val = links.get(link_key)
        if val:
            patch[col] = str(val).strip()

    if priv.get("contact_email"):
        patch["email"] = str(priv["contact_email"]).strip().lower()
    if priv.get("legal_name"):
        patch["legal_name"] = str(priv["legal_name"]).strip()

    # Legacy flat-field fallback
    if body.one_line_promise and "pitch" not in patch:
        patch["pitch"] = str(body.one_line_promise).strip()
    if body.ideal_client and "ideal_client" not in patch:
        patch["ideal_client"] = str(body.ideal_client).strip()

    return patch


def _maybe_start_creator_brain_training(
    body: "CoachOnboardingRequest",
    coach: Dict[str, Any],
    background_tasks: BackgroundTasks,
) -> bool:
    """Best-effort initial Brain training from a completed onboarding."""
    if not body.complete:
        return False

    coach_id = str(coach["id"])
    try:
        public_profile = body.coach_public_profile or {}
        social_links = public_profile.get("social_links")
        if not isinstance(social_links, dict):
            return False
        tiktok_url = str(social_links.get("tiktok_url") or "").strip()
        handle = coaching_creator_brain.default_handle({"tiktok_url": tiktok_url})
        if not handle:
            return False

        current = coaching_creator_brain.get_brain(coach_id)
        if current.get("status") in {"running", "active", "completed"}:
            return False
        brain = coaching_creator_brain.start_build(
            {**coach, "tiktok_url": tiktok_url}, handle
        )
        if brain.get("status") != "running" or not brain.get("build_started", True):
            return False
        background_tasks.add_task(
            coaching_creator_brain.run_build, coach_id, brain["source_handle"]
        )
        return True
    except Exception:  # noqa: BLE001 — Brain training must never block onboarding
        _LOG.exception("creator brain onboarding start failed coach=%s", coach_id)
        return False


def _coach_profile_out(row: Dict[str, Any]) -> Dict[str, Any]:
    from app.services.swim_program import normalize_sport

    out = {k: row.get(k) for k in _COACH_PROFILE_KEYS}
    # Missing/NULL sport means lift — same default as every other surface.
    out["sport"] = normalize_sport(out.get("sport"))
    return out


@router.get("/me")
def get_me(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    from app.services import creator_library_db, creator_profile_enrich

    try:
        supa = get_coaching_supabase()
        row = _fetch_coach_profile_row(supa, str(coach["id"]))
        creator = None
        try:
            linked = creator_library_db.resolve_creator_for_coach(row)
            creator = creator_profile_enrich.creator_public_shape(linked)
        except Exception:
            _LOG.warning("coach profile creator link failed coach=%s", coach["id"], exc_info=True)
        return {
            "coach": _coach_profile_out(row),
            "creator": creator,
        }
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load profile: {exc}") from exc


@router.patch("/me")
def update_me(
    body: CoachSelfUpdateRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    # Keep falsey booleans (presale_enabled=False turns live checkout back on).
    raw = body.model_dump(exclude_unset=True)
    patch: Dict[str, Any] = {}
    for key, value in raw.items():
        if key in {"presale_enabled", "calls_enabled", "webinar_enabled"} or value is not None:
            patch[key] = value
    if "name" in patch:
        patch["name"] = str(patch["name"]).strip()
    if "email" in patch:
        patch["email"] = str(patch["email"]).strip().lower()
    if "handle" in patch:
        handle = str(patch["handle"]).strip().lower().lstrip("@")
        patch["handle"] = handle or None
    if "brand_name" in patch:
        patch["brand_name"] = str(patch["brand_name"]).strip() or None
    if "bio" in patch:
        patch["bio"] = str(patch["bio"]).strip() or None
    if "pitch" in patch:
        patch["pitch"] = str(patch["pitch"]).strip() or None
    for url_key in ("instagram_url", "tiktok_url", "youtube_url"):
        if url_key in patch:
            patch[url_key] = str(patch[url_key]).strip() or None
    if "proof_line" in patch:
        patch["proof_line"] = str(patch["proof_line"]).strip() or None
    if "ideal_client" in patch:
        patch["ideal_client"] = str(patch["ideal_client"]).strip() or None
    if "website_url" in patch:
        patch["website_url"] = str(patch["website_url"]).strip() or None
    if "legal_name" in patch:
        patch["legal_name"] = str(patch["legal_name"]).strip() or None
    if "calls_booking_url" in patch:
        url = str(patch["calls_booking_url"]).strip()
        if url and not url.lower().startswith(("http://", "https://")):
            url = f"https://{url}"
        patch["calls_booking_url"] = url or None
    if "calls_note" in patch:
        patch["calls_note"] = str(patch["calls_note"]).strip() or None
    if "launch_at" in patch:
        # Empty string clears the date (back to phone-waitlist presale).
        patch["launch_at"] = str(patch["launch_at"]).strip() or None
    if "webinar_title" in patch:
        patch["webinar_title"] = str(patch["webinar_title"]).strip() or None
    if "webinar_description" in patch:
        patch["webinar_description"] = str(patch["webinar_description"]).strip() or None
    if "webinar_starts_at" in patch:
        patch["webinar_starts_at"] = str(patch["webinar_starts_at"]).strip() or None
    if "webinar_location" in patch:
        patch["webinar_location"] = str(patch["webinar_location"]).strip() or None
    if "webinar_cta_label" in patch:
        patch["webinar_cta_label"] = str(patch["webinar_cta_label"]).strip() or None
    if not patch:
        raise HTTPException(status_code=400, detail="No fields to update.")
    try:
        row = _update_coach_profile_row(get_coaching_supabase(), str(coach["id"]), patch)
        return {"coach": _coach_profile_out(row)}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update profile: {exc}") from exc


@router.get("/me/onboarding")
def get_my_onboarding(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    try:
        supa = get_coaching_supabase()
        res = (
            supa
            .table("coaching_coach_onboarding")
            .select(_ONBOARDING_SELECT)
            .eq("coach_id", coach["id"])
            .limit(1)
            .execute()
        )
        onboarding = res.data[0] if res.data else None
        shared_pricing = coaching_public.latest_community_pricing_onboarding(
            str(coach["id"]),
            supa=supa,
            fallback=onboarding,
            synchronize=True,
        )
        if onboarding is None and not shared_pricing:
            return {"onboarding": None}
        merged = coaching_public.merge_shared_pricing_onboarding(
            onboarding,
            shared_pricing,
        )
        # A partner reads the shared catalog but still edits their own personal
        # onboarding/profile row.
        merged["coach_id"] = coach["id"]
        return {"onboarding": merged}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load onboarding: {exc}") from exc


@router.put("/me/onboarding")
def upsert_my_onboarding(
    body: CoachOnboardingRequest,
    background_tasks: BackgroundTasks,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    answers = {
        k: v
        for k, v in body.model_dump(exclude_unset=True).items()
        if k != "complete"
    }
    now = datetime.now(timezone.utc).isoformat()
    payload = {"coach_id": coach["id"], "updated_at": now, **answers}
    try:
        supa = get_coaching_supabase()
        # Never let a profile/landing-copy Save wipe an uploaded sales video.
        # Only DELETE /me/vsl clears it. A Save that omits vsl_video_url — OR
        # carries a stale null/blank one (spread from in-memory onboarding
        # state) — keeps whatever URL is already persisted.
        incoming_pub = answers.get("coach_public_profile")
        if isinstance(incoming_pub, dict):
            incoming_vsl = incoming_pub.get("vsl_video_url")
            incoming_has_vsl = isinstance(incoming_vsl, str) and incoming_vsl.strip() != ""
            if not incoming_has_vsl:
                existing = (
                    supa.table("coaching_coach_onboarding")
                    .select("coach_public_profile")
                    .eq("coach_id", coach["id"])
                    .limit(1)
                    .execute()
                )
                prev_vsl = None
                if existing.data and isinstance(existing.data[0].get("coach_public_profile"), dict):
                    prev_vsl = existing.data[0]["coach_public_profile"].get("vsl_video_url")
                if isinstance(prev_vsl, str) and prev_vsl.strip():
                    incoming_pub = {**incoming_pub, "vsl_video_url": prev_vsl.strip()}
                    answers["coach_public_profile"] = incoming_pub
                    payload["coach_public_profile"] = incoming_pub
                else:
                    # Upload may have written the file before jsonb was patched
                    # (or a racing Save wiped the URL). Recover from storage.
                    try:
                        recovered = supabase_db.resolve_coach_vsl_public_url(
                            str(coach["id"]), None
                        )
                    except Exception:
                        recovered = None
                    if recovered:
                        incoming_pub = {**incoming_pub, "vsl_video_url": recovered}
                        answers["coach_public_profile"] = incoming_pub
                        payload["coach_public_profile"] = incoming_pub
        res = (
            supa.table("coaching_coach_onboarding")
            .upsert(payload, on_conflict="coach_id")
            .execute()
        )
        onboarded_at: Optional[str] = None
        if body.complete:
            coach_patch = _sync_coach_from_onboarding(body)
            if coach_patch:
                supa.table("coaching_coaches").update(coach_patch).eq("id", coach["id"]).execute()
            coach_res = (
                supa.table("coaching_coaches")
                .update({"onboarded_at": now})
                .eq("id", coach["id"])
                .execute()
            )
            if coach_res.data:
                onboarded_at = coach_res.data[0].get("onboarded_at")
        pricing_patch = coaching_public.shared_pricing_onboarding_fields(answers)
        if pricing_patch:
            # Equal 2:1 coaches own one catalog. Mirror only the offer fields so
            # either coach can change a bundle without copying profile content.
            try:
                member_ids = coaching_public.community_member_coach_ids(
                    str(coach["id"]),
                    supa=supa,
                )
                for member_id in member_ids:
                    if str(member_id) == str(coach["id"]):
                        continue
                    supa.table("coaching_coach_onboarding").upsert(
                        {
                            "coach_id": str(member_id),
                            "updated_at": now,
                            **pricing_patch,
                        },
                        on_conflict="coach_id",
                    ).execute()
            except Exception:  # noqa: BLE001 — catalog publish below still retries
                _LOG.exception(
                    "shared offer draft sync failed coach=%s", coach["id"]
                )
        published_count = _maybe_publish_offers(str(coach["id"]), body, supa)
        creator_brain_training_started = _maybe_start_creator_brain_training(
            body, coach, background_tasks
        )
        return {
            "onboarding": res.data[0] if res.data else payload,
            "onboarded_at": onboarded_at,
            "published_offers_count": published_count,
            "creator_brain_training_started": creator_brain_training_started,
        }
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not save onboarding: {exc}") from exc


def _coach_is_live(supa, coach_id: str) -> bool:
    """True when the coach finished onboarding (has a public sales page)."""
    try:
        res = (
            supa.table("coaching_coaches")
            .select("onboarded_at")
            .eq("id", coach_id)
            .limit(1)
            .execute()
        )
        return bool(res.data and res.data[0].get("onboarded_at"))
    except Exception:
        return False


def _coach_has_committed_offers(supa, coach_id: str) -> bool:
    """True when the coach already has billable rows in coaching_offers."""
    try:
        res = (
            supa.table("coaching_offers")
            .select("id")
            .eq("coach_id", coach_id)
            .eq("active", True)
            .limit(1)
            .execute()
        )
        return bool(res.data)
    except Exception:
        return False


def _onboarding_offers_snapshot(supa, coach_id: str) -> Optional[Dict[str, Any]]:
    try:
        res = (
            supa.table("coaching_coach_onboarding")
            .select("offers, coach_offer, publish_status")
            .eq("coach_id", coach_id)
            .limit(1)
            .execute()
        )
        return res.data[0] if res.data else None
    except Exception:
        return None


def _maybe_publish_offers(
    coach_id: str,
    body: "CoachOnboardingRequest",
    supa,
) -> int:
    """Commit draft offers to coaching_offers when the coach publishes or edits
    pricing on a live sales page.

    Returns the number of catalog rows published. Best-effort: a publish-sync
    failure must not fail the onboarding save (returns 0).
    """
    publish_status = (body.publish_status or "").strip().lower()
    offers = body.offers or []
    has_published_offer = any(
        isinstance(o, dict) and str(o.get("publish_status") or "").lower() == "published"
        for o in offers
    )
    explicit_publish = publish_status == "published" or has_published_offer
    has_offer_patch = body.offers is not None or body.coach_offer is not None
    try:
        catalog_coach_id = coaching_public.catalog_coach_id_for(coach_id)
    except Exception:
        catalog_coach_id = coach_id
    live_coach = _coach_is_live(supa, catalog_coach_id)
    has_catalog = _coach_has_committed_offers(supa, catalog_coach_id)

    # Dashboard "Save sales page" updates onboarding drafts only; the public
    # storefront reads coaching_price_cents from committed coaching_offers, so
    # re-sync whenever a live coach edits offer pricing.
    if not explicit_publish and not (has_offer_patch and (live_coach or has_catalog)):
        return 0

    onboarding = _onboarding_offers_snapshot(supa, catalog_coach_id) or {}
    # Prefer the just-saved payload so new price points publish even if the
    # snapshot read is briefly stale after upsert.
    if body.offers is not None:
        onboarding = {**onboarding, "offers": body.offers}
    if body.coach_offer is not None:
        onboarding = {**onboarding, "coach_offer": body.coach_offer}
    if body.publish_status is not None:
        onboarding = {**onboarding, "publish_status": body.publish_status}
    published_count = 0
    try:
        from app.services import coaching_publish

        published = coaching_publish.publish_coach_offers(
            coach_id=catalog_coach_id,
            onboarding=onboarding,
        )
        published_count = len(published)
    except Exception:  # noqa: BLE001 — never block onboarding save on publish sync
        _LOG.exception(
            "offer publish sync failed for coach=%s catalog_owner=%s",
            coach_id,
            catalog_coach_id,
        )

    if not explicit_publish:
        return published_count

    # Every published coach gets a default community (Questions/Wins/Announcements).
    try:
        from app.services import coaching_community

        coaching_community.ensure_default_community(catalog_coach_id)
    except Exception:  # noqa: BLE001 — never block onboarding save on community setup
        _LOG.exception(
            "default community setup failed for coach=%s", catalog_coach_id
        )
    return published_count


@router.post("/me/avatar")
async def upload_my_avatar(
    file: UploadFile = File(...),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        raw = await file.read()
        if len(raw) > supabase_db.COACH_AVATAR_MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=400, detail="Photo must be smaller than 50 MB.")
        url = supabase_db.upload_coach_avatar_bytes(coach["id"], raw)
        res = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .update({"photo_url": url})
            .eq("id", coach["id"])
            .execute()
        )
        if not res.data:
            raise HTTPException(status_code=404, detail="Coach not found.")
        return {"coach": _coach_profile_out(res.data[0])}
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not upload photo: {exc}") from exc


_MARKETING_MEAL_MAX_IMAGE_BYTES = 12 * 1024 * 1024


@router.post("/me/marketing/meal-macros")
async def analyze_marketing_meal_photo(
    photo: UploadFile = File(...),
    note: Optional[str] = Form(default=None),
    note_photos: Optional[List[UploadFile]] = File(default=None),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Estimate meal macros from a food photo for coach marketing overlays.

    Optional ``note_photos`` are images of handwritten notes / labels that
    ground portion sizes. Same NutritionAiParseResult shape as the client
    meal-photo endpoint — the dashboard composes the branded overlay client-side.
    """
    coach_id = str(coach["id"])
    if not nutrition_media_limiter.check(
        f"coach-marketing:{coach_id}",
        limit=40,
        window_seconds=60.0,
    ):
        raise HTTPException(
            status_code=429,
            detail="You're analyzing photos too quickly. Please wait a moment.",
        )

    content_type = (photo.content_type or "image/jpeg").lower()
    if not content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail=f"Unsupported image type: {content_type}.")
    raw = await photo.read()
    if not raw:
        raise HTTPException(status_code=400, detail="The photo was empty.")
    if len(raw) > _MARKETING_MEAL_MAX_IMAGE_BYTES:
        raise HTTPException(status_code=400, detail="That photo is too large. Try a smaller one.")

    note_images: List[tuple[bytes, str]] = []
    for upload in (note_photos or [])[:4]:
        note_ct = (upload.content_type or "image/jpeg").lower()
        if not note_ct.startswith("image/"):
            continue
        note_raw = await upload.read()
        if not note_raw or len(note_raw) > _MARKETING_MEAL_MAX_IMAGE_BYTES:
            continue
        note_images.append((note_raw, note_ct))

    try:
        result = await nutrition_ai.parse_meal_photo(
            raw,
            content_type=content_type,
            note=note,
            note_images=note_images or None,
        )
        if not result.get("items"):
            raise HTTPException(
                status_code=400,
                detail="Couldn't find food in that photo. Try a clearer meal shot.",
            )
        return {"ok": True, "result": result}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Could not analyze that photo: {exc}",
        ) from exc


class MarketingBatchPrefsIn(BaseModel):
    note: Optional[str] = None
    show_portions: Optional[bool] = None
    overlay_style: Optional[str] = None


class MarketingSlidePatchIn(BaseModel):
    meal_name: Optional[str] = None
    calories: Optional[int] = None
    protein_g: Optional[int] = None
    carbs_g: Optional[int] = None
    fat_g: Optional[int] = None
    portions: Optional[List[Dict[str, Any]]] = None
    items: Optional[List[Dict[str, Any]]] = None


def _marketing_http_exc(exc: BaseException) -> HTTPException:
    if is_missing_table_error(exc, "coaching_marketing_batches"):
        return HTTPException(
            status_code=503,
            detail=missing_table_http_detail(
                "coaching_marketing_batches",
                "165_coaching_marketing_batches.sql",
            ),
        )
    if isinstance(exc, coaching_marketing_batches.MarketingBatchError):
        return HTTPException(status_code=400, detail=str(exc))
    if isinstance(exc, SupabaseNotConfiguredError):
        return HTTPException(status_code=503, detail=str(exc))
    return HTTPException(status_code=400, detail=f"Marketing materials error: {exc}")


@router.get("/me/marketing/batch")
def get_marketing_batch(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Load the saved materials draft for this coach (empty when none)."""
    try:
        batch = coaching_marketing_batches.get_current_batch(str(coach["id"]))
        return {"ok": True, "batch": batch}
    except Exception as exc:
        raise _marketing_http_exc(exc) from exc


@router.post("/me/marketing/batch")
async def save_marketing_batch(
    slides_json: str = Form(...),
    note: Optional[str] = Form(default=""),
    show_portions: Optional[str] = Form(default="true"),
    overlay_style: Optional[str] = Form(default="sleek"),
    meal_photos: Optional[List[UploadFile]] = File(default=None),
    note_photos: Optional[List[UploadFile]] = File(default=None),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Replace the draft with meal photos + analyzed macros (+ optional note photos)."""
    import json

    try:
        parsed = json.loads(slides_json or "[]")
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="Invalid slides payload.") from exc
    if not isinstance(parsed, list):
        raise HTTPException(status_code=400, detail="Invalid slides payload.")

    meals = list(meal_photos or [])[: coaching_marketing_batches.MAX_MEAL_PHOTOS]
    if not meals:
        raise HTTPException(status_code=400, detail="Add at least one meal photo.")
    if len(parsed) < len(meals):
        raise HTTPException(status_code=400, detail="slides_json must match meal photos.")

    meal_images: List[tuple[bytes, Dict[str, Any]]] = []
    for i, upload in enumerate(meals):
        raw = await upload.read()
        meta = parsed[i] if isinstance(parsed[i], dict) else {}
        meal_images.append((raw, meta))

    note_images: List[bytes] = []
    for upload in (note_photos or [])[: coaching_marketing_batches.MAX_NOTE_PHOTOS]:
        raw = await upload.read()
        if raw:
            note_images.append(raw)

    show = str(show_portions or "true").strip().lower() not in ("0", "false", "no")
    try:
        batch = coaching_marketing_batches.replace_draft_batch(
            str(coach["id"]),
            note=note or "",
            show_portions=show,
            overlay_style=overlay_style or "sleek",
            meal_images=meal_images,
            note_images=note_images,
        )
        return {"ok": True, "batch": batch}
    except Exception as exc:
        raise _marketing_http_exc(exc) from exc


@router.patch("/me/marketing/batch")
def patch_marketing_batch(
    body: MarketingBatchPrefsIn,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Update shared draft prefs (note text, style, portions toggle)."""
    try:
        batch = coaching_marketing_batches.update_batch_prefs(
            str(coach["id"]),
            note=body.note,
            show_portions=body.show_portions,
            overlay_style=body.overlay_style,
        )
        return {"ok": True, "batch": batch}
    except Exception as exc:
        raise _marketing_http_exc(exc) from exc


@router.patch("/me/marketing/batch/slides/{slide_id}")
def patch_marketing_slide(
    slide_id: str,
    body: MarketingSlidePatchIn,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Persist edits for one slide (macros / portions)."""
    try:
        batch = coaching_marketing_batches.update_slide(
            str(coach["id"]),
            slide_id,
            meal_name=body.meal_name,
            calories=body.calories,
            protein_g=body.protein_g,
            carbs_g=body.carbs_g,
            fat_g=body.fat_g,
            portions=body.portions,
            items=body.items,
        )
        return {"ok": True, "batch": batch}
    except Exception as exc:
        raise _marketing_http_exc(exc) from exc


@router.put("/me/marketing/batch/note-photos")
async def put_marketing_note_photos(
    note_photos: Optional[List[UploadFile]] = File(default=None),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Replace note photos on the current draft."""
    note_images: List[bytes] = []
    for upload in (note_photos or [])[: coaching_marketing_batches.MAX_NOTE_PHOTOS]:
        raw = await upload.read()
        if raw:
            note_images.append(raw)
    try:
        batch = coaching_marketing_batches.replace_note_photos(str(coach["id"]), note_images)
        return {"ok": True, "batch": batch}
    except Exception as exc:
        raise _marketing_http_exc(exc) from exc


@router.delete("/me/marketing/batch")
def delete_marketing_batch(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Clear the active materials draft (New batch)."""
    try:
        coaching_marketing_batches.clear_draft(str(coach["id"]))
        return {"ok": True, "batch": None}
    except Exception as exc:
        raise _marketing_http_exc(exc) from exc


def _patch_public_profile_field(coach_id: str, **fields: Any) -> Dict[str, Any]:
    """Merge fields into coaching_coach_onboarding.coach_public_profile jsonb."""
    supa = get_coaching_supabase()
    existing = (
        supa.table("coaching_coach_onboarding")
        .select("coach_public_profile")
        .eq("coach_id", coach_id)
        .limit(1)
        .execute()
    )
    pub: Dict[str, Any] = {}
    if existing.data:
        raw = existing.data[0].get("coach_public_profile")
        if isinstance(raw, dict):
            pub = dict(raw)
    for key, value in fields.items():
        if value is None or value == "":
            pub.pop(key, None)
        else:
            pub[key] = value
    now = datetime.now(timezone.utc).isoformat()
    res = (
        supa.table("coaching_coach_onboarding")
        .upsert(
            {
                "coach_id": coach_id,
                "coach_public_profile": pub,
                "updated_at": now,
            },
            on_conflict="coach_id",
        )
        .execute()
    )
    row = (res.data or [{}])[0]
    out_pub = row.get("coach_public_profile") if isinstance(row, dict) else pub
    return out_pub if isinstance(out_pub, dict) else pub


@router.post("/me/vsl")
async def upload_my_vsl(
    file: UploadFile = File(...),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Upload a sales/VSL video for the coach's public page."""
    try:
        raw = await file.read()
        if len(raw) > supabase_db.COACH_VSL_MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=400, detail="Video must be smaller than 100 MB.")
        filename = (file.filename or "").strip()
        content_type = (file.content_type or "").strip() or "application/octet-stream"
        # Safari/iPhone often sends .mov as video/quicktime — keep that.
        if filename.lower().endswith(".mov") and (
            not content_type or content_type == "application/octet-stream"
        ):
            content_type = "video/quicktime"
        url = supabase_db.upload_coach_vsl_bytes(
            coach["id"],
            raw,
            content_type=content_type,
            filename=filename or None,
        )
        pub = _patch_public_profile_field(coach["id"], vsl_video_url=url)
        return {"vsl_video_url": url, "coach_public_profile": pub}
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not upload video: {exc}") from exc


@router.delete("/me/vsl")
def clear_my_vsl(
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Remove the sales/VSL video from the coach's public page."""
    try:
        pub = _patch_public_profile_field(coach["id"], vsl_video_url=None)
        return {"vsl_video_url": None, "coach_public_profile": pub}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not remove video: {exc}") from exc


@router.post("/me/password")
def set_me_password(
    body: CoachPasswordRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .update(
                {
                    "password_hash": hash_password(body.password),
                    "password_set_at": "now()",
                }
            )
            .eq("id", coach["id"])
            .execute()
        )
        if not res.data:
            raise HTTPException(status_code=404, detail="Coach not found.")
        return {"ok": True}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not set password: {exc}") from exc


_JACOB_NUNO_SOURCE = "jacob-and-nuno"
_LAUNCH_COACH_HANDLES = frozenset({"jacob", "nuno"})


def _require_jacob_nuno_coach(coach: Dict[str, Any]) -> None:
    handle = (coach.get("handle") or "").strip().lower()
    if handle not in _LAUNCH_COACH_HANDLES:
        raise HTTPException(
            status_code=403,
            detail="Launch command center is only available for Jacob & Nuno.",
        )


@router.get("/me/2on1-launch")
def get_my_2on1_launch(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Jacob & Nuno launch funnel — presale signups + Sendblue pipeline for the coach dashboard."""
    _require_jacob_nuno_coach(coach)
    from app.services import sendblue
    from app.services.coaching_2on1_blast import (
        audience_to_dict,
        get_audience,
        list_leads,
    )

    try:
        audience = get_audience()
        return {
            **audience_to_dict(audience),
            "sendblue_configured": sendblue.configured(),
            "sendblue_number": sendblue.get_number() or None,
            "leads": list_leads(),
        }
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load launch leads: {exc}") from exc


class TwoOnOneAccessCodeByPhoneBody(BaseModel):
    phone: str = Field(min_length=7, max_length=32)


@router.post("/me/2on1-launch/leads/{lead_id}/launch-link")
def issue_my_2on1_launch_link(
    lead_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Mint (if needed) a presale lead's personal launch link for coach SMS outreach."""
    _require_jacob_nuno_coach(coach)
    from app.services import coaching_2on1_launch as launch

    try:
        result = launch.resolve_launch_link_for_lead_id(lead_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not result or not result.get("link"):
        raise HTTPException(status_code=404, detail="Lead not found")
    return result


@router.post("/me/2on1-launch/launch-link")
def issue_my_2on1_launch_link_by_phone(
    body: TwoOnOneAccessCodeByPhoneBody,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Resolve a presale lead's launch link matched by phone."""
    _require_jacob_nuno_coach(coach)
    from app.services import coaching_2on1_launch as launch

    try:
        result = launch.resolve_launch_link_for_phone(body.phone)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not result or not result.get("link"):
        raise HTTPException(status_code=404, detail="Lead not found")
    return result


@router.post("/me/2on1-launch/leads/{lead_id}/access-code")
def issue_my_2on1_launch_access_code(
    lead_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Mint (or return) a presale lead's community access code for coach SMS outreach."""
    _require_jacob_nuno_coach(coach)
    from app.services import coaching_2on1_launch as launch

    try:
        result = launch.issue_access_code_for_lead_id(lead_id, force_new=True)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not result:
        raise HTTPException(status_code=404, detail="Lead not found")
    if not result.get("access_code"):
        raise HTTPException(
            status_code=500,
            detail="Could not mint access code — run coaching 2:1 launch migrations",
        )
    return result


@router.post("/me/2on1-launch/access-code")
def issue_my_2on1_launch_access_code_by_phone(
    body: TwoOnOneAccessCodeByPhoneBody,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Mint (or return) a presale lead's access code matched by phone."""
    _require_jacob_nuno_coach(coach)
    from app.services import coaching_2on1_launch as launch

    try:
        result = launch.issue_access_code_for_phone(body.phone, force_new=True)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not result:
        raise HTTPException(status_code=404, detail="Lead not found for that phone")
    if not result.get("access_code"):
        raise HTTPException(
            status_code=500,
            detail="Could not mint access code — run coaching 2:1 launch migrations",
        )
    return result


@router.get("/me/presale")
def get_my_presale(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Pre-launch interest signups for the signed-in coach (newest first) + counts.

    Lets a coach self-serve the presale view from their own dashboard without the
    admin tooling. The on/off toggle itself goes through PATCH /coaching/me.
    """
    try:
        supa = get_coaching_supabase()
        # Pool leads across the coach's community: a partner page and the owner
        # page share one waitlist, so every member sees the same total.
        leads = coaching_public.fetch_community_presale_leads(coach["id"])
        try:
            row = (
                supa.table("coaching_coaches")
                .select("presale_enabled, launch_at")
                .eq("id", coach["id"])
                .limit(1)
                .execute()
                .data
                or []
            )
        except Exception:
            # launch_at column may not be migrated yet — fall back gracefully.
            row = (
                supa.table("coaching_coaches")
                .select("presale_enabled")
                .eq("id", coach["id"])
                .limit(1)
                .execute()
                .data
                or []
            )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load presale: {exc}") from exc
    return {
        "presale_enabled": bool(row and row[0].get("presale_enabled")),
        "launch_at": (row[0].get("launch_at") if row else None),
        "total": len(leads),
        "notified": sum(1 for r in leads if r.get("notified_at")),
        "leads": leads,
    }


@router.patch("/me/growth/leads/{lead_id}/texted")
def update_my_growth_lead_texted(
    lead_id: str,
    body: GrowthLeadTextedRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Save or clear the coach's manual Texted checkbox for a Growth lead."""
    try:
        result = coaching_public.set_growth_lead_texted(
            str(coach["id"]),
            lead_id,
            kind=body.kind,
            texted=body.texted,
        )
        if result is None:
            raise HTTPException(status_code=404, detail="Lead not found.")
        return {"ok": True, **result}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=400, detail=f"Could not save texted status: {exc}"
        ) from exc


@router.delete("/me/presale/leads/{lead_id}")
def delete_my_presale_lead(
    lead_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, bool]:
    """Remove one presale signup from the signed-in coach's leads list."""
    try:
        ok = coaching_public.delete_community_presale_lead(coach["id"], lead_id)
        if not ok:
            raise HTTPException(status_code=404, detail="Lead not found.")
        return {"ok": True}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not delete lead: {exc}") from exc


@router.get("/me/leads/{lead_id}/payment-history")
def get_lead_payment_history(
    lead_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
    limit: int = Query(default=100, ge=1, le=100),
) -> Dict[str, Any]:
    """Stripe invoices + charges for one Growth lead (newest first)."""
    from app.services import stripe_billing

    if not stripe_billing.is_configured():
        raise HTTPException(
            status_code=503,
            detail="Stripe is not configured — payment history unavailable.",
        )
    try:
        return coaching_public.fetch_lead_stripe_payment_history(
            coach["id"], lead_id, limit=limit
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.exception(
            "lead payment history failed coach=%s lead=%s", coach.get("id"), lead_id
        )
        raise HTTPException(
            status_code=500, detail=f"Could not load payment history: {exc}"
        ) from exc


@router.get("/me/discount-links")
def list_my_discount_links(
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """List coach-created percent-off discount links for the storefront."""
    from app.services import coaching_promo

    handle = (coach.get("handle") or "").strip()
    try:
        items = coaching_promo.list_discount_links(coach["id"], handle=handle)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to load discount links: {exc}"
        ) from exc
    return {"items": items}


class DiscountLinkCreateRequest(BaseModel):
    code: str = Field(..., min_length=3, max_length=24)
    # Percent-off OR $X first week (intro). Exactly one style required.
    discount_pct: Optional[int] = Field(default=None, ge=1, le=90)
    # 1 = first month only; omit/null = forever; 2–36 = first N months
    discount_duration_months: Optional[int] = Field(default=1, ge=1, le=36)
    # Fixed first-invoice price in cents (0 = free trial; 100 = $1 first week).
    intro_price_cents: Optional[int] = Field(default=None, ge=0, le=50_000)
    intro_days: Optional[int] = Field(default=7, ge=1, le=31)
    max_uses: Optional[int] = Field(default=None, ge=1, le=100_000)
    expires_at: Optional[str] = Field(default=None, max_length=40)
    notes: Optional[str] = Field(default=None, max_length=500)
    forever: bool = False


@router.post("/me/discount-links")
def create_my_discount_link(
    body: DiscountLinkCreateRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Create a shareable discount link: fitfo.app/<handle>?discount=CODE."""
    from app.services import coaching_promo, stripe_billing

    if not stripe_billing.is_configured():
        raise HTTPException(
            status_code=503,
            detail="Stripe is not configured — discount links need billing.",
        )
    handle = (coach.get("handle") or "").strip()
    if not handle:
        raise HTTPException(status_code=400, detail="handle_required")

    is_intro = body.intro_price_cents is not None
    if is_intro == (body.discount_pct is not None):
        raise HTTPException(
            status_code=400,
            detail="Provide either discount_pct or intro_price_cents, not both.",
        )

    duration = None if body.forever else body.discount_duration_months
    try:
        item = coaching_promo.create_discount_link(
            coach["id"],
            handle=handle,
            code=body.code,
            discount_pct=None if is_intro else body.discount_pct,
            discount_duration_months=None if is_intro else duration,
            intro_price_cents=body.intro_price_cents if is_intro else None,
            intro_days=body.intro_days if is_intro else None,
            max_uses=body.max_uses,
            expires_at=body.expires_at,
            notes=body.notes,
        )
    except ValueError as exc:
        detail = str(exc)
        status = 409 if detail == "code_already_exists" else 400
        raise HTTPException(status_code=status, detail=detail) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.exception("create discount link failed coach=%s", coach.get("id"))
        raise HTTPException(
            status_code=500, detail=f"Could not create discount link: {exc}"
        ) from exc
    return {"item": item}


@router.post("/me/discount-links/{promo_id}/deactivate")
def deactivate_my_discount_link(
    promo_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    from app.services import coaching_promo

    handle = (coach.get("handle") or "").strip()
    try:
        item = coaching_promo.set_discount_link_active(
            coach["id"], promo_id, active=False, handle=handle
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"item": item}


@router.post("/me/discount-links/{promo_id}/activate")
def activate_my_discount_link(
    promo_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    from app.services import coaching_promo

    handle = (coach.get("handle") or "").strip()
    try:
        item = coaching_promo.set_discount_link_active(
            coach["id"], promo_id, active=True, handle=handle
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"item": item}


@router.delete("/me/discount-links/{promo_id}")
def delete_my_discount_link(
    promo_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    from app.services import coaching_promo

    try:
        coaching_promo.delete_discount_link(coach["id"], promo_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"ok": True}


@router.post("/me/presale/charge-launch")
def charge_my_presale_launch(
    coach: Dict[str, Any] = Depends(require_coach),
    limit: int = Query(default=200, ge=1, le=500),
    dry_run: bool = Query(default=False),
    lead_id: Optional[str] = Query(default=None),
) -> Dict[str, Any]:
    """Charge unpaid card-on-file leads for the signed-in coach now.

    Runs synchronously so Growth can show real charged/failed counts (background
    tasks were often killed after the HTTP response on deploy platforms).
    Solo coaches end trials or recreate missing/canceled hold subs. Jacob & Nuno
    use the shared 2:1 launch charge path.

    Pass ``lead_id`` to charge a single Growth lead (per-row Charge).
    """
    from app.services import stripe_billing

    if not stripe_billing.is_configured():
        raise HTTPException(
            status_code=503,
            detail="Stripe is not configured — launch charge cannot run.",
        )

    only_lead = (lead_id or "").strip() or None
    coach_full = coaching_cohort._full_coach(coach["id"], coach)
    is_2on1 = coaching_cohort._is_jacob_nuno_coach(coach_full)
    kind = "2on1" if is_2on1 else "solo"
    _LOG.info(
        "coach_presale_charge_started coach=%s kind=%s dry_run=%s limit=%s lead_id=%s",
        coach.get("id"),
        kind,
        dry_run,
        limit,
        only_lead,
    )

    try:
        if is_2on1:
            result = coaching_public.charge_2on1_presale_launch_subscriptions(
                limit=limit, dry_run=dry_run, lead_id=only_lead
            )
            result["kind"] = "2on1"
            if only_lead:
                result["lead_id"] = only_lead
            _LOG.info(
                "coach_presale_charge_completed coach=%s kind=2on1 dry_run=%s "
                "charged=%s declined=%s failed=%s no_pm=%s lead_id=%s",
                coach.get("id"),
                dry_run,
                result.get("charged"),
                result.get("card_declined"),
                result.get("failed"),
                result.get("no_payment_method"),
                only_lead,
            )
            return result
        result = coaching_public.charge_solo_presale_launch_subscriptions(
            coach["id"], limit=limit, dry_run=dry_run, lead_id=only_lead
        )
        if only_lead:
            result["lead_id"] = only_lead
        _LOG.info(
            "coach_presale_charge_completed coach=%s kind=solo dry_run=%s "
            "charged=%s declined=%s failed=%s no_pm=%s",
            coach.get("id"),
            dry_run,
            result.get("charged"),
            result.get("card_declined"),
            result.get("failed"),
            result.get("no_payment_method"),
        )
        return result
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail="Supabase is not configured.") from exc
    except Exception as exc:
        _LOG.exception("coach presale launch charge failed coach=%s", coach.get("id"))
        raise HTTPException(
            status_code=500,
            detail=f"Launch charge failed: {exc}",
        ) from exc


class DuoCoachIn(BaseModel):
    """One coach shown in the storefront duo/community (a render-time snapshot)."""

    name: str = Field(..., min_length=1, max_length=120)
    handle: Optional[str] = Field(default=None, max_length=120)
    role: Optional[str] = Field(default=None, max_length=80)
    specialty: Optional[str] = Field(default=None, max_length=200)
    photoUrl: Optional[str] = Field(default=None, max_length=2000)
    href: Optional[str] = Field(default=None, max_length=2000)
    coachId: Optional[str] = Field(default=None, max_length=64)
    # Invite lifecycle for a linked partner: "pending" | "accepted" | "declined".
    # Server-controlled — the client's value is ignored on save (see upsert_my_duo).
    status: Optional[str] = Field(default=None, max_length=20)


class StorefrontDuoRequest(BaseModel):
    """Self-serve 2-on-1 / community config the coach builds in their dashboard."""

    enabled: bool = True
    layout: str = Field(default="equal")  # "equal" | "lead"
    name: Optional[str] = Field(default=None, max_length=120)
    headline: Optional[str] = Field(default=None, max_length=200)
    tagline: Optional[str] = Field(default=None, max_length=400)
    coaches: List[DuoCoachIn] = Field(default_factory=list)


@router.get("/me/partner-coaches")
def list_partner_coaches(
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Roster for picking co-coaches on a community page.

    Includes test coaches hidden from Discover. Excludes the signed-in coach.
    """
    try:
        coaches = coaching_public.list_partner_pick_coaches()
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to list coaches: {exc}"
        ) from exc
    me = str(coach.get("id") or "")
    return {
        "coaches": [c for c in coaches if str(c.get("id") or "") != me],
    }


@router.get("/me/duo")
def get_my_duo(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """The signed-in coach's storefront duo/community config (or null).

    Also surfaces `partner_of` when this coach is a member of *another* coach's
    equal community: their dashboard then reflects the community read-only since
    the owner manages the page.

    ``partner_candidates`` is the full co-coach picker roster (includes test
    coaches; does not collapse Discover duos) so the Hub builder does not depend
    on a separate round-trip to ``/me/partner-coaches``.
    """
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("storefront_duo")
            .eq("id", coach["id"])
            .limit(1)
            .execute()
        )
        row = res.data[0] if res.data else {}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load duo: {exc}") from exc
    partner_of = None
    try:
        partner_of = coaching_public.community_membership_for(coach["id"])
        # Pending invite always wins over a stale co-coach card.
        pending = coaching_public.pending_invites_for(coach["id"])
        pending_owners = {str(i.get("owner_id")) for i in pending if i.get("owner_id")}
        if partner_of and str(partner_of.get("owner_id")) in pending_owners:
            partner_of = None
    except Exception:
        partner_of = None
    me = str(coach.get("id") or "")
    partner_candidates: List[Dict[str, Any]] = []
    try:
        partner_candidates = [
            c
            for c in coaching_public.list_partner_pick_coaches()
            if str(c.get("id") or "") != me
        ]
    except Exception:
        partner_candidates = []
    return {
        "duo": row.get("storefront_duo"),
        "partner_of": partner_of,
        "partner_candidates": partner_candidates,
    }


@router.put("/me/duo")
def upsert_my_duo(
    body: StorefrontDuoRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Save the storefront duo/community config. Presentational only — pricing
    and checkout are unchanged. Stored as a JSON snapshot so the public storefront
    never has to resolve other coaches at read time."""
    layout = body.layout if body.layout in ("equal", "lead") else "equal"
    owner_id = coach["id"]

    # Preserve any existing invite statuses so re-saving the page doesn't
    # re-invite a coach who already accepted (or declined). Only brand-new
    # partners start as "pending".
    prev_status: Dict[str, str] = {}
    try:
        prev = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("storefront_duo")
            .eq("id", owner_id)
            .limit(1)
            .execute()
        )
        prev_duo = (prev.data or [{}])[0].get("storefront_duo") or {}
        for c in prev_duo.get("coaches") or []:
            if isinstance(c, dict) and c.get("coachId"):
                s = (c.get("status") or "").strip().lower()
                if s:
                    prev_status[c["coachId"]] = s
    except Exception:  # noqa: BLE001 — first save / missing column is fine
        prev_status = {}

    coaches_out: List[Dict[str, Any]] = []
    for c in body.coaches:
        entry = c.model_dump(exclude_none=True)
        cid = c.coachId
        if cid and cid == owner_id:
            # The owner is always an accepted member of their own community.
            entry["status"] = "accepted"
        elif cid:
            # A linked partner with an account is invited and must accept before
            # they appear on the page. Keep their prior status when re-saving.
            entry["status"] = prev_status.get(cid) or "pending"
        else:
            # Manually-typed partner without an account can't accept — drop any
            # stray status so it renders immediately (legacy behaviour).
            entry.pop("status", None)
        coaches_out.append(entry)

    config = {
        "enabled": bool(body.enabled),
        "layout": layout,
        "name": (body.name or "").strip() or None,
        "headline": (body.headline or "").strip() or None,
        "tagline": (body.tagline or "").strip() or None,
        "coaches": coaches_out,
    }
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .update({"storefront_duo": config})
            .eq("id", owner_id)
            .execute()
        )
        if not res.data:
            raise HTTPException(status_code=404, detail="Coach not found.")
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not save duo: {exc}") from exc

    # An *equal* duo runs as a single shared in-app community. Only partners who
    # have already accepted become members now; pending invitees are added when
    # they accept. Best-effort — never block the save if community setup hiccups.
    if config["enabled"] and layout == "equal":
        try:
            from app.services import coaching_community

            owner_name = coach.get("brand_name") or coach.get("name")
            firsts = [
                (c.get("name") or "").strip().split()[0]
                for c in coaches_out
                if isinstance(c, dict) and (c.get("name") or "").strip()
            ]
            if config.get("name"):
                shared_name = config["name"]
            elif len(firsts) <= 2:
                shared_name = " & ".join(firsts)
            else:
                shared_name = f"{', '.join(firsts[:-1])} & {firsts[-1]}"

            community = coaching_community.ensure_default_community(
                owner_id, coach_name=owner_name, access_source="duo"
            )
            if community:
                community_id = str(community["id"])
                accepted_ids: List[str] = []
                for entry in coaches_out:
                    cid = entry.get("coachId")
                    if not cid or cid == owner_id:
                        continue
                    st = (entry.get("status") or "pending").lower()
                    if st == "accepted":
                        accepted_ids.append(cid)
                    elif st in ("pending", "declined"):
                        coaching_community.deactivate_coach_member(
                            community_id, cid
                        )
                if accepted_ids:
                    coaching_community.ensure_shared_duo_community(
                        owner_id,
                        accepted_ids,
                        name=shared_name,
                        owner_name=owner_name,
                    )
        except Exception:  # noqa: BLE001 — community setup must not break the save
            _LOG.exception("shared duo community setup failed for coach=%s", coach["id"])

    return {"duo": config}


@router.get("/me/duo/invites")
def list_my_duo_invites(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Community invites awaiting *this* coach's response.

    Another coach added them to a community page; they appear on that page only
    once they accept here.
    """
    try:
        invites = coaching_public.pending_invites_for(coach["id"])
    except Exception:  # noqa: BLE001 — never 500 the dashboard over invites
        invites = []
    return {"invites": invites}


def _respond_to_duo_invite(
    owner_id: str, coach_id: str, *, accept: bool
) -> Dict[str, Any]:
    """Set this coach's invite status in the owner's community snapshot."""
    supa = get_coaching_supabase()
    row = (
        supa.table("coaching_coaches")
        .select("id, name, brand_name, storefront_duo")
        .eq("id", owner_id)
        .limit(1)
        .execute()
    )
    owner = (row.data or [None])[0]
    if not owner:
        raise HTTPException(status_code=404, detail="Community not found.")

    duo = owner.get("storefront_duo")
    if not isinstance(duo, dict):
        raise HTTPException(status_code=404, detail="No community invite found.")

    coaches = duo.get("coaches") or []
    entry = next(
        (
            c
            for c in coaches
            if isinstance(c, dict) and c.get("coachId") == coach_id
        ),
        None,
    )
    if entry is None:
        raise HTTPException(status_code=404, detail="No community invite found.")

    entry["status"] = "accepted" if accept else "declined"
    try:
        supa.table("coaching_coaches").update(
            {"storefront_duo": duo}
        ).eq("id", owner_id).execute()
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(
            status_code=400, detail=f"Could not update invite: {exc}"
        ) from exc

    # Equal-layout communities share one in-app community. Sync membership on
    # accept/leave/decline — best-effort, never block the invite response.
    if (duo.get("layout") or "equal") == "equal":
        try:
            from app.services import coaching_community

            if accept:
                coaching_community.ensure_shared_duo_community(
                    owner_id,
                    [coach_id],
                    name=duo.get("name") or None,
                    owner_name=owner.get("brand_name") or owner.get("name"),
                )
            else:
                community = coaching_community.ensure_default_community(
                    owner_id,
                    coach_name=owner.get("brand_name") or owner.get("name"),
                    access_source="duo",
                )
                if community:
                    coaching_community.deactivate_coach_member(
                        str(community["id"]), coach_id
                    )
        except Exception:  # noqa: BLE001
            _LOG.exception(
                "shared duo community %s failed owner=%s coach=%s",
                "join" if accept else "leave",
                owner_id,
                coach_id,
            )

    return {"ok": True, "status": entry["status"]}


@router.post("/me/duo/invites/{owner_id}/accept")
def accept_duo_invite(
    owner_id: str, coach: Dict[str, Any] = Depends(require_coach)
) -> Dict[str, Any]:
    """Accept a community invite — the coach now appears on the shared page."""
    try:
        return _respond_to_duo_invite(owner_id, coach["id"], accept=True)
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/me/duo/invites/{owner_id}/decline")
def decline_duo_invite(
    owner_id: str, coach: Dict[str, Any] = Depends(require_coach)
) -> Dict[str, Any]:
    """Decline a community invite — the coach stays off the shared page."""
    try:
        return _respond_to_duo_invite(owner_id, coach["id"], accept=False)
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/me/duo/memberships/{owner_id}/leave")
def leave_duo_membership(
    owner_id: str, coach: Dict[str, Any] = Depends(require_coach)
) -> Dict[str, Any]:
    """Leave a community the coach already joined as a co-coach."""
    try:
        return _respond_to_duo_invite(owner_id, coach["id"], accept=False)
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/onboarding/social-import")
async def import_social_profile(
    body: SocialImportRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Best-effort: pull a coach's name/photo/bio from their Instagram/TikTok
    handle so onboarding can prefill it. Always returns a stable shape; misses
    come back as ``found: false`` (e.g. Instagram blocking, no APIFY_TOKEN)."""
    from app.services import coaching_social

    platform = body.platform.strip().lower()
    if platform not in ("instagram", "tiktok"):
        raise HTTPException(status_code=422, detail="unsupported_platform")
    try:
        result = await coaching_social.fetch_creator_profile(platform, body.handle)
        # Re-host the avatar on our own storage: the raw social CDN URL blocks
        # cross-origin hotlinking (broken <img>) and its signature expires, so we
        # download it server-side and swap in a permanent FitFo URL. Best-effort —
        # on any failure we keep the original URL.
        avatar_url = result.get("avatar_url")
        if result.get("found") and isinstance(avatar_url, str) and avatar_url:
            try:
                data = await coaching_social.download_remote_image(
                    avatar_url, max_bytes=supabase_db.COACH_AVATAR_MAX_UPLOAD_BYTES
                )
                if data:
                    result["avatar_url"] = supabase_db.upload_coach_avatar_bytes(
                        coach["id"], data
                    )
            except Exception as exc:  # noqa: BLE001 - keep original url on failure
                _LOG.info("avatar re-host failed for coach %s: %s", coach.get("id"), exc)
        return result
    except Exception as exc:  # noqa: BLE001 - never hard-fail onboarding
        return {
            "found": False,
            "platform": platform,
            "handle": body.handle,
            "name": None,
            "avatar_url": None,
            "bio": None,
            "error": str(exc)[:120],
        }


@router.post("/onboarding/link-in-bio")
async def import_link_in_bio(
    body: LinkInBioRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Best-effort: extract public social links from a coach's link-in-bio page
    (Linktree, Beacons, Stan, …) so onboarding can prefill all their socials at
    once. Always returns a stable shape; failures come back as an empty dict."""
    from app.services import coaching_social

    try:
        suggested = await coaching_social.fetch_link_in_bio_links(body.url.strip())
    except Exception:  # noqa: BLE001 - never hard-fail onboarding
        suggested = {}
    return {"suggested_social_links": suggested}


@router.get("/me/notifications")
def list_my_notifications(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Recent notifications for the dashboard bell (new clients, etc.)."""
    from app.services import coaching_notifications

    try:
        return coaching_notifications.list_coach_notifications(coach["id"])
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/me/notifications/read")
def mark_my_notifications_read(
    body: NotificationsReadRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, bool]:
    from app.services import coaching_notifications

    try:
        coaching_notifications.mark_coach_notifications_read(coach["id"], ids=body.ids)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"ok": True}


@router.post("/me/auto-welcome")
def coach_auto_welcome(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Catch up join-nurture drafts for recent clients (never auto-sends)."""
    from app.services import coaching_nurture_drafts

    try:
        result = coaching_nurture_drafts.ensure_pending_for_recent_clients(coach)
        # Keep legacy response shape for older clients of this endpoint.
        return {"sent": 0, "client_ids": [], "queued": result.get("queued", 0)}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/me/backfill-missing-plans")
def coach_backfill_missing_plans(
    background_tasks: BackgroundTasks,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Queue + generate initial plans for clients who joined without a program draft."""
    try:
        preview = coaching_client.backfill_missing_plans_for_coach(
            coach,
            max_queue=200,
            process_immediately=False,
        )
        if preview.get("queued"):
            background_tasks.add_task(coaching_plan_delivery.process_due_plan_jobs, limit=50)
        return preview
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Could not backfill plans: {exc}",
        ) from exc


@router.get("/me/nurture-drafts")
def list_nurture_drafts(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Pending personalized join messages for the coach to edit/send."""
    from app.services import coaching_nurture_drafts

    try:
        drafts = coaching_nurture_drafts.list_pending_for_coach(str(coach["id"]))
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"drafts": drafts}


@router.get("/me/launch-calendar")
def get_my_launch_calendar(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Launch playbook checklist (posts to publish before doors open)."""
    from app.services import coaching_launch_calendar

    try:
        calendar = coaching_launch_calendar.get_launch_calendar(coach)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if calendar is None:
        return {"launch_calendar": None}
    return {"launch_calendar": calendar}


@router.post("/me/launch-calendar/{task_id}/complete")
def complete_my_launch_task(
    task_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    from app.services import coaching_launch_calendar

    try:
        calendar = coaching_launch_calendar.complete_launch_task(coach, task_id)
    except ValueError as exc:
        detail = str(exc)
        status = 404 if detail in ("launch_calendar_not_available", "unknown_task") else 400
        raise HTTPException(status_code=status, detail=detail) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"launch_calendar": calendar}


@router.delete("/me/launch-calendar/{task_id}/complete")
def uncomplete_my_launch_task(
    task_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    from app.services import coaching_launch_calendar

    try:
        calendar = coaching_launch_calendar.uncomplete_launch_task(coach, task_id)
    except ValueError as exc:
        detail = str(exc)
        status = 404 if detail == "launch_calendar_not_available" else 400
        raise HTTPException(status_code=status, detail=detail) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"launch_calendar": calendar}


@router.api_route("/me-cohort", methods=["GET", "POST"])
def me_cohort(
    coach: Dict[str, Any] = Depends(require_coach),
    client_id: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    limit: int = Query(default=0),
    offset: int = Query(default=0),
    with_leads: bool = Query(default=True),
    leads_only: bool = Query(default=False),
) -> Dict[str, Any]:
    try:
        if client_id:
            deep = coaching_cohort.get_client_deep_dive(coach, client_id)
            if deep is None:
                raise HTTPException(status_code=404, detail="client_not_found")
            return deep
        return coaching_cohort.get_cohort_overview(
            coach,
            q=q,
            limit=limit,
            offset=offset,
            with_leads=with_leads,
            leads_only=leads_only,
        )
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"me_cohort_handler_crash: {exc}"
        ) from exc


_SSE_HEARTBEAT_SECONDS = 10.0
_SSE_KEEPALIVE = b": keepalive\n\n"


def _sse(event: str, data: Dict[str, Any]) -> bytes:
    payload = json.dumps(
        data,
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return f"event: {event}\ndata: {payload}\n\n".encode("utf-8")


@router.get("/precall-summary/stream")
async def precall_summary_stream(
    request: Request,
    coach: Dict[str, Any] = Depends(require_coach),
    client_id: str = Query(...),
) -> StreamingResponse:
    """Stream a fresh pre-call summary only while the caller is connected."""

    async def event_stream() -> AsyncIterator[bytes]:
        context_task: Optional[asyncio.Task[Any]] = None
        next_token_task: Optional[asyncio.Task[str]] = None
        token_iterator: Optional[AsyncIterator[str]] = None

        try:
            # Begin the SSE response before performing any database or OpenAI
            # work. This prevents gateway first-byte timeouts.
            yield b": connected\n\n"

            # get_precall_context is synchronous and performs Supabase reads.
            # Move it off the event loop so other requests and heartbeats
            # continue while it runs.
            context_task = asyncio.create_task(
                asyncio.to_thread(
                    coaching_precall.get_precall_context,
                    coach,
                    client_id,
                )
            )

            while not context_task.done():
                done, _ = await asyncio.wait(
                    {context_task},
                    timeout=_SSE_HEARTBEAT_SECONDS,
                )

                if not done:
                    yield _SSE_KEEPALIVE

            context = context_task.result()
            context_task = None

            if context is None:
                yield _sse("error", {"detail": "client_not_found"})
                return

            # Do not initiate OpenAI after the browser has already disconnected.
            if await request.is_disconnected():
                return

            token_iterator = (
                coaching_precall
                .stream_precall_summary(context)
                .__aiter__()
            )

            while True:
                next_token_task = asyncio.create_task(anext(token_iterator))

                # OpenAI may take time before the first token or while retrying.
                # Continue sending SSE heartbeats during that period.
                while not next_token_task.done():
                    done, _ = await asyncio.wait(
                        {next_token_task},
                        timeout=_SSE_HEARTBEAT_SECONDS,
                    )

                    if not done:
                        yield _SSE_KEEPALIVE

                try:
                    token = next_token_task.result()
                except StopAsyncIteration:
                    break
                finally:
                    next_token_task = None

                if token:
                    yield _sse("chunk", {"text": token})

            yield _sse("done", {})

        except asyncio.CancelledError:
            # The client/panel disconnected. Propagate cancellation so the
            # pending httpx/OpenAI response stream is closed immediately.
            raise

        except SupabaseNotConfiguredError:
            _LOG.exception(
                "precall_summary_context_unavailable client_id=%s",
                client_id,
            )
            yield _sse("error", {"detail": "service_unavailable"})

        except Exception:
            _LOG.exception(
                "precall_summary_stream_failed client_id=%s",
                client_id,
            )
            yield _sse(
                "error",
                {"detail": "summary_generation_failed"},
            )

        finally:
            for task in (next_token_task, context_task):
                if task is not None and not task.done():
                    task.cancel()

                    with contextlib.suppress(
                        asyncio.CancelledError,
                        Exception,
                    ):
                        await task

            if token_iterator is not None:
                close_iterator = getattr(token_iterator, "aclose", None)

                if close_iterator is not None:
                    with contextlib.suppress(Exception):
                        await close_iterator()

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
        },
    )


# ─── Program / workout assignment ───────────────────────────────────────


@router.get("/programs/library")
def list_program_library(
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return coaching_programs.list_coach_program_library(coach["id"])
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load program library: {exc}") from exc


@router.get("/programs")
def list_programs(
    coach: Dict[str, Any] = Depends(require_coach),
    client_id: Optional[str] = Query(default=None),
    templates: bool = Query(default=False),
) -> Dict[str, Any]:
    try:
        if templates:
            return {"templates": coaching_programs.list_templates(coach["id"])}
        if not client_id:
            raise HTTPException(status_code=400, detail="client_id is required")
        return {"programs": coaching_programs.list_client_programs(client_id)}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load programs: {exc}") from exc


@router.post("/programs/generate")
async def generate_program(
    body: ProgramGenerateRequest,
    coach: Dict[str, Any] = Depends(require_coach),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
) -> Dict[str, Any]:
    """Generate a full multi-week program from the coach's launch brief.

    When Program Agent V2 regenerate is enabled and a client_id is supplied,
    generation runs through Agent V2 and stages a pending lifecycle week.
    Otherwise: FitFo spec engine, then LLM fallback. Legacy paths return a
    draft only (nothing persisted until publish).
    """
    from app.services.program_agent_v2_settings import regenerate_v2_pipeline_enabled

    if body.client_id and regenerate_v2_pipeline_enabled():
        from app.routers.coaching_program_agent_v2 import (
            get_lifecycle_repository,
            _default_membership_checker,
        )
        from app.services.program_agent_v2_model_adapter import get_preview_model_client
        from app.services.program_agent_v2_regeneration import (
            ProgramAgentV2RegenerationAuthorizationError,
            ProgramAgentV2RegenerationError,
            ProgramAgentV2RegenerationValidationError,
            RegenerateClientProgramV2Command,
            regenerate_client_program_v2,
            relationship_id_for_client,
        )

        # Fallback must be unique per attempt: generation is nondeterministic,
        # so a static key + changed fingerprint would 409 every retry.
        import uuid

        key = (idempotency_key or "").strip() or f"generate-v2-{body.client_id}-{uuid.uuid4().hex}"
        try:
            result = regenerate_client_program_v2(
                RegenerateClientProgramV2Command(
                    client_id=body.client_id,
                    coaching_relationship_id=relationship_id_for_client(body.client_id),
                    idempotency_key=key[:128],
                    actor_id=str(coach["id"]),
                    migration_origin="regenerate",
                ),
                coach_id=str(coach["id"]),
                lifecycle_repository=get_lifecycle_repository(),
                model_client=get_preview_model_client(),
                membership_checker=_default_membership_checker,
            )
        except ProgramAgentV2RegenerationAuthorizationError as exc:
            raise HTTPException(status_code=403, detail=exc.message) from exc
        except ProgramAgentV2RegenerationValidationError as exc:
            raise HTTPException(status_code=422, detail=exc.message) from exc
        except ProgramAgentV2RegenerationError as exc:
            raise HTTPException(status_code=400, detail=exc.message) from exc
        view = result.program_view
        return {
            "name": view.get("name"),
            "description": view.get("description"),
            "coach_notes": view.get("coach_notes") or "",
            "weeks": view.get("weeks") or [],
            "warnings": view.get("warnings") or [],
            "model": "program_agent_v2",
            "recommended_split": None,
            "split_reason": None,
            "program_agent_version": 2,
            "lifecycle_program_id": result.lifecycle_program_id,
            "week_revision_id": result.week_revision_id,
            "lock_version": result.lock_version,
            "requires_coach_review": result.requires_coach_review,
            "review_reasons": list(result.review_reasons),
            "legacy_still_active": result.legacy_still_active,
            "publish_required": True,
        }

    client_context: Optional[str] = None
    client_training_split: Optional[str] = None
    client_snapshot: Optional[Dict[str, Any]] = None
    if body.client_id:
        deep = coaching_cohort.get_client_deep_dive(coach, body.client_id)
        if deep is None:
            raise HTTPException(status_code=404, detail="client_not_found")
        client_context = coaching_program_ai.format_client_context(deep)
        onboarding = (deep.get("mobile") or {}).get("onboarding") or {}
        if isinstance(onboarding, dict):
            client_training_split = onboarding.get("training_split")
        try:
            client_snapshot = coaching_plan_delivery.build_snapshot_for_client(body.client_id)
        except Exception:  # noqa: BLE001 — brief-only generation still works
            client_snapshot = None

    if coaching_spec_program.is_enabled():
        try:
            import time as _time

            result = coaching_spec_program.generate_program_from_brief(
                goal=body.goal,
                days_per_week=body.days_per_week,
                weeks=body.weeks,
                split=body.split or client_training_split,
                equipment=body.equipment,
                session_length=body.session_length,
                experience_level=body.experience_level,
                program_name=body.program_name,
                client_snapshot=client_snapshot,
                # Fresh variant per click: hitting Generate again rotates to a
                # different (still spec-valid) draft instead of the same one.
                variant=int(_time.time()),
            )
            return {
                "name": result["name"],
                "description": result["description"],
                "coach_notes": result["coach_notes"],
                "weeks": result["weeks"],
                "warnings": result["warnings"],
                "model": result["model"],
                "recommended_split": result["recommended_split"],
                "split_reason": result["split_reason"],
                "validation": result.get("validation") or {},
            }
        except Exception:  # noqa: BLE001 — fall back to the LLM path
            _LOG.exception("spec engine wizard generation failed; falling back to LLM")

    try:
        result = await coaching_program_ai.generate_program(
            goal=body.goal,
            audience=body.audience,
            experience_level=body.experience_level,
            days_per_week=body.days_per_week,
            weeks=body.weeks,
            split=body.split,
            equipment=body.equipment,
            session_length=body.session_length,
            coaching_style=body.coaching_style,
            extra_notes=body.extra_notes,
            program_name=body.program_name,
            client_context=client_context,
            client_training_split=client_training_split,
        )
    except coaching_program_ai.ProgramGenerationError as exc:
        _LOG.warning("coaching program generation failed: %s", exc)
        raise HTTPException(status_code=502, detail=f"Could not generate program: {exc}") from exc
    except Exception as exc:  # noqa: BLE001 — surface a clean message to the UI
        _LOG.exception("coaching program generation crashed")
        raise HTTPException(status_code=500, detail=f"Could not generate program: {exc}") from exc

    return {
        "name": result.name,
        "description": result.description,
        "coach_notes": result.coach_notes,
        "weeks": result.weeks,
        "warnings": result.warnings,
        "model": result.model,
        "recommended_split": result.recommended_split,
        "split_reason": result.split_reason,
    }


def _coach_style_context(coach_id: str) -> Optional[str]:
    """Best-effort coaching voice/style from onboarding, to keep edits on-brand."""
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_coach_onboarding")
            .select("coaching_style, one_line_promise, program_description")
            .eq("coach_id", coach_id)
            .limit(1)
            .execute()
        )
        row = (res.data or [None])[0]
    except Exception:  # noqa: BLE001 — style context is optional
        return None
    if not row:
        return None
    parts = [row.get("coaching_style"), row.get("one_line_promise"), row.get("program_description")]
    text = " ".join(str(p).strip() for p in parts if p)
    return text or None


@router.post("/programs/ai-edit/preview")
async def preview_program_ai_edit(
    body: ProgramAiEditRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Preview a natural-language edit to a program's ``weeks`` (no writes).

    Resolves the current weeks + client context, asks the AI edit layer to apply
    only the requested change, then re-validates exercises and re-checks client
    constraints in Python. Returns ``proposed_weeks``, a structural ``diff``, and
    ``warnings``. The coach applies the result through the normal save paths.
    """
    import uuid

    # The editor's live weeks are the source of truth (so unsaved local edits are
    # preserved). A plan-review job or program id resolves the client for context
    # and provides a fallback when the caller didn't pass inline weeks.
    weeks: Optional[List[Dict[str, Any]]] = body.weeks or None
    client_id: Optional[str] = body.client_id

    if body.plan_review_job_id:
        try:
            review = coaching_plan_delivery.get_plan_review(coach["id"], body.plan_review_job_id)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        client_id = client_id or review.get("client_id")
        if not weeks:
            weeks = (review.get("program") or {}).get("weeks") or []
    elif body.program_id:
        program = coaching_programs.get_program(body.program_id)
        if not program:
            raise HTTPException(status_code=404, detail="program_not_found")
        if program.get("coach_id") and str(program["coach_id"]) != str(coach["id"]):
            raise HTTPException(status_code=403, detail="not_your_program")
        client_id = client_id or program.get("client_id")
        if not weeks:
            weeks = program.get("weeks") or []

    if not weeks:
        raise HTTPException(status_code=400, detail="No program weeks to edit.")

    # 2. Load client context + constraints when the program targets a client.
    client_context: Optional[str] = None
    constraints: Optional[Dict[str, Any]] = None
    if client_id:
        deep = coaching_cohort.get_client_deep_dive(coach, client_id)
        if deep is not None:
            client_context = coaching_program_ai.format_client_context(deep)
            constraints = coaching_program_ai.extract_client_constraints(deep)

    coach_context = _coach_style_context(coach["id"])

    try:
        result = await coaching_program_ai.edit_program_with_instruction(
            weeks=weeks,
            instruction=body.instruction,
            client_context=client_context,
            coach_context=coach_context,
            equipment=body.equipment,
            constraints=constraints,
            apply_scope=body.apply_scope or "all_weeks",
        )
    except coaching_program_ai.ProgramGenerationError as exc:
        _LOG.warning("coaching program ai-edit failed: %s", exc)
        raise HTTPException(status_code=502, detail=f"Could not edit program: {exc}") from exc
    except Exception as exc:  # noqa: BLE001 — surface a clean message to the UI
        _LOG.exception("coaching program ai-edit crashed")
        raise HTTPException(status_code=500, detail=f"Could not edit program: {exc}") from exc

    return {
        "edit_id": str(uuid.uuid4()),
        "summary": result.summary,
        "proposed_weeks": result.proposed_weeks,
        "diff": result.diff,
        "warnings": list(dict.fromkeys(list(result.warnings) + _spec_edit_warnings(result.proposed_weeks))),
        "model": result.model,
    }


def _spec_edit_warnings(proposed_weeks: Any) -> List[str]:
    """Spec-level balance checks (push/pull, quad/ham) on edited weeks — advisory."""
    try:
        return coaching_spec_program.validate_weeks_lite(proposed_weeks or [])
    except Exception:  # noqa: BLE001 — advisory only, never block the preview
        _LOG.exception("spec validation of ai-edit preview failed")
        return []


_IMPORT_MAX_FILES = 12
_IMPORT_MAX_FILE_BYTES = 15 * 1024 * 1024  # generous for high-res screenshots / PDFs


@router.post("/programs/ai-edit/import")
async def import_program_from_photos(
    files: List[UploadFile] = File(...),
    instruction: Optional[str] = Form(default=None),
    client_id: Optional[str] = Form(default=None),
    program_id: Optional[str] = Form(default=None),
    plan_review_job_id: Optional[str] = Form(default=None),
    weeks: Optional[str] = Form(default=None),
    apply_scope: str = Form(default="all_weeks"),
    equipment: Optional[str] = Form(default=None),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Import a training plan from uploaded photos/PDF into the program editor.

    OCRs the uploaded files into plain text (same vision pass the personal-workout
    document import uses), structures that into the editor's ``weeks`` shape while
    preserving the source sets/reps, and returns the same ``proposed_weeks`` /
    ``diff`` / ``warnings`` payload the "Edit with FitFo" preview returns. Preview
    only — nothing is persisted. When ``weeks`` (or a program/plan-review source)
    is supplied the import is merged/compared against it; otherwise it becomes a
    fresh program.
    """
    import json
    import uuid

    from app.services import document_workout

    if not files:
        raise HTTPException(status_code=400, detail="No photos were uploaded.")
    if len(files) > _IMPORT_MAX_FILES:
        raise HTTPException(
            status_code=400,
            detail=f"Too many files — upload at most {_IMPORT_MAX_FILES} at once.",
        )

    image_inputs: List[tuple[bytes, str]] = []
    pdf_inputs: List[bytes] = []
    for upload in files:
        data = await upload.read()
        if not data:
            continue
        if len(data) > _IMPORT_MAX_FILE_BYTES:
            raise HTTPException(status_code=400, detail=f"“{upload.filename or 'A file'}” is too large.")
        content_type = (upload.content_type or "").lower().split(";")[0].strip()
        if not content_type and upload.filename:
            lower = upload.filename.lower()
            if lower.endswith(".pdf"):
                content_type = "application/pdf"
            elif lower.endswith(".png"):
                content_type = "image/png"
            elif lower.endswith(".webp"):
                content_type = "image/webp"
            elif lower.endswith(".heic"):
                content_type = "image/heic"
            elif lower.endswith((".jpg", ".jpeg")):
                content_type = "image/jpeg"
        if content_type in document_workout.PDF_CONTENT_TYPES:
            pdf_inputs.append(data)
        elif content_type in document_workout.IMAGE_CONTENT_TYPES or content_type.startswith("image/"):
            image_inputs.append((data, content_type or "image/jpeg"))
        else:
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported file type: {content_type or 'unknown'}. Upload photos or a PDF.",
            )

    if not image_inputs and not pdf_inputs:
        raise HTTPException(status_code=400, detail="No readable photos were uploaded.")

    # OCR everything into one plain-text plan.
    try:
        text_parts: List[str] = []
        for pdf_bytes in pdf_inputs:
            pdf_text = document_workout.extract_text_from_pdf(pdf_bytes)
            if pdf_text.strip():
                text_parts.append(pdf_text.strip())
        if image_inputs:
            image_text = await document_workout.extract_text_from_images(image_inputs)
            if image_text.strip():
                text_parts.append(image_text.strip())
    except document_workout.DocumentWorkoutError as exc:
        raise HTTPException(status_code=502, detail=f"Couldn't read those files: {exc}") from exc

    extracted = "\n\n".join(p for p in text_parts if p.strip()).strip()
    if not extracted:
        raise HTTPException(
            status_code=422,
            detail="We couldn't read a plan in those photos. Try clearer screenshots.",
        )

    # Resolve current weeks + client for context (mirrors the ai-edit preview),
    # but unlike edit, importing without existing weeks is allowed (new program).
    resolved_weeks: Optional[List[Dict[str, Any]]] = None
    if weeks:
        try:
            parsed = json.loads(weeks)
            if isinstance(parsed, list):
                resolved_weeks = parsed
        except (TypeError, ValueError):
            resolved_weeks = None

    resolved_client_id: Optional[str] = client_id
    if plan_review_job_id:
        try:
            review = coaching_plan_delivery.get_plan_review(coach["id"], plan_review_job_id)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        resolved_client_id = resolved_client_id or review.get("client_id")
        if not resolved_weeks:
            resolved_weeks = (review.get("program") or {}).get("weeks") or []
    elif program_id:
        program = coaching_programs.get_program(program_id)
        if not program:
            raise HTTPException(status_code=404, detail="program_not_found")
        if program.get("coach_id") and str(program["coach_id"]) != str(coach["id"]):
            raise HTTPException(status_code=403, detail="not_your_program")
        resolved_client_id = resolved_client_id or program.get("client_id")
        if not resolved_weeks:
            resolved_weeks = program.get("weeks") or []

    client_context: Optional[str] = None
    constraints: Optional[Dict[str, Any]] = None
    if resolved_client_id:
        deep = coaching_cohort.get_client_deep_dive(coach, resolved_client_id)
        if deep is not None:
            client_context = coaching_program_ai.format_client_context(deep)
            constraints = coaching_program_ai.extract_client_constraints(deep)

    coach_context = _coach_style_context(coach["id"])

    try:
        result = await coaching_program_ai.structure_program_from_text(
            text=extracted,
            weeks=resolved_weeks,
            instruction=instruction,
            client_context=client_context,
            coach_context=coach_context,
            equipment=equipment,
            constraints=constraints,
        )
    except coaching_program_ai.ProgramGenerationError as exc:
        _LOG.warning("coaching program photo import failed: %s", exc)
        raise HTTPException(status_code=502, detail=f"Could not import that plan: {exc}") from exc
    except Exception as exc:  # noqa: BLE001 — surface a clean message to the UI
        _LOG.exception("coaching program photo import crashed")
        raise HTTPException(status_code=500, detail=f"Could not import that plan: {exc}") from exc

    return {
        "edit_id": str(uuid.uuid4()),
        "summary": result.summary,
        "proposed_weeks": result.proposed_weeks,
        "diff": result.diff,
        "warnings": list(dict.fromkeys(list(result.warnings) + _spec_edit_warnings(result.proposed_weeks))),
        "model": result.model,
    }


@router.post("/transcribe")
async def transcribe_audio(
    audio: UploadFile = File(...),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, str]:
    """Transcribe a short audio clip to text (dictation for the AI edit box).

    Mobile clients that lack an in-OS speech-to-text API record a clip and post
    it here; the coach types/edits the result before previewing. Web uses the
    browser SpeechRecognition API directly and doesn't hit this.
    """
    import tempfile
    from pathlib import Path as _Path

    from app.services.whisper import WhisperError, transcribe_file

    raw = await audio.read()
    if not raw:
        raise HTTPException(status_code=400, detail="The recording was empty.")
    if len(raw) > 15 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="That recording is too long.")

    suffix = ".m4a"
    name = (audio.filename or "").lower()
    for ext in (".m4a", ".mp4", ".mp3", ".wav", ".webm", ".ogg", ".aac"):
        if name.endswith(ext):
            suffix = ext
            break

    tmp_path: Optional[Any] = None
    try:
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(raw)
            tmp_path = _Path(tmp.name)
        result = await transcribe_file(tmp_path, language="en")
    except WhisperError as exc:
        _LOG.warning("coaching transcribe failed for coach=%s", coach.get("id"))
        _LOG.debug("coaching transcribe error: %s", exc)
        raise HTTPException(status_code=502, detail="Couldn't transcribe that audio.") from exc
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)

    return {"text": str(result.get("text") or "").strip()}


@router.post("/programs", status_code=201)
def create_program(
    body: ProgramCreateRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    if not body.client_id and not body.is_template:
        raise HTTPException(status_code=400, detail="client_id or is_template required")
    try:
        return coaching_programs.create_program(
            coach["id"],
            name=body.name.strip(),
            weeks=body.weeks,
            client_id=body.client_id,
            is_template=body.is_template,
            status=body.status,
            description=body.description,
            start_date=body.start_date,
            metadata=body.metadata,
            sport=coaching_programs.resolve_program_sport(
                coach_id=str(coach["id"]),
                sport=body.sport,
                weeks=body.weeks,
            ),
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not create program: {exc}") from exc


@router.post("/programs/assign", status_code=201)
def assign_program(
    body: ProgramAssignRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Clone one of the coach's templates into an active program for a client.

    Server-side so assignment scales and stays consistent (the browser only
    picks a template + client). Coaching plans always come from templates.
    """
    try:
        return coaching_programs.assign_template_to_client(
            coach["id"],
            template_id=body.template_id,
            client_id=body.client_id,
            start_date=body.start_date,
            name=body.name,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not assign program: {exc}") from exc


@router.post("/programs/assign-bulk", status_code=201)
def assign_program_bulk(
    body: ProgramBulkAssignRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Send one program to the coach's whole community (or a chosen subset).

    Always scoped to the authenticated coach's roster — any client_ids passed in
    are intersected with the coach's own active clients so a coach can never
    write programs onto another coach's clients.
    """
    try:
        roster = set(coaching_programs.list_active_client_ids(coach["id"]))
        if body.client_ids:
            client_ids = [c for c in body.client_ids if c in roster]
        else:
            client_ids = list(roster)
        if not client_ids:
            raise HTTPException(status_code=400, detail="No clients to send to.")
        return coaching_programs.bulk_assign(
            coach["id"],
            client_ids=client_ids,
            template_id=body.template_id,
            name=body.name,
            weeks=body.weeks,
            description=body.description,
            start_date=body.start_date,
            sport=coaching_programs.resolve_program_sport(
                coach_id=str(coach["id"]),
                weeks=body.weeks,
            ),
        )
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not send programs: {exc}") from exc


@router.patch("/programs/{program_id}")
def update_program(
    program_id: str,
    body: ProgramUpdateRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    patch = {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None}
    if "name" in patch:
        patch["name"] = str(patch["name"]).strip()
    if not patch:
        raise HTTPException(status_code=400, detail="No fields to update.")
    try:
        updated = coaching_programs.update_program(program_id, patch)
        if updated is None:
            raise HTTPException(status_code=404, detail="Program not found.")
        return updated
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update program: {exc}") from exc


@router.get("/me/plan-reviews")
def list_plan_reviews(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    try:
        coaching_plan_delivery.process_due_plan_jobs(limit=10)
        return {"reviews": coaching_plan_delivery.list_plan_reviews(coach["id"])}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load plan reviews: {exc}") from exc


@router.get("/me/plan-reviews/{job_id}")
def get_plan_review(
    job_id: str,
    background_tasks: BackgroundTasks,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        review = coaching_plan_delivery.get_plan_review(coach["id"], job_id)
        if review.get("status") == "pending_review" and review.get("meal_plan_dirty"):
            background_tasks.add_task(
                coaching_plan_delivery.prefetch_job_meal_plan, job_id, str(coach["id"])
            )
            review["meal_plan_generating"] = True
        return review
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load plan review: {exc}") from exc


@router.patch("/me/plan-reviews/{job_id}")
def edit_plan_review(
    job_id: str,
    body: PlanReviewEditRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        review = coaching_plan_delivery.get_plan_review(coach["id"], job_id)  # validates ownership + status
        if review.get("status") != "pending_review":
            raise HTTPException(status_code=409, detail="Plan is not pending review.")
        patch = {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None}
        if "name" in patch:
            patch["name"] = str(patch["name"]).strip()
        nutrition_markdown = patch.pop("nutrition_markdown", None)
        nutrition_plan = patch.pop("nutrition_plan", None)
        nutrition_skeleton = patch.pop("nutrition_skeleton", None)
        meal_plan = patch.pop("meal_plan", None)
        meal_plan_fingerprint = patch.pop("meal_plan_fingerprint", None)
        nutrition_touched = any(
            v is not None
            for v in (nutrition_markdown, nutrition_plan, nutrition_skeleton, meal_plan, meal_plan_fingerprint)
        )
        if not patch and not nutrition_touched:
            raise HTTPException(status_code=400, detail="No fields to update.")
        if nutrition_touched:
            coaching_plan_delivery.update_plan_review_nutrition(
                job_id,
                nutrition_markdown=str(nutrition_markdown) if nutrition_markdown is not None else None,
                nutrition_plan=nutrition_plan,
                nutrition_skeleton=nutrition_skeleton,
                meal_plan=meal_plan,
                meal_plan_fingerprint=str(meal_plan_fingerprint) if meal_plan_fingerprint is not None else None,
            )
        if not patch:
            return coaching_plan_delivery.get_plan_review(coach["id"], job_id)
        if "weeks" in patch and isinstance(patch["weeks"], list):
            full_weeks = review["program"].get("weeks") or []
            if isinstance(full_weeks, list) and full_weeks:
                from app.services.coaching_programs import get_program
                stored = get_program(review["program"]["id"])
                stored_weeks = (stored or {}).get("weeks") or full_weeks
                patch["weeks"] = coaching_plan_delivery.merge_review_week_edits(
                    stored_weeks, patch["weeks"]
                )
        updated = coaching_programs.update_program(review["program"]["id"], patch)
        if updated is None:
            raise HTTPException(status_code=404, detail="Draft program not found.")
        return coaching_plan_delivery.get_plan_review(coach["id"], job_id)
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update plan: {exc}") from exc


@router.post("/me/plan-reviews/{job_id}/nutrition/ai-edit/preview")
async def preview_plan_review_nutrition_ai_edit(
    job_id: str,
    body: PlanReviewNutritionAiEditRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Preview-only nutrition agent edit (macros / slots / notes). Does not persist."""
    from app.services import coaching_nutrition_ai as nutrition_ai

    try:
        review = coaching_plan_delivery.get_plan_review(coach["id"], job_id)
        if review.get("status") != "pending_review":
            raise HTTPException(status_code=409, detail="Plan is not pending review.")
        rows = (
            get_coaching_supabase()
            .table("coaching_plan_jobs")
            .select("input_snapshot")
            .eq("id", job_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        snapshot = (rows[0].get("input_snapshot") if rows else {}) or {}
        result = await nutrition_ai.edit_nutrition_with_instruction(
            instruction=body.instruction,
            nutrition_plan=body.nutrition_plan or review.get("nutrition_plan"),
            nutrition_skeleton=body.nutrition_skeleton or review.get("nutrition_skeleton"),
            nutrition_notes=body.nutrition_notes
            if body.nutrition_notes is not None
            else (review.get("nutrition_markdown") or ""),
            snapshot=snapshot if isinstance(snapshot, dict) else {},
            chat_history=body.chat_history,
        )
        return {
            "assistant_message": result.assistant_message,
            "summary": result.summary,
            "nutrition_plan": result.nutrition_plan,
            "nutrition_skeleton": result.nutrition_skeleton,
            "nutrition_notes": result.nutrition_notes,
            "warnings": result.warnings,
            "model": result.model,
            "fingerprint": result.fingerprint,
            "meal_plan_dirty": True,
        }
    except nutrition_ai.NutritionAgentError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.exception("nutrition ai-edit preview failed")
        raise HTTPException(status_code=500, detail=f"Nutrition agent failed: {exc}") from exc


@router.post("/me/plan-reviews/{job_id}/nutrition/ai-edit/apply")
def apply_plan_review_nutrition_ai_edit(
    job_id: str,
    body: PlanReviewNutritionAiApplyRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Apply a previously previewed nutrition structure to the plan-review job."""
    try:
        review = coaching_plan_delivery.get_plan_review(coach["id"], job_id)
        if review.get("status") != "pending_review":
            raise HTTPException(status_code=409, detail="Plan is not pending review.")
        coaching_plan_delivery.update_plan_review_nutrition(
            job_id,
            nutrition_markdown=body.nutrition_notes,
            nutrition_plan=body.nutrition_plan,
            nutrition_skeleton=body.nutrition_skeleton,
            meal_plan_fingerprint=None,  # structure change => dirty recipes
        )
        return coaching_plan_delivery.get_plan_review(coach["id"], job_id)
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not apply nutrition edit: {exc}") from exc


@router.post("/me/plan-reviews/{job_id}/nutrition/generate-plan")
def generate_plan_review_meal_plan(
    job_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Generate weekly recipes onto the plan-review draft (Culin / local fallback)."""
    try:
        result = coaching_plan_delivery.generate_job_meal_plan(job_id, coach_id=coach["id"])
        review = coaching_plan_delivery.get_plan_review(coach["id"], job_id)
        return {**result, "review": review}
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.exception("coach meal plan generate failed")
        raise HTTPException(status_code=500, detail=f"Could not generate meal plan: {exc}") from exc


@router.post("/me/plan-reviews/{job_id}/nutrition/reroll-meal")
def reroll_plan_review_meal(
    job_id: str,
    body: MealRerollRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Regenerate one recipe while leaving the rest of the draft unchanged."""
    try:
        return coaching_plan_delivery.reroll_job_meal(
            job_id,
            coach_id=coach["id"],
            day=body.day,
            meal_id=body.meal_id,
            slot=body.slot,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.exception("coach meal reroll failed")
        raise HTTPException(status_code=500, detail=f"Could not reroll meal: {exc}") from exc


@router.post("/me/plan-reviews/{job_id}/approve")
def approve_plan_review(job_id: str, coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    try:
        return coaching_plan_delivery.approve_plan_job(job_id, coach_id=coach["id"])
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not approve plan: {exc}") from exc


@router.post("/me/plan-reviews/{job_id}/regenerate")
def regenerate_plan_review(
    job_id: str,
    body: PlanReviewRegenerateRequest,
    coach: Dict[str, Any] = Depends(require_coach),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
) -> Dict[str, Any]:
    from app.services.program_agent_v2_settings import regenerate_v2_pipeline_enabled

    try:
        review = coaching_plan_delivery.get_plan_review(coach["id"], job_id)  # validates ownership
        if review.get("status") != "pending_review":
            raise HTTPException(status_code=409, detail="Plan is not pending review.")

        if regenerate_v2_pipeline_enabled():
            from app.routers.coaching_program_agent_v2 import (
                _default_membership_checker,
                get_lifecycle_repository,
            )
            from app.services.program_agent_v2_model_adapter import get_preview_model_client
            from app.services.program_agent_v2_regeneration import (
                ProgramAgentV2RegenerationError,
                RegenerateClientProgramV2Command,
                regenerate_client_program_v2,
                relationship_id_for_client,
            )

            client_id = str(review.get("client_id") or "")
            if not client_id:
                raise HTTPException(status_code=400, detail="plan review missing client_id")
            # Fallback must be unique per attempt: generation is nondeterministic,
            # so a static key + changed fingerprint would 409 every retry.
            import uuid

            key = (idempotency_key or "").strip() or f"plan-review-v2-{job_id}-{uuid.uuid4().hex}"
            result = regenerate_client_program_v2(
                RegenerateClientProgramV2Command(
                    client_id=client_id,
                    coaching_relationship_id=relationship_id_for_client(client_id),
                    idempotency_key=key[:128],
                    actor_id=str(coach["id"]),
                    plan_review_job_id=job_id,
                    migration_origin="plan_review",
                ),
                coach_id=str(coach["id"]),
                lifecycle_repository=get_lifecycle_repository(),
                model_client=get_preview_model_client(),
                membership_checker=_default_membership_checker,
            )
            # Keep the plan-review job pending; sync draft weeks for the editor.
            # get_plan_review nests the draft id under "program" — there is no
            # top-level program_id key.
            program_id = (review.get("program") or {}).get("id")
            if program_id:
                try:
                    coaching_programs.update_program(
                        str(program_id),
                        {
                            "weeks": result.program_view.get("weeks") or [],
                            "name": result.program_view.get("name"),
                            "description": result.program_view.get("description"),
                        },
                    )
                except Exception:  # noqa: BLE001
                    _LOG.exception("failed to sync V2 weeks onto plan-review draft")
            detail = coaching_plan_delivery.get_plan_review(coach["id"], job_id)
            detail["program_agent_version"] = 2
            detail["lifecycle_program_id"] = result.lifecycle_program_id
            detail["week_revision_id"] = result.week_revision_id
            detail["lock_version"] = result.lock_version
            detail["requires_coach_review"] = result.requires_coach_review
            detail["publish_required"] = True
            return detail

        coaching_plan_delivery.regenerate_plan_draft(job_id, overrides=body.overrides)
        return coaching_plan_delivery.get_plan_review(coach["id"], job_id)
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        from app.services.program_agent_v2_regeneration import ProgramAgentV2RegenerationError

        if isinstance(exc, ProgramAgentV2RegenerationError):
            raise HTTPException(status_code=400, detail=exc.message) from exc
        raise HTTPException(status_code=400, detail=f"Could not regenerate plan: {exc}") from exc


@router.delete("/me/plan-reviews/{job_id}", status_code=204)
def dismiss_plan_review(
    job_id: str, coach: Dict[str, Any] = Depends(require_coach)
) -> None:
    try:
        coaching_plan_delivery.dismiss_plan_review(coach["id"], job_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not delete plan: {exc}") from exc


@router.delete("/programs/{program_id}", status_code=204)
def delete_program(
    program_id: str, coach: Dict[str, Any] = Depends(require_coach)
) -> None:
    try:
        coaching_programs.archive_program_for_coach(str(coach["id"]), program_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not delete program: {exc}") from exc


# ─── Link a client to a FitFo app account ───────────────────────────────


@router.post("/clients", status_code=201)
def create_client(
    body: CreateClientRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    if not body.username and not body.profile_id:
        raise HTTPException(status_code=400, detail="username or profile_id required")
    try:
        return coaching_client.create_client_for_coach(
            str(coach["id"]),
            username=body.username,
            profile_id=body.profile_id,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc) or "profile_not_found") from exc
    except PermissionError as exc:
        raise HTTPException(status_code=409, detail=str(exc) or "profile_already_linked") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not add client: {exc}") from exc


@router.post("/clients/invite", status_code=201)
def invite_client(
    body: InviteClientRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Add a client by email: ghost roster row + claim-code invite email."""
    from app.services import coaching_client_migration

    try:
        return coaching_client_migration.invite_client_by_email(
            str(coach["id"]),
            email=body.email,
            name=body.name,
            client_type=body.client_type,
            origin=body.origin,
            tier=body.tier,
            offer_id=body.offer_id,
        )
    except coaching_client_migration.MigrationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/clients/access-code", status_code=201)
def create_access_code(
    body: CreateAccessCodeRequest = Body(default_factory=CreateAccessCodeRequest),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Generate an access code the coach can send (text/DM). Optional name/email."""
    from app.services import coaching_client_migration

    try:
        return coaching_client_migration.create_client_access_code(
            str(coach["id"]),
            name=body.name,
            email=body.email,
            client_type=body.client_type,
            origin=body.origin,
            tier=body.tier,
            offer_id=body.offer_id,
        )
    except coaching_client_migration.MigrationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/clients/export")
def export_clients(
    coach: Dict[str, Any] = Depends(require_coach),
) -> Response:
    """Download the coach's roster contacts as CSV (name, phone, email).

    Opens directly in Excel. Uses stdlib csv — no openpyxl in the API image.
    """
    try:
        payload, filename = coaching_cohort.export_roster_contacts_csv(coach)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.exception("clients export failed coach_id=%s", coach.get("id"))
        raise HTTPException(status_code=400, detail=f"Could not export clients: {exc}") from exc

    return Response(
        content=payload,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


@router.post("/clients/{client_id}/access-code")
def issue_client_access_code(
    client_id: str,
    body: ClientAccessCodeRequest = Body(default_factory=ClientAccessCodeRequest),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Mint or reuse an access code so an unlinked client can claim their roster slot."""
    from app.services import coaching_client_migration

    try:
        return coaching_client_migration.issue_client_access_code(
            str(coach["id"]),
            client_id,
            email=body.email,
            tier=body.tier,
            offer_id=body.offer_id,
        )
    except coaching_client_migration.MigrationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/profiles/search")
def search_profiles(
    q: str = Query(default=""),
    _coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return {"results": coaching_client.search_profiles(q)}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Search failed: {exc}") from exc


class CheckinReviewRequest(BaseModel):
    coach_feedback: str = Field(..., min_length=1, max_length=8000)
    coach_adjustments: Optional[Dict[str, Any]] = None


@router.post("/checkins/{checkin_id}/review")
def review_client_checkin(
    checkin_id: str,
    body: CheckinReviewRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Coach writes feedback, records adjustments, and sends the weekly review."""
    try:
        return coaching_checkins.coach_review_checkin(
            str(coach["id"]),
            checkin_id,
            coach_feedback=body.coach_feedback,
            coach_adjustments=body.coach_adjustments,
        )
    except LookupError:
        raise HTTPException(status_code=404, detail="checkin_not_found")
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_client")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not save review: {exc}") from exc


class ClientDailyCheckinUpsert(BaseModel):
    """Create or edit the client's single daily check-in for a date (default today)."""

    date: Optional[str] = None
    workout_completed: Optional[str] = None
    nutrition_on_plan: Optional[str] = None
    weight: Optional[float] = None
    daily_steps: Optional[int] = Field(default=None, ge=0)
    cardio_minutes: Optional[int] = Field(default=None, ge=0)
    cardio_modality: Optional[str] = Field(default=None, max_length=40)
    notes: Optional[str] = Field(default=None, max_length=2000)


@router.put("/clients/{client_id}/daily-checkin")
def upsert_client_daily_checkin(
    client_id: str,
    body: ClientDailyCheckinUpsert,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Coach creates/edits today's (or dated) quick daily log — one row per day."""
    if not coaching_cohort.coach_can_access_client(coach, client_id):
        raise HTTPException(status_code=404, detail="client_not_found")
    try:
        saved = coaching_client.upsert_daily_checkin(
            client_id, body.model_dump(exclude_none=True)
        )
        return {"checkin": saved}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not save check-in: {exc}") from exc


@router.patch("/clients/{client_id}")
def patch_client_settings(
    client_id: str,
    body: ClientSettingsPatch,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Update coach-scoped client identity and coaching settings."""
    try:
        client = coaching_cohort.update_client_settings(
            coach,
            client_id,
            **body.model_dump(exclude_unset=True),
        )
        return {"client": client}
    except LookupError:
        raise HTTPException(status_code=404, detail="client_not_found")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update client: {exc}") from exc


@router.get("/clients/{client_id}/nutrition")
def get_client_nutrition_diet(
    client_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Coach Diet panel — targets, tier anchors, and intake constraints."""
    if not coaching_cohort.coach_can_access_client(coach, client_id):
        raise HTTPException(status_code=404, detail="client_not_found")
    try:
        return coaching_nutrition_service.get_client_diet(client_id)
    except LookupError:
        raise HTTPException(status_code=404, detail="client_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not load diet: {exc}") from exc


@router.patch("/clients/{client_id}/nutrition")
def patch_client_nutrition_diet(
    client_id: str,
    body: ClientDietPatch,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Adjust a client's diet (tier switch or explicit macro override)."""
    if not coaching_cohort.coach_can_access_client(coach, client_id):
        raise HTTPException(status_code=404, detail="client_not_found")
    try:
        return coaching_nutrition_service.update_client_diet(
            client_id, body.model_dump(exclude_none=True)
        )
    except LookupError:
        raise HTTPException(status_code=404, detail="client_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update diet: {exc}") from exc


@router.get("/clients/{client_id}/nutrition/plan")
def get_client_nutrition_plan(
    client_id: str,
    background_tasks: BackgroundTasks,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Full nutrition plan for coach authoring (macros, markdown, weekly recipes)."""
    if not coaching_cohort.coach_can_access_client(coach, client_id):
        raise HTTPException(status_code=404, detail="client_not_found")
    try:
        plan = coaching_nutrition_service.get_client_nutrition_plan(client_id)
        if coaching_nutrition_service.maybe_enqueue_nutrition_enrichment(client_id):
            background_tasks.add_task(
                coaching_nutrition_service.run_nutrition_llm_enrichment, client_id
            )
            plan["enrichment_status"] = "running"
        elif coaching_nutrition_service.maybe_enqueue_client_meal_plan(client_id):
            background_tasks.add_task(
                coaching_nutrition_service.prefetch_client_meal_plan, client_id
            )
            plan["meal_plan_generating"] = True
        return {"plan": plan}
    except LookupError:
        raise HTTPException(status_code=404, detail="client_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not load nutrition plan: {exc}") from exc


@router.post("/clients/{client_id}/program/generate-from-intake")
def generate_client_program_from_intake(
    client_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Build a fresh workout draft from the client's coaching survey for coach review."""
    if not coaching_cohort.coach_can_access_client(coach, client_id):
        raise HTTPException(status_code=404, detail="client_not_found")
    try:
        return coaching_plan_delivery.coach_generate_program_from_intake(
            str(coach["id"]),
            client_id,
        )
    except LookupError:
        raise HTTPException(status_code=404, detail="client_not_found")
    except ValueError as exc:
        if str(exc) == "intake_required":
            raise HTTPException(status_code=400, detail="intake_required") from exc
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Could not generate program from intake: {exc}",
        ) from exc


@router.post("/clients/{client_id}/nutrition/generate-plan")
def generate_client_nutrition_plan(
    client_id: str,
    background_tasks: BackgroundTasks,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Ensure intake-based draft exists and queue LLM enrichment in the background."""
    if not coaching_cohort.coach_can_access_client(coach, client_id):
        raise HTTPException(status_code=404, detail="client_not_found")
    try:
        plan = coaching_nutrition_service.generate_client_nutrition_plan(client_id)
        if coaching_nutrition_service.maybe_enqueue_nutrition_enrichment(client_id):
            background_tasks.add_task(
                coaching_nutrition_service.run_nutrition_llm_enrichment, client_id
            )
            plan["enrichment_status"] = "running"
        elif coaching_nutrition_service.maybe_enqueue_client_meal_plan(client_id):
            background_tasks.add_task(
                coaching_nutrition_service.prefetch_client_meal_plan, client_id
            )
            plan["meal_plan_generating"] = True
        return {"plan": plan}
    except LookupError:
        raise HTTPException(status_code=404, detail="client_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not generate nutrition plan: {exc}") from exc


@router.patch("/clients/{client_id}/nutrition/plan")
def patch_client_nutrition_plan(
    client_id: str,
    body: ClientNutritionPlanPatch,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Edit nutrition guidance and/or macro targets before sending to the client."""
    if not coaching_cohort.coach_can_access_client(coach, client_id):
        raise HTTPException(status_code=404, detail="client_not_found")
    try:
        payload = body.model_dump(exclude_none=True)
        markdown = payload.pop("nutrition_markdown", None)
        document = payload.pop("nutrition_document", None)
        return {
            "plan": coaching_nutrition_service.update_client_nutrition_plan(
                client_id,
                nutrition_markdown=markdown,
                nutrition_document_payload=document,
                nutrition_plan=payload or None,
            )
        }
    except LookupError:
        raise HTTPException(status_code=404, detail="client_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update nutrition plan: {exc}") from exc


@router.post("/clients/{client_id}/nutrition/ai-edit/preview")
async def preview_nutrition_ai_edit(
    client_id: str,
    body: NutritionAiEditRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Preview a structure-agent edit (macros / slots / notes). No writes."""
    from app.services import coaching_nutrition_ai as nutrition_ai

    if str(body.client_id) != str(client_id):
        raise HTTPException(status_code=400, detail="client_id_mismatch")
    if not coaching_cohort.coach_can_access_client(coach, client_id):
        raise HTTPException(status_code=404, detail="client_not_found")
    try:
        notes = body.nutrition_notes
        if notes is None and body.nutrition_markdown is not None:
            notes = body.nutrition_markdown
        return await coaching_nutrition_service.preview_client_nutrition_agent(
            client_id,
            instruction=body.instruction,
            chat_history=body.chat_history,
            nutrition_plan=body.nutrition_plan,
            nutrition_skeleton=body.nutrition_skeleton,
            nutrition_notes=notes,
        )
    except nutrition_ai.NutritionAgentError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except LookupError:
        raise HTTPException(status_code=404, detail="client_not_found")
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.exception("client nutrition ai-edit preview failed")
        raise HTTPException(status_code=400, detail=f"Could not preview nutrition edit: {exc}") from exc


@router.post("/clients/{client_id}/nutrition/ai-edit/apply")
def apply_nutrition_ai_edit(
    client_id: str,
    body: ClientNutritionAiApplyRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Apply a previewed structure edit to live client nutrition targets."""
    if not coaching_cohort.coach_can_access_client(coach, client_id):
        raise HTTPException(status_code=404, detail="client_not_found")
    try:
        plan = coaching_nutrition_service.apply_client_nutrition_agent(
            client_id,
            nutrition_plan=body.nutrition_plan,
            nutrition_skeleton=body.nutrition_skeleton,
            nutrition_notes=body.nutrition_notes,
        )
        return {"plan": plan}
    except LookupError:
        raise HTTPException(status_code=404, detail="client_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not apply nutrition edit: {exc}") from exc


@router.post("/clients/{client_id}/nutrition/generate-meal-plan")
def coach_generate_client_meal_plan(
    client_id: str,
    background_tasks: BackgroundTasks,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Coach-triggered weekly recipe plan onto live targets (sync agent path)."""
    if not coaching_cohort.coach_can_access_client(coach, client_id):
        raise HTTPException(status_code=404, detail="client_not_found")
    try:
        # Prefer synchronous generation so the agent panel can show recipes immediately.
        result = coaching_nutrition_service.generate_and_store_client_meal_plan(client_id)
        return result
    except LookupError:
        raise HTTPException(status_code=404, detail="client_not_found")
    except RuntimeError as sync_exc:
        _LOG.info("sync meal plan failed for %s, trying async: %s", client_id, sync_exc)
        try:
            result = coaching_nutrition_service.generate_meal_plan(client_id)
            if result.get("status") == "local":
                background_tasks.add_task(
                    coaching_nutrition_service.generate_meal_plan_local, client_id
                )
                return {"status": "queued", "mode": "local"}
            job_id = result.get("job_id")
            if result.get("status") == "queued" and job_id:
                background_tasks.add_task(
                    coaching_nutrition_service.await_and_store_meal_plan, client_id, job_id
                )
            return result
        except LookupError:
            raise HTTPException(status_code=404, detail="client_not_found")
        except SupabaseNotConfiguredError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(
                status_code=400, detail=f"Could not generate meal plan: {exc}"
            ) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not generate meal plan: {exc}") from exc


@router.post("/clients/{client_id}/nutrition/reroll-meal")
def coach_reroll_client_meal(
    client_id: str,
    body: MealRerollRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Regenerate one recipe on a client's live nutrition plan."""
    if not coaching_cohort.coach_can_access_client(coach, client_id):
        raise HTTPException(status_code=404, detail="client_not_found")
    try:
        return coaching_nutrition_service.reroll_client_meal(
            client_id,
            day=body.day,
            meal_id=body.meal_id,
            slot=body.slot,
        )
    except LookupError:
        raise HTTPException(status_code=404, detail="client_not_found")
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.exception("client meal reroll failed")
        raise HTTPException(status_code=400, detail=f"Could not reroll meal: {exc}") from exc


@router.post("/clients/{client_id}/nutrition/send-plan")
def send_client_nutrition_plan(
    client_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Notify the client that their nutrition plan is ready."""
    if not coaching_cohort.coach_can_access_client(coach, client_id):
        raise HTTPException(status_code=404, detail="client_not_found")
    try:
        return coaching_nutrition_service.send_client_nutrition_plan(client_id)
    except LookupError:
        raise HTTPException(status_code=404, detail="client_not_found")
    except ValueError as exc:
        if str(exc) == "nutrition_plan_empty":
            raise HTTPException(status_code=400, detail="nutrition_plan_empty") from exc
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not send nutrition plan: {exc}") from exc


@router.get("/clients/{client_id}/messages")
def list_client_messages(
    client_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """The coach's 1:1 direct thread with a client (native chat)."""
    try:
        return coaching_chat.get_direct_thread_for_coach(str(coach["id"]), client_id)
    except PermissionError as exc:
        raise HTTPException(status_code=404, detail=str(exc) or "client_not_found") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001 — normalize provider errors to HTTP
        raise HTTPException(status_code=400, detail=f"Could not load messages: {exc}") from exc


@router.post("/clients/{client_id}/messages", status_code=201)
def send_client_message(
    client_id: str,
    body: ClientMessageRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Send a message to a client's direct thread as the coach."""
    try:
        message = coaching_chat.send_direct_message_for_coach(
            str(coach["id"]), client_id, content=body.content
        )
        return {"message": message}
    except PermissionError as exc:
        raise HTTPException(status_code=404, detail=str(exc) or "client_not_found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc) or "invalid_message") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Could not send message: {exc}") from exc


@router.patch("/clients/{client_id}/messages/{message_id}")
def edit_client_message(
    client_id: str,
    message_id: str,
    body: ClientMessageRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Edit one of the coach's own direct messages to a client."""
    try:
        message = coaching_chat.edit_direct_message_for_coach(
            str(coach["id"]), client_id, message_id, content=body.content
        )
        return {"message": message}
    except PermissionError as exc:
        detail = str(exc) or "client_not_found"
        if detail in {"message_not_editable", "message_not_found"}:
            raise HTTPException(status_code=404, detail=detail) from exc
        raise HTTPException(status_code=404, detail=detail) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc) or "invalid_message") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Could not edit message: {exc}") from exc


class CreatorBrainBuildRequest(BaseModel):
    tiktok_handle: Optional[str] = Field(default=None, max_length=80)


class CreatorBrainSectionRequest(BaseModel):
    """Coach-authored section content. Empty summary + no points clears it."""

    summary: Optional[str] = Field(default=None, max_length=500)
    points: Optional[List[str]] = Field(default=None)


class CreatorBrainDataCronRequest(BaseModel):
    enabled: bool


class CreatorBrainDataRunRequest(BaseModel):
    limit: Optional[int] = Field(default=None, ge=1, le=100)
    dry_run: bool = False


def _creator_brain_scrape_handle(coach: Dict[str, Any]) -> Optional[str]:
    """Resolve TikTok handle for the data scrape layer (brain → default → none)."""
    try:
        brain = coaching_creator_brain.get_brain(str(coach["id"]))
        handle = str(brain.get("source_handle") or "").strip()
        if handle:
            return handle.lstrip("@")
    except Exception:  # noqa: BLE001
        pass
    default = coaching_creator_brain.default_handle(coach)
    return default.lstrip("@") if default else None


@router.get("/creator-brain")
def get_creator_brain(
    background_tasks: BackgroundTasks,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """The coach's Creator Brain (AI-distilled coaching ruleset) + build status."""
    if not coaching_creator_brain.is_enabled_for(coach):
        return {"enabled": False}
    try:
        coach_id = str(coach["id"])
        brain = coaching_creator_brain.get_brain(coach_id)
        handle = str(brain.get("source_handle") or "").strip()
        if handle and coaching_creator_brain.resume_build_if_needed(coach_id):
            background_tasks.add_task(coaching_creator_brain.run_build, coach_id, handle)
        return {
            "enabled": True,
            "default_handle": coaching_creator_brain.default_handle(coach),
            "brain": brain,
        }
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Could not load creator brain: {exc}") from exc


@router.post("/creator-brain/build", status_code=202)
def build_creator_brain(
    body: CreatorBrainBuildRequest,
    background_tasks: BackgroundTasks,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Start a 10-video Creator Brain batch (first Connect or Learn more)."""
    if not coaching_creator_brain.is_enabled_for(coach):
        raise HTTPException(status_code=403, detail="creator_brain_not_available")
    try:
        brain = coaching_creator_brain.start_build(coach, body.tiktok_handle)
    except coaching_creator_brain.CreatorBrainError as exc:
        detail = str(exc)
        status_code = 409 if detail in ("build_already_running", "brain_already_enabled") else 400
        raise HTTPException(status_code=status_code, detail=detail) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("creator brain build failed to start for coach %s", coach.get("id"))
        raise HTTPException(status_code=503, detail="creator_brain_storage_unavailable") from exc
    if brain.get("status") == "running" and brain.get("build_started", True):
        background_tasks.add_task(
            coaching_creator_brain.run_build, str(coach["id"]), brain["source_handle"]
        )
    return {"enabled": True, "brain": brain}


@router.put("/creator-brain/sections/{section_key}")
def save_creator_brain_section(
    section_key: str,
    body: CreatorBrainSectionRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Write a section of the brain by hand (e.g. training philosophy).

    Independent of the TikTok build: a coach can author sections without ever
    connecting an account, and a later rebuild will not overwrite them.
    """
    if not coaching_creator_brain.is_enabled_for(coach):
        raise HTTPException(status_code=403, detail="creator_brain_not_available")
    try:
        brain = coaching_creator_brain.save_manual_section(
            str(coach["id"]),
            section_key,
            summary=body.summary,
            points=body.points,
        )
    except coaching_creator_brain.CreatorBrainError as exc:
        detail = str(exc)
        raise HTTPException(
            status_code=404 if detail == "unknown_section" else 400, detail=detail
        ) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("creator brain manual save failed for coach %s", coach.get("id"))
        raise HTTPException(status_code=503, detail="creator_brain_storage_unavailable") from exc
    return {"enabled": True, "brain": brain}


@router.get("/creator-brain/data")
def get_creator_brain_data(
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """TikTok scrape data layer status: daily cap, cursor, URL history, cron flag."""
    if not coaching_creator_brain.is_enabled_for(coach):
        raise HTTPException(status_code=403, detail="creator_brain_not_available")
    from app.services import creator_brain_data

    handle = _creator_brain_scrape_handle(coach)
    return creator_brain_data.get_data_status(
        handle=handle,
        coach_id=str(coach["id"]),
    )


@router.post("/creator-brain/data/cron")
def toggle_creator_brain_data_cron(
    body: CreatorBrainDataCronRequest,
    background_tasks: BackgroundTasks,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Enable/disable the 30-min scrape cron for this coach's TikTok handle."""
    if not coaching_creator_brain.is_enabled_for(coach):
        raise HTTPException(status_code=403, detail="creator_brain_not_available")
    from app.services import creator_brain_data

    coach_id = str(coach["id"])
    handle = _creator_brain_scrape_handle(coach)
    if not handle:
        raise HTTPException(
            status_code=400,
            detail="Connect a TikTok handle on the Brain tab before enabling the scrape cron.",
        )
    # Creator Data cron is always-on for connected handles. "Off" is ignored so
    # coaches can't strand the 100/day scrape pipeline.
    status_payload = creator_brain_data.enable_data_cron(
        handle=handle,
        coach_id=coach_id,
    )
    if body.enabled:
        background_tasks.add_task(
            creator_brain_data.run_data_cron_cycle,
            coach_id=coach_id,
            handle=handle,
        )
    return status_payload


@router.post("/creator-brain/data/run")
async def run_creator_brain_data_pass(
    body: CreatorBrainDataRunRequest,
    background_tasks: BackgroundTasks,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Preview or scrape the next unread TikTok URLs (resume from cursor)."""
    if not coaching_creator_brain.is_enabled_for(coach):
        raise HTTPException(status_code=403, detail="creator_brain_not_available")
    from dataclasses import asdict

    from app.services import creator_brain_data

    coach_id = str(coach["id"])
    handle = _creator_brain_scrape_handle(coach)
    if not handle:
        raise HTTPException(
            status_code=400,
            detail="Connect a TikTok handle on the Brain tab before running a scrape pass.",
        )

    if body.dry_run:
        try:
            result = await creator_brain_data.run_data_pass(
                handle=handle,
                coach_id=coach_id,
                limit=body.limit or 5,
                dry_run=True,
                source="preview",
            )
        except creator_brain_data.CreatorBrainDataError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:  # noqa: BLE001
            _LOG.exception("creator brain data preview failed for coach %s", coach_id)
            raise HTTPException(status_code=503, detail=str(exc)[:240]) from exc
        status_payload = creator_brain_data.get_data_status(
            handle=handle,
            coach_id=coach_id,
        )
        return {
            "ok": True,
            "result": asdict(result),
            "daily": status_payload.get("daily"),
            "status": status_payload,
        }

    # Full passes can scrape many videos — queue and let the Data tab poll status.
    # Do not flip the cron switch; this is a one-shot manual pass.
    status_payload = creator_brain_data.mark_data_pass_queued(
        handle=handle,
        coach_id=coach_id,
    )
    background_tasks.add_task(
        creator_brain_data.run_manual_data_pass,
        handle=handle,
        coach_id=coach_id,
        limit=body.limit,
    )
    return {
        "ok": True,
        "queued": True,
        "daily": status_payload.get("daily"),
        "status": status_payload,
    }


@router.post("/creator-brain/data/announce-draft")
async def generate_creator_brain_announce_draft(
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Queue async drafts for last scraped TikToks (up to 3; never posted)."""
    if not coaching_creator_brain.is_enabled_for(coach):
        raise HTTPException(status_code=403, detail="creator_brain_not_available")
    from app.services import creator_brain_announce

    coach_id = str(coach["id"])
    handle = _creator_brain_scrape_handle(coach)
    if not handle:
        raise HTTPException(
            status_code=400,
            detail="Connect a TikTok handle before generating announcement drafts.",
        )
    try:
        queued = creator_brain_announce.enqueue_announce_drafts_async(
            coach_id=coach_id,
            handle=handle,
            limit=creator_brain_announce.MAX_ANNOUNCE_DRAFTS,
            force_latest=True,
            only_if_needed=False,
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("announce draft enqueue failed for coach %s", coach_id)
        raise HTTPException(status_code=503, detail=str(exc)[:240]) from exc
    pack = queued.get("pack") or creator_brain_announce.get_announce_draft_pack(
        coach_id=coach_id, handle=handle
    )
    items = pack.get("items") if isinstance(pack, dict) else []
    return {
        "ok": True,
        "published": False,
        "queued": bool(queued.get("queued")),
        "via": queued.get("via"),
        "draft": items[0] if items else None,
        "drafts": items or [],
        "pack": pack,
    }


@router.post("/clients/{client_id}/messages/suggest")
async def suggest_client_reply(
    client_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Draft a recommended reply for the coach's 1:1 thread (never auto-sends)."""
    if not coach_suggest_reply_limiter.check(
        str(coach["id"]), limit=15, window_seconds=60.0
    ):
        raise HTTPException(status_code=429, detail="Too many suggestions — give it a moment.")
    try:
        return await coaching_reply_suggest.suggest_reply(coach, client_id)
    except PermissionError as exc:
        raise HTTPException(status_code=404, detail="client_not_found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc) or "no_client_messages") from exc
    except coaching_reply_suggest.SuggestionUnavailable as exc:
        raise HTTPException(status_code=503, detail="suggestion_unavailable") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=503, detail="suggestion_unavailable") from exc


@router.get("/clients/{client_id}/program-notes")
async def get_client_program_notes(
    client_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Program/nutrition asks the client made in chat since the last program build.

    Cached per (coach, client); recomputed only when a new message arrives or the
    program is updated. Never hard-fails — an LLM outage returns no notes so the
    program editor is never blocked.
    """
    if not coach_suggest_reply_limiter.check(
        str(coach["id"]), limit=20, window_seconds=60.0
    ):
        raise HTTPException(status_code=429, detail="Too many requests — give it a moment.")
    try:
        return await coaching_program_notes.get_program_notes(coach, client_id)
    except PermissionError as exc:
        raise HTTPException(status_code=404, detail="client_not_found") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception:  # noqa: BLE001 — reminders are best-effort, never block the editor
        return {"notes": [], "generated_at": None, "stale": True}


@router.post("/clients/{client_id}/messages/suggest-outreach")
async def suggest_client_outreach(
    client_id: str,
    body: OutreachSuggestRequest = Body(default=OutreachSuggestRequest()),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Draft a proactive workout check-in (never auto-sends). Coach must tap Send."""
    if not coach_suggest_reply_limiter.check(
        str(coach["id"]), limit=20, window_seconds=60.0
    ):
        raise HTTPException(status_code=429, detail="Too many suggestions — give it a moment.")
    try:
        return await coaching_reply_suggest.suggest_outreach(
            coach, client_id, reason=body.reason
        )
    except PermissionError as exc:
        raise HTTPException(status_code=404, detail="client_not_found") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=503, detail="suggestion_unavailable") from exc


@router.post("/clients/{client_id}/messages/suggest-nudges")
async def suggest_client_nudges(
    client_id: str,
    body: OutreachSuggestRequest = Body(default=OutreachSuggestRequest()),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Several personalized nudge drafts for the coach to pick from (never auto-sends)."""
    if not coach_suggest_reply_limiter.check(
        str(coach["id"]), limit=20, window_seconds=60.0
    ):
        raise HTTPException(status_code=429, detail="Too many suggestions — give it a moment.")
    try:
        return await coaching_reply_suggest.suggest_nudge_options(
            coach, client_id, reason=body.reason
        )
    except PermissionError as exc:
        raise HTTPException(status_code=404, detail="client_not_found") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=503, detail="suggestion_unavailable") from exc


@router.post("/clients/{client_id}/nurture-drafts/regenerate")
async def regenerate_nurture_drafts(
    client_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Regenerate personalized join nurture drafts for a client (never auto-sends)."""
    if not coach_suggest_reply_limiter.check(
        str(coach["id"]), limit=10, window_seconds=60.0
    ):
        raise HTTPException(status_code=429, detail="Too many suggestions — give it a moment.")
    try:
        drafts = await coaching_nurture_drafts.generate_join_drafts(
            coach, client_id, force=True
        )
    except PermissionError as exc:
        raise HTTPException(status_code=404, detail="client_not_found") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=503, detail="suggestion_unavailable") from exc
    return {"drafts": [coaching_nurture_drafts.format_draft(d) for d in drafts]}


@router.post("/nurture-drafts/{draft_id}/send")
def send_nurture_draft(
    draft_id: str,
    body: NurtureDraftBodyRequest = Body(default=NurtureDraftBodyRequest()),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Send one pending nurture draft as a coach DM."""
    try:
        draft = coaching_nurture_drafts.send_draft(
            str(coach["id"]), draft_id, body=body.body
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="draft_not_found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc) or "invalid_draft") from exc
    except PermissionError as exc:
        raise HTTPException(status_code=404, detail="client_not_found") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Could not send message: {exc}") from exc
    return {"draft": draft}


@router.post("/nurture-drafts/{draft_id}/dismiss")
def dismiss_nurture_draft(
    draft_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Dismiss one pending nurture draft without sending."""
    try:
        draft = coaching_nurture_drafts.dismiss_draft(str(coach["id"]), draft_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="draft_not_found") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"draft": draft}


@router.patch("/nurture-drafts/{draft_id}")
def patch_nurture_draft(
    draft_id: str,
    body: NurtureDraftBodyRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Edit the body of a pending nurture draft before sending."""
    if body.body is None:
        raise HTTPException(status_code=400, detail="empty_body")
    try:
        draft = coaching_nurture_drafts.update_draft_body(
            str(coach["id"]), draft_id, body.body
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="draft_not_found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc) or "invalid_draft") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"draft": draft}


@router.post("/clients/{client_id}/link")
def link_client(
    client_id: str,
    body: LinkClientRequest,
    _coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    if not body.username and not body.profile_id:
        raise HTTPException(status_code=400, detail="username or profile_id required")
    try:
        return coaching_client.link_profile_to_client(
            client_id, username=body.username, profile_id=body.profile_id
        )
    except LookupError as exc:
        detail = str(exc) or "not_found"
        raise HTTPException(status_code=404, detail=detail) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not link client: {exc}") from exc


@router.delete("/clients/{client_id}", status_code=204)
def remove_client(
    client_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> None:
    try:
        coaching_client.remove_client_for_coach(str(coach["id"]), client_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not remove client: {exc}") from exc


@router.delete("/clients/{client_id}/link", status_code=204)
def unlink_client(
    client_id: str,
    _coach: Dict[str, Any] = Depends(require_coach),
):
    try:
        coaching_client.unlink_profile(client_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not unlink: {exc}") from exc


# ── Live coaching calls (coach side) ─────────────────────────────────────


class LiveSessionRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=2000)
    offer_id: Optional[str] = None
    scheduled_start_at: Optional[str] = None
    scheduled_end_at: Optional[str] = None
    status: Optional[str] = Field(default=None, max_length=20)
    join_url: Optional[str] = Field(default=None, max_length=1000)
    replay_url: Optional[str] = Field(default=None, max_length=1000)
    # community (false) = clients only; app (true) = whole FitFo app
    is_public: bool = Field(default=False)


class LiveSessionUpdate(BaseModel):
    title: Optional[str] = Field(default=None, max_length=200)
    description: Optional[str] = Field(default=None, max_length=2000)
    scheduled_start_at: Optional[str] = None
    scheduled_end_at: Optional[str] = None
    status: Optional[str] = Field(default=None, max_length=20)
    join_url: Optional[str] = Field(default=None, max_length=1000)
    replay_url: Optional[str] = Field(default=None, max_length=1000)
    recording_url: Optional[str] = Field(default=None, max_length=1000)
    is_public: Optional[bool] = None


class LiveStartRequest(BaseModel):
    title: Optional[str] = Field(default=None, max_length=200)
    is_public: bool = Field(default=False)


class LiveChatMessageRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=1000)
    message_type: str = Field(default="message", max_length=20)


class LiveChatMuteRequest(BaseModel):
    user_id: str = Field(..., min_length=1)
    duration: str = Field(default="forever", max_length=20)


def _live_provider_error(exc: Exception) -> HTTPException:
    detail = str(exc)
    status_code = 503 if detail in {"agora_not_configured", "agora_token_builder_missing"} else 400
    return HTTPException(status_code=status_code, detail=detail)


@router.post("/live/start")
def start_live_stream(
    body: LiveStartRequest = Body(default_factory=LiveStartRequest),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return coaching_live.start_live_session(
            str(coach["id"]), title=body.title, is_public=body.is_public
        )
    except RuntimeError as exc:
        raise _live_provider_error(exc)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not start live: {exc}") from exc


@router.get("/live/current")
def current_live_stream(
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return coaching_live.current_live_for_coach(str(coach["id"]))
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not load live: {exc}") from exc


def _notify_live_scheduled_safe(
    *,
    coach_id: str,
    session_id: str,
    title: Any,
    scheduled_start_at: Any,
    is_public: bool,
) -> None:
    """Fan out the 'call scheduled' push. Safe to run as a background task.

    Announcing to the whole app pushes to every registered device, which can
    take longer than the coach dashboard's request timeout. Running this after
    the response guarantees the create/announce never blocks on push delivery.
    """
    try:
        from app.services import coaching_notifications

        coaching_notifications.notify_live_scheduled(
            coach_id=coach_id,
            session_id=session_id,
            title=title,
            scheduled_start_at=scheduled_start_at,
            is_public=is_public,
        )
    except Exception:
        _LOG.info("live scheduled push failed (session=%s)", session_id, exc_info=True)


@router.post("/live-sessions", status_code=201)
def create_live_session(
    body: LiveSessionRequest,
    background_tasks: BackgroundTasks,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        session = coaching_live.create_session(
            str(coach["id"]), **body.model_dump(exclude_none=True)
        )
        # Best-effort announce push — MUST NOT block create. Fanning out to the
        # whole app can exceed the client's request timeout, so send it after
        # the response instead of inline.
        background_tasks.add_task(
            _notify_live_scheduled_safe,
            coach_id=str(coach["id"]),
            session_id=str(session.get("id") or ""),
            title=session.get("title"),
            scheduled_start_at=session.get("scheduled_start_at"),
            is_public=bool(session.get("is_public")),
        )
        return session
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not create live: {exc}") from exc


@router.get("/live-sessions")
def list_live_sessions_coach(
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, List[Dict[str, Any]]]:
    try:
        return {"sessions": coaching_live.list_coach_sessions(str(coach["id"]))}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not list lives: {exc}") from exc


@router.patch("/live-sessions/{session_id}")
def update_live_session(
    session_id: str,
    body: LiveSessionUpdate,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return coaching_live.update_session(
            str(coach["id"]), session_id, **body.model_dump(exclude_none=True)
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update live: {exc}") from exc


@router.post("/live-sessions/{session_id}/reannounce")
def reannounce_live_session(
    session_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Re-send the “Call tonight” push for a scheduled session."""
    try:
        return coaching_live.reannounce_session(str(coach["id"]), session_id)
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=400, detail=f"Could not reannounce call: {exc}"
        ) from exc


@router.post("/live-sessions/{session_id}/join")
def join_live_stream_as_host(
    session_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return coaching_live.join_session_as_coach(str(coach["id"]), session_id)
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except ValueError:
        raise HTTPException(status_code=409, detail="session_not_live")
    except RuntimeError as exc:
        raise _live_provider_error(exc)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not join live: {exc}") from exc


@router.post("/live-sessions/{session_id}/end")
def end_live_stream(
    session_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return coaching_live.end_live_session(str(coach["id"]), session_id)
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not end live: {exc}") from exc


@router.get("/live-call-notes")
def list_live_call_notes(
    limit: int = Query(default=30, ge=1, le=100),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Past community lives with transcript/summary status for the coach dashboard."""
    try:
        return {
            "sessions": coaching_live_notes.list_coach_call_notes(
                str(coach["id"]), limit=limit
            )
        }
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not list call notes: {exc}") from exc


@router.get("/live-sessions/{session_id}/notes")
def get_live_session_notes(
    session_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return coaching_live_notes.get_session_notes(str(coach["id"]), session_id)
    except coaching_live_notes.LiveNotesError as exc:
        status_code = 404 if exc.code == "session_not_found" else 400
        raise HTTPException(status_code=status_code, detail=str(exc)) from exc
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/live-sessions/{session_id}/recording")
async def upload_live_session_recording(
    session_id: str,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Upload coach-side live audio for notes (recording_url). Does not set replay_url."""
    try:
        coaching_live_notes.get_session_notes(str(coach["id"]), session_id)
    except coaching_live_notes.LiveNotesError as exc:
        raise HTTPException(
            status_code=404 if exc.code == "session_not_found" else 400,
            detail=str(exc),
        ) from exc
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")

    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Recording was empty.")
    content_type = (file.content_type or "audio/webm").split(";", 1)[0].strip()
    try:
        url = supabase_db.upload_live_recording_bytes(
            str(coach["id"]),
            session_id,
            raw,
            content_type=content_type,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    try:
        coaching_live.update_session(
            str(coach["id"]), session_id, recording_url=url
        )
        coaching_live_notes.mark_queued(session_id)
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not save recording: {exc}") from exc

    background_tasks.add_task(coaching_live_notes.process_session, session_id)
    return {
        "session_id": session_id,
        "recording_url": url,
        "transcript_status": "queued",
    }


@router.post("/live-sessions/{session_id}/replay")
async def upload_live_session_replay(
    session_id: str,
    file: UploadFile = File(...),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Upload live-stream video for the member Video library (replay_url)."""
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Replay was empty.")
    content_type = (file.content_type or "video/webm").split(";", 1)[0].strip()
    try:
        url = supabase_db.upload_live_replay_bytes(
            str(coach["id"]),
            session_id,
            raw,
            content_type=content_type,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    try:
        coaching_live.update_session(str(coach["id"]), session_id, replay_url=url)
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not save replay: {exc}") from exc

    return {
        "session_id": session_id,
        "replay_url": url,
    }


@router.post("/live-sessions/{session_id}/process-notes")
async def process_live_session_notes(
    session_id: str,
    background_tasks: BackgroundTasks,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Re-run (or start) transcription + LLM cleanup for an existing recording_url."""
    try:
        notes = coaching_live_notes.get_session_notes(str(coach["id"]), session_id)
    except coaching_live_notes.LiveNotesError as exc:
        raise HTTPException(
            status_code=404 if exc.code == "session_not_found" else 400,
            detail=str(exc),
        ) from exc
    if not notes.get("recording_url") and not notes.get("replay_url"):
        raise HTTPException(status_code=400, detail="no_recording")
    coaching_live_notes.mark_queued(session_id)
    background_tasks.add_task(coaching_live_notes.process_session, session_id)
    return {"session_id": session_id, "transcript_status": "queued"}


@router.get("/live-sessions/{session_id}/stats")
def live_session_stats(
    session_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return coaching_live.live_session_stats(str(coach["id"]), session_id)
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not load live stats: {exc}") from exc


@router.get("/live-sessions/{session_id}/attendees")
def list_live_attendees(
    session_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Who joined the webinar/live and when they left."""
    try:
        return coaching_live.list_live_attendees(str(coach["id"]), session_id)
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_co_host")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Could not load attendees: {exc}"
        ) from exc


@router.get("/live-sessions/{session_id}/chat")
def list_live_chat_as_coach(
    session_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, List[Dict[str, Any]]]:
    try:
        return {"messages": coaching_live.list_chat_messages_as_coach(str(coach["id"]), session_id)}
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load chat: {exc}") from exc


@router.post("/live-sessions/{session_id}/chat", status_code=201)
def send_live_chat_as_coach(
    session_id: str,
    body: LiveChatMessageRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return coaching_live.send_chat_message_as_coach(
            str(coach["id"]),
            session_id,
            body.message,
            message_type=body.message_type,
        )
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not send chat: {exc}") from exc


@router.delete("/live-sessions/{session_id}/chat/{message_id}")
def delete_live_chat_as_coach(
    session_id: str,
    message_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return coaching_live.delete_chat_message_as_coach(str(coach["id"]), session_id, message_id)
    except LookupError:
        raise HTTPException(status_code=404, detail="message_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not delete chat: {exc}") from exc


@router.get("/live-sessions/{session_id}/mutes")
def list_live_chat_mutes(
    session_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, List[Dict[str, Any]]]:
    try:
        return {"mutes": coaching_live.list_muted_participants_as_coach(str(coach["id"]), session_id)}
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not load mutes: {exc}") from exc


@router.put("/live-sessions/{session_id}/mutes")
def mute_live_chat_participant(
    session_id: str,
    body: LiveChatMuteRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return coaching_live.mute_participant_as_coach(
            str(coach["id"]), session_id, body.user_id, duration=body.duration
        )
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not mute: {exc}") from exc


@router.delete("/live-sessions/{session_id}/mutes/{user_id}")
def unmute_live_chat_participant(
    session_id: str,
    user_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return coaching_live.unmute_participant_as_coach(str(coach["id"]), session_id, user_id)
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not unmute: {exc}") from exc
