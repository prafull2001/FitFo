"""Public tracking endpoints: open pixel, click redirect, unsubscribe.

Unauthenticated by design — these URLs live inside sent emails and are opened
by strangers' mail clients. Three rules follow from that:

  * **Never 500 and never hang.** A broken pixel is a broken image in somebody's
    inbox; a broken redirect is a dead link in a marketing email. Every handler
    swallows its own errors and still returns the pixel or the redirect.
  * **Never leak.** An unsubscribe page shows a masked address and nothing else;
    an unknown token gets the same page as a known one, so the endpoint cannot
    be used to test whether an address is on the list.
  * **Never act on a GET that a scanner might follow.** Corporate link scanners
    and mail previewers fetch every URL in a message. Unsubscribing therefore
    needs a POST — except for the RFC 8058 one-click path, which is a POST by
    specification and is what mail clients' native Unsubscribe button uses.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any, AsyncIterator, Dict, Optional

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, StreamingResponse

from app.services import marketing_db as mdb, marketing_engine, marketing_tracking

router = APIRouter(prefix="/m", tags=["marketing-public"])
_LOG = logging.getLogger(__name__)

_FALLBACK_REDIRECT = "https://fitfo.app"

_NO_STORE = {
    # Mail clients and proxies cache aggressively; a cached pixel is an open we
    # never see and a cached redirect is a click we never count.
    "Cache-Control": "no-store, no-cache, must-revalidate, private",
    "Pragma": "no-cache",
    "Expires": "0",
}


def _headers(request: Request) -> Dict[str, str]:
    return {k.lower(): v for k, v in request.headers.items()}


def _ip(request: Request) -> Optional[str]:
    return marketing_tracking.client_ip(
        _headers(request), request.client.host if request.client else None
    )


# ---------------------------------------------------------------------------
# Open pixel + read time
# ---------------------------------------------------------------------------

@router.get("/o/{send_id}.gif")
async def open_pixel(send_id: str, request: Request) -> StreamingResponse:
    """Record an open, then hold the connection to measure read time.

    The GIF bytes go out first, so the reader never waits on us. The connection
    then stays open with empty chunks; the client drops it when the message
    leaves the screen, and that elapsed time is the read-time estimate. See
    ``marketing_tracking`` for why this is approximate and who it does not work
    for.
    """
    headers = _headers(request)
    ip = _ip(request)
    settings = await asyncio.to_thread(mdb.get_settings)

    send = await asyncio.to_thread(_safe_get_send, send_id)
    if send and settings.get("open_tracking_enabled") and not send.get("is_test"):
        await asyncio.to_thread(
            marketing_tracking.record_event,
            send_id=send_id,
            event_type="open",
            channel=str(send.get("channel") or "email"),
            campaign_id=send.get("campaign_id"),
            step_id=send.get("step_id"),
            contact_id=send.get("contact_id"),
            headers=headers,
            ip=ip,
        )

    measure = bool(
        send
        and settings.get("read_time_tracking_enabled")
        and settings.get("open_tracking_enabled")
        and not send.get("is_test")
    )
    max_seconds = int(settings.get("read_time_max_seconds") or 12)

    async def _stream() -> AsyncIterator[bytes]:
        started = time.monotonic()
        if not measure:
            yield marketing_tracking.PIXEL_GIF
            return
        # Image data first so the pixel is complete for any client that leaves
        # immediately; the trailer is held back and sent last.
        yield marketing_tracking.PIXEL_GIF_BODY
        try:
            deadline = started + max(1, min(max_seconds, 60))
            while time.monotonic() < deadline:
                await asyncio.sleep(0.5)
                yield marketing_tracking.PIXEL_KEEPALIVE
            yield marketing_tracking.PIXEL_GIF_TRAILER
        finally:
            elapsed_ms = int((time.monotonic() - started) * 1000)
            try:
                await asyncio.to_thread(
                    marketing_tracking.record_read_time,
                    send_id=send_id,
                    elapsed_ms=elapsed_ms,
                    headers=headers,
                    ip=ip,
                )
            except Exception:
                _LOG.debug("marketing: read-time write failed", exc_info=True)

    return StreamingResponse(
        _stream(),
        media_type="image/gif",
        headers={**_NO_STORE, "Content-Disposition": "inline"},
    )


def _safe_get_send(send_id: str) -> Optional[Dict[str, Any]]:
    try:
        return marketing_tracking.get_send(send_id)
    except Exception:
        return None


# ---------------------------------------------------------------------------
# Click redirect
# ---------------------------------------------------------------------------

@router.get("/c/{send_id}/{link_id}")
async def click(send_id: str, link_id: str, request: Request) -> RedirectResponse:
    """Log the click and forward to the real destination.

    A failure anywhere here still redirects — a reader clicking a button in a
    marketing email must never land on an error page because analytics had a
    bad minute.
    """
    destination = _FALLBACK_REDIRECT
    try:
        link = await asyncio.to_thread(marketing_tracking.get_link, link_id)
        if link and link.get("url"):
            destination = str(link["url"])

        send = await asyncio.to_thread(_safe_get_send, send_id)
        if send and not send.get("is_test"):
            await asyncio.to_thread(
                marketing_tracking.record_event,
                send_id=send_id,
                event_type="click",
                channel=str(send.get("channel") or "email"),
                campaign_id=send.get("campaign_id"),
                step_id=send.get("step_id"),
                contact_id=send.get("contact_id"),
                link_id=link_id,
                url=destination,
                headers=_headers(request),
                ip=_ip(request),
            )
    except Exception:
        _LOG.warning("marketing: click tracking failed for %s", send_id, exc_info=True)

    # 302 rather than 301: a permanent redirect would be cached by the browser
    # and every later click from the same reader would never reach us.
    return RedirectResponse(url=destination, status_code=302, headers=_NO_STORE)


# ---------------------------------------------------------------------------
# Unsubscribe
# ---------------------------------------------------------------------------

@router.get("/u/{token}", response_class=HTMLResponse)
async def unsubscribe_page(token: str) -> HTMLResponse:
    """Confirmation page. Does not unsubscribe — link scanners follow GETs."""
    enrollment = await asyncio.to_thread(_safe_enrollment, token)
    already = bool(enrollment and str(enrollment.get("status")) == "unsubscribed")
    return HTMLResponse(_page(token=token, already=already), headers=_NO_STORE)


@router.post("/u/{token}")
async def unsubscribe_confirm(token: str) -> JSONResponse:
    """The button on the page above, and the RFC 8058 one-click target.

    Always 200, whatever the token: a distinguishable error would turn this
    into an address-enumeration oracle.
    """
    try:
        result = await asyncio.to_thread(marketing_engine.unsubscribe_by_token, token)
    except Exception:
        _LOG.exception("marketing: unsubscribe failed")
        result = {"ok": False}
    return JSONResponse({"ok": True, **{k: v for k, v in result.items() if k != "ok"}}, headers=_NO_STORE)


@router.get("/p/{token}", response_class=HTMLResponse)
async def preferences_page(token: str) -> HTMLResponse:
    """Preference centre. Today it offers the one honest choice we can honour:
    stop everything. A per-campaign toggle would imply we can keep sending the
    others, which is not what somebody clicking 'unsubscribe' means."""
    return await unsubscribe_page(token)


def _safe_enrollment(token: str) -> Optional[Dict[str, Any]]:
    try:
        return marketing_engine.enrollment_for_token(token)
    except Exception:
        return None


def _page(*, token: str, already: bool) -> str:
    heading = "You're unsubscribed" if already else "Unsubscribe from FitFo emails"
    body = (
        "You will not receive any more marketing email from FitFo."
        if already
        else "Confirm below and we will stop sending you marketing email straight away."
    )
    button = (
        ""
        if already
        else (
            '<button id="go" style="margin-top:24px;padding:14px 28px;border:0;border-radius:999px;'
            'background:#ff5a14;color:#fff;font-size:16px;font-weight:700;cursor:pointer">'
            "Unsubscribe</button>"
        )
    )
    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>Unsubscribe · FitFo</title></head>
<body style="margin:0;background:#0a0a0a;color:#f5f5f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif">
<div style="max-width:520px;margin:0 auto;padding:80px 24px;text-align:center">
  <p style="margin:0 0 28px;font-size:13px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:#ff5a14">FitFo</p>
  <h1 id="heading" style="margin:0 0 12px;font-size:28px;line-height:1.25">{heading}</h1>
  <p id="body" style="margin:0;font-size:16px;line-height:1.6;color:#a1a1aa">{body}</p>
  {button}
  <p style="margin:40px 0 0;font-size:13px;color:#71717a">
    Changed your mind? Email <a href="mailto:support@fitfo.app" style="color:#a1a1aa">support@fitfo.app</a>.
  </p>
</div>
<script>
  var go = document.getElementById('go');
  if (go) {{
    go.addEventListener('click', function () {{
      go.disabled = true;
      go.textContent = 'Unsubscribing…';
      fetch('/m/u/{token}', {{ method: 'POST' }})
        .then(function () {{
          document.getElementById('heading').textContent = "You're unsubscribed";
          document.getElementById('body').textContent =
            'You will not receive any more marketing email from FitFo.';
          go.remove();
        }})
        .catch(function () {{
          go.disabled = false;
          go.textContent = 'Try again';
        }});
    }});
  }}
</script>
</body></html>"""
