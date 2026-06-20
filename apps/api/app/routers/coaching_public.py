"""Public coaching endpoints (no auth) — first strangler slice.

Mirrors the response contracts of the `me-coach-public` and `legal-docs`
Supabase Edge Functions so the coaching SPA / apps/web can repoint from
`${SUPABASE_URL}/functions/v1/*` to `${API}/coaching/*` with no shape changes.

Both endpoints accept GET or POST (the SPA uses both); responses are returned
as plain dicts to guarantee byte-parity with the originals.
"""

from typing import Any, Dict, Optional

from fastapi import APIRouter, Body, Query
from fastapi.responses import JSONResponse

from app.services import coaching_public
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(prefix="/coaching", tags=["coaching"])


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
