"""Pull a coach's public profile (name, photo, bio) from their social handle.

Used by onboarding so a coach can start by dropping their Instagram / TikTok
handle and have FitFo prefill the rest. Best-effort by design — every path
degrades to ``found: False`` so the coach can just type their details in.

- TikTok  → reuses the existing Apify scraper (reliable; needs APIFY_TOKEN).
- Instagram → best-effort Open Graph scrape of the public page (often blocked
  by Instagram's login wall, so treat misses as normal).
"""

from __future__ import annotations

import logging
import re
from typing import Any, Dict, Optional

_LOG = logging.getLogger(__name__)


def _clean_handle(handle: str) -> str:
    h = (handle or "").strip()
    # Accept a full URL or an @handle and reduce to the bare username.
    h = re.sub(r"^https?://(www\.)?(instagram|tiktok)\.com/", "", h, flags=re.I)
    h = h.split("?")[0].split("/")[0]
    return h.lstrip("@").strip()


def _empty(platform: str, handle: str) -> Dict[str, Any]:
    return {
        "found": False,
        "platform": platform,
        "handle": handle,
        "name": None,
        "avatar_url": None,
        "bio": None,
    }


async def _fetch_tiktok(handle: str) -> Dict[str, Any]:
    out = _empty("tiktok", handle)
    try:
        from app.services import apify_tiktok_profile

        items = await apify_tiktok_profile.fetch_profile_videos(
            handle, results_per_page=1, timeout_sec=60.0
        )
    except Exception as exc:  # noqa: BLE001 - best-effort
        _LOG.info("tiktok profile fetch failed (%s): %s", handle, exc)
        return out

    author: Optional[Dict[str, Any]] = None
    for item in items:
        meta = item.get("authorMeta")
        if isinstance(meta, dict):
            author = meta
            break
    if not author:
        return out

    name = author.get("nickName") or author.get("nickname")
    avatar = author.get("avatar") or author.get("avatarLarger") or author.get("avatarMedium")
    bio = author.get("signature")
    out.update(
        {
            "found": bool(name or avatar),
            "name": (name or None),
            "avatar_url": (avatar or None),
            "bio": (bio or None),
        }
    )
    return out


def _meta_content(html: str, *patterns: str) -> Optional[str]:
    for prop in patterns:
        # property="og:title" content="..."  (either attribute order)
        m = re.search(
            rf'<meta[^>]+(?:property|name)=["\']{re.escape(prop)}["\'][^>]*content=["\']([^"\']+)["\']',
            html,
            flags=re.I,
        )
        if not m:
            m = re.search(
                rf'<meta[^>]+content=["\']([^"\']+)["\'][^>]*(?:property|name)=["\']{re.escape(prop)}["\']',
                html,
                flags=re.I,
            )
        if m:
            return m.group(1).strip()
    return None


async def _fetch_instagram(handle: str) -> Dict[str, Any]:
    out = _empty("instagram", handle)
    url = f"https://www.instagram.com/{handle}/"
    try:
        import httpx

        headers = {
            "User-Agent": (
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
            ),
            "Accept-Language": "en-US,en;q=0.9",
        }
        async with httpx.AsyncClient(timeout=httpx.Timeout(15.0), follow_redirects=True) as client:
            resp = await client.get(url, headers=headers)
        if resp.status_code != 200:
            return out
        html = resp.text or ""
    except Exception as exc:  # noqa: BLE001 - best-effort
        _LOG.info("instagram profile fetch failed (%s): %s", handle, exc)
        return out

    title = _meta_content(html, "og:title")
    avatar = _meta_content(html, "og:image")
    desc = _meta_content(html, "og:description")

    # og:title looks like "Name (@handle) • Instagram photos and videos".
    name: Optional[str] = None
    if title:
        name = re.split(r"\s*\(@", title)[0].strip() or None
        if name and name.lower().startswith("instagram"):
            name = None

    out.update(
        {
            "found": bool(name or avatar),
            "name": name,
            "avatar_url": (avatar or None),
            "bio": (desc or None),
        }
    )
    return out


async def fetch_creator_profile(platform: str, handle: str) -> Dict[str, Any]:
    """Best-effort public profile for an Instagram / TikTok handle."""
    plat = (platform or "").strip().lower()
    clean = _clean_handle(handle)
    if not clean:
        return _empty(plat or "tiktok", "")
    if plat == "tiktok":
        return await _fetch_tiktok(clean)
    if plat == "instagram":
        return await _fetch_instagram(clean)
    return _empty(plat, clean)
