"""Automated Discord stats announcements (FITFO-679).

Posts the founding team's daily numbers to a Discord channel three times a
day via an incoming webhook — no gateway bot process, just HTTP:

  * morning  — full recap of YESTERDAY (a complete UTC day): RevenueCat +
    Stripe + community sales, user metrics, churn, community joins, alerts.
  * midday   — short pulse on today-so-far.
  * evening  — end-of-day wrap for today (the UTC day is ~96% complete at
    the default 23:00 UTC slot), with deltas vs the 7-day average.

Every number comes from `board_daily.get_daily_board()` — the same service
behind the admin data board's Daily Ledger — so Discord and the dashboard
can never disagree. That module's two accuracy rules are preserved here:
today is a partial, still-accumulating UTC day (labelled "so far"), and a
RevenueCat day that wasn't fetched renders as "—", never "$0".

Scheduling: `run_announcements_tick()` is called every few minutes from the
notification scheduler (leader-elected to one systemd instance). Slots are
UTC hours (`DISCORD_ANNOUNCE_HOURS_UTC`, default "12,17,23" ≈ 8am/1pm/7pm
ET in summer) — UTC on purpose, so the "today" row a post describes is
always the same calendar day the stats are bucketed by. A slot missed by
more than `_POST_WINDOW_HOURS` (deploy gap, outage) is skipped for the day
rather than posted absurdly late. Exactly-once per (slot, UTC day) is
enforced by claiming a row in `discord_announcement_log` (migration 229)
BEFORE posting; the claim is deleted if the webhook call fails so a later
tick retries.

Config:
  DISCORD_WEBHOOK_URL              required; absent = feature off.
  DISABLE_DISCORD_ANNOUNCEMENTS=1  kill switch.
  DISCORD_ANNOUNCE_HOURS_UTC       "morning,midday,evening" UTC hours.
  DISCORD_BOT_NAME / DISCORD_BOT_AVATAR_URL  webhook display overrides.

Never raises from public entry points.
"""

from __future__ import annotations

import logging
import os
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Sequence, Tuple

import httpx

logger = logging.getLogger(__name__)

_LOG_TABLE = "discord_announcement_log"
_KINDS = ("morning", "midday", "evening")
_DEFAULT_HOURS_UTC = {"morning": 12, "midday": 17, "evening": 23}
# A slot missed by more than this many hours is skipped for the day.
_POST_WINDOW_HOURS = 4
# 8 days of board data = yesterday + a full trailing week for averages,
# while keeping the live RevenueCat Charts calls small.
_BOARD_WINDOW_DAYS = 8

_EMBED_COLORS = {"morning": 0xFFB300, "midday": 0x00B0FF, "evening": 0x7C4DFF}

# Rotating openers — picked deterministically by day-of-year so the bot has
# personality without posting differently on a retry.
_OPENERS = {
    "morning": (
        "GOOD MORNING FITFO 🫡 Yesterday's damage report:",
        "Rise and grind 🌅 — yesterday's numbers just dropped:",
        "The Daily Ledger, hot off the press 📰",
        "Wakey wakey, stats and eggs 🍳 Here's yesterday:",
        "Morning crew ☕ The scoreboard from yesterday:",
    ),
    "midday": (
        "Halftime report 🏀 How today's going so far:",
        "Midday pulse check 🩺 The day so far:",
        "Quick vibe check on today's numbers ⚡",
        "Lunch-break leaderboard 🥪 Today so far:",
    ),
    "evening": (
        "Closing bell 🔔 Here's how today went:",
        "That's a wrap 🎬 Today's (nearly) final numbers:",
        "Lights out soon 🌙 End-of-day report:",
        "Locking in today's stats 🔒 The wrap:",
    ),
}

_SPARK_CHARS = "▁▂▃▄▅▆▇█"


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


def _delta_vs_avg(value: Optional[float], avg: Optional[float]) -> str:
    """" 🟢 +23% vs 7d avg" / " 🔴 −41% vs 7d avg"; empty when unknowable."""
    if value is None or avg is None or avg <= 0:
        return ""
    pct = (value - avg) / avg * 100
    if abs(pct) < 5:
        return "  ⚪ flat vs 7d avg"
    arrow = "🟢 +" if pct > 0 else "🔴 −"
    return f"  {arrow}{abs(pct):.0f}% vs 7d avg"


def _spark(values: Sequence[Optional[float]]) -> str:
    """Tiny block-char sparkline; unmeasured days render as a space."""
    real = [v for v in values if v is not None]
    if not real:
        return ""
    top = max(real)
    if top <= 0:
        return _SPARK_CHARS[0] * len(values)
    out = []
    for v in values:
        if v is None:
            out.append(" ")
        else:
            idx = round(v / top * (len(_SPARK_CHARS) - 1))
            out.append(_SPARK_CHARS[idx])
    return "".join(out)


def _avg7(rows: List[Dict[str, Any]], key: str) -> Optional[float]:
    """Trailing 7-complete-day average (today, the partial day, excluded)."""
    completed = rows[:-1] if rows else []
    vals = [r.get(key) for r in completed[-7:] if r.get(key) is not None]
    return (sum(vals) / len(vals)) if vals else None


def _revenue_delta(
    rows: List[Dict[str, Any]],
    stripe_cents: Optional[int],
    rc_cents: Optional[int],
) -> str:
    """Delta for the revenue block, shown after the Total line.

    Compares total-vs-total when RevenueCat was measured for both sides;
    otherwise degrades to a Stripe-only comparison, labelled as such, rather
    than passing off a Stripe delta as a total delta.
    """
    completed = rows[:-1] if rows else []
    totals = [
        (r.get("stripe_gross_cents") or 0) + r["revenuecat_gross_cents"]
        for r in completed[-7:]
        if r.get("revenuecat_gross_cents") is not None
    ]
    if rc_cents is not None and stripe_cents is not None and totals:
        return _delta_vs_avg(stripe_cents + rc_cents, sum(totals) / len(totals))
    delta = _delta_vs_avg(stripe_cents, _avg7(rows, "stripe_gross_cents"))
    return f"{delta} (Stripe only)" if delta else ""


def _row_for(rows: List[Dict[str, Any]], day: date) -> Optional[Dict[str, Any]]:
    iso = day.isoformat()
    for r in rows:
        if str(r.get("date")) == iso:
            return r
    return None


def _revenue_streak(rows: List[Dict[str, Any]]) -> int:
    """Consecutive completed days (ending yesterday) with any revenue."""
    streak = 0
    for r in reversed(rows[:-1] if rows else []):
        stripe = r.get("stripe_gross_cents") or 0
        rc = r.get("revenuecat_gross_cents")
        if stripe > 0 or (rc or 0) > 0:
            streak += 1
        else:
            break
    return streak


def _pick(options: Sequence[str], day: date) -> str:
    return options[day.toordinal() % len(options)]


# ---------------------------------------------------------------------------
# Message builders — each returns a Discord webhook payload dict.
# ---------------------------------------------------------------------------
def _revenue_lines(
    label: str,
    stripe_cents: Optional[int],
    stripe_count: Optional[int],
    rc_cents: Optional[int],
) -> str:
    total = None
    if stripe_cents is not None:
        total = stripe_cents + rc_cents if rc_cents is not None else None
    lines = [
        f"📱 App subs (RevenueCat): **{_money(rc_cents)}**",
        f"🏋️ Coaching (Stripe): **{_money(stripe_cents)}**"
        + (f" ({stripe_count} sale{'s' if stripe_count != 1 else ''})" if stripe_count else ""),
    ]
    if total is not None:
        lines.append(f"💵 Total {label}: **{_money(total)}**")
    else:
        lines.append(f"💵 Total {label}: **{_money(stripe_cents)}** + RC —")
    return "\n".join(lines)


def _community_revenue_field(payload: Dict[str, Any], *, yesterday: bool) -> Optional[str]:
    rows = [r for r in payload.get("community_revenue_rows") or [] if isinstance(r, dict)]
    key = "revenue_yesterday_cents" if yesterday else "revenue_window_cents"
    ranked = [r for r in rows if (r.get(key) or 0) > 0]
    ranked.sort(key=lambda r: r.get(key) or 0, reverse=True)
    if not ranked:
        return None
    lines = []
    for r in ranked[:5]:
        name = r.get("name") or "?"
        coach = r.get("coach_handle") or r.get("coach_name")
        suffix = f" (@{coach})" if coach and name != "Unattributed" else ""
        lines.append(f"• **{name}**{suffix}: {_money(r.get(key))}")
    if len(ranked) > 5:
        lines.append(f"…and {len(ranked) - 5} more")
    return "\n".join(lines)


def _community_joins_field(payload: Dict[str, Any], *, key: str, label: str) -> Optional[str]:
    rows = [r for r in payload.get("community_join_rows") or [] if isinstance(r, dict)]
    ranked = [r for r in rows if (r.get(key) or 0) > 0]
    ranked.sort(key=lambda r: r.get(key) or 0, reverse=True)
    if not ranked:
        return None
    lines = []
    for r in ranked[:5]:
        name = r.get("name") or "?"
        joined = r.get(key) or 0
        total = r.get("members_total")
        total_txt = f" → {total} total" if total is not None else ""
        lines.append(f"• **{name}**: +{joined} {label}{total_txt}")
    if len(ranked) > 5:
        lines.append(f"…and {len(ranked) - 5} more")
    return "\n".join(lines)


def _alerts_field(payload: Dict[str, Any]) -> Optional[str]:
    alerts = [a for a in payload.get("alerts") or [] if isinstance(a, dict)]
    if not alerts:
        return None
    lines = []
    for a in alerts[:4]:
        icon = "🚨" if a.get("tone") == "bad" else "⚠️"
        lines.append(f"{icon} **{a.get('title')}** — {a.get('body')}")
    return "\n".join(lines)


def _build_morning(payload: Dict[str, Any], today_utc: date) -> Dict[str, Any]:
    rows = payload.get("daily_rows") or []
    yday = today_utc - timedelta(days=1)
    y = _row_for(rows, yday) or {}

    fields: List[Dict[str, Any]] = []

    rc_y = y.get("revenuecat_gross_cents")
    fields.append({
        "name": "💰 Revenue — yesterday",
        "value": _revenue_lines("yesterday", y.get("stripe_gross_cents"), y.get("stripe_sales_count"), rc_y)
        + _revenue_delta(rows, y.get("stripe_gross_cents"), rc_y),
        "inline": False,
    })

    comm = _community_revenue_field(payload, yesterday=True)
    if comm:
        fields.append({"name": "🏘️ Community sales — yesterday", "value": comm, "inline": False})

    fields.append({
        "name": "📈 Users — yesterday",
        "value": (
            f"🆕 New signups: **{y.get('new_users', 0)}**"
            + _delta_vs_avg(y.get("new_users"), _avg7(rows, "new_users"))
            + f"\n🔥 DAU: **{y.get('dau', 0)}**"
            + _delta_vs_avg(y.get("dau"), _avg7(rows, "dau"))
            + f"\n💪 Workouts logged: **{y.get('workouts', 0)}**"
            + f"\n✅ Activated: **{y.get('activated', 0)}**"
        ),
        "inline": False,
    })

    net = y.get("net_subs", 0) or 0
    net_icon = "🟢" if net > 0 else ("🔴" if net < 0 else "⚪")
    fields.append({
        "name": "📉 Churn — yesterday",
        "value": (
            f"🚪 Cancellations: **{y.get('cancellations', 0)}**"
            f"\n💀 Churned subs: **{y.get('churned_subs', 0)}**  ·  "
            f"🌱 New subs: **{y.get('new_subs', 0)}**  ·  "
            f"{net_icon} Net: **{net:+d}**"
            f"\n💳 Failed payments: **{y.get('failed_payments', 0)}**"
        ),
        "inline": False,
    })

    joins = _community_joins_field(payload, key="joined_7d", label="this week")
    total_joins_y = y.get("community_joins", 0)
    joins_header = f"🤝 Community joins — **{total_joins_y}** yesterday"
    if joins:
        fields.append({"name": joins_header, "value": joins, "inline": False})
    else:
        fields.append({"name": joins_header, "value": "No community joins this week yet.", "inline": False})

    alerts = _alerts_field(payload)
    if alerts:
        fields.append({"name": "📢 Heads up", "value": alerts, "inline": False})

    # Fun footer bits: revenue sparkline for the week + streak.
    week = rows[-8:-1]
    spark_vals = [
        ((r.get("stripe_gross_cents") or 0) + (r.get("revenuecat_gross_cents") or 0))
        if (r.get("stripe_gross_cents") is not None or r.get("revenuecat_gross_cents") is not None)
        else None
        for r in week
    ]
    footer_bits = []
    spark = _spark(spark_vals)
    if spark.strip():
        footer_bits.append(f"7d revenue {spark}")
    streak = _revenue_streak(rows)
    if streak >= 2:
        footer_bits.append(f"💚 {streak} straight days with revenue")
    footer_bits.append("Days are UTC · — means not measured, not $0")

    return {
        "content": _pick(_OPENERS["morning"], today_utc),
        "embeds": [{
            "title": f"☀️ Morning Ledger — {yday.strftime('%A, %b %-d')}",
            "color": _EMBED_COLORS["morning"],
            "fields": fields,
            "footer": {"text": "  ·  ".join(footer_bits)},
        }],
    }


def _build_midday(payload: Dict[str, Any], today_utc: date) -> Dict[str, Any]:
    rows = payload.get("daily_rows") or []
    t = _row_for(rows, today_utc) or {}
    rc_today = (payload.get("revenuecat") or {}).get("today_so_far_cents")

    value = (
        _revenue_lines("so far", t.get("stripe_gross_cents"), t.get("stripe_sales_count"), rc_today)
        + f"\n🆕 New signups: **{t.get('new_users', 0)}**"
        + f"\n🔥 DAU so far: **{t.get('dau', 0)}**"
        + f"\n💪 Workouts: **{t.get('workouts', 0)}**"
        + f"\n🤝 Community joins: **{t.get('community_joins', 0)}**"
    )
    fields = [{"name": "⚡ Today so far (UTC)", "value": value, "inline": False}]

    joins = _community_joins_field(payload, key="joined_today", label="today")
    if joins:
        fields.append({"name": "🤝 Joining today", "value": joins, "inline": False})

    return {
        "content": _pick(_OPENERS["midday"], today_utc),
        "embeds": [{
            "title": f"⚡ Midday Pulse — {today_utc.strftime('%A, %b %-d')}",
            "color": _EMBED_COLORS["midday"],
            "fields": fields,
            "footer": {"text": "Partial day — numbers still accumulating · — means not measured"},
        }],
    }


def _build_evening(payload: Dict[str, Any], today_utc: date) -> Dict[str, Any]:
    rows = payload.get("daily_rows") or []
    t = _row_for(rows, today_utc) or {}
    rc_today = (payload.get("revenuecat") or {}).get("today_so_far_cents")

    fields: List[Dict[str, Any]] = [{
        "name": "💰 Revenue — today",
        "value": _revenue_lines("today", t.get("stripe_gross_cents"), t.get("stripe_sales_count"), rc_today)
        + _revenue_delta(rows, t.get("stripe_gross_cents"), rc_today),
        "inline": False,
    }]

    net = t.get("net_subs", 0) or 0
    net_icon = "🟢" if net > 0 else ("🔴" if net < 0 else "⚪")
    fields.append({
        "name": "📊 The day in numbers",
        "value": (
            f"🆕 New signups: **{t.get('new_users', 0)}**"
            + _delta_vs_avg(t.get("new_users"), _avg7(rows, "new_users"))
            + f"\n🔥 DAU: **{t.get('dau', 0)}**"
            + _delta_vs_avg(t.get("dau"), _avg7(rows, "dau"))
            + f"\n💪 Workouts logged: **{t.get('workouts', 0)}**"
            + f"\n🤝 Community joins: **{t.get('community_joins', 0)}**"
            + f"\n🚪 Cancellations: **{t.get('cancellations', 0)}**  ·  {net_icon} Net subs: **{net:+d}**"
        ),
        "inline": False,
    })

    joins = _community_joins_field(payload, key="joined_today", label="today")
    if joins:
        fields.append({"name": "🤝 Community joins today", "value": joins, "inline": False})

    streak = _revenue_streak(rows)
    stripe_today = t.get("stripe_gross_cents") or 0
    if stripe_today > 0 or (rc_today or 0) > 0:
        closer = "Revenue day locked in 💪 See everyone tomorrow."
        if streak >= 2:
            closer = f"That's {streak + 1} revenue days in a row 💚 See everyone tomorrow."
    else:
        closer = "Quiet one on revenue — tomorrow's a new day 🌅"

    return {
        "content": _pick(_OPENERS["evening"], today_utc),
        "embeds": [{
            "title": f"🌙 Evening Wrap — {today_utc.strftime('%A, %b %-d')}",
            "color": _EMBED_COLORS["evening"],
            "fields": fields,
            "footer": {"text": closer + " · UTC day, ~1h still to run · — means not measured"},
        }],
    }


_BUILDERS = {
    "morning": _build_morning,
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
    payload["username"] = (os.environ.get("DISCORD_BOT_NAME") or "FitFo Stats Bot").strip()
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
