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
# Each step maps to one canonical event plus any legacy aliases that mean the
# same thing, so historical data isn't lost when event names are renamed. The
# funnel is evaluated in strict order per person (see get_2on1_funnel_summary):
# a later step only counts people who already completed every earlier step, in
# order — so "contact captured" can never exceed "join now clicks".
_FUNNEL_STEPS: list[tuple[str, str, list[str]]] = [
    ("landing_page_opened", "Page views", ["landing_page_opened"]),
    ("join_now_clicked", "“Join now” clicks", ["join_now_clicked", "checkout_cta_clicked"]),
    ("contact_captured", "Contact captured", ["contact_captured", "email_phone_captured"]),
    ("checkout_started", "Checkout started", ["checkout_started"]),
    ("purchase_completed", "Started free trial", ["purchase_completed"]),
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


def _quote_names(names: list[str]) -> str:
    return ", ".join(f"'{n}'" for n in names)


def get_2on1_funnel_summary(
    *, days: int, source: str = "jacob-and-nuno"
) -> dict[str, Any]:
    """Strict ordered conversion funnel for the Jacob & Nuno landing page.

    People are counted with **strict event order**: a person only counts toward
    step N if they fired every earlier step first, in chronological order. This
    is a true funnel — a later step can never exceed an earlier one (fixing the
    old bug where independent per-event counts let "contacts" exceed "clicks").
    Raw event totals are reported alongside for context.
    """
    days_int = max(1, min(int(days), 365))
    # source is an app-controlled slug; keep it to a safe charset regardless.
    safe_source = "".join(
        ch for ch in str(source) if ch.isalnum() or ch in "-_"
    )[:64] or "jacob-and-nuno"

    all_names = sorted({name for step in _FUNNEL_STEPS for name in step[2]})
    in_list = _quote_names(all_names)
    where = (
        f"event IN ({in_list}) "
        f"AND properties.source = '{safe_source}' "
        f"AND timestamp >= now() - INTERVAL {days_int} DAY"
    )

    # Per person, the earliest timestamp they hit each step (NULL if never).
    t_exprs = ", ".join(
        f"min(if(event IN ({_quote_names(step[2])}), timestamp, NULL)) AS t{i}"
        for i, step in enumerate(_FUNNEL_STEPS)
    )
    # Ordered funnel: step i requires t0..ti all present and non-decreasing.
    order_terms: list[str] = []
    for i in range(len(_FUNNEL_STEPS)):
        parts = ["t0 IS NOT NULL"]
        for j in range(1, i + 1):
            parts.append(f"t{j} IS NOT NULL AND t{j} >= t{j - 1}")
        order_terms.append(f"countIf({' AND '.join(parts)}) AS s{i}")
    people_query = (
        f"WITH per_person AS (SELECT person_id, {t_exprs} FROM events "
        f"WHERE {where} GROUP BY person_id) "
        f"SELECT {', '.join(order_terms)} FROM per_person"
    )
    people_rows = _run_hogql(people_query)
    people_row = people_rows[0] if people_rows else []

    def _people_at(index: int) -> int:
        try:
            return int(people_row[index])
        except (IndexError, TypeError, ValueError):
            return 0

    # Raw event totals (not ordered) for the secondary "N events" readout.
    events_rows = _run_hogql(
        f"SELECT event, count() AS events FROM events WHERE {where} GROUP BY event"
    )
    events_by_name: dict[str, int] = {}
    for row in events_rows:
        if len(row) < 2:
            continue
        try:
            events_by_name[str(row[0])] = int(row[1])
        except (TypeError, ValueError):
            events_by_name[str(row[0])] = 0

    top_people = _people_at(0)
    steps: list[dict[str, Any]] = []
    prev_people: int | None = None
    for i, (event, label, aliases) in enumerate(_FUNNEL_STEPS):
        people = _people_at(i)
        events = sum(events_by_name.get(name, 0) for name in aliases)
        from_top = round(people / top_people * 100, 1) if top_people else 0.0
        # Ordered counts are already monotonic; min() is a defensive cap.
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

    paid_people = _people_at(len(_FUNNEL_STEPS) - 1)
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
