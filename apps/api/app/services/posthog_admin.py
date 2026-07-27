"""Read-only PostHog aggregation used by the internal admin data hub."""

from __future__ import annotations

import json
import os
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx

_MAX_EVENTS = 5_000
_PAGE_SIZE = 100


class PostHogAdminNotConfiguredError(RuntimeError):
    def __init__(self, missing: list[str]) -> None:
        self.missing = missing
        super().__init__(f"Missing PostHog admin configuration: {', '.join(missing)}")


def _project_id() -> str:
    explicit = (os.environ.get("POSTHOG_PROJECT_ID") or "").strip()
    if explicit:
        return explicit

    project_url = (os.environ.get("POSTHOG_PROJECT_URL") or "").strip()
    parts = [part for part in urlparse(project_url).path.split("/") if part]
    if "project" in parts:
        index = parts.index("project")
        if index + 1 < len(parts):
            return parts[index + 1]
    return ""


def _api_host() -> str:
    explicit = (os.environ.get("POSTHOG_API_HOST") or "").strip().rstrip("/")
    if explicit:
        return explicit

    ingestion_host = (os.environ.get("POSTHOG_HOST") or "").strip().rstrip("/")
    parsed = urlparse(ingestion_host)
    hostname = parsed.hostname or ""
    if hostname.endswith(".i.posthog.com"):
        hostname = hostname.replace(".i.posthog.com", ".posthog.com")
        port = f":{parsed.port}" if parsed.port else ""
        return f"{parsed.scheme or 'https'}://{hostname}{port}"
    return ingestion_host


def _config() -> tuple[str, str, str]:
    personal_api_key = (os.environ.get("POSTHOG_PERSONAL_API_KEY") or "").strip()
    project_id = _project_id()
    api_host = _api_host()
    missing: list[str] = []
    if not personal_api_key:
        missing.append("POSTHOG_PERSONAL_API_KEY")
    if not project_id:
        missing.append("POSTHOG_PROJECT_ID")
    if not api_host:
        missing.append("POSTHOG_API_HOST")
    if missing:
        raise PostHogAdminNotConfiguredError(missing)
    return personal_api_key, project_id, api_host


def _elements(properties: dict[str, Any]) -> list[dict[str, Any]]:
    raw = properties.get("$elements")
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            return []
    if not isinstance(raw, list):
        return []
    return [item for item in raw if isinstance(item, dict)]


def _clean_label(value: Any) -> str:
    if not isinstance(value, (str, int, float)):
        return ""
    return " ".join(str(value).split())[:120]


def _button_label(properties: dict[str, Any]) -> str:
    elements = _elements(properties)
    label_keys = (
        "attr__testID",
        "attr__ph-label",
        "attr__accessibilityLabel",
        "attr__aria-label",
        "$el_text",
        "text",
        "attr__children",
    )
    for key in label_keys:
        for element in elements:
            label = _clean_label(element.get(key))
            if label:
                return label
    for element in elements:
        tag_name = _clean_label(element.get("tag_name"))
        if tag_name:
            return tag_name
    return "Unlabeled touch"


def _screen_name(properties: dict[str, Any]) -> str:
    for key in ("screen_name", "$screen_name", "active_tab", "$pathname"):
        value = _clean_label(properties.get(key))
        if value:
            return value
    current_url = _clean_label(properties.get("$current_url"))
    if current_url:
        return urlparse(current_url).path or current_url
    return "unknown"


def _event_timestamp(event: dict[str, Any]) -> str:
    value = event.get("timestamp")
    return value if isinstance(value, str) else ""


def _fetch_autocapture_events(days: int) -> tuple[list[dict[str, Any]], bool]:
    personal_api_key, project_id, api_host = _config()
    endpoint = f"{api_host}/api/projects/{project_id}/events/"
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    params: dict[str, Any] | None = {
        "event": "$autocapture",
        "after": cutoff.isoformat(),
        "limit": _PAGE_SIZE,
    }
    headers = {"Authorization": f"Bearer {personal_api_key}"}
    events: list[dict[str, Any]] = []
    next_url: str | None = endpoint

    with httpx.Client(timeout=15.0) as client:
        while next_url and len(events) < _MAX_EVENTS:
            response = client.get(next_url, headers=headers, params=params)
            response.raise_for_status()
            payload = response.json()
            page = payload.get("results") if isinstance(payload, dict) else None
            if isinstance(page, list):
                events.extend(item for item in page if isinstance(item, dict))

            raw_next = payload.get("next") if isinstance(payload, dict) else None
            if not isinstance(raw_next, str) or not raw_next:
                next_url = None
                continue
            candidate = urljoin(api_host, raw_next)
            if urlparse(candidate).netloc != urlparse(api_host).netloc:
                next_url = None
                continue
            next_url = candidate
            params = None

    truncated = len(events) >= _MAX_EVENTS and next_url is not None
    return events[:_MAX_EVENTS], truncated


# ---------------------------------------------------------------------------
# 2:1 coaching landing-page conversion funnel (jacob-and-nuno).
#
# Each PostHog event below is fired from TwoOnOnePresale.tsx with a `source`
# property equal to the page slug, so we can measure the live funnel end to end:
#   view → Join now click → contact captured → checkout opened → paid.
# ---------------------------------------------------------------------------
_FUNNEL_STEPS: list[tuple[str, str]] = [
    ("landing_page_opened", "Page views"),
    ("checkout_cta_clicked", "“Join now” clicks"),
    ("email_phone_captured", "Contact captured"),
    ("checkout_started", "Checkout started"),
    ("purchase_completed", "Started free trial"),
]


def _run_hogql(query: str) -> list[list[Any]]:
    """Execute a HogQL query and return raw result rows. Never paginates."""
    personal_api_key, project_id, api_host = _config()
    endpoint = f"{api_host}/api/projects/{project_id}/query/"
    headers = {"Authorization": f"Bearer {personal_api_key}"}
    body = {"query": {"kind": "HogQLQuery", "query": query}}
    with httpx.Client(timeout=30.0) as client:
        response = client.post(endpoint, headers=headers, json=body)
        response.raise_for_status()
        payload = response.json()
    results = payload.get("results") if isinstance(payload, dict) else None
    if not isinstance(results, list):
        return []
    return [row for row in results if isinstance(row, list)]


def get_2on1_funnel_summary(
    *, days: int, source: str = "jacob-and-nuno"
) -> dict[str, Any]:
    """Conversion funnel for the Jacob & Nuno 2:1 landing page over ``days``.

    Counts total events and unique people per funnel step, filtered to the
    page's ``source`` attribution. Conversion rates are computed step to step
    and versus the top of the funnel so the admin tab can render drop-off.
    """
    days_int = max(1, min(int(days), 365))
    # source is an app-controlled slug; keep it to a safe charset regardless.
    safe_source = "".join(
        ch for ch in str(source) if ch.isalnum() or ch in "-_"
    )[:64] or "jacob-and-nuno"
    event_names = ", ".join(f"'{name}'" for name, _ in _FUNNEL_STEPS)
    query = (
        "SELECT event, count() AS events, count(DISTINCT person_id) AS people "
        "FROM events "
        f"WHERE event IN ({event_names}) "
        f"AND properties.source = '{safe_source}' "
        f"AND timestamp >= now() - INTERVAL {days_int} DAY "
        "GROUP BY event"
    )
    rows = _run_hogql(query)
    counts: dict[str, dict[str, int]] = {}
    for row in rows:
        if len(row) < 3:
            continue
        event = str(row[0])
        try:
            counts[event] = {"events": int(row[1]), "people": int(row[2])}
        except (TypeError, ValueError):
            counts[event] = {"events": 0, "people": 0}

    top_people = counts.get(_FUNNEL_STEPS[0][0], {}).get("people", 0)
    steps: list[dict[str, Any]] = []
    prev_people: int | None = None
    for event, label in _FUNNEL_STEPS:
        people = counts.get(event, {}).get("people", 0)
        events = counts.get(event, {}).get("events", 0)
        from_top = round(people / top_people * 100, 1) if top_people else 0.0
        # Clamp at 100%: a real funnel never grows step to step, but a newly
        # instrumented mid-funnel step (no history yet) can momentarily make a
        # later step look larger. Cap so the UI never shows an impossible rate.
        from_prev = (
            round(min(people / prev_people, 1.0) * 100, 1)
            if prev_people
            else (100.0 if people else 0.0)
        )
        steps.append(
            {
                "event": event,
                "label": label,
                "events": events,
                "people": people,
                "conversion_from_top": from_top,
                "conversion_from_prev": from_prev,
            }
        )
        prev_people = people

    paid_people = counts.get("purchase_completed", {}).get("people", 0)
    return {
        "configured": True,
        "days": days_int,
        "source": safe_source,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "steps": steps,
        "totals": {
            "views": top_people,
            "trials_started": paid_people,
            "view_to_trial_pct": (
                round(paid_people / top_people * 100, 1) if top_people else 0.0
            ),
        },
        "missing_config": [],
    }


def get_button_tap_summary(*, days: int, limit: int) -> dict[str, Any]:
    events, truncated = _fetch_autocapture_events(days)
    groups: dict[tuple[str, str], dict[str, Any]] = defaultdict(
        lambda: {"taps": 0, "users": set(), "last_tapped_at": ""}
    )
    all_users: set[str] = set()

    for event in events:
        properties = event.get("properties")
        if not isinstance(properties, dict):
            properties = {}
        key = (_button_label(properties), _screen_name(properties))
        group = groups[key]
        group["taps"] += 1
        distinct_id = _clean_label(
            event.get("distinct_id") or properties.get("distinct_id")
        )
        if distinct_id:
            group["users"].add(distinct_id)
            all_users.add(distinct_id)
        timestamp = _event_timestamp(event)
        if timestamp > group["last_tapped_at"]:
            group["last_tapped_at"] = timestamp

    rows = [
        {
            "button": button,
            "screen": screen,
            "taps": values["taps"],
            "unique_users": len(values["users"]),
            "last_tapped_at": values["last_tapped_at"] or None,
        }
        for (button, screen), values in groups.items()
    ]
    rows.sort(
        key=lambda row: (row["taps"], row["unique_users"], row["last_tapped_at"] or ""),
        reverse=True,
    )

    return {
        "configured": True,
        "days": days,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "truncated": truncated,
        "totals": {
            "taps": len(events),
            "unique_users": len(all_users),
            "buttons": len(groups),
        },
        "rows": rows[:limit],
        "missing_config": [],
    }
