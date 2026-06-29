"""Pull a coach's public profile (name, photo, bio) from their social handle.

Used by onboarding so a coach can start by dropping their Instagram / TikTok
handle and have FitFo prefill the rest. Best-effort by design — every path
degrades to ``found: False`` so the coach can just type their details in.

- TikTok  → Apify TikTok profile scraper (``clockworks/tiktok-scraper``, profile mode).
- Instagram → Apify Instagram Profile Scraper (``apify/instagram-profile-scraper``).
  Replaces the old raw OG-tag scrape, which Instagram's login wall usually blocked.
"""

from __future__ import annotations

import logging
import os
import re
from html.parser import HTMLParser
from typing import Any, Dict, List, Optional, Set
from urllib.parse import (
    parse_qsl,
    urlencode,
    urljoin,
    urlparse,
    urlsplit,
    urlunsplit,
)

_LOG = logging.getLogger(__name__)

# Apify config (server-side only — never exposed to the frontend).
_DEFAULT_INSTAGRAM_ACTOR_ID = "apify~instagram-profile-scraper"
_DEFAULT_TIKTOK_ACTOR_ID = "clockworks~tiktok-scraper"
_DEFAULT_APIFY_TIMEOUT_SECONDS = 45.0

_INSTAGRAM_USERNAME_RE = re.compile(r"^[a-zA-Z0-9._]{1,30}$")
_TIKTOK_USERNAME_RE = re.compile(r"^[a-zA-Z0-9._]{1,24}$")

# ─── Link-in-bio extraction ──────────────────────────────────────────────────
# Single-page, best-effort. We only ever fetch the ONE URL the coach provided or
# that came back from their own profile autofill — never recursive crawling.

_LINK_IN_BIO_TIMEOUT_SECONDS = 10.0

# Domain → platform classification for outbound links we recognize.
SOCIAL_DOMAINS: Dict[str, List[str]] = {
    "instagram": ["instagram.com"],
    "tiktok": ["tiktok.com"],
    "youtube": ["youtube.com", "youtu.be"],
    "x": ["x.com", "twitter.com"],
    "threads": ["threads.net"],
    "twitch": ["twitch.tv"],
    "spotify": ["spotify.com"],
    "discord": ["discord.gg", "discord.com"],
    "whop": ["whop.com"],
    "stan": ["stan.store"],
    "beacons": ["beacons.ai"],
    "website": [],
}

# Known link-in-bio hosts we'll follow one hop into.
LINK_IN_BIO_DOMAINS: Set[str] = {
    "linktr.ee",
    "beacons.ai",
    "stan.store",
    "solo.to",
    "hoo.be",
    "bio.site",
    "carrd.co",
    "taplink.cc",
    "lnk.bio",
}

# Tracking params we strip from any extracted link.
_TRACKING_PARAMS = {
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
}

# Hosts that are never the coach's "website" (assets / analytics / the page itself).
_NON_WEBSITE_HOST_HINTS = (
    "gstatic.com",
    "googleapis.com",
    "googletagmanager.com",
    "google-analytics.com",
    "doubleclick.net",
    "cloudflareinsights.com",
    "cloudflare.com",
    "sentry.io",
    "segment.io",
    "segment.com",
    "facebook.com",
    "fbcdn.net",
    "cdn.jsdelivr.net",
    "unpkg.com",
    "schema.org",
    "w3.org",
    "gravatar.com",
)

_URL_RE = re.compile(r'https?://[^\s"\'<>\\)]+')


def _apify_timeout_seconds() -> float:
    raw = (os.environ.get("APIFY_TIMEOUT_SECONDS") or "").strip()
    if not raw:
        return _DEFAULT_APIFY_TIMEOUT_SECONDS
    try:
        value = float(raw)
    except ValueError:
        return _DEFAULT_APIFY_TIMEOUT_SECONDS
    return value if value > 0 else _DEFAULT_APIFY_TIMEOUT_SECONDS


def _instagram_actor_id() -> str:
    return (
        os.environ.get("APIFY_INSTAGRAM_PROFILE_ACTOR_ID") or _DEFAULT_INSTAGRAM_ACTOR_ID
    ).strip() or _DEFAULT_INSTAGRAM_ACTOR_ID


def _tiktok_actor_id() -> str:
    return (
        os.environ.get("APIFY_TIKTOK_PROFILE_ACTOR_ID") or _DEFAULT_TIKTOK_ACTOR_ID
    ).strip() or _DEFAULT_TIKTOK_ACTOR_ID


def _clean_handle(handle: str) -> str:
    h = (handle or "").strip()
    # Accept a full URL or an @handle and reduce to the bare username.
    h = re.sub(r"^https?://(www\.)?(instagram|tiktok)\.com/", "", h, flags=re.I)
    h = h.split("?")[0].split("/")[0]
    return h.lstrip("@").strip()


def _instagram_profile_url(handle: str) -> str:
    return f"https://www.instagram.com/{handle}/"


def _tiktok_profile_url(handle: str) -> str:
    return f"https://www.tiktok.com/@{handle}"


def _first_str(item: Dict[str, Any], *keys: str) -> Optional[str]:
    """First non-empty string value among the given keys (defensive about field names)."""
    for key in keys:
        value = item.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def _first_int(item: Dict[str, Any], *keys: str) -> Optional[int]:
    for key in keys:
        value = item.get(key)
        if isinstance(value, bool):
            continue
        if isinstance(value, int):
            return value
        if isinstance(value, str) and value.strip().isdigit():
            return int(value.strip())
    return None


def _empty(platform: str, handle: str) -> Dict[str, Any]:
    return {
        "found": False,
        "platform": platform,
        "handle": handle,
        "name": None,
        "avatar_url": None,
        "bio": None,
    }


def _empty_instagram(handle: str, reason: str) -> Dict[str, Any]:
    return {
        "found": False,
        "platform": "instagram",
        "handle": handle,
        "name": None,
        "avatar_url": None,
        "bio": None,
        "profile_url": _instagram_profile_url(handle),
        "reason": reason,
    }


def _empty_tiktok(handle: str, reason: str) -> Dict[str, Any]:
    return {
        "found": False,
        "platform": "tiktok",
        "handle": handle,
        "name": None,
        "avatar_url": None,
        "bio": None,
        "profile_url": _tiktok_profile_url(handle),
        "reason": reason,
    }


async def fetch_tiktok_profile_apify(handle: str) -> Dict[str, Any]:
    """Pull a TikTok profile via Apify's TikTok scraper (profile mode).

    Fails softly: missing token, invalid username, timeout, HTTP error, or an
    empty dataset all return ``found: False`` with a ``reason`` so onboarding is
    never blocked.
    """
    clean = _clean_handle(handle)
    if not clean:
        return _empty_tiktok(clean, "invalid_handle")
    if not _TIKTOK_USERNAME_RE.match(clean):
        return _empty_tiktok(clean, "invalid_handle")

    token = (os.environ.get("APIFY_TOKEN") or "").strip()
    if not token:
        _LOG.info("tiktok autofill skipped: APIFY_TOKEN not set")
        return _empty_tiktok(clean, "missing_token")

    actor_id = _tiktok_actor_id()
    url = f"https://api.apify.com/v2/acts/{actor_id}/run-sync-get-dataset-items"
    payload: Dict[str, Any] = {
        "profiles": [clean],
        "resultsPerPage": 1,
        "profileScrapeSections": ["videos"],
        "profileSorting": "latest",
        "excludePinnedPosts": False,
        "shouldDownloadVideos": False,
        "shouldDownloadCovers": False,
        "shouldDownloadSlideshowImages": False,
        "shouldDownloadAvatars": False,
        "shouldDownloadMusicCovers": False,
        "scrapeRelatedVideos": False,
    }

    try:
        import httpx

        timeout = httpx.Timeout(_apify_timeout_seconds(), connect=15.0)
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, params={"token": token}, json=payload)
    except httpx.TimeoutException:
        _LOG.info("tiktok autofill timed out (%s)", clean)
        return _empty_tiktok(clean, "timeout")
    except Exception as exc:  # noqa: BLE001 - best-effort, never block onboarding
        _LOG.info("tiktok autofill request failed (%s): %s", clean, exc)
        return _empty_tiktok(clean, "request_failed")

    if resp.status_code < 200 or resp.status_code >= 300:
        _LOG.info("tiktok autofill http %s (%s)", resp.status_code, clean)
        return _empty_tiktok(clean, f"http_{resp.status_code}")

    try:
        data = resp.json()
    except ValueError:
        return _empty_tiktok(clean, "bad_json")

    item: Optional[Dict[str, Any]] = None
    if isinstance(data, list):
        for raw in data:
            if isinstance(raw, dict):
                item = raw
                break
    elif isinstance(data, dict):
        item = data
    if not item:
        return _empty_tiktok(clean, "no_results")

    # The scraper returns video items; profile fields live on `authorMeta`.
    # Merge so authorMeta wins, then extract defensively from either shape.
    author = item.get("authorMeta")
    merged: Dict[str, Any] = dict(item)
    if isinstance(author, dict):
        merged.update(author)

    name = _first_str(
        merged, "nickName", "nickname", "fullName", "name", "displayName"
    )
    avatar = _first_str(
        merged,
        "avatarLarger",
        "avatarMedium",
        "avatar",
        "profilePicUrlHD",
        "profilePicUrl",
    )
    bio = _first_str(merged, "signature", "biography", "bio", "description")
    username = _first_str(merged, "uniqueId", "username", "userName", "name") or clean
    followers = _first_int(merged, "fans", "followers", "followersCount", "followerCount")
    external_url = _first_str(merged, "bioLink", "externalUrl", "website", "url")

    if not (name or avatar or bio):
        return _empty_tiktok(username, "no_results")

    return {
        "found": True,
        "platform": "tiktok",
        "handle": username,
        "name": name,
        "avatar_url": avatar,
        "bio": bio,
        "profile_url": _tiktok_profile_url(username),
        "followers": followers,
        "external_url": external_url,
    }


async def fetch_instagram_profile_apify(handle: str) -> Dict[str, Any]:
    """Pull an Instagram profile via Apify's Instagram Profile Scraper.

    Fails softly: missing token, invalid username, timeout, HTTP error, or an
    empty dataset all return ``found: False`` with a ``reason`` so onboarding is
    never blocked.
    """
    clean = _clean_handle(handle)
    if not clean:
        return _empty_instagram(clean, "invalid_handle")
    if not _INSTAGRAM_USERNAME_RE.match(clean):
        return _empty_instagram(clean, "invalid_handle")

    token = (os.environ.get("APIFY_TOKEN") or "").strip()
    if not token:
        _LOG.info("instagram autofill skipped: APIFY_TOKEN not set")
        return _empty_instagram(clean, "missing_token")

    actor_id = _instagram_actor_id()
    url = (
        f"https://api.apify.com/v2/acts/{actor_id}/run-sync-get-dataset-items"
    )
    payload = {"usernames": [clean]}

    try:
        import httpx

        timeout = httpx.Timeout(_apify_timeout_seconds(), connect=15.0)
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, params={"token": token}, json=payload)
    except httpx.TimeoutException:
        _LOG.info("instagram autofill timed out (%s)", clean)
        return _empty_instagram(clean, "timeout")
    except Exception as exc:  # noqa: BLE001 - best-effort, never block onboarding
        _LOG.info("instagram autofill request failed (%s): %s", clean, exc)
        return _empty_instagram(clean, "request_failed")

    if resp.status_code < 200 or resp.status_code >= 300:
        _LOG.info("instagram autofill http %s (%s)", resp.status_code, clean)
        return _empty_instagram(clean, f"http_{resp.status_code}")

    try:
        data = resp.json()
    except ValueError:
        return _empty_instagram(clean, "bad_json")

    item: Optional[Dict[str, Any]] = None
    if isinstance(data, list):
        for raw in data:
            if isinstance(raw, dict):
                item = raw
                break
    elif isinstance(data, dict):
        item = data
    if not item:
        return _empty_instagram(clean, "no_results")

    name = _first_str(item, "fullName", "name", "displayName", "full_name")
    avatar = _first_str(
        item, "profilePicUrlHD", "profilePicUrl", "profilePictureUrl", "avatar"
    )
    bio = _first_str(item, "biography", "bio", "signature", "description")
    username = _first_str(item, "username", "userName") or clean
    followers = _first_int(item, "followersCount", "followers", "followerCount")
    following = _first_int(item, "followsCount", "followingCount", "following")
    posts = _first_int(item, "postsCount", "posts", "mediaCount")
    is_private = item.get("private")
    if not isinstance(is_private, bool) and isinstance(item.get("isPrivate"), bool):
        is_private = item.get("isPrivate")
    is_verified = item.get("verified")
    if not isinstance(is_verified, bool) and isinstance(item.get("isVerified"), bool):
        is_verified = item.get("isVerified")
    external_url = _first_str(item, "externalUrl", "website", "url")

    if not (name or avatar or bio):
        return _empty_instagram(username, "no_results")

    return {
        "found": True,
        "platform": "instagram",
        "handle": username,
        "name": name,
        "avatar_url": avatar,
        "bio": bio,
        "profile_url": _instagram_profile_url(username),
        "followers": followers,
        "following_count": following,
        "posts_count": posts,
        "is_private": is_private,
        "is_verified_on_instagram": is_verified,
        "external_url": external_url,
        "raw": item,
    }


# ─── Link-in-bio helpers ─────────────────────────────────────────────────────


class _AnchorParser(HTMLParser):
    """Collect raw href values from <a> tags (stdlib, no extra deps)."""

    def __init__(self) -> None:
        super().__init__()
        self.hrefs: List[str] = []

    def handle_starttag(self, tag: str, attrs: list) -> None:
        if tag.lower() != "a":
            return
        for key, value in attrs:
            if key.lower() == "href" and value:
                self.hrefs.append(value)


def _host_of(url: str) -> str:
    try:
        return (urlparse(url).netloc or "").lower().split("@")[-1].split(":")[0]
    except Exception:  # noqa: BLE001
        return ""


def _domain_matches(host: str, domain: str) -> bool:
    host = host.lower()
    return host == domain or host.endswith("." + domain)


def _normalize_input_url(url: str) -> str:
    """Coaches paste links like ``linktr.ee/name`` without a scheme — assume https
    so the bare host still resolves to a fetchable, valid public URL."""
    candidate = (url or "").strip()
    if not candidate:
        return ""
    if not re.match(r"^[a-z][a-z0-9+.-]*://", candidate, flags=re.I):
        candidate = "https://" + candidate.lstrip("/")
    return candidate


def _is_valid_public_url(url: str) -> bool:
    """Allow only http(s) URLs to public hosts (blocks localhost / private IPs)."""
    try:
        parts = urlparse(url)
    except Exception:  # noqa: BLE001
        return False
    if parts.scheme not in ("http", "https"):
        return False
    host = (parts.netloc or "").lower().split("@")[-1].split(":")[0]
    if not host or "." not in host:
        return False
    if host in ("localhost",) or host.endswith(".local"):
        return False
    if host.startswith(("127.", "10.", "192.168.", "169.254.", "0.")):
        return False
    if host.startswith("172.") and host.split(".")[1:2] and host.split(".")[1].isdigit():
        second = int(host.split(".")[1])
        if 16 <= second <= 31:
            return False
    return True


def _is_link_in_bio_url(url: str) -> bool:
    host = _host_of(url)
    return bool(host) and any(_domain_matches(host, d) for d in LINK_IN_BIO_DOMAINS)


def _strip_tracking(url: str) -> str:
    try:
        parts = urlsplit(url)
        kept = [
            (k, v)
            for k, v in parse_qsl(parts.query, keep_blank_values=True)
            if k.lower() not in _TRACKING_PARAMS
        ]
        # Drop the fragment too — it never carries a meaningful social target.
        return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(kept), ""))
    except Exception:  # noqa: BLE001
        return url


def _classify_link(url: str) -> Optional[str]:
    """Return the social platform key for a URL, or None if it's not a known one."""
    host = _host_of(url)
    if not host:
        return None
    for platform, domains in SOCIAL_DOMAINS.items():
        for domain in domains:
            if _domain_matches(host, domain):
                return platform
    return None


def _normalize_instagram_link(url: str) -> str:
    m = re.search(r"instagram\.com/([^/?#]+)", url, flags=re.I)
    if m:
        handle = m.group(1).strip("/").lstrip("@")
        if handle and handle.lower() not in ("p", "reel", "reels", "explore", "stories", "tv"):
            return f"https://www.instagram.com/{handle}/"
    return _strip_tracking(url)


def _normalize_tiktok_link(url: str) -> str:
    m = re.search(r"tiktok\.com/@?([^/?#]+)", url, flags=re.I)
    if m:
        handle = m.group(1).strip("/").lstrip("@")
        if handle:
            return f"https://www.tiktok.com/@{handle}"
    return _strip_tracking(url)


def _normalize_social_link(platform: str, url: str) -> str:
    if platform == "instagram":
        return _normalize_instagram_link(url)
    if platform == "tiktok":
        return _normalize_tiktok_link(url)
    return _strip_tracking(url)


def _is_youtube_channel(url: str) -> bool:
    """A channel/profile link (vs. a single video / shorts / playlist)."""
    return bool(re.search(r"youtube\.com/(@|c/|channel/|user/)", url, flags=re.I))


def _pick_best_link(platform: str, urls: List[str]) -> str:
    """Choose the most profile-like URL for a platform from its candidates.

    For YouTube we prefer a channel (``/@``, ``/channel/``, ``/c/``, ``/user/``)
    over a one-off video / shorts / playlist link. Other platforms keep the first
    occurrence (already deduped + normalized).
    """
    if platform == "youtube":
        for url in urls:
            if _is_youtube_channel(url):
                return url
    return urls[0]


def _is_probably_website(host: str, base_host: str) -> bool:
    if not host or host == base_host:
        return False
    if any(_domain_matches(host, d) for d in LINK_IN_BIO_DOMAINS):
        return False
    if any(hint in host for hint in _NON_WEBSITE_HOST_HINTS):
        return False
    # Any social domain is handled by its own platform, never as "website".
    for domains in SOCIAL_DOMAINS.values():
        for domain in domains:
            if _domain_matches(host, domain):
                return False
    return True


def _extract_social_links(html: str, source_url: str) -> Dict[str, str]:
    base_host = _host_of(source_url)

    # Anchors are the real outbound buttons; the regex also catches links that
    # link-in-bio SPAs embed in __NEXT_DATA__ / inline script JSON.
    parser = _AnchorParser()
    try:
        parser.feed(html)
    except Exception:  # noqa: BLE001
        pass

    anchor_urls: List[str] = []
    for href in parser.hrefs:
        absolute = urljoin(source_url, href.strip())
        if absolute.startswith("http"):
            anchor_urls.append(absolute)

    embedded_urls: List[str] = []
    for match in _URL_RE.findall(html):
        embedded_urls.append(match)
        if len(embedded_urls) >= 3000:
            break

    result: Dict[str, str] = {}

    # Social platforms: high-precision domain match. Collect all candidates per
    # platform (deduped, normalized) so we can prefer the most profile-like one.
    candidates: Dict[str, List[str]] = {}
    for url in [*anchor_urls, *embedded_urls]:
        platform = _classify_link(url)
        if not platform or platform == "website":
            continue
        normalized = _normalize_social_link(platform, url)
        bucket = candidates.setdefault(platform, [])
        if normalized not in bucket:
            bucket.append(normalized)
    for platform, urls in candidates.items():
        result[platform] = _pick_best_link(platform, urls)

    # Website: only from anchors (real buttons), to avoid asset/CDN noise.
    if "website" not in result:
        for url in anchor_urls:
            if _classify_link(url):
                continue
            host = _host_of(url)
            if _is_probably_website(host, base_host):
                result["website"] = _strip_tracking(url)
                break

    return result


async def fetch_link_in_bio_links(url: str) -> Dict[str, str]:
    """Fetch a single link-in-bio (or website) page and extract public social links.

    Best-effort and bounded: one HTTP GET, ~10s timeout, no recursion. Returns an
    empty dict on any failure so onboarding is never blocked.
    """
    url = _normalize_input_url(url)
    if not _is_valid_public_url(url):
        return {}

    try:
        import httpx

        headers = {
            "User-Agent": (
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
            ),
            "Accept-Language": "en-US,en;q=0.9",
        }
        timeout = httpx.Timeout(_LINK_IN_BIO_TIMEOUT_SECONDS, connect=10.0)
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            resp = await client.get(url, headers=headers)
    except httpx.TimeoutException:
        _LOG.info("link-in-bio fetch timed out (%s)", url)
        return {}
    except Exception as exc:  # noqa: BLE001 - best-effort, never block onboarding
        _LOG.info("link-in-bio fetch failed (%s): %s", url, exc)
        return {}

    if resp.status_code < 200 or resp.status_code >= 300:
        _LOG.info("link-in-bio fetch http %s (%s)", resp.status_code, url)
        return {}

    try:
        return _extract_social_links(resp.text or "", source_url=str(resp.url) or url)
    except Exception as exc:  # noqa: BLE001
        _LOG.info("link-in-bio parse failed (%s): %s", url, exc)
        return {}


async def download_remote_image(url: str, *, max_bytes: int) -> Optional[bytes]:
    """Best-effort: fetch a remote image server-side so we can re-host it.

    Social CDN avatar URLs (``*.cdninstagram.com`` / TikTok) block cross-origin
    hotlinking from the browser and carry expiring signatures, so the raw URL
    can't be shown directly. Downloading them from our backend sidesteps the
    referrer block; the caller then uploads the bytes to our own storage.

    Returns ``None`` (never raises) on any failure so onboarding keeps working.
    """
    if not url or not url.lower().startswith(("http://", "https://")):
        return None
    try:
        import httpx

        timeout = httpx.Timeout(20.0, connect=10.0)
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            resp = await client.get(url)
        if resp.status_code < 200 or resp.status_code >= 300:
            _LOG.info("avatar re-host fetch http %s", resp.status_code)
            return None
        data = resp.content
        if not data or len(data) > max_bytes:
            return None
        return data
    except Exception as exc:  # noqa: BLE001 - best-effort, never block onboarding
        _LOG.info("avatar re-host fetch failed: %s", exc)
        return None


async def fetch_creator_profile(platform: str, handle: str) -> Dict[str, Any]:
    """Best-effort public profile for an Instagram / TikTok handle.

    When the profile autofill surfaces a link-in-bio ``external_url`` (Linktree,
    Beacons, Stan, …), we follow that single page and attach any public social
    links we find as ``suggested_social_links`` for the coach to review.
    """
    plat = (platform or "").strip().lower()
    clean = _clean_handle(handle)
    if plat == "instagram":
        result = await fetch_instagram_profile_apify(clean)
    elif plat == "tiktok":
        result = await fetch_tiktok_profile_apify(clean)
    else:
        return _empty(plat, clean)

    result.setdefault("suggested_social_links", {})

    external_url = result.get("external_url")
    if (
        result.get("found")
        and isinstance(external_url, str)
        and _is_link_in_bio_url(external_url)
    ):
        suggestions = await fetch_link_in_bio_links(external_url)
        if suggestions:
            result["suggested_social_links"] = suggestions

    return result
