"""Public coaching endpoints (no auth) — first strangler slice.

Mirrors the response contracts of the `me-coach-public` and `legal-docs`
Supabase Edge Functions so the coaching SPA / apps/web can repoint from
`${SUPABASE_URL}/functions/v1/*` to `${API}/coaching/*` with no shape changes.

Both endpoints accept GET or POST (the SPA uses both); responses are returned
as plain dicts to guarantee byte-parity with the originals.
"""

from typing import Any, Dict, Optional

import logging

import hmac
import os

from fastapi import APIRouter, Body, Depends, Header, HTTPException, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import coaching_auth, coaching_public
from app.services.coaching_db import SupabaseNotConfiguredError
from app.services.http_cache import (
    CACHE_COACHES,
    CACHE_PUBLIC_LIVE,
    cached_json_response,
)

router = APIRouter(prefix="/coaching", tags=["coaching"])
_LOG = logging.getLogger(__name__)


class CoachLoginRequest(BaseModel):
    """Email or coach username (handle) + password.

    ``email`` remains the primary field for backwards compatibility — clients may
    put a handle there too. ``username`` is an optional alias for the same
    identifier.
    """

    password: str = Field(..., min_length=1, max_length=256)
    email: Optional[str] = Field(default=None, max_length=320)
    username: Optional[str] = Field(default=None, max_length=60)

    def identifier(self) -> str:
        return (self.email or self.username or "").strip()


class CoachSignupRequest(BaseModel):
    handle: str = Field(..., min_length=1, max_length=60)
    access_code: Optional[str] = Field(
        default=None,
        max_length=200,
        description="Shared admin access code that gates coach account creation. "
        "Injected by the web app's admin-gated proxy, not the browser.",
    )


@router.get("/handle-available")
def handle_available(handle: str = Query(..., max_length=60)) -> Dict[str, Any]:
    """Is this coach username free to claim? Returns the normalized handle too."""
    try:
        return coaching_public.handle_availability(handle)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/account-check")
def account_check(username: str = Query(..., max_length=40)) -> Dict[str, Any]:
    """Does this FitFo @username exist? Powers the checkout's "I already have an
    account" path so the buyer can confirm before paying."""
    try:
        return coaching_public.lookup_fitfo_account(username)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/coach-signup")
def coach_signup(body: CoachSignupRequest) -> Dict[str, Any]:
    """Claim a username + create a coach shell; return a session token to start
    onboarding. Email + password are set at the end of the wizard.

    Gated by the shared admin access code so only we can create coaches for now.
    """
    try:
        result = coaching_public.create_coach_signup(
            body.handle, access_code=body.access_code
        )
    except ValueError as exc:
        reason = str(exc)
        if reason == "unauthorized":
            status = 403
        elif reason in {"taken", "reserved"}:
            status = 409
        else:
            status = 400
        raise HTTPException(status_code=status, detail=reason)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    coach = result["coach"]
    return {
        "token": coaching_auth.mint_coach_token(coach["id"]),
        "coach": coach,
    }


@router.post("/coach-login")
def coach_login(body: CoachLoginRequest) -> Dict[str, Any]:
    """Authenticate a coach by email or username + password; return a session token."""
    identifier = body.identifier()
    if len(identifier) < 2:
        raise HTTPException(status_code=422, detail="email_or_username_required")
    try:
        coach = coaching_auth.authenticate_coach(identifier, body.password)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not coach:
        raise HTTPException(status_code=401, detail="invalid_credentials")
    return {
        "token": coaching_auth.mint_coach_token(coach["id"]),
        "coach": {
            "id": coach["id"],
            "name": coach.get("name"),
            "handle": coach.get("handle"),
            "brand_name": coach.get("brand_name"),
            "email": coach.get("email"),
            "photo_url": coach.get("photo_url"),
            "onboarded_at": coach.get("onboarded_at"),
        },
    }


@router.api_route("/me-coach-public", methods=["GET", "POST"])
def me_coach_public(
    coach: Optional[str] = Query(default=None),
    x_coach_handle: Optional[str] = None,
) -> Dict[str, Any]:
    # The edge fn never errors to the client — on any failure it returns the
    # empty shop-front so the landing page still renders.
    try:
        return coaching_public.get_public_coach(handle=coach or x_coach_handle)
    except SupabaseNotConfiguredError:
        return coaching_public.empty_coach_response()
    except Exception:
        return coaching_public.empty_coach_response()


@router.get("/coaches")
def list_coaches() -> JSONResponse:
    """Public list of active coaches (the mobile Discover feed). No auth.

    Always returns 200 with a (possibly empty) list so the app degrades cleanly.
    """
    try:
        coaches = coaching_public.list_public_coaches()
    except SupabaseNotConfiguredError:
        coaches = []
    except Exception:
        coaches = []
    return cached_json_response({"coaches": coaches}, cache_control=CACHE_COACHES)


@router.get("/rest-clips")
def rest_browse_clips(
    handles: str = Query(
        "",
        max_length=200,
        description="Comma-separated creator handles, e.g. 'nunoliftz,jesse_wilson7'.",
    ),
    limit: int = Query(30, ge=1, le=60),
) -> Dict[str, Any]:
    """Real creator TikTok posts for the in-workout rest browse feed."""
    from app.services import rest_browse_clips as clips_service

    parsed = [part for part in (handles or "").split(",") if part.strip()]
    try:
        clips = clips_service.list_rest_browse_clips(parsed, limit=limit)
    except Exception:  # noqa: BLE001 — never break the rest overlay
        _LOG.exception("rest-clips failed")
        clips = []
    return {"clips": clips}


@router.get("/rest-tip")
def rest_coach_tip(
    rest_seed: Optional[str] = Query(default=None, max_length=80),
    profile_id: Optional[str] = Query(default=None, max_length=64),
) -> Dict[str, Any]:
    """Daily rotating coach tip + community join CTA for the workout rest overlay."""
    from app.services import coaching_rest_tips

    try:
        tip = coaching_rest_tips.get_rest_tip(
            profile_id=profile_id,
            rest_seed=rest_seed,
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception:
        _LOG.exception("rest-tip failed")
        tip = None
    if not tip:
        return {"tip": None}
    return {"tip": tip}


@router.get("/storefront/{handle}")
def coach_storefront(handle: str) -> JSONResponse:
    """Public sales page (fitfo.app/<handle>): brand, profile, published offers.

    404 on unknown/inactive handle so the Next.js route can render notFound().
    """
    try:
        data = coaching_public.get_coach_storefront(handle)
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception:
        return JSONResponse({"error": "query_failed"}, status_code=500)
    if data is None:
        return JSONResponse({"error": "not_found", "handle": handle}, status_code=404)
    return JSONResponse(data, status_code=200)


class PublicLiveGuestJoinRequest(BaseModel):
    guest_id: str = Field(..., min_length=36, max_length=36)


@router.get("/public/live/{slug}")
def public_live_for_slug(slug: str) -> JSONResponse:
    """Story-link status for Jacob/Nuno free public lives — no auth."""
    from app.services import coaching_live

    try:
        payload = coaching_live.get_public_live_for_slug(slug)
        return cached_json_response(payload, cache_control=CACHE_PUBLIC_LIVE)
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception:
        return JSONResponse({"error": "query_failed"}, status_code=500)


@router.post("/public/live-sessions/{session_id}/guest-join")
def guest_join_public_live(
    session_id: str,
    body: PublicLiveGuestJoinRequest,
) -> JSONResponse:
    """Issue an Agora audience token for a browser guest on a public live."""
    from app.services import coaching_live

    try:
        payload = coaching_live.join_public_session_as_guest(session_id, body.guest_id)
        return JSONResponse(payload, status_code=200)
    except PermissionError:
        return JSONResponse({"error": "not_public"}, status_code=403)
    except LookupError:
        return JSONResponse({"error": "session_not_found"}, status_code=404)
    except ValueError as exc:
        detail = str(exc)
        status = 400 if detail == "invalid_guest_id" else 409
        return JSONResponse({"error": detail}, status_code=status)
    except RuntimeError as exc:
        detail = str(exc)
        status = 503 if detail in {"agora_not_configured", "agora_token_builder_missing"} else 400
        return JSONResponse({"error": detail}, status_code=status)
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception as exc:
        return JSONResponse({"error": f"Could not join live: {exc}"}, status_code=400)


@router.post("/public/live-sessions/{session_id}/guest-leave")
def guest_leave_public_live(
    session_id: str,
    body: PublicLiveGuestJoinRequest,
) -> JSONResponse:
    """Stamp left_at when a browser guest leaves a public webinar/live."""
    from app.services import coaching_live

    try:
        payload = coaching_live.leave_public_session_as_guest(session_id, body.guest_id)
        return JSONResponse(payload, status_code=200)
    except PermissionError:
        return JSONResponse({"error": "not_public"}, status_code=403)
    except LookupError:
        return JSONResponse({"error": "session_not_found"}, status_code=404)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception as exc:
        return JSONResponse({"error": f"Could not leave live: {exc}"}, status_code=400)


class PresaleLeadRequest(BaseModel):
    handle: Optional[str] = Field(default=None, max_length=40)
    coach_id: Optional[str] = Field(default=None, max_length=64)
    name: Optional[str] = Field(default=None, max_length=200)
    phone: str = Field(..., min_length=7, max_length=32)
    email: Optional[str] = Field(default=None, max_length=320)
    source: Optional[str] = Field(default=None, max_length=80)
    audience_quiz: Optional[Dict[str, str]] = None


@router.post("/presale")
def join_presale(body: PresaleLeadRequest) -> JSONResponse:
    """Capture a pre-launch interest signup (phone, no payment) for a coach."""
    try:
        result = coaching_public.capture_presale_lead(
            handle=body.handle,
            coach_id=body.coach_id,
            name=body.name,
            phone=body.phone,
            email=body.email,
            source=body.source,
            audience_quiz=body.audience_quiz,
        )
    except ValueError as exc:
        code = str(exc)
        status = 404 if code == "coach_not_found" else 400
        return JSONResponse({"error": code}, status_code=status)
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception:
        return JSONResponse({"error": "presale_failed"}, status_code=500)
    return JSONResponse(result, status_code=200)


class TwoOnOnePresaleRequest(BaseModel):
    name: Optional[str] = Field(default=None, max_length=200)
    phone: str = Field(..., min_length=7, max_length=32)
    email: Optional[str] = Field(default=None, max_length=320)
    source: Optional[str] = Field(default=None, max_length=80)
    audience_quiz: Optional[Dict[str, str]] = None


class TwoOnOnePresaleCheckoutRequest(BaseModel):
    name: Optional[str] = Field(default=None, max_length=200)
    phone: str = Field(..., min_length=7, max_length=32)
    email: str = Field(..., min_length=3, max_length=320)
    source: Optional[str] = Field(default=None, max_length=80)
    tier: Optional[str] = Field(default=None, max_length=40)
    discount_code: Optional[str] = Field(default=None, max_length=40)
    audience_quiz: Optional[Dict[str, str]] = None


class TwoOnOneApplyProgressRequest(BaseModel):
    name: Optional[str] = Field(default=None, max_length=200)
    phone: str = Field(..., min_length=7, max_length=32)
    email: Optional[str] = Field(default=None, max_length=320)
    source: Optional[str] = Field(default=None, max_length=80)
    stage: str = Field(..., min_length=2, max_length=40)
    tier: Optional[str] = Field(default=None, max_length=40)
    audience_quiz: Optional[Dict[str, str]] = None


@router.post("/2on1-presale/apply-progress")
def save_2on1_apply_progress(body: TwoOnOneApplyProgressRequest) -> JSONResponse:
    """Soft-capture JN apply steps (basics / why / struggle / plan) before pay."""
    try:
        result = coaching_public.upsert_2on1_apply_progress(
            name=body.name,
            phone=body.phone,
            email=body.email,
            source=body.source,
            stage=body.stage,
            audience_quiz=body.audience_quiz,
            tier=body.tier,
        )
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception:
        return JSONResponse({"error": "apply_progress_failed"}, status_code=500)
    return JSONResponse(result, status_code=200)


@router.get("/presale/stats/{handle}")
def get_presale_stats(handle: str) -> JSONResponse:
    """Public signup counter for a coach presale page (e.g. 56 / 100)."""
    try:
        stats = coaching_public.get_presale_stats(handle)
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception:
        return JSONResponse({"error": "stats_failed"}, status_code=500)
    if stats is None:
        return JSONResponse({"error": "not_found", "handle": handle}, status_code=404)
    return JSONResponse(stats, status_code=200)


@router.get("/public/{handle}/discount")
def preview_landing_discount(
    handle: str,
    code: str = Query(..., min_length=3, max_length=24),
) -> JSONResponse:
    """Public discount preview for storefront/presale pages (?discount=CODE)."""
    try:
        preview = coaching_public.preview_landing_discount(handle, code)
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except ValueError as exc:
        detail = str(exc) or "discount_invalid"
        status = 404 if detail == "discount_not_found" else 409
        return JSONResponse({"error": detail}, status_code=status)
    except Exception:
        return JSONResponse({"error": "discount_failed"}, status_code=500)
    if preview is None:
        return JSONResponse({"error": "not_found"}, status_code=404)
    return JSONResponse(preview, status_code=200)


@router.get("/2on1-presale/stats")
def get_2on1_presale_stats() -> JSONResponse:
    """Public signup count for the platform 2:1 coaching presale (e.g. 145 / 200)."""
    try:
        stats = coaching_public.get_2on1_presale_stats()
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception:
        return JSONResponse({"error": "stats_failed"}, status_code=500)
    return JSONResponse(stats, status_code=200)


@router.get("/2on1-presale/discount")
def preview_2on1_presale_discount(
    code: str = Query(..., min_length=3, max_length=24),
) -> JSONResponse:
    """Public preview for discount codes on the Jacob & Nuno billing step."""
    resolved = coaching_public.resolve_2on1_discount(code)
    if not resolved:
        return JSONResponse({"error": "discount_not_found"}, status_code=404)
    return JSONResponse(
        {
            "code": resolved["code"],
            "discount_pct": resolved["pct"],
            "discount_duration_months": resolved["duration_months"],
        },
        status_code=200,
    )


@router.post("/2on1-presale/checkout")
def start_2on1_presale_checkout(body: TwoOnOnePresaleCheckoutRequest) -> JSONResponse:
    """Start the $100/mo 2:1 coaching subscription — charged immediately."""
    try:
        result = coaching_public.start_2on1_presale_checkout(
            email=body.email,
            phone=body.phone,
            name=body.name,
            source=body.source,
            tier=body.tier,
            discount_code=body.discount_code,
            audience_quiz=body.audience_quiz,
        )
    except ValueError as exc:
        code = str(exc)
        if code == "presale_full":
            status = 409
        elif code == "billing_unavailable":
            # Server-side config problem (missing payment keys) — 503 so
            # monitoring catches it, matching the other checkout routes.
            status = 503
        else:
            status = 400
        return JSONResponse({"error": code}, status_code=status)
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception as exc:
        _LOG.exception("2on1 presale checkout failed: %s", exc)
        return JSONResponse({"error": "checkout_failed"}, status_code=500)
    return JSONResponse(result, status_code=200)


@router.post("/2on1-presale")
def join_2on1_presale(body: TwoOnOnePresaleRequest) -> JSONResponse:
    """Capture a pre-launch signup for the platform 2:1 coaching offer.

    Jacob & Nuno requires card on file — use POST /2on1-presale/checkout instead.
    Confirmation is sent by email after card save (see fulfill webhook path).
    """
    try:
        coaching_public.capture_2on1_presale_lead(
            name=body.name,
            phone=body.phone,
            email=body.email,
            source=body.source,
            audience_quiz=body.audience_quiz,
        )
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception:
        return JSONResponse({"error": "presale_failed"}, status_code=500)

    return JSONResponse({"ok": True}, status_code=200)


# ---------------------------------------------------------------------------
# 2:1 launch funnel — per-lead tracked link (/launch?u=TOKEN) + community code.
# ---------------------------------------------------------------------------
class LaunchTokenRequest(BaseModel):
    token: str = Field(..., min_length=4, max_length=64)


class LaunchCheckoutRequest(BaseModel):
    token: str = Field(..., min_length=4, max_length=64)
    name: Optional[str] = Field(default=None, max_length=200)


class LaunchClickRequest(BaseModel):
    token: str = Field(..., min_length=4, max_length=64)
    store: str = Field(..., pattern="^(ios|android)$")


class LaunchRedeemRequest(BaseModel):
    code: str = Field(..., min_length=3, max_length=40)


def _launch_state(lead: Any) -> Dict[str, Any]:
    lead = lead or {}
    billing_scheduled = bool(
        lead.get("launch_subscription_id")
        and lead.get("card_saved_at")
        and not lead.get("launch_paid_at")
    )
    return {
        "name": lead.get("name"),
        "has_card": bool(lead.get("card_saved_at") or lead.get("stripe_customer_id")),
        "paid": bool(lead.get("launch_paid_at")),
        "access_code": lead.get("community_access_code"),
        "billing_scheduled": billing_scheduled,
        "launch_at": coaching_public.TWOON1_PRESALE_LAUNCH_AT if billing_scheduled else None,
    }


@router.post("/2on1-launch/open")
def launch_open(body: LaunchTokenRequest) -> JSONResponse:
    """Stamp that the lead opened their personal launch link; return funnel state."""
    from app.services import coaching_2on1_launch as launch

    try:
        lead = launch.mark_opened(body.token)
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception:
        _LOG.exception("2on1-launch open failed")
        return JSONResponse({"error": "open_failed"}, status_code=500)
    if not lead:
        return JSONResponse({"error": "invalid_token"}, status_code=404)
    return JSONResponse(_launch_state(lead), status_code=200)


@router.post("/2on1-launch/click")
def launch_click(body: LaunchClickRequest) -> JSONResponse:
    """Stamp an iOS / Android store-button click on the launch page."""
    from app.services import coaching_2on1_launch as launch

    try:
        launch.mark_store_click(body.token, body.store)
    except Exception:
        _LOG.exception("2on1-launch click failed")
        return JSONResponse({"error": "click_failed"}, status_code=500)
    return JSONResponse({"ok": True}, status_code=200)


@router.post("/2on1-launch/checkout")
def launch_checkout(body: LaunchCheckoutRequest) -> JSONResponse:
    """Start the $100/mo launch subscription (charged now; saved card reused)."""
    try:
        result = coaching_public.start_2on1_launch_checkout(
            token=body.token, name=body.name
        )
    except ValueError as exc:
        code = str(exc)
        if code == "invalid_token":
            status = 404
        elif code == "billing_unavailable":
            status = 503
        else:
            status = 400
        return JSONResponse({"error": code}, status_code=status)
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception as exc:
        _LOG.exception("2on1-launch checkout failed: %s", exc)
        return JSONResponse({"error": "checkout_failed"}, status_code=500)
    return JSONResponse(result, status_code=200)


@router.post("/2on1-launch/redeem")
def launch_redeem(
    body: LaunchRedeemRequest, profile_id: str = Depends(require_profile_id)
) -> JSONResponse:
    """Redeem a community access code for the authenticated app user."""
    from app.services import coaching_2on1_launch as launch
    from app.services import coaching_presale_access as presale

    try:
        result = launch.redeem_code(code=body.code, profile_id=profile_id)
    except ValueError as exc:
        code = str(exc)
        if code == "invalid_code":
            try:
                result = presale.redeem_code(code=body.code, profile_id=profile_id)
                return JSONResponse(result, status_code=200)
            except ValueError as presale_exc:
                code = str(presale_exc)
            except SupabaseNotConfiguredError as exc:
                return JSONResponse({"error": str(exc)}, status_code=503)
            except Exception:
                _LOG.exception("presale access redeem failed")
                return JSONResponse({"error": "redeem_failed"}, status_code=500)
        if code == "payment_required":
            checkout_url = launch.launch_checkout_url_for_code(body.code)
            return JSONResponse(
                {"error": code, "checkout_url": checkout_url},
                status_code=402,
            )
        status = 409 if code == "already_redeemed" else 400
        return JSONResponse({"error": code}, status_code=status)
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception:
        _LOG.exception("2on1-launch redeem failed")
        return JSONResponse({"error": "redeem_failed"}, status_code=500)
    return JSONResponse(result, status_code=200)


@router.get("/2on1-launch/preview")
def launch_preview(
    code: str = Query(..., min_length=3, max_length=40),
    profile_id: str = Depends(require_profile_id),
) -> JSONResponse:
    """Resolve a launch community access code to the coach/community it unlocks,
    WITHOUT redeeming it — so onboarding can confirm who the user is joining."""
    from app.services import coaching_2on1_launch as launch
    from app.services import coaching_presale_access as presale

    try:
        result = launch.preview_code(code=code, profile_id=profile_id)
    except ValueError as exc:
        code_err = str(exc)
        if code_err == "invalid_code":
            try:
                result = presale.preview_code(code=code, profile_id=profile_id)
                return JSONResponse(result, status_code=200)
            except ValueError as presale_exc:
                code_err = str(presale_exc)
            except SupabaseNotConfiguredError as exc:
                return JSONResponse({"error": str(exc)}, status_code=503)
            except Exception:
                _LOG.exception("presale access preview failed")
                return JSONResponse({"error": "preview_failed"}, status_code=500)
        status = 409 if code_err == "already_redeemed" else 404
        return JSONResponse({"error": code_err}, status_code=status)
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception:
        _LOG.exception("2on1-launch preview failed")
        return JSONResponse({"error": "preview_failed"}, status_code=500)
    return JSONResponse(result, status_code=200)


@router.get("/2on1-launch/agent-link")
def launch_agent_link(
    phone: str = Query(..., min_length=7, max_length=32),
    x_agent_key: Optional[str] = Header(default=None),
) -> JSONResponse:
    """Sendblue agent helper: resolve a phone to its launch link + funnel state.

    Gated by a shared API key (``SENDBLUE_AGENT_API_KEY``) set in the agent's tool
    config so only the agent can mint/read launch links.
    """
    expected = (os.environ.get("SENDBLUE_AGENT_API_KEY") or "").strip()
    if not expected or not x_agent_key or not hmac.compare_digest(x_agent_key, expected):
        return JSONResponse({"error": "unauthorized"}, status_code=401)

    from app.services import coaching_2on1_launch as launch

    try:
        result = launch.get_or_create_link_by_phone(phone)
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception:
        _LOG.exception("2on1-launch agent-link failed")
        return JSONResponse({"error": "lookup_failed"}, status_code=500)
    if not result:
        return JSONResponse({"error": "not_found"}, status_code=404)
    return JSONResponse(result, status_code=200)


@router.api_route("/legal-docs", methods=["GET", "POST"])
async def legal_docs(
    slug: Optional[str] = Query(default=None),
    body: Optional[Dict[str, Any]] = Body(default=None),
) -> JSONResponse:
    resolved_slug = (slug or (body or {}).get("slug") or "").strip()

    try:
        if resolved_slug:
            doc = coaching_public.get_legal_doc(resolved_slug)
            if not doc:
                return JSONResponse({"error": "not_found", "slug": resolved_slug}, status_code=404)
            return JSONResponse({"doc": doc}, status_code=200)
        return JSONResponse(coaching_public.list_legal_docs(), status_code=200)
    except SupabaseNotConfiguredError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception:
        return JSONResponse({"error": "query_failed"}, status_code=500)
