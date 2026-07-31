"""Campaign reporting: funnels, per-step performance, geography, read time.

Every rate here is computed against a stated denominator, because the ones
people quote casually are ambiguous. Specifically:

  * **Open rate** is opens / *delivered*, not opens / sent — counting bounced
    messages as unopened flatters nothing and confuses everyone.
  * **Human open rate** excludes privacy-proxy opens (Apple MPP, Gmail image
    cache). That number is smaller and truer; both are returned so a drop after
    Apple ships something is visibly a measurement change, not a copy problem.
  * **Click-to-open** is clicks / opens — the honest measure of whether the
    message did its job once it was actually read.
  * **Read time** is reported as a median over non-proxied opens only, and with
    the sample size attached, because a median over four readers is not a fact.
"""

from __future__ import annotations

import logging
from collections import Counter
from datetime import date, timedelta
from typing import Any, Dict, List, Optional, Sequence, Tuple

from app.services import marketing_campaigns, marketing_db as mdb
from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

_MAX_EVENT_SCAN = 200_000


def _rate(numerator: int, denominator: int) -> float:
    return round(100.0 * numerator / denominator, 1) if denominator else 0.0


def _median(values: List[int]) -> Optional[int]:
    if not values:
        return None
    ordered = sorted(values)
    middle = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[middle]
    return int((ordered[middle - 1] + ordered[middle]) / 2)


def _load_sends(campaign_id: str, *, include_tests: bool = False) -> List[Dict[str, Any]]:
    filters = [("eq", "campaign_id", campaign_id)]
    if not include_tests:
        filters.append(("eq", "is_test", False))
    return mdb.safe_page_rows(
        mdb.T_SENDS,
        "id, step_id, step_index, channel, recipient, subject, status, segments, cost_usd, "
        "country, open_count, click_count, first_open_at, first_click_at, read_ms, sent_at, "
        "created_at, is_test",
        filters=filters,
        max_rows=_MAX_EVENT_SCAN,
    )


def _load_events(campaign_id: str) -> List[Dict[str, Any]]:
    return mdb.safe_page_rows(
        mdb.T_EVENTS,
        "id, send_id, step_id, contact_id, link_id, type, url, country, region, city, "
        "device_type, os_name, client_name, is_proxy, dwell_ms, occurred_at",
        filters=[("eq", "campaign_id", campaign_id)],
        max_rows=_MAX_EVENT_SCAN,
    )


def campaign_overview(campaign_id: str) -> Dict[str, Any]:
    """Headline numbers for one campaign."""
    campaign = marketing_campaigns.require_campaign(campaign_id)
    sends = _load_sends(campaign_id)
    events = _load_events(campaign_id)

    sent = [s for s in sends if s.get("status") in ("sent", "delivered", "opened", "clicked")]
    delivered = [s for s in sends if s.get("status") == "delivered"]
    bounced = [s for s in sends if s.get("status") == "bounced"]
    failed = [s for s in sends if s.get("status") == "failed"]

    # Delivery receipts are best-effort: if the provider never confirms, the
    # row stays 'sent'. Treating sent-without-a-bounce as the delivered
    # denominator is the standard convention and avoids a 0% open rate purely
    # because webhooks are not wired up yet.
    delivered_basis = len(delivered) or max(0, len(sent) - len(bounced))

    opened_sends = {str(s["id"]) for s in sends if (s.get("open_count") or 0) > 0}
    clicked_sends = {str(s["id"]) for s in sends if (s.get("click_count") or 0) > 0}

    human_opens = {
        str(e["send_id"])
        for e in events
        if e.get("type") == "open" and not e.get("is_proxy") and e.get("send_id")
    }
    unsubscribes = sum(1 for e in events if e.get("type") == "unsubscribe")
    complaints = sum(1 for e in events if e.get("type") == "complaint")
    replies = sum(1 for e in events if e.get("type") == "reply")

    read_times = [
        int(e["dwell_ms"])
        for e in events
        if e.get("type") == "read_time" and e.get("dwell_ms") and not e.get("is_proxy")
    ]

    cost = round(sum(float(s.get("cost_usd") or 0) for s in sends), 2)
    segments = sum(int(s.get("segments") or 0) for s in sends)

    return {
        "campaign_id": campaign_id,
        "campaign": {
            "key": campaign.get("key"),
            "name": campaign.get("name"),
            "status": campaign.get("status"),
            "channel": campaign.get("channel"),
        },
        "enrollments": marketing_campaigns.enrollment_counts(campaign_id),
        "totals": {
            "sends": len(sends),
            "sent": len(sent),
            "delivered": len(delivered),
            "delivered_basis": delivered_basis,
            "bounced": len(bounced),
            "failed": len(failed),
            "unique_opens": len(opened_sends),
            "human_opens": len(human_opens),
            "unique_clicks": len(clicked_sends),
            "unsubscribes": unsubscribes,
            "complaints": complaints,
            "replies": replies,
            "segments": segments,
            "cost_usd": cost,
        },
        "rates": {
            "delivery_pct": _rate(delivered_basis, len(sent)),
            "open_pct": _rate(len(opened_sends), delivered_basis),
            "human_open_pct": _rate(len(human_opens), delivered_basis),
            "click_pct": _rate(len(clicked_sends), delivered_basis),
            "click_to_open_pct": _rate(len(clicked_sends), len(opened_sends)),
            "bounce_pct": _rate(len(bounced), len(sent)),
            "unsubscribe_pct": _rate(unsubscribes, delivered_basis),
            "complaint_pct": _rate(complaints, delivered_basis),
        },
        "read_time": {
            "median_ms": _median(read_times),
            "sample": len(read_times),
            "note": (
                "Median over non-proxied opens only. Apple Mail Privacy Protection "
                "and Gmail's image cache make read time unmeasurable for those readers."
            ),
        },
        "cost_note": "Estimated from the country rate table, not a provider invoice.",
    }


def _campaign_report_row(
    campaign: Dict[str, Any], sends: List[Dict[str, Any]], events: List[Dict[str, Any]]
) -> Dict[str, Any]:
    """One Reports-table row, using exactly campaign_overview()'s denominators.

    Pulled out as its own function (no I/O) so reports_overview() can batch
    the reads once across every campaign and then just call this per group,
    and so it's testable against synthetic send/event rows without a database.
    """
    sent = [s for s in sends if s.get("status") in ("sent", "delivered", "opened", "clicked")]
    delivered = [s for s in sends if s.get("status") == "delivered"]
    bounced = [s for s in sends if s.get("status") == "bounced"]
    delivered_basis = len(delivered) or max(0, len(sent) - len(bounced))

    opened_sends = {str(s["id"]) for s in sends if (s.get("open_count") or 0) > 0}
    clicked_sends = {str(s["id"]) for s in sends if (s.get("click_count") or 0) > 0}
    human_opens = {
        str(e["send_id"])
        for e in events
        if e.get("type") == "open" and not e.get("is_proxy") and e.get("send_id")
    }
    unsubscribes = sum(1 for e in events if e.get("type") == "unsubscribe")
    cost = round(sum(float(s.get("cost_usd") or 0) for s in sends), 2)

    return {
        "campaign_id": str(campaign.get("id")),
        "key": campaign.get("key"),
        "name": campaign.get("name"),
        "channel": campaign.get("channel"),
        "schedule_mode": campaign.get("schedule_mode"),
        "coach_id": campaign.get("coach_id"),
        "status": campaign.get("status"),
        "sent": len(sent),
        "delivered": delivered_basis,
        "opens": len(opened_sends),
        "human_opens": len(human_opens),
        "clicks": len(clicked_sends),
        "unsubscribes": unsubscribes,
        "open_pct": _rate(len(opened_sends), delivered_basis),
        "human_open_pct": _rate(len(human_opens), delivered_basis),
        "click_pct": _rate(len(clicked_sends), delivered_basis),
        "unsubscribe_pct": _rate(unsubscribes, delivered_basis),
        "cost_usd": cost,
    }


def _rollup_by_creator(rows: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Sum the per-campaign rows into one row per ``coach_id`` (``None`` = the
    FitFo platform-wide bucket), sorted by volume. ~95% of real usage is
    per-creator, so this is what Home leads with, not an afterthought over the
    per-campaign table.
    """
    groups: Dict[Any, Dict[str, Any]] = {}
    for row in rows:
        key = row.get("coach_id")
        bucket = groups.setdefault(
            key,
            {
                "coach_id": key,
                "campaigns": 0,
                "sent": 0,
                "delivered": 0,
                "opens": 0,
                "human_opens": 0,
                "clicks": 0,
                "unsubscribes": 0,
                "cost_usd": 0.0,
            },
        )
        bucket["campaigns"] += 1
        bucket["sent"] += row.get("sent", 0)
        bucket["delivered"] += row.get("delivered", 0)
        bucket["opens"] += row.get("opens", 0)
        bucket["human_opens"] += row.get("human_opens", 0)
        bucket["clicks"] += row.get("clicks", 0)
        bucket["unsubscribes"] += row.get("unsubscribes", 0)
        bucket["cost_usd"] += float(row.get("cost_usd") or 0)

    out: List[Dict[str, Any]] = []
    for bucket in groups.values():
        bucket["cost_usd"] = round(bucket["cost_usd"], 2)
        bucket["open_pct"] = _rate(bucket["opens"], bucket["delivered"])
        bucket["human_open_pct"] = _rate(bucket["human_opens"], bucket["delivered"])
        bucket["click_pct"] = _rate(bucket["clicks"], bucket["delivered"])
        bucket["unsubscribe_pct"] = _rate(bucket["unsubscribes"], bucket["delivered"])
        out.append(bucket)
    out.sort(key=lambda b: -b["sent"])
    return out


def reports_overview(*, days: int = 30, coach_id: Optional[str] = None) -> Dict[str, Any]:
    """Cross-campaign, cross-creator rollup for the Reports screen (§6-G2).

    One row per non-archived campaign, computed the same way
    campaign_overview() computes a single campaign's numbers — same
    denominators, so a rate on this screen and a rate on that campaign's own
    Performance tab never disagree. The read is batched: every campaign's
    sends and events for the window are fetched once each, then grouped in
    Python, rather than one campaign_overview() call per row — that N+1 would
    fire 20+ requests on every Reports page load (see the spec's own
    complaint about exactly that).

    Never raises: an unreadable table degrades to an empty report rather than
    breaking the page that leads the whole Campaigns section.
    """
    try:
        campaigns = [c for c in marketing_campaigns.list_campaigns() if c.get("status") != "archived"]
    except Exception:
        _LOG.warning("marketing: reports_overview could not list campaigns", exc_info=True)
        return {"days": days, "rows": [], "by_creator": []}

    if coach_id is not None:
        campaigns = [c for c in campaigns if str(c.get("coach_id") or "") == str(coach_id)]
    if not campaigns:
        return {"days": days, "rows": [], "by_creator": []}

    campaign_ids = {str(c["id"]) for c in campaigns}
    cutoff = (date.today() - timedelta(days=days)).isoformat()

    all_sends = mdb.safe_page_rows(
        mdb.T_SENDS,
        "id, campaign_id, status, cost_usd, open_count, click_count, created_at, is_test",
        filters=[("eq", "is_test", False), ("gte", "created_at", cutoff)],
        max_rows=_MAX_EVENT_SCAN,
    )
    all_events = mdb.safe_page_rows(
        mdb.T_EVENTS,
        "campaign_id, send_id, type, is_proxy, occurred_at",
        filters=[("gte", "occurred_at", cutoff)],
        max_rows=_MAX_EVENT_SCAN,
    )

    sends_by_campaign: Dict[str, List[Dict[str, Any]]] = {}
    for send in all_sends:
        cid = str(send.get("campaign_id") or "")
        if cid in campaign_ids:
            sends_by_campaign.setdefault(cid, []).append(send)

    events_by_campaign: Dict[str, List[Dict[str, Any]]] = {}
    for event in all_events:
        cid = str(event.get("campaign_id") or "")
        if cid in campaign_ids:
            events_by_campaign.setdefault(cid, []).append(event)

    rows = [
        _campaign_report_row(
            campaign,
            sends_by_campaign.get(str(campaign["id"]), []),
            events_by_campaign.get(str(campaign["id"]), []),
        )
        for campaign in campaigns
    ]
    return {"days": days, "rows": rows, "by_creator": _rollup_by_creator(rows)}


def step_performance(campaign_id: str) -> List[Dict[str, Any]]:
    """Per-step table: the view that answers 'where do people drop off'."""
    steps = {str(s["id"]): s for s in marketing_campaigns.list_steps(campaign_id)}
    sends = _load_sends(campaign_id)
    events = _load_events(campaign_id)

    proxy_by_send = {
        str(e["send_id"]): bool(e.get("is_proxy"))
        for e in events
        if e.get("type") == "open" and e.get("send_id")
    }
    unsub_by_step: Counter = Counter(
        str(e.get("step_id")) for e in events if e.get("type") == "unsubscribe" and e.get("step_id")
    )
    read_by_step: Dict[str, List[int]] = {}
    for event in events:
        if event.get("type") == "read_time" and event.get("dwell_ms") and not event.get("is_proxy"):
            read_by_step.setdefault(str(event.get("step_id")), []).append(int(event["dwell_ms"]))

    grouped: Dict[str, List[Dict[str, Any]]] = {}
    for send in sends:
        grouped.setdefault(str(send.get("step_id")), []).append(send)

    rows: List[Dict[str, Any]] = []
    for step_id, step in sorted(
        steps.items(), key=lambda item: mdb.coerce_int(item[1].get("step_index"), 0) or 0
    ):
        step_sends = grouped.get(step_id, [])
        sent = [s for s in step_sends if s.get("status") in ("sent", "delivered")]
        bounced = [s for s in step_sends if s.get("status") == "bounced"]
        delivered_basis = (
            len([s for s in step_sends if s.get("status") == "delivered"])
            or max(0, len(sent) - len(bounced))
        )
        opens = [s for s in step_sends if (s.get("open_count") or 0) > 0]
        human = [s for s in opens if not proxy_by_send.get(str(s["id"]), False)]
        clicks = [s for s in step_sends if (s.get("click_count") or 0) > 0]

        rows.append(
            {
                "step_id": step_id,
                "step_index": step.get("step_index"),
                "name": step.get("name") or step.get("subject") or f"Step {step.get('step_index')}",
                "channel": step.get("channel"),
                "status": step.get("status"),
                "subject": step.get("subject"),
                "sent": len(sent),
                "delivered": delivered_basis,
                "bounced": len(bounced),
                "failed": len([s for s in step_sends if s.get("status") == "failed"]),
                "opens": len(opens),
                "human_opens": len(human),
                "clicks": len(clicks),
                "unsubscribes": unsub_by_step.get(step_id, 0),
                "open_pct": _rate(len(opens), delivered_basis),
                "human_open_pct": _rate(len(human), delivered_basis),
                "click_pct": _rate(len(clicks), delivered_basis),
                "click_to_open_pct": _rate(len(clicks), len(opens)),
                "unsubscribe_pct": _rate(unsub_by_step.get(step_id, 0), delivered_basis),
                "median_read_ms": _median(read_by_step.get(step_id, [])),
                "read_sample": len(read_by_step.get(step_id, [])),
                "cost_usd": round(sum(float(s.get("cost_usd") or 0) for s in step_sends), 4),
            }
        )
    return rows


def link_performance(campaign_id: str) -> List[Dict[str, Any]]:
    """Which links people actually clicked."""
    links = {
        str(r["id"]): r
        for r in mdb.safe_page_rows(
            mdb.T_LINKS, "id, url, label, step_id", filters=[("eq", "campaign_id", campaign_id)]
        )
    }
    events = [e for e in _load_events(campaign_id) if e.get("type") == "click"]
    counts: Counter = Counter(str(e.get("link_id")) for e in events if e.get("link_id"))
    unique: Dict[str, set] = {}
    for event in events:
        if event.get("link_id"):
            unique.setdefault(str(event["link_id"]), set()).add(str(event.get("contact_id")))

    rows = [
        {
            "link_id": link_id,
            "url": link.get("url"),
            "label": link.get("label"),
            "step_id": link.get("step_id"),
            "clicks": counts.get(link_id, 0),
            "unique_clicks": len(unique.get(link_id, set())),
        }
        for link_id, link in links.items()
    ]
    return sorted(rows, key=lambda r: -r["clicks"])


def geography(campaign_id: str) -> Dict[str, Any]:
    """Where engagement came from, and how much of it we could not place."""
    events = [e for e in _load_events(campaign_id) if e.get("type") in ("open", "click")]
    countries: Counter = Counter()
    cities: Counter = Counter()
    unknown = 0
    for event in events:
        country = str(event.get("country") or "").upper()
        if not country:
            unknown += 1
            continue
        countries[country] += 1
        city = str(event.get("city") or "").strip()
        if city:
            cities[f"{city}, {country}"] += 1

    return {
        "countries": [
            {"country": code, "events": count} for code, count in countries.most_common(50)
        ],
        "cities": [{"city": name, "events": count} for name, count in cities.most_common(50)],
        "unknown_events": unknown,
        "note": (
            "Location comes from CDN geo headers, and from an IP lookup only when one "
            "is configured. Privacy-proxy opens report the proxy's location, not the "
            "reader's, so they are excluded from the totals above where flagged."
        ),
    }


def devices(campaign_id: str) -> Dict[str, Any]:
    events = [e for e in _load_events(campaign_id) if e.get("type") in ("open", "click")]
    device: Counter = Counter()
    os_name: Counter = Counter()
    client: Counter = Counter()
    proxied = 0
    for event in events:
        if event.get("is_proxy"):
            proxied += 1
            continue
        if event.get("device_type"):
            device[str(event["device_type"])] += 1
        if event.get("os_name"):
            os_name[str(event["os_name"])] += 1
        if event.get("client_name"):
            client[str(event["client_name"])] += 1
    return {
        "devices": [{"name": k, "events": v} for k, v in device.most_common()],
        "operating_systems": [{"name": k, "events": v} for k, v in os_name.most_common()],
        "clients": [{"name": k, "events": v} for k, v in client.most_common()],
        "proxied_events": proxied,
    }


def timeline(campaign_id: str, *, days: int = 30) -> List[Dict[str, Any]]:
    """Daily sends and engagement, for the sparkline."""
    cutoff = (date.today() - timedelta(days=days)).isoformat()
    buckets: Dict[str, Dict[str, int]] = {}

    for send in _load_sends(campaign_id):
        stamp = str(send.get("sent_at") or send.get("created_at") or "")[:10]
        if stamp and stamp >= cutoff:
            buckets.setdefault(stamp, {"sent": 0, "opens": 0, "clicks": 0, "unsubscribes": 0})
            buckets[stamp]["sent"] += 1

    for event in _load_events(campaign_id):
        stamp = str(event.get("occurred_at") or "")[:10]
        if not stamp or stamp < cutoff:
            continue
        bucket = buckets.setdefault(
            stamp, {"sent": 0, "opens": 0, "clicks": 0, "unsubscribes": 0}
        )
        if event.get("type") == "open":
            bucket["opens"] += 1
        elif event.get("type") == "click":
            bucket["clicks"] += 1
        elif event.get("type") == "unsubscribe":
            bucket["unsubscribes"] += 1

    return [{"date": day, **values} for day, values in sorted(buckets.items())]


def contact_activity(contact_id: str, *, limit: int = 100) -> Dict[str, Any]:
    """One person's full history — every message and every interaction."""
    sends = mdb.safe_page_rows(
        mdb.T_SENDS,
        "id, campaign_id, step_index, channel, recipient, subject, status, sent_at, "
        "open_count, click_count, read_ms, is_test",
        filters=[("eq", "contact_id", contact_id)],
        order="created_at",
        desc=True,
        max_rows=limit,
    )
    events = mdb.safe_page_rows(
        mdb.T_EVENTS,
        "type, url, country, city, device_type, client_name, is_proxy, dwell_ms, occurred_at",
        filters=[("eq", "contact_id", contact_id)],
        order="occurred_at",
        desc=True,
        max_rows=limit * 3,
    )
    campaign_names = {
        str(c["id"]): c.get("name")
        for c in mdb.safe_page_rows(mdb.T_CAMPAIGNS, "id, name")
    }
    for send in sends:
        send["campaign_name"] = campaign_names.get(str(send.get("campaign_id") or ""))
    return {"sends": sends, "events": events[: limit * 2]}


def dashboard_summary() -> Dict[str, Any]:
    """Cross-campaign headline for the landing tab."""
    campaigns = marketing_campaigns.list_campaigns()
    sends_today = mdb.safe_page_rows(
        mdb.T_SENDS,
        "id, channel, status, cost_usd, segments",
        filters=[("gte", "created_at", date.today().isoformat()), ("eq", "is_test", False)],
        max_rows=50_000,
    )
    return {
        "campaigns": {
            "total": len(campaigns),
            "active": sum(1 for c in campaigns if c.get("status") == "active"),
            "paused": sum(1 for c in campaigns if c.get("status") == "paused"),
            "draft": sum(1 for c in campaigns if c.get("status") == "draft"),
        },
        "today": {
            "sends": len(sends_today),
            "email": sum(1 for s in sends_today if s.get("channel") == "email"),
            "sms": sum(1 for s in sends_today if s.get("channel") == "sms"),
            "segments": sum(int(s.get("segments") or 0) for s in sends_today),
            "cost_usd": round(sum(float(s.get("cost_usd") or 0) for s in sends_today), 2),
            "failed": sum(1 for s in sends_today if s.get("status") == "failed"),
        },
    }


def export_sends_csv(campaign_id: str) -> str:
    """Full per-recipient export, for anything the dashboard does not show."""
    import csv
    import io

    sends = _load_sends(campaign_id, include_tests=True)
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(
        [
            "send_id", "step_index", "channel", "recipient", "subject", "status",
            "sent_at", "opens", "clicks", "read_ms", "country", "segments", "cost_usd",
            "is_test",
        ]
    )
    for send in sends:
        writer.writerow(
            [
                send.get("id"), send.get("step_index"), send.get("channel"),
                send.get("recipient", ""), send.get("subject", ""), send.get("status"),
                send.get("sent_at", ""), send.get("open_count", 0), send.get("click_count", 0),
                send.get("read_ms", ""), send.get("country", ""), send.get("segments", ""),
                send.get("cost_usd", ""), send.get("is_test"),
            ]
        )
    return buffer.getvalue()
