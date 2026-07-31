"""Open, click, and read-time tracking, plus the geo/device breakdown.

WHAT IS AND IS NOT MEASURABLE
-----------------------------
Email analytics are estimates, and this module is explicit about which parts
are solid:

  * **Delivered / bounced / complained** — solid. Comes from Resend's webhook.
  * **Clicks** — solid. Every link is rewritten to a redirect we own, so a
    click is a real HTTP request from a real reader.
  * **Opens** — approximate. A tracking pixel only fires if images load. Apple
    Mail Privacy Protection and Gmail's image cache fetch it themselves,
    inflating opens and hiding the reader's device and location. Those are
    flagged ``is_proxy`` so every report can exclude them instead of quietly
    averaging a machine's behaviour in with a human's.
  * **Read time** — approximate, and only for non-proxied opens. The pixel is
    streamed slowly (a byte at a time, up to a cap); the client holds the
    connection open while the message is on screen and drops it when the reader
    moves on. That elapsed time is the industry-standard read-time estimate.
    It is not available at all for proxied opens, which is exactly why the two
    are reported separately.

IP addresses are resolved to a coarse location and then **hashed, not stored**.
The raw address has no downstream use once the country is known, so keeping it
would be retaining personal data for nothing.
"""

from __future__ import annotations

import hashlib
import logging
import os
import re
import time
from typing import Any, Dict, Iterator, List, Optional, Tuple

from app.services import marketing_db as mdb
from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

# A 1x1 transparent GIF. Served for every open, tracked or not.
PIXEL_GIF = (
    b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01"
    b"\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;"
)

# Read-time measurement streams the image and then holds the connection open.
# It cannot do that by yielding empty chunks: in HTTP/1.1 chunked encoding a
# zero-length chunk IS the end-of-message marker, so a keepalive has to carry
# real bytes. GIF comment extensions are the way to send bytes that every
# decoder ignores — they are legal between the image data and the trailer, so
# the pixel still parses whether the reader stays or leaves.
PIXEL_GIF_BODY = PIXEL_GIF[:-1]
PIXEL_GIF_TRAILER = PIXEL_GIF[-1:]
# 0x21 0xFE = comment extension, one 8-byte sub-block, 0x00 terminator.
PIXEL_KEEPALIVE = b"\x21\xFE\x08" + b"        " + b"\x00"

# Salt for IP hashing. Rotating it makes historical hashes uncomparable, which
# is fine — they exist only to spot "same reader opened twice", never to
# re-identify anybody.
_IP_SALT_ENV = "MARKETING_IP_SALT"


def _api_base() -> str:
    raw = (
        os.environ.get("PUBLIC_API_URL")
        or os.environ.get("API_PUBLIC_URL")
        or os.environ.get("NEXT_PUBLIC_API_URL")
        or "https://api.fitfo.app"
    ).strip()
    return raw.rstrip("/")


# ---------------------------------------------------------------------------
# URL builders
# ---------------------------------------------------------------------------

def pixel_url(send_id: str) -> str:
    return f"{_api_base()}/m/o/{send_id}.gif"


def click_url(send_id: str, link_id: str) -> str:
    return f"{_api_base()}/m/c/{send_id}/{link_id}"


def unsubscribe_url(token: str) -> str:
    return f"{_api_base()}/m/u/{token}"


def preferences_url(token: str) -> str:
    return f"{_api_base()}/m/p/{token}"


# ---------------------------------------------------------------------------
# Link registry
# ---------------------------------------------------------------------------

def ensure_link(
    *, campaign_id: Optional[str], step_id: Optional[str], url: str, label: Optional[str] = None
) -> Optional[str]:
    """Register a destination and return its id, so clicks aggregate per link."""
    clean = (url or "").strip()
    if not clean.startswith(("http://", "https://")):
        return None
    supa = get_supabase()
    try:
        existing = (
            supa.table(mdb.T_LINKS)
            .select("id")
            .eq("step_id", step_id)
            .eq("url", clean)
            .limit(1)
            .execute()
            .data
            or []
        ) if step_id else []
        if existing:
            return str(existing[0]["id"])
        created = (
            supa.table(mdb.T_LINKS)
            .insert(
                {
                    "campaign_id": campaign_id,
                    "step_id": step_id,
                    "url": clean,
                    "label": mdb.truncate(label, 200),
                }
            )
            .execute()
            .data
            or []
        )
        return str(created[0]["id"]) if created else None
    except Exception:
        _LOG.warning("marketing: could not register link %s", clean, exc_info=True)
        return None


def get_link(link_id: str) -> Optional[Dict[str, Any]]:
    return mdb.fetch_one(mdb.T_LINKS, "id, url, campaign_id, step_id", filters=[("eq", "id", link_id)])


# ---------------------------------------------------------------------------
# Client fingerprinting
# ---------------------------------------------------------------------------

# Substring -> (client name, is a privacy proxy). Order matters: the proxy
# checks have to win over the generic browser strings they contain.
_CLIENT_SIGNATURES: Tuple[Tuple[str, str, bool], ...] = (
    ("googleimageproxy", "Gmail (image proxy)", True),
    ("ggpht.com", "Gmail (image proxy)", True),
    ("yahoomailproxy", "Yahoo Mail (proxy)", True),
    ("outlook-ios", "Outlook mobile", False),
    ("microsoft office", "Outlook", False),
    ("outlook", "Outlook", False),
    ("thunderbird", "Thunderbird", False),
    ("superhuman", "Superhuman", False),
    ("applewebkit", "Apple Mail", False),
    ("chrome", "Chrome", False),
    ("firefox", "Firefox", False),
    ("safari", "Safari", False),
)

_OS_SIGNATURES: Tuple[Tuple[str, str], ...] = (
    ("iphone", "iOS"),
    ("ipad", "iPadOS"),
    ("android", "Android"),
    ("mac os x", "macOS"),
    ("macintosh", "macOS"),
    ("windows", "Windows"),
    ("linux", "Linux"),
)


def parse_user_agent(user_agent: Optional[str]) -> Dict[str, Any]:
    """Coarse client/OS/device split, plus the privacy-proxy flag.

    Apple's Mail Privacy Protection does not announce itself in the UA — it
    proxies through Apple infrastructure with a plain Mail UA. It is inferred
    later from the network fingerprint instead; see :func:`_looks_like_apple_mpp`.
    """
    raw = (user_agent or "").strip()
    low = raw.lower()

    client = None
    is_proxy = False
    for needle, name, proxy in _CLIENT_SIGNATURES:
        if needle in low:
            client, is_proxy = name, proxy
            break

    os_name = next((name for needle, name in _OS_SIGNATURES if needle in low), None)

    if "ipad" in low or "tablet" in low:
        device = "tablet"
    elif any(n in low for n in ("iphone", "android", "mobile")):
        device = "mobile"
    elif os_name in ("macOS", "Windows", "Linux"):
        device = "desktop"
    else:
        device = None

    return {
        "client_name": client,
        "os_name": os_name,
        "device_type": device,
        "is_proxy": is_proxy,
        "user_agent": mdb.truncate(raw, 400),
    }


def _looks_like_apple_mpp(headers: Dict[str, str], user_agent: str) -> bool:
    """Apple Mail Privacy Protection prefetch heuristic.

    MPP fetches every image the moment a message arrives, from an Apple relay,
    with a Mail user agent and no referrer. It is not perfectly detectable —
    this catches the common shape so those opens can be excluded from read-time
    and geography rather than being reported as a person in Cupertino.
    """
    low = (user_agent or "").lower()
    if "applewebkit" not in low or "mobile/" not in low:
        return False
    forwarded = (headers.get("x-forwarded-for") or "").lower()
    return "mask" in forwarded or bool(headers.get("x-apple-request-uuid"))


def hash_ip(ip: Optional[str]) -> Optional[str]:
    address = (ip or "").strip()
    if not address:
        return None
    salt = (os.environ.get(_IP_SALT_ENV) or "fitfo-marketing").encode("utf-8")
    return hashlib.sha256(salt + address.encode("utf-8")).hexdigest()[:32]


def client_ip(headers: Dict[str, str], fallback: Optional[str] = None) -> Optional[str]:
    forwarded = (headers.get("x-forwarded-for") or "").split(",")[0].strip()
    return forwarded or (headers.get("x-real-ip") or "").strip() or fallback


# ---------------------------------------------------------------------------
# Geography
# ---------------------------------------------------------------------------

# CDN/proxy headers that already carry a country, in preference order. Free,
# instant, and no recipient IP leaves our infrastructure.
_GEO_HEADERS = (
    ("cf-ipcountry", "country"),
    ("x-vercel-ip-country", "country"),
    ("x-geo-country", "country"),
    ("x-country-code", "country"),
)
_GEO_REGION_HEADERS = ("cf-region", "x-vercel-ip-country-region", "x-geo-region")
_GEO_CITY_HEADERS = ("cf-ipcity", "x-vercel-ip-city", "x-geo-city")

_geo_cache: Dict[str, Tuple[float, Dict[str, Any]]] = {}
_GEO_CACHE_TTL = 6 * 60 * 60


def resolve_geo(headers: Dict[str, str], ip: Optional[str]) -> Dict[str, Any]:
    """Country/region/city for a request.

    Header-derived geography is always used when present. An IP lookup only
    happens when ``MARKETING_GEOIP_URL`` is configured **and** geo tracking is
    on — sending recipient IP addresses to a third-party lookup service is a
    decision an operator makes deliberately, not a default.
    """
    out: Dict[str, Any] = {"country": None, "region": None, "city": None}

    for header, _ in _GEO_HEADERS:
        value = (headers.get(header) or "").strip().upper()
        if value and value not in ("XX", "T1"):
            out["country"] = value[:2]
            break
    for header in _GEO_REGION_HEADERS:
        value = (headers.get(header) or "").strip()
        if value:
            out["region"] = mdb.truncate(value, 100)
            break
    for header in _GEO_CITY_HEADERS:
        value = (headers.get(header) or "").strip()
        if value:
            out["city"] = mdb.truncate(value, 100)
            break

    if out["country"]:
        return out

    settings = mdb.get_settings()
    endpoint = (os.environ.get("MARKETING_GEOIP_URL") or "").strip()
    if not endpoint or not settings.get("geo_tracking_enabled") or not ip:
        return out

    cached = _geo_cache.get(ip)
    if cached and time.time() - cached[0] < _GEO_CACHE_TTL:
        return dict(cached[1])

    try:
        import httpx

        response = httpx.get(endpoint.replace("{ip}", ip), timeout=2.5)
        if response.status_code < 400:
            data = response.json()
            out = {
                "country": mdb.truncate(
                    (data.get("country_code") or data.get("country") or ""), 2
                ),
                "region": mdb.truncate(data.get("region") or data.get("region_name"), 100),
                "city": mdb.truncate(data.get("city"), 100),
            }
            _geo_cache[ip] = (time.time(), dict(out))
    except Exception:
        _LOG.debug("marketing: geoip lookup failed", exc_info=True)
    return out


# ---------------------------------------------------------------------------
# Event recording
# ---------------------------------------------------------------------------

def record_event(
    *,
    send_id: Optional[str],
    event_type: str,
    channel: str = "email",
    campaign_id: Optional[str] = None,
    step_id: Optional[str] = None,
    contact_id: Optional[str] = None,
    link_id: Optional[str] = None,
    url: Optional[str] = None,
    headers: Optional[Dict[str, str]] = None,
    ip: Optional[str] = None,
    dwell_ms: Optional[int] = None,
    meta: Optional[Dict[str, Any]] = None,
) -> None:
    """Append one analytics event and keep the send's rollups in step.

    Never raises: losing an analytics row must not turn into a 500 on a
    tracking pixel, which would show up as a broken image in somebody's inbox.
    """
    try:
        head = {k.lower(): v for k, v in (headers or {}).items()}
        agent = parse_user_agent(head.get("user-agent"))
        if not agent["is_proxy"] and _looks_like_apple_mpp(head, head.get("user-agent") or ""):
            agent["is_proxy"] = True
            agent["client_name"] = agent["client_name"] or "Apple Mail (privacy proxy)"

        geo = resolve_geo(head, ip) if event_type in ("open", "click", "read_time") else {}

        row: Dict[str, Any] = {
            "send_id": send_id,
            "campaign_id": campaign_id,
            "step_id": step_id,
            "contact_id": contact_id,
            "link_id": link_id,
            "channel": channel,
            "type": event_type,
            "url": mdb.truncate(url, 1000),
            "ip_hash": hash_ip(ip),
            "user_agent": agent["user_agent"],
            "device_type": agent["device_type"],
            "os_name": agent["os_name"],
            "client_name": agent["client_name"],
            "is_proxy": bool(agent["is_proxy"]),
            "country": geo.get("country"),
            "region": geo.get("region"),
            "city": geo.get("city"),
            "dwell_ms": dwell_ms,
            "meta": meta or {},
        }
        get_supabase().table(mdb.T_EVENTS).insert(row).execute()
        if send_id:
            _bump_send_rollup(send_id, event_type, dwell_ms=dwell_ms)
    except Exception:
        _LOG.warning("marketing: could not record %s event", event_type, exc_info=True)


def _bump_send_rollup(send_id: str, event_type: str, *, dwell_ms: Optional[int] = None) -> None:
    """Maintain the denormalised counters on marketing_sends."""
    if event_type not in ("open", "click", "delivered", "bounce", "read_time"):
        return
    supa = get_supabase()
    row = mdb.fetch_one(
        mdb.T_SENDS,
        "id, status, open_count, click_count, first_open_at, first_click_at, read_ms",
        filters=[("eq", "id", send_id)],
    )
    if not row:
        return
    now = mdb.utc_now_iso()
    patch: Dict[str, Any] = {"updated_at": now}

    if event_type == "open":
        patch["open_count"] = int(row.get("open_count") or 0) + 1
        patch["last_open_at"] = now
        if not row.get("first_open_at"):
            patch["first_open_at"] = now
    elif event_type == "click":
        patch["click_count"] = int(row.get("click_count") or 0) + 1
        if not row.get("first_click_at"):
            patch["first_click_at"] = now
    elif event_type == "delivered":
        patch["status"] = "delivered"
        patch["delivered_at"] = now
    elif event_type == "bounce":
        patch["status"] = "bounced"
    elif event_type == "read_time" and dwell_ms:
        # Keep the longest observed read — a reader who opens twice read it for
        # the longer of the two, not the sum, and not the last.
        patch["read_ms"] = max(int(row.get("read_ms") or 0), int(dwell_ms))

    supa.table(mdb.T_SENDS).update(patch).eq("id", send_id).execute()


def get_send(send_id: str) -> Optional[Dict[str, Any]]:
    return mdb.fetch_one(
        mdb.T_SENDS,
        "id, campaign_id, step_id, contact_id, channel, recipient, is_test, status",
        filters=[("eq", "id", send_id)],
    )


# ---------------------------------------------------------------------------
# Read-time pixel
# ---------------------------------------------------------------------------

def record_read_time(
    *,
    send_id: str,
    elapsed_ms: int,
    headers: Optional[Dict[str, str]] = None,
    ip: Optional[str] = None,
) -> None:
    """Store a completed read-time measurement.

    Sub-second holds are almost always a proxy prefetch rather than a person,
    so they are dropped instead of dragging the average toward zero.
    """
    if elapsed_ms < 1000:
        return
    send = get_send(send_id)
    if not send:
        return
    record_event(
        send_id=send_id,
        event_type="read_time",
        channel=str(send.get("channel") or "email"),
        campaign_id=send.get("campaign_id"),
        step_id=send.get("step_id"),
        contact_id=send.get("contact_id"),
        headers=headers,
        ip=ip,
        dwell_ms=int(elapsed_ms),
    )


# ---------------------------------------------------------------------------
# Provider webhooks
# ---------------------------------------------------------------------------

_RESEND_EVENT_MAP = {
    "email.delivered": "delivered",
    "email.bounced": "bounce",
    "email.complained": "complaint",
    "email.delivery_delayed": None,
    "email.opened": None,   # our own pixel is canonical; see module docstring
    "email.clicked": None,  # our own redirect is canonical
}


def apply_provider_event(
    *, provider_message_id: str, event_type: str, meta: Optional[Dict[str, Any]] = None
) -> bool:
    """Apply a Resend delivery event to the matching send.

    Opens and clicks from the provider are deliberately ignored: we already
    count those ourselves, and taking both would double every number on the
    dashboard.
    """
    mapped = _RESEND_EVENT_MAP.get(event_type)
    if not mapped or not provider_message_id:
        return False
    send = mdb.fetch_one(
        mdb.T_SENDS,
        "id, campaign_id, step_id, contact_id, channel, recipient",
        filters=[("eq", "provider_message_id", provider_message_id)],
    )
    if not send:
        return False

    record_event(
        send_id=str(send["id"]),
        event_type=mapped,
        channel=str(send.get("channel") or "email"),
        campaign_id=send.get("campaign_id"),
        step_id=send.get("step_id"),
        contact_id=send.get("contact_id"),
        meta=meta,
    )

    if mapped in ("bounce", "complaint"):
        # A hard bounce or a spam complaint is a permanent suppression: keeping
        # it on the list burns sender reputation for every other campaign.
        from app.services import marketing_contacts

        marketing_contacts.mark_unsubscribed(
            contact_id=str(send["contact_id"]) if send.get("contact_id") else None,
            email=str(send.get("recipient") or ""),
            channel="email",
            reason=f"resend:{event_type}",
        )
    return True


def apply_sms_delivery(*, provider_message_id: str, status: str, error: Optional[str] = None) -> bool:
    """Apply a Telnyx delivery receipt to a marketing send."""
    if not provider_message_id:
        return False
    send = mdb.fetch_one(
        mdb.T_SENDS,
        "id, campaign_id, step_id, contact_id",
        filters=[("eq", "provider_message_id", provider_message_id)],
    )
    if not send:
        return False
    patch: Dict[str, Any] = {"status": status, "updated_at": mdb.utc_now_iso()}
    if status == "delivered":
        patch["delivered_at"] = mdb.utc_now_iso()
    if error:
        patch["error"] = mdb.truncate(error, 500)
    get_supabase().table(mdb.T_SENDS).update(patch).eq("id", send["id"]).execute()
    record_event(
        send_id=str(send["id"]),
        event_type="delivered" if status == "delivered" else "failed",
        channel="sms",
        campaign_id=send.get("campaign_id"),
        step_id=send.get("step_id"),
        contact_id=send.get("contact_id"),
        meta={"error": error} if error else None,
    )
    return True
