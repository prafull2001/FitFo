"""Read-only PostHog aggregation used by the internal admin data hub."""

from __future__ import annotations

import json
import os
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx

_MAX_EVENTS = 5_000
_PAGE_SIZE = 100
# Keep admin summaries inside serverless/proxy timeouts (PostHog pagination can be slow).
_MAX_FETCH_SECONDS = 25.0
_REQUEST_TIMEOUT_SECONDS = 10.0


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

    started = time.monotonic()
    truncated = False
    with httpx.Client(timeout=_REQUEST_TIMEOUT_SECONDS) as client:
        while next_url and len(events) < _MAX_EVENTS:
            if time.monotonic() - started > _MAX_FETCH_SECONDS:
                truncated = True
                break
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

    truncated = truncated or (len(events) >= _MAX_EVENTS and next_url is not None)
    return events[:_MAX_EVENTS], truncated


# ---------------------------------------------------------------------------
# 2:1 coaching landing-page conversion funnel (jacob-and-nuno).
#
# Each PostHog event below is fired from TwoOnOnePresale.tsx with a `source`
# property equal to the page slug, so we can measure the live funnel end to end:
#   view → contact → checkout → free trial → signed up.
#
# "Join now" clicks are shown in the admin UI as an intent signal, but they are
# NOT a hard gate in the ordered chain. Many real buyers complete checkout
# without a join click on the same person_id (sticky CTA paths, identity splits
# before we identify on email), and gating on join made "Started free trial"
# massively undercount.
# ---------------------------------------------------------------------------
# kind:
#   "ordered" — participates in the strict chronological chain
#   "intent"  — raw unique people (source-filtered); shown but not a gate
# require_source:
#   False for app signup events (account_created etc.), which usually lack the
#   landing `source` property — those are joined onto trial people by person_id.
_FUNNEL_STEPS: list[dict[str, Any]] = [
    {
        "event": "landing_page_opened",
        "label": "Page views",
        # Canonical: landing_viewed. Keep legacy name as the step key so the
        # admin UI / existing HogQL consumers stay stable.
        "aliases": ["landing_viewed", "landing_page_opened"],
        "kind": "ordered",
        "require_source": True,
    },
    {
        "event": "join_now_clicked",
        "label": "Apply / Join clicked",
        "aliases": [
            "apply_clicked",
            "join_now_clicked",
            "checkout_cta_clicked",
            "apply_started",
        ],
        "kind": "intent",
        "require_source": True,
    },
    {
        "event": "contact_captured",
        "label": "Basics / contact",
        "aliases": [
            "contact_submitted",
            "contact_captured",
            "email_phone_captured",
            "apply_basics_completed",
        ],
        "kind": "ordered",
        "require_source": True,
    },
    {
        "event": "apply_application_completed",
        "label": "Application completed",
        "aliases": [
            "application_completed",
            "apply_application_completed",
            "presale_quiz_completed",
        ],
        "kind": "ordered",
        "require_source": True,
    },
    {
        "event": "checkout_started",
        "label": "Checkout started",
        # Do NOT alias apply_plan_selected — choosing a plan is not checkout.
        "aliases": ["checkout_started", "checkout_opened"],
        "kind": "ordered",
        "require_source": True,
    },
    {
        "event": "free_trial_started",
        "label": "Started free trial",
        # Canonical: trial_started (+ checkout_completed). Do NOT also list
        # card_hold_payment_completed — it fires alongside trial and would
        # double the people readout if both were counted as separate events
        # for the same person in raw event totals (people funnel uses min ts).
        "aliases": [
            "trial_started",
            "free_trial_started",
            # Legacy paid-checkout event (still mirrored next to trial_started).
            "purchase_completed",
        ],
        "kind": "ordered",
        "require_source": True,
    },
    {
        "event": "signed_up",
        "label": "Signed up",
        "aliases": [
            "signed_up",
            "account_created",
            "sign_up_completed",
            "program_joined",
            "community_joined",
        ],
        "kind": "ordered",
        "require_source": False,
    },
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


def _landing_attribution_clause(safe_source: str) -> str:
    """Match creator/JN events even when older clients only set ``handle``.

    Live creator landings historically fired ``landing_page_opened`` /
    ``checkout_started`` with ``handle=<slug>`` and a null ``source``. The
    admin funnel used to require ``properties.source = slug``, which made
    Jesse/Gabe/etc. show 0 views while drop-off rows (DB, coach_id) looked
    healthy. Also accept handle matches when source is empty/null/same, but
    ignore webinar/live RSVP rows that reuse the same handle.

    Jesse's static apply once soft-saved with ``source=jesse-apply`` — keep
    that alias so historical rows still attribute. ``creator_slug`` is the
    canonical field going forward.
    """
    apply_alias = f"{safe_source}-apply"
    return (
        "("
        f"properties.source = '{safe_source}' "
        f"OR properties.source = '{apply_alias}' "
        f"OR properties.creator_slug = '{safe_source}' "
        "OR ("
        f"properties.handle = '{safe_source}' "
        "AND ("
        "properties.source IS NULL "
        "OR properties.source = '' "
        f"OR properties.source = '{safe_source}' "
        f"OR properties.source = '{apply_alias}'"
        ")"
        ")"
        ")"
    )


def _looks_like_email(value: Any) -> bool:
    text = str(value or "").strip().lower()
    return bool(text) and "@" in text and "." in text.split("@")[-1] and " " not in text


def _clean_person_name(value: Any) -> str | None:
    text = str(value or "").strip()
    if not text or text in {"—", "-", "null", "None"}:
        return None
    # Distinct IDs / UUIDs occasionally land in name — never show those.
    if "@" in text or (len(text) >= 8 and text.replace("-", "").isalnum() and text.count("-") >= 2):
        return None
    return text


def _identified_trial_row(row: list[Any]) -> dict[str, Any] | None:
    """Keep trial list rows that have both a real email and a display name."""
    if len(row) < 4:
        return None
    email_raw = row[1]
    name_raw = row[2]
    distinct_id = str(row[3]).strip() if row[3] else None
    email = str(email_raw).strip().lower() if _looks_like_email(email_raw) else None
    if not email and _looks_like_email(distinct_id):
        email = distinct_id.strip().lower()
    name = _clean_person_name(name_raw)
    if not email or not name:
        return None
    return {
        "at": str(row[0]) if row[0] is not None else None,
        "email": email,
        "name": name,
        "distinct_id": distinct_id,
    }


def get_2on1_funnel_summary(
    *, days: int, source: str = "jacob-and-nuno"
) -> dict[str, Any]:
    """Conversion funnel for the Jacob & Nuno landing page.

    Ordered steps (view → contact → checkout → trial → signup) use **strict
    event order** per person so a later step can never exceed an earlier one.
    "Join now" is an intent step counted as raw unique people (not a gate),
    because requiring it dropped most real trial starts. Signup events are
    joined by person_id without a source filter (app events rarely carry the
    landing slug).
    """
    days_int = max(1, min(int(days), 365))
    # source is an app-controlled slug; keep it to a safe charset regardless.
    safe_source = "".join(
        ch for ch in str(source) if ch.isalnum() or ch in "-_"
    )[:64] or "jacob-and-nuno"

    ordered_steps = [s for s in _FUNNEL_STEPS if s["kind"] == "ordered"]

    sourced_aliases = sorted(
        {
            name
            for step in _FUNNEL_STEPS
            if step["require_source"]
            for name in step["aliases"]
        }
    )
    signup_aliases = sorted(
        {
            name
            for step in _FUNNEL_STEPS
            if not step["require_source"]
            for name in step["aliases"]
        }
    )

    attribution = _landing_attribution_clause(safe_source)
    sourced_where = (
        f"event IN ({_quote_names(sourced_aliases)}) "
        f"AND {attribution} "
        f"AND timestamp >= now() - INTERVAL {days_int} DAY"
    )

    # Per person: earliest timestamp for each ordered sourced step.
    sourced_ordered = [s for s in ordered_steps if s["require_source"]]
    # JN fires the full mid-funnel in PostHog. Creator static landings (Jesse)
    # historically only fired landing + checkout + purchase — requiring contact
    # / application as hard gates zeroed every later "people" count even when
    # checkout events existed. For creators, those mid steps stay visible as
    # raw uniq people but do not gate the ordered chain.
    is_jn_source = safe_source in {"jacob-and-nuno", "2on1"} or safe_source.startswith(
        "jacob"
    )
    creator_optional_gates = {
        "contact_captured",
        "apply_application_completed",
    }
    chain_steps = (
        sourced_ordered
        if is_jn_source
        else [s for s in sourced_ordered if s["event"] not in creator_optional_gates]
    )
    t_exprs = ", ".join(
        f"min(if(event IN ({_quote_names(step['aliases'])}), timestamp, NULL)) "
        f"AS t{i}"
        for i, step in enumerate(chain_steps)
    )
    # Strict chain over hard gates only (JN: view→contact→app→checkout→trial;
    # creators: view→checkout→trial).
    order_terms: list[str] = []
    for i in range(len(chain_steps)):
        parts = ["t0 IS NOT NULL"]
        for j in range(1, i + 1):
            parts.append(f"t{j} IS NOT NULL AND t{j} >= t{j - 1}")
        order_terms.append(f"countIf({' AND '.join(parts)}) AS s{i}")

    people_query = (
        f"WITH per_person AS (SELECT person_id, {t_exprs} FROM events "
        f"WHERE {sourced_where} GROUP BY person_id) "
        f"SELECT {', '.join(order_terms)} FROM per_person"
    )
    people_rows = _run_hogql(people_query)
    people_row = people_rows[0] if people_rows else []

    def _people_at(index: int) -> int:
        try:
            return int(people_row[index])
        except (IndexError, TypeError, ValueError):
            return 0

    # Raw unique people + event totals for sourced events.
    raw_rows = _run_hogql(
        f"SELECT event, count() AS events, uniq(person_id) AS people "
        f"FROM events WHERE {sourced_where} GROUP BY event"
    )
    events_by_name: dict[str, int] = {}
    people_by_name: dict[str, int] = {}
    for row in raw_rows:
        if len(row) < 3:
            continue
        name = str(row[0])
        try:
            events_by_name[name] = int(row[1])
            people_by_name[name] = int(row[2])
        except (TypeError, ValueError):
            events_by_name[name] = 0
            people_by_name[name] = 0

    # Signup: people who completed the trial chain AND later fired a signup
    # event (app events usually have no landing `source`).
    trial_index = next(
        (
            i
            for i, step in enumerate(chain_steps)
            if step["event"] == "free_trial_started"
        ),
        len(chain_steps) - 1,
    )
    signup_people = 0
    signup_events = 0
    if signup_aliases:
        trial_aliases = chain_steps[trial_index]["aliases"]
        # People who have trial (with source) then a signup event after it.
        signup_people_rows = _run_hogql(
            f"WITH trials AS ("
            f"  SELECT person_id, min(timestamp) AS t_trial FROM events "
            f"  WHERE event IN ({_quote_names(trial_aliases)}) "
            f"  AND {attribution} "
            f"  AND timestamp >= now() - INTERVAL {days_int} DAY "
            f"  GROUP BY person_id"
            f"), signups AS ("
            f"  SELECT person_id, min(timestamp) AS t_signup FROM events "
            f"  WHERE event IN ({_quote_names(signup_aliases)}) "
            f"  AND timestamp >= now() - INTERVAL {days_int} DAY "
            f"  GROUP BY person_id"
            f") "
            f"SELECT count() FROM trials "
            f"INNER JOIN signups ON trials.person_id = signups.person_id "
            f"WHERE signups.t_signup >= trials.t_trial"
        )
        try:
            signup_people = int(signup_people_rows[0][0]) if signup_people_rows else 0
        except (IndexError, TypeError, ValueError):
            signup_people = 0
        signup_event_rows = _run_hogql(
            f"SELECT count() FROM events "
            f"WHERE event IN ({_quote_names(signup_aliases)}) "
            f"AND timestamp >= now() - INTERVAL {days_int} DAY "
            f"AND person_id IN ("
            f"  SELECT person_id FROM events "
            f"  WHERE event IN ({_quote_names(trial_aliases)}) "
            f"  AND {attribution} "
            f"  AND timestamp >= now() - INTERVAL {days_int} DAY"
            f")"
        )
        try:
            signup_events = int(signup_event_rows[0][0]) if signup_event_rows else 0
        except (IndexError, TypeError, ValueError):
            signup_events = 0

    # Recent people who started a free trial (for the "who" list).
    # Only identified buyers with both name + email — anonymous UUID distinct_ids
    # are noise (identity splits before contact identify merges).
    recent_trials: list[dict[str, Any]] = []
    recent_rows = _run_hogql(
        f"SELECT "
        f"  max(timestamp) AS last_at, "
        f"  any(coalesce("
        f"    nullIf(toString(properties.email), ''), "
        f"    nullIf(toString(person.properties.email), '')"
        f"  )) AS email, "
        f"  any(coalesce("
        f"    nullIf(toString(properties.name), ''), "
        f"    nullIf(toString(person.properties.name), '')"
        f"  )) AS name, "
        f"  any(distinct_id) AS distinct_id "
        f"FROM events "
        f"WHERE event IN ({_quote_names(chain_steps[trial_index]['aliases'])}) "
        f"AND {attribution} "
        f"AND timestamp >= now() - INTERVAL {days_int} DAY "
        f"GROUP BY person_id "
        f"ORDER BY last_at DESC "
        f"LIMIT 100"
    )
    for row in recent_rows:
        identified = _identified_trial_row(row)
        if identified:
            recent_trials.append(identified)
        if len(recent_trials) >= 25:
            break

    # Build display steps in _FUNNEL_STEPS order.
    ordered_people_by_event = {
        step["event"]: _people_at(i) for i, step in enumerate(chain_steps)
    }
    # Signup is ordered after trial but counted via the join query above.
    # Cap it so it can never exceed trial people in the display chain.
    trial_people = ordered_people_by_event.get("free_trial_started", 0)
    ordered_people_by_event["signed_up"] = min(signup_people, trial_people)

    top_people = ordered_people_by_event.get("landing_page_opened", 0)
    steps: list[dict[str, Any]] = []
    prev_ordered_people: int | None = None

    def _uniq_people_for_aliases(aliases: list[str]) -> int:
        people = sum(people_by_name.get(name, 0) for name in aliases)
        if len(aliases) <= 1:
            return people
        intent_rows = _run_hogql(
            f"SELECT uniq(person_id) FROM events "
            f"WHERE event IN ({_quote_names(aliases)}) "
            f"AND {attribution} "
            f"AND timestamp >= now() - INTERVAL {days_int} DAY"
        )
        try:
            return int(intent_rows[0][0]) if intent_rows else people
        except (IndexError, TypeError, ValueError):
            return people

    for step in _FUNNEL_STEPS:
        aliases: list[str] = step["aliases"]
        if step["kind"] == "intent":
            people = _uniq_people_for_aliases(aliases)
            events = sum(events_by_name.get(name, 0) for name in aliases)
            from_top = round(people / top_people * 100, 1) if top_people else 0.0
            steps.append(
                {
                    "event": step["event"],
                    "label": step["label"],
                    "events": events,
                    "people": people,
                    "conversion_from_top": from_top,
                    "conversion_from_prev": from_top,
                    "kind": "intent",
                }
            )
            continue

        # Creator mid-funnel: show raw uniq people (not chain-gated).
        if (
            not is_jn_source
            and step["require_source"]
            and step["event"] in creator_optional_gates
        ):
            people = _uniq_people_for_aliases(aliases)
            events = sum(events_by_name.get(name, 0) for name in aliases)
            from_top = round(people / top_people * 100, 1) if top_people else 0.0
            steps.append(
                {
                    "event": step["event"],
                    "label": step["label"],
                    "events": events,
                    "people": people,
                    "conversion_from_top": from_top,
                    "conversion_from_prev": from_top,
                    "kind": "ordered",
                }
            )
            continue

        people = ordered_people_by_event.get(step["event"], 0)
        if step["require_source"]:
            events = sum(events_by_name.get(name, 0) for name in aliases)
        else:
            events = signup_events
        from_top = round(people / top_people * 100, 1) if top_people else 0.0
        from_prev = (
            round(min(people / prev_ordered_people, 1.0) * 100, 1)
            if prev_ordered_people
            else (100.0 if people else 0.0)
        )
        steps.append(
            {
                "event": step["event"],
                "label": step["label"],
                "events": events,
                "people": people,
                "conversion_from_top": from_top,
                "conversion_from_prev": from_prev,
                "kind": "ordered",
            }
        )
        prev_ordered_people = people

    return {
        "configured": True,
        "days": days_int,
        "source": safe_source,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "steps": steps,
        "recent_trials": recent_trials,
        "totals": {
            "views": top_people,
            "trials_started": trial_people,
            "signed_up": ordered_people_by_event.get("signed_up", 0),
            "view_to_trial_pct": (
                round(trial_people / top_people * 100, 1) if top_people else 0.0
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
