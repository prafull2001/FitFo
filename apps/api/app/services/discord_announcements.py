"""Automated Discord stats announcements (FITFO-679).

Posts the founding team's daily numbers to a Discord channel twice a day via
an incoming webhook — no gateway bot process, just HTTP:

  * midday  — the Daily Ledger: a full recap of YESTERDAY (a complete UTC
    day) covering revenue, growth, the subscription/trial funnel, community,
    alerts and data quality, followed by a bare today-so-far snapshot.
  * evening — end-of-day wrap for today (the UTC day is ~96% complete at the
    default 23:00 UTC slot).

Yesterday leads the midday post rather than getting its own earlier slot
because it is the only fully-settled day available: a complete UTC day is the
only one whose baselines and deltas mean anything. Today-so-far is shown
without deltas on purpose — comparing a part-day against complete days
manufactures a decline every time.

Every number comes from `board_daily.get_daily_board()` — the same service
behind the admin data board's Daily Ledger — so Discord and the dashboard
can never disagree. That module's two accuracy rules are preserved here:
today is a partial, still-accumulating UTC day (labelled "so far"), and a
metric that wasn't measured renders as "—", never "0".

Presentation: fixed-width tables in code blocks, no decorative emoji. Every
comparison column states its basis ("prior 7d" = the 7 complete days BEFORE
the day being reported, so a day is never averaged against itself), and
every metric whose definition is non-obvious carries a footnote rather than
a bare number. See `_table` for the column model.

Scheduling: `run_announcements_tick()` is called every few minutes from the
notification scheduler (leader-elected to one systemd instance). Slots are
UTC hours (`DISCORD_ANNOUNCE_HOURS_UTC`, default "17,23" ≈ 1pm/7pm ET in
summer) — UTC on purpose, so the "today" row a post describes is
always the same calendar day the stats are bucketed by. A slot missed by
more than `_POST_WINDOW_HOURS` (deploy gap, outage) is skipped for the day
rather than posted absurdly late; note that a slot within
`_POST_WINDOW_HOURS` of midnight UTC gets a correspondingly shorter window,
because posting after the rollover would label the wrong day. Exactly-once
per (slot, UTC day) is enforced by claiming a row in
`discord_announcement_log` (migration 229) BEFORE posting; the claim is
deleted if the webhook call fails so a later tick retries.

Config:
  DISCORD_WEBHOOK_URL              required; absent = feature off.
  DISABLE_DISCORD_ANNOUNCEMENTS=1  kill switch.
  DISCORD_ANNOUNCE_HOURS_UTC       "midday,evening" UTC hours.
  DISCORD_BOT_NAME / DISCORD_BOT_AVATAR_URL  webhook display overrides.
  DISCORD_AI_RECOMMENDATIONS=0     disable the LLM recommendations block.
  DISCORD_AI_MODEL                 overrides OPENAI_PARSE_MODEL for this bot.

Never raises from public entry points.
"""

from __future__ import annotations

import json
import logging
import os
import re
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Sequence, Tuple

import httpx

logger = logging.getLogger(__name__)

_LOG_TABLE = "discord_announcement_log"
_KINDS = ("midday", "evening")
_DEFAULT_HOURS_UTC = {"midday": 17, "evening": 23}
# A slot missed by more than this many hours is skipped for the day.
_POST_WINDOW_HOURS = 4
# 9 days = today + yesterday + the 7 COMPLETE days before yesterday. The
# midday post reports yesterday and excludes both it and today from the
# baseline, so anything less makes the "prior 7d" column a lie (an 8-day
# window leaves only 6 days in it). Still small enough to keep the live
# RevenueCat Charts calls cheap.
_BOARD_WINDOW_DAYS = 9

# Status-derived, not time-of-day-derived: the colour carries information.
_COLOR_OK = 0x2E7D32       # green  — nothing flagged
_COLOR_WARN = 0xF9A825     # amber  — at least one warn alert
_COLOR_BAD = 0xC62828      # red    — at least one bad alert
_COLOR_NEUTRAL = 0x546E7A  # slate  — pulse posts / degraded

# Discord hard limits (leave headroom; the API rejects the whole payload).
_FIELD_VALUE_MAX = 1024
_EMBED_TOTAL_MAX = 5800
_MAX_FIELDS = 25


# ---------------------------------------------------------------------------
# Formatting helpers
# ---------------------------------------------------------------------------
def _money(cents: Optional[float]) -> str:
    """$1,234.56, whole dollars when even; None (not-measured) is "—"."""
    if cents is None:
        return "—"
    dollars = cents / 100
    if abs(cents) % 100 == 0:
        return f"${dollars:,.0f}"
    return f"${dollars:,.2f}"


def _money_round(cents: Optional[float]) -> str:
    """Whole dollars. For averages, where trailing cents are false precision
    and make a column of numbers harder to scan than it needs to be."""
    if cents is None:
        return "—"
    return f"${cents / 100:,.0f}"


def _num(value: Optional[float]) -> str:
    """Integer-ish count; None (not-measured) is "—"."""
    if value is None:
        return "—"
    return f"{value:,.0f}"


def _signed(value: Optional[float]) -> str:
    if value is None:
        return "—"
    return f"{value:+,.0f}"


def _avg_round(value: Optional[float]) -> Optional[float]:
    """Round a baseline to the precision it will be DISPLAYED at.

    The delta is then computed from this same rounded number, so the printed
    row always reconciles when someone recomputes it by hand. Deriving the
    delta from the unrounded average instead is what produced rows like
    "4 | 3 | +56%" (4 vs 3 is +33%), which reads as a bug in the bot and
    costs more trust than the fraction of a percent of precision it buys.

    Small values keep one decimal — enough for the percentage to land — and
    large ones round to whole, because nobody hand-checks 257.3 and the
    decimal is noise at that scale.
    """
    if value is None:
        return None
    if abs(value) < 100 and value != int(value):
        return round(value, 1)
    return float(round(value))


def _avg_num(value: Optional[float]) -> str:
    """Render a baseline. Pair with `_avg_round` so display and Δ agree."""
    if value is None:
        return "—"
    if abs(value) < 100 and value != int(value):
        return f"{value:,.1f}"
    return f"{value:,.0f}"


def _delta(value: Optional[float], baseline: Optional[float]) -> str:
    """"+23%" / "-41%" / "flat" / "new" / "—". Percent change vs a baseline.

    "flat" for <5% movement, so a rounding wobble doesn't read as a trend.

    A zero baseline is a MEASURED zero, not a missing one, so it must not
    render as "—" (which this module reserves for "we did not measure"):
    0 -> 0 is "flat" and 0 -> anything is "new". Only a genuinely unknowable
    comparison — either side missing, or a negative baseline where a
    percentage is nonsense — gets the dash.
    """
    if value is None or baseline is None or baseline < 0:
        return "—"
    if baseline == 0:
        return "flat" if value == 0 else "new"
    pct = (value - baseline) / baseline * 100
    if abs(pct) < 5:
        return "flat"
    return f"{pct:+.0f}%"


def _metric_row(name: str, value: Optional[float], baseline: Optional[float]) -> List[str]:
    """One `label | value | baseline | Δ` row, guaranteed self-consistent.

    The single place that pairs a baseline with its delta, so the two can
    never be derived from different numbers.
    """
    shown = _avg_round(baseline)
    return [name, _num(value), _avg_num(shown), _delta(value, shown)]


def _prior_avg(
    rows: List[Dict[str, Any]],
    key: str,
    *,
    exclude_last: int,
    window: int = 7,
) -> Optional[float]:
    """Average of `key` over the `window` complete days BEFORE the reported day.

    `exclude_last` drops the tail of `rows` that must not enter the baseline:
    1 when reporting on today (drop today), 2 when reporting on yesterday
    (drop today AND yesterday). Dropping the reported day matters — averaging
    a day against a window that contains it dampens every delta toward zero
    and makes a genuine spike look ordinary.

    Days where the metric is None (not measured) are excluded rather than
    counted as 0. Returns None when nothing real remains to average.
    """
    if not rows or exclude_last < 0:
        return None
    baseline_rows = rows[:-exclude_last] if exclude_last else list(rows)
    vals = [
        float(r[key])
        for r in baseline_rows[-window:]
        if r.get(key) is not None
    ]
    return (sum(vals) / len(vals)) if vals else None


def _row_for(rows: List[Dict[str, Any]], day: date) -> Optional[Dict[str, Any]]:
    iso = day.isoformat()
    for r in rows:
        if str(r.get("date")) == iso:
            return r
    return None


def _table(rows: Sequence[Sequence[str]], *, header: Optional[Sequence[str]] = None) -> str:
    """Fixed-width table wrapped in a code block.

    Column 0 is left-aligned (labels), every other column right-aligned
    (numbers line up on their last digit, which is the whole point of using
    a monospace block instead of bullets).
    """
    body = [list(header)] if header else []
    body.extend(list(r) for r in rows)
    if not body:
        return ""
    width = max(len(r) for r in body)
    for r in body:
        r.extend([""] * (width - len(r)))
    cols = [max(len(r[i]) for r in body) for i in range(width)]

    # Rule spans the full table, not the (often shorter) header line — a rule
    # that stops mid-table reads as a rendering bug.
    rule = "─" * (sum(cols) + 2 * (width - 1))
    lines = []
    for idx, r in enumerate(body):
        cells = [r[0].ljust(cols[0])] + [r[i].rjust(cols[i]) for i in range(1, width)]
        lines.append("  ".join(cells).rstrip())
        if header and idx == 0:
            lines.append(rule)
    return "```\n" + "\n".join(lines) + "\n```"


def _fit(value: str, limit: int = _FIELD_VALUE_MAX) -> str:
    """Truncate to a Discord field limit without orphaning a code fence."""
    if len(value) <= limit:
        return value
    fenced = value.startswith("```")
    budget = limit - (4 if fenced else 1) - 1
    clipped = value[:budget].rsplit("\n", 1)[0]
    return clipped + ("\n```" if fenced else "…")


def _field(name: str, value: str, *, inline: bool = False) -> Dict[str, Any]:
    return {"name": name, "value": _fit(value), "inline": inline}


def _clamp_embed(embed: Dict[str, Any]) -> Dict[str, Any]:
    """Drop trailing fields until the embed fits Discord's total budget.

    Fields are ordered most-important-first, so trimming from the end sheds
    the AI block before it sheds revenue.
    """
    fields = embed.get("fields") or []
    if len(fields) > _MAX_FIELDS:
        fields = fields[:_MAX_FIELDS]

    def size(fs: List[Dict[str, Any]]) -> int:
        return (
            len(str(embed.get("title") or ""))
            + len(str((embed.get("footer") or {}).get("text") or ""))
            + sum(len(f["name"]) + len(f["value"]) for f in fs)
        )

    while fields and size(fields) > _EMBED_TOTAL_MAX:
        fields.pop()
    embed["fields"] = fields
    return embed


def _embed_color(payload: Dict[str, Any], *, neutral: bool = False) -> int:
    if neutral or payload.get("degraded"):
        return _COLOR_NEUTRAL
    tones = {a.get("tone") for a in payload.get("alerts") or [] if isinstance(a, dict)}
    if "bad" in tones:
        return _COLOR_BAD
    if "warn" in tones:
        return _COLOR_WARN
    return _COLOR_OK


# ---------------------------------------------------------------------------
# Section builders
# ---------------------------------------------------------------------------
def _revenue_field(
    rows: List[Dict[str, Any]],
    row: Dict[str, Any],
    *,
    label: str,
    exclude_last: int,
    rc_override: Optional[int] = None,
) -> Dict[str, Any]:
    """Revenue table. All three baselines span the SAME days, so the column sums.

    A day with no RevenueCat reading has a real Stripe figure but no real
    total. Averaging each row over its own measured days therefore produced
    three different denominators and a baseline column where App + Coaching
    did not equal Total — which reads as a bug every time someone checks the
    arithmetic. Instead every row is averaged over the comparable days only
    (those inside the prior 7 where RevenueCat was actually measured), and
    the header states how many days that was. Fewer days, but they add up
    and the count is on screen rather than in a footnote.
    """
    stripe = row.get("stripe_gross_cents")
    stripe_n = row.get("stripe_sales_count")
    rc = rc_override if rc_override is not None else row.get("revenuecat_gross_cents")
    total = (stripe or 0) + rc if rc is not None else None

    baseline_rows = rows[:-exclude_last] if exclude_last else list(rows)
    comparable = [
        r for r in baseline_rows[-7:] if r.get("revenuecat_gross_cents") is not None
    ]
    n = len(comparable)
    if n:
        rc_avg: Optional[float] = sum(r["revenuecat_gross_cents"] for r in comparable) / n
        stripe_avg: Optional[float] = sum(
            (r.get("stripe_gross_cents") or 0) for r in comparable
        ) / n
        total_avg: Optional[float] = (rc_avg or 0) + (stripe_avg or 0)
    else:
        rc_avg = stripe_avg = total_avg = None

    sales = f"{stripe_n:,} sale{'' if stripe_n == 1 else 's'}" if stripe_n else ""
    body = _table(
        [
            ["App subs (RevenueCat)", _money(rc), _money_round(rc_avg), _delta(rc, rc_avg)],
            ["Coaching (Stripe)", _money(stripe), _money_round(stripe_avg), _delta(stripe, stripe_avg)],
            ["Total", _money(total), _money_round(total_avg), _delta(total, total_avg)],
        ],
        header=["", label, f"prior {n}d" if n else "prior", "Δ"],
    )
    if sales:
        body += f"\n{sales} through Stripe {label}."
    return _field("Revenue", body)


def _growth_field(
    rows: List[Dict[str, Any]],
    row: Dict[str, Any],
    *,
    label: str,
    exclude_last: int,
) -> Dict[str, Any]:
    specs = [
        ("New signups", "new_users"),
        ("DAU", "dau"),
        ("Workouts logged", "workouts"),
        ("Activated (1st workout)", "activated"),
    ]
    body = _table(
        [
            _metric_row(name, row.get(key), _prior_avg(rows, key, exclude_last=exclude_last))
            for name, key in specs
        ],
        header=["", label, "prior 7d", "Δ"],
    )
    return _field("Growth & engagement", body)


def _funnel_field(
    payload: Dict[str, Any],
    rows: List[Dict[str, Any]],
    row: Dict[str, Any],
    *,
    label: str,
    exclude_last: int,
) -> Dict[str, Any]:
    """Trial + subscription funnel.

    `new_subs` is deliberately labelled "incl. trial starts": the RPC counts
    every new `subscription_state` row, and a row is created when a trial
    begins — while `churned_subs` excludes trials by design
    (`period_type <> 'trial'`). Net is therefore NOT a like-for-like
    difference, and saying so in the label is cheaper than everyone
    rediscovering it from the SQL every quarter.
    """
    trials = payload.get("trials") or {}
    specs = [
        ("Trial starts (app)", "trials_started"),
        ("New subs (incl. trials)", "new_subs"),
        ("Churned subs (excl. trials)", "churned_subs"),
        ("Cancellations", "cancellations"),
        ("Failed payments", "failed_payments"),
    ]
    table_rows = [
        _metric_row(name, row.get(key), _prior_avg(rows, key, exclude_last=exclude_last))
        for name, key in specs
    ]
    table_rows.append(["Net subs", _signed(row.get("net_subs")), "", ""])
    table_rows.append(["Active trials (now)", _num(trials.get("active_trials")), "", ""])
    table_rows.append(["Trials ending <48h", _num(trials.get("trials_ending_48h")), "", ""])

    return _field(
        "Subscriptions & trials",
        _table(table_rows, header=["", label, "prior 7d", "Δ"]),
    )


def _community_field(
    payload: Dict[str, Any],
    row: Dict[str, Any],
    *,
    key: str,
    breakdown_label: str,
    total_label: str,
) -> Dict[str, Any]:
    """Joins headline + per-community breakdown, each labelled with ITS OWN
    timeframe.

    The RPC only exposes `joined_today` and `joined_7d` per community — there
    is no per-community "yesterday". So the morning post headlines yesterday's
    real total (from the daily series) and labels the breakdown column "last
    7d", instead of the previous version's "N yesterday" header sitting on top
    of an unlabelled 7-day table, where the rows never summed to the headline.
    """
    rows = [r for r in payload.get("community_join_rows") or [] if isinstance(r, dict)]
    ranked = sorted(
        (r for r in rows if (r.get(key) or 0) > 0),
        key=lambda r: r.get(key) or 0,
        reverse=True,
    )
    name = f"Community joins — {_num(row.get('community_joins'))} {total_label}"
    if not ranked:
        return _field(name, f"```\nNo community joins {breakdown_label}.\n```")

    table_rows = []
    for r in ranked[:6]:
        members = r.get("members_total")
        table_rows.append([
            str(r.get("name") or "?")[:26],
            f"+{r.get(key) or 0:,}",
            f"{members:,} members" if members is not None else "",
        ])
    if len(ranked) > 6:
        table_rows.append([f"+{len(ranked) - 6} more", "", ""])
    return _field(name, _table(table_rows, header=["", breakdown_label, ""]))


def _revenue_lead_field(payload: Dict[str, Any], *, yesterday: bool) -> Optional[Dict[str, Any]]:
    rows = [r for r in payload.get("community_revenue_rows") or [] if isinstance(r, dict)]
    key = "revenue_yesterday_cents" if yesterday else "revenue_window_cents"
    ranked = sorted(
        (r for r in rows if (r.get(key) or 0) > 0),
        key=lambda r: r.get(key) or 0,
        reverse=True,
    )
    if not ranked:
        return None
    table_rows = []
    for r in ranked[:6]:
        name = str(r.get("name") or "?")[:24]
        coach = r.get("coach_handle") or r.get("coach_name")
        suffix = f" @{coach}" if coach and name != "Unattributed" else ""
        table_rows.append([f"{name}{suffix}"[:32], _money(r.get(key))])
    if len(ranked) > 6:
        table_rows.append([f"+{len(ranked) - 6} more", ""])
    return _field("Community sales", _table(table_rows))


def _alerts_field(payload: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Board alerts, labelled with the day they are actually about.

    `board_daily._compute_alerts` compares YESTERDAY against its trailing
    average for every threshold it checks — so these are yesterday's alerts
    even on the midday and evening posts, and the field name has to say so
    rather than let them read as "right now".
    """
    alerts = [a for a in payload.get("alerts") or [] if isinstance(a, dict)]
    if not alerts:
        return None
    lines = []
    for a in alerts[:5]:
        tag = "CRITICAL" if a.get("tone") == "bad" else "WARNING"
        lines.append(f"`{tag}` **{a.get('title')}** — {a.get('body')}")
    return _field("Alerts — yesterday", "\n".join(lines))


def _data_quality_field(payload: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """What an on-call engineer needs to trust (or distrust) the numbers above.

    Only renders when something is actually off — a clean pipeline stays
    silent rather than adding a green-checkmark row to every post.
    """
    notes: List[str] = []

    if payload.get("degraded"):
        notes.append(f"Daily board DEGRADED — {payload.get('degraded_reason')}")

    rc = payload.get("revenuecat") or {}
    if rc.get("note"):
        notes.append(f"RevenueCat: {rc['note']}")
    measured = rc.get("days_with_data_last30")
    if isinstance(measured, int) and measured < 30:
        notes.append(
            f"RevenueCat daily $ measured for {measured}/30 days; unmeasured "
            "days are excluded from sums, not counted as $0."
        )

    trials = payload.get("trials") or {}
    if trials.get("note"):
        notes.append(f"Trials: {trials['note']}")

    unattributed = payload.get("unattributed_window_cents") or 0
    community = payload.get("community_window_cents") or 0
    attributable = unattributed + community
    if attributable > 0 and unattributed / attributable >= 0.2:
        notes.append(
            f"{_money(unattributed)} of {_money(attributable)} coaching revenue "
            f"({unattributed / attributable * 100:.0f}%) is Unattributed — the "
            "coach has no offer-linked or default community row."
        )

    if not notes:
        return None
    return _field("Data quality", "\n".join(f"- {n}" for n in notes))


# ---------------------------------------------------------------------------
# AI recommendations
#
# Two grounded, actionable recommendations. Advisory only — the LLM never
# supplies a number that appears as a stat; it reads the same numbers the
# post already shows and proposes what to do about them. Any failure
# (no key, timeout, bad JSON, refusal) silently omits the block rather than
# blocking a post that is useful without it.
# ---------------------------------------------------------------------------
_AI_SYSTEM_PROMPT = """\
You advise the engineering team at FitFo, a fitness app (iOS/Android) with an \
in-app subscription (RevenueCat) plus a coaching business (Stripe), a social \
feed, and community challenges.

You will receive one day of product metrics as JSON. Return EXACTLY two \
recommendations for what the team should DO NEXT, as JSON:

{"recommendations":[{"title":"...","action":"...","rationale":"..."},{...}]}

Rules:
- Ground every recommendation in a specific number from the input; cite it in \
the rationale (e.g. "trial starts fell to 4 vs a prior-7d average of 11").
- Prefer concrete, shippable engineering or product actions (instrument X, fix \
the Y funnel step, add a retention hook, chase a data-quality gap) over vague \
advice like "improve marketing" or "keep monitoring".
- If a metric is null it was NOT measured — never treat null as zero, and \
never claim a trend you cannot see in the data.
- A data-quality problem (missing instrumentation, unattributed revenue) is a \
legitimate and often the highest-value recommendation.
- title: max 60 chars. action: one imperative sentence. rationale: one \
sentence citing the number. Plain text, no markdown, no emoji."""

_MENTION_RE = re.compile(r"@(everyone|here|[!&]?\d+)")


def _sanitize_ai_text(text: Any, *, limit: int) -> str:
    """LLM text is untrusted: strip mentions/markdown injection, clamp length.

    `allowed_mentions` on the payload already stops a ping from resolving;
    this also stops the literal "@everyone" from rendering as if the bot
    tried. Backticks are stripped so a stray fence can't break the embed.
    """
    if not isinstance(text, str):
        return ""
    clean = _MENTION_RE.sub(lambda m: "@​" + m.group(0)[1:], text)
    clean = clean.replace("```", "").replace("\n", " ").strip()
    return clean[:limit]


def _ai_enabled() -> bool:
    if (os.environ.get("DISCORD_AI_RECOMMENDATIONS") or "").strip() == "0":
        return False
    return bool((os.environ.get("OPENAI_API_KEY") or "").strip())


def _ai_model() -> str:
    return (
        (os.environ.get("DISCORD_AI_MODEL") or "").strip()
        or (os.environ.get("OPENAI_PARSE_MODEL") or "").strip()
        or "gpt-4.1-mini"
    )


def _ai_input(payload: Dict[str, Any], row: Dict[str, Any], rows: List[Dict[str, Any]], *, label: str, exclude_last: int) -> Dict[str, Any]:
    """The exact numbers shown in the post, plus their baselines."""
    keys = (
        "new_users", "dau", "workouts", "activated", "trials_started",
        "new_subs", "churned_subs", "net_subs", "cancellations",
        "failed_payments", "community_joins", "stripe_gross_cents",
        "revenuecat_gross_cents",
    )
    trials = payload.get("trials") or {}
    return {
        "period": label,
        "metrics": {k: row.get(k) for k in keys},
        "prior_7d_average": {
            k: _prior_avg(rows, k, exclude_last=exclude_last) for k in keys
        },
        "active_trials_now": trials.get("active_trials"),
        "trials_ending_within_48h": trials.get("trials_ending_48h"),
        "alerts": [
            {"tone": a.get("tone"), "title": a.get("title"), "body": a.get("body")}
            for a in payload.get("alerts") or []
            if isinstance(a, dict)
        ],
        "unmeasured_note": (
            "null means the metric was not measured for this period; it does "
            "not mean zero."
        ),
    }


def _ai_recommendations_field(
    payload: Dict[str, Any],
    row: Dict[str, Any],
    rows: List[Dict[str, Any]],
    *,
    label: str,
    exclude_last: int,
) -> Optional[Dict[str, Any]]:
    if not _ai_enabled():
        return None
    try:
        resp = httpx.post(
            "https://api.openai.com/v1/chat/completions",
            headers={
                "Authorization": f"Bearer {(os.environ.get('OPENAI_API_KEY') or '').strip()}",
                "Content-Type": "application/json",
            },
            json={
                "model": _ai_model(),
                "messages": [
                    {"role": "system", "content": _AI_SYSTEM_PROMPT},
                    {
                        "role": "user",
                        "content": json.dumps(
                            _ai_input(payload, row, rows, label=label, exclude_last=exclude_last),
                            ensure_ascii=False,
                            default=str,
                        ),
                    },
                ],
                "response_format": {"type": "json_object"},
                "temperature": 0.3,
                "max_tokens": 500,
            },
            timeout=httpx.Timeout(25.0, connect=10.0),
        )
    except httpx.HTTPError as exc:
        logger.warning("discord AI recommendations request failed: %s", exc)
        return None

    if resp.status_code != 200:
        logger.warning(
            "discord AI recommendations rejected: HTTP %s %s",
            resp.status_code,
            resp.text[:200],
        )
        return None

    try:
        content = resp.json()["choices"][0]["message"]["content"]
        recs = json.loads(content).get("recommendations")
    except (KeyError, IndexError, ValueError, TypeError) as exc:
        logger.warning("discord AI recommendations unparseable: %s", exc)
        return None

    if not isinstance(recs, list):
        return None

    lines: List[str] = []
    for idx, rec in enumerate(recs[:2], start=1):
        if not isinstance(rec, dict):
            continue
        title = _sanitize_ai_text(rec.get("title"), limit=80)
        action = _sanitize_ai_text(rec.get("action"), limit=220)
        rationale = _sanitize_ai_text(rec.get("rationale"), limit=220)
        if not (title or action):
            continue
        lines.append(f"**{idx}. {title or 'Recommendation'}**")
        if action:
            lines.append(action)
        if rationale:
            lines.append(f"_{rationale}_")
    if not lines:
        return None
    lines.append(
        f"_Generated by {_ai_model()} from the numbers above — advisory, not measured._"
    )
    return _field("Recommended next steps", "\n".join(lines))


# ---------------------------------------------------------------------------
# Message builders — each returns a Discord webhook payload dict.
# ---------------------------------------------------------------------------
def _envelope(embed: Dict[str, Any]) -> Dict[str, Any]:
    """Wrap one embed. `allowed_mentions` empty: this bot never pings."""
    return {"embeds": [_clamp_embed(embed)], "allowed_mentions": {"parse": []}}


def _build_midday(payload: Dict[str, Any], today_utc: date) -> Dict[str, Any]:
    """Midday: yesterday's COMPLETE day, plus a today-so-far snapshot.

    Yesterday leads because it is the only fully-settled UTC day available and
    therefore the only one whose baselines mean anything. Today-so-far follows
    as a bare snapshot with no deltas — comparing a half-finished day against
    complete days would manufacture a decline every single time.
    """
    rows = payload.get("daily_rows") or []
    yday = today_utc - timedelta(days=1)
    y = _row_for(rows, yday) or {}
    t = _row_for(rows, today_utc) or {}
    # Reporting on yesterday: the baseline must exclude today AND yesterday.
    excl = 2

    fields = [
        _revenue_field(rows, y, label="yesterday", exclude_last=excl),
        _growth_field(rows, y, label="yesterday", exclude_last=excl),
        _funnel_field(payload, rows, y, label="yesterday", exclude_last=excl),
    ]
    lead = _revenue_lead_field(payload, yesterday=True)
    if lead:
        fields.append(lead)
    fields.append(
        _community_field(
            payload, y, key="joined_7d", breakdown_label="last 7d", total_label="yesterday"
        )
    )

    rc_today = (payload.get("revenuecat") or {}).get("today_so_far_cents")
    stripe = t.get("stripe_gross_cents")
    total = (stripe or 0) + rc_today if rc_today is not None else None
    fields.append(_field("Today so far (UTC, partial)", _table([
        ["Revenue", _money(total)],
        ["New signups", _num(t.get("new_users"))],
        ["DAU", _num(t.get("dau"))],
        ["Workouts logged", _num(t.get("workouts"))],
        ["Trial starts (app)", _num(t.get("trials_started"))],
        ["Community joins", _num(t.get("community_joins"))],
    ], header=["", "so far"])))

    for maybe in (
        _alerts_field(payload),
        _data_quality_field(payload),
        _ai_recommendations_field(payload, y, rows, label="yesterday", exclude_last=excl),
    ):
        if maybe:
            fields.append(maybe)

    return _envelope({
        "title": f"Daily Ledger — {yday.strftime('%a, %b %-d')} (UTC)",
        # Status colour, not a time-of-day colour: a red rail is the fastest
        # signal that yesterday flagged something.
        "color": _embed_color(payload),
        "fields": fields,
        "footer": {"text": _FOOTER_COMPLETE},
    })


def _build_evening(payload: Dict[str, Any], today_utc: date) -> Dict[str, Any]:
    rows = payload.get("daily_rows") or []
    t = _row_for(rows, today_utc) or {}
    rc_today = (payload.get("revenuecat") or {}).get("today_so_far_cents")
    # Reporting on today: baseline excludes today only.
    excl = 1

    fields = [
        _revenue_field(rows, t, label="today", exclude_last=excl, rc_override=rc_today),
        _growth_field(rows, t, label="today", exclude_last=excl),
        _funnel_field(payload, rows, t, label="today", exclude_last=excl),
    ]
    fields.append(
        _community_field(
            payload, t, key="joined_today", breakdown_label="today", total_label="today"
        )
    )
    for maybe in (
        _alerts_field(payload),
        _data_quality_field(payload),
        _ai_recommendations_field(payload, t, rows, label="today (near-final)", exclude_last=excl),
    ):
        if maybe:
            fields.append(maybe)

    return _envelope({
        "title": f"Evening Wrap — {today_utc.strftime('%a, %b %-d')} (UTC)",
        "color": _embed_color(payload),
        "fields": fields,
        "footer": {
            "text": "UTC day ~96% complete — today is still a partial day "
            "compared against complete prior days. — = not measured, not zero."
        },
    })


_FOOTER_COMPLETE = (
    "Complete UTC day. 'prior 7d' = the 7 complete days before it, so a day is "
    "never averaged against itself. — = not measured, not zero."
)

_BUILDERS = {
    "midday": _build_midday,
    "evening": _build_evening,
}


def build_announcement(kind: str, *, board: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Build the webhook payload for one slot. Raises ValueError on bad kind."""
    if kind not in _KINDS:
        raise ValueError(f"unknown announcement kind: {kind!r}")
    if board is None:
        from app.services.board_daily import get_daily_board

        board = get_daily_board(days=_BOARD_WINDOW_DAYS)
    today_utc = datetime.now(timezone.utc).date()
    payload = _BUILDERS[kind](board, today_utc)
    payload["username"] = (os.environ.get("DISCORD_BOT_NAME") or "FitFo Stats").strip()
    avatar = (os.environ.get("DISCORD_BOT_AVATAR_URL") or "").strip()
    if avatar:
        payload["avatar_url"] = avatar
    return payload


# ---------------------------------------------------------------------------
# Webhook delivery
# ---------------------------------------------------------------------------
def _webhook_url() -> Optional[str]:
    url = (os.environ.get("DISCORD_WEBHOOK_URL") or "").strip()
    return url or None


def _post_to_discord(payload: Dict[str, Any]) -> bool:
    """POST to the webhook. One retry on 429 honoring Retry-After. Never raises."""
    url = _webhook_url()
    if not url:
        return False
    for attempt in (1, 2):
        try:
            resp = httpx.post(url, json=payload, timeout=httpx.Timeout(15.0, connect=10.0))
        except httpx.HTTPError as exc:
            logger.warning("discord webhook post failed (attempt %s): %s", attempt, exc)
            return False
        if resp.status_code in (200, 204):
            return True
        if resp.status_code == 429 and attempt == 1:
            try:
                delay = float(resp.headers.get("Retry-After") or 2.0)
            except ValueError:
                delay = 2.0
            time.sleep(min(delay, 10.0))
            continue
        logger.warning(
            "discord webhook post rejected: HTTP %s %s", resp.status_code, resp.text[:300]
        )
        return False
    return False


# ---------------------------------------------------------------------------
# Idempotency log (migration 229) — claim before post.
# ---------------------------------------------------------------------------
def _claim_slot(kind: str, post_date: date) -> Optional[bool]:
    """Insert the (kind, date) marker. True = claimed, False = already posted,
    None = log table unavailable (fail closed — don't post, can't dedupe)."""
    from app.services import supabase_db

    try:
        supabase_db.get_supabase().table(_LOG_TABLE).insert(
            {"kind": kind, "post_date": post_date.isoformat()}
        ).execute()
        return True
    except Exception as exc:
        text = str(exc).lower()
        if "duplicate key" in text or "23505" in text:
            return False
        logger.warning(
            "discord announcement log insert failed (is migration "
            "229_discord_announcements.sql applied?): %s",
            exc,
        )
        return None


def _release_slot(kind: str, post_date: date) -> None:
    from app.services import supabase_db

    try:
        supabase_db.get_supabase().table(_LOG_TABLE).delete().eq("kind", kind).eq(
            "post_date", post_date.isoformat()
        ).execute()
    except Exception as exc:
        logger.warning("discord announcement log release failed: %s", exc)


# ---------------------------------------------------------------------------
# Scheduler entry point
# ---------------------------------------------------------------------------
def _slot_hours() -> Dict[str, int]:
    raw = (os.environ.get("DISCORD_ANNOUNCE_HOURS_UTC") or "").strip()
    hours = dict(_DEFAULT_HOURS_UTC)
    if raw:
        parts = [p.strip() for p in raw.split(",")]
        if len(parts) == len(_KINDS):
            try:
                for kind, part in zip(_KINDS, parts):
                    hours[kind] = min(max(int(part), 0), 23)
            except ValueError:
                logger.warning("bad DISCORD_ANNOUNCE_HOURS_UTC %r; using defaults", raw)
        else:
            logger.warning("DISCORD_ANNOUNCE_HOURS_UTC needs 3 comma-separated hours; using defaults")
    return hours


def run_announcements_tick() -> int:
    """Post any due, not-yet-posted slots for the current UTC day.

    Returns the number of posts actually sent. Never raises.
    """
    if (os.environ.get("DISABLE_DISCORD_ANNOUNCEMENTS") or "").strip() == "1":
        return 0
    if not _webhook_url():
        return 0

    now = datetime.now(timezone.utc)
    today = now.date()
    hours = _slot_hours()

    due = [
        kind
        for kind in _KINDS
        if hours[kind] <= now.hour < hours[kind] + _POST_WINDOW_HOURS
    ]
    if not due:
        return 0

    board: Optional[Dict[str, Any]] = None
    sent = 0
    for kind in due:
        claimed = _claim_slot(kind, today)
        if not claimed:  # already posted, or log table unavailable
            continue
        try:
            if board is None:
                from app.services.board_daily import get_daily_board

                board = get_daily_board(days=_BOARD_WINDOW_DAYS)
            if board.get("degraded"):
                logger.warning(
                    "discord %s announcement skipped: daily board degraded (%s)",
                    kind,
                    board.get("degraded_reason"),
                )
                _release_slot(kind, today)
                continue
            payload = build_announcement(kind, board=board)
        except Exception:
            logger.exception("discord %s announcement build failed", kind)
            _release_slot(kind, today)
            continue

        if _post_to_discord(payload):
            sent += 1
            logger.info("discord %s announcement posted for %s", kind, today.isoformat())
        else:
            _release_slot(kind, today)
    return sent
