"""Pre-call summary: aggregates a client's recent activity into a compact,
windowed snapshot and streams an AI-generated coach-facing recap from it.

Reuses ``coaching_cohort.get_client_deep_dive`` for the underlying Supabase
reads (and its coach-ownership scoping) rather than re-querying from scratch;
this module only windows/reshapes that data and adds the OpenAI call.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from datetime import datetime, timedelta, timezone
from typing import Any, AsyncIterator, Dict, List, Optional

import httpx

from app.services import coaching_cohort
from app.services.coaching_db import get_coaching_supabase
from app.services.openai_retry import RETRYABLE_STATUSES, compute_backoff_delay

_log = logging.getLogger(__name__)

OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
DEFAULT_MODEL = "gpt-4.1-mini"
CONTEXT_WINDOW_DAYS = 21
_MAX_CONNECT_ATTEMPTS = 3


def _openai_api_key() -> str:
    key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    if not key:
        raise RuntimeError("OPENAI_API_KEY is not set")
    return key


def _model() -> str:
    return (os.environ.get("OPENAI_CHAT_MODEL") or DEFAULT_MODEL).strip()


def _within_window(rows: List[Dict[str, Any]], date_key: str, days: int) -> List[Dict[str, Any]]:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).date().isoformat()
    out = []
    for row in rows:
        value = str(row.get(date_key) or "")[:10]
        if value and value >= cutoff:
            out.append(row)
    return out


def _pct(numerator: int, denominator: int) -> Optional[float]:
    if denominator <= 0:
        return None
    return round(100.0 * numerator / denominator, 1)


def _avg(values: List[Any]) -> Optional[float]:
    nums = [float(v) for v in values if v is not None]
    return round(sum(nums) / len(nums), 1) if nums else None


def _last_one_on_one_session(supa: Any, coach_id: str, client_id: str) -> Optional[Dict[str, Any]]:
    """Most recent past 1:1 session for this exact coach/client pair.

    Coaching group lives have no per-client attendance record, so "what we
    discussed last time" can only be sourced reliably from 1:1 sessions.
    """
    now_iso = datetime.now(timezone.utc).isoformat()
    try:
        res = (
            supa.table("coaching_sessions")
            .select("id, title, scheduled_for, recording_notes")
            .eq("coach_id", coach_id)
            .eq("client_id", client_id)
            .eq("type", "one_on_one")
            .eq("cancelled", False)
            .lt("scheduled_for", now_iso)
            .order("scheduled_for", desc=True)
            .limit(1)
            .execute()
        )
        rows = list(res.data or [])
    except Exception:
        rows = []
    return rows[0] if rows else None


def get_precall_context(coach: Dict[str, Any], client_id: str) -> Optional[Dict[str, Any]]:
    """Coach-scoped, windowed snapshot of a client's recent activity, built
    for a pre-call recap prompt. Returns None if the client isn't found or
    isn't owned by this coach (mirrors ``get_client_deep_dive``'s scoping).
    """
    deep = coaching_cohort.get_client_deep_dive(coach, client_id)
    if deep is None:
        return None

    supa = get_coaching_supabase()
    checkins = _within_window(deep.get("checkins") or [], "date", CONTEXT_WINDOW_DAYS)
    workouts = _within_window(deep.get("workouts") or [], "completed_at", CONTEXT_WINDOW_DAYS)
    workout_logs = _within_window(deep.get("workout_logs") or [], "created_at", CONTEXT_WINDOW_DAYS)
    nutrition = _within_window(deep.get("nutrition") or [], "date", CONTEXT_WINDOW_DAYS)
    cardio_logs = _within_window(deep.get("cardio_logs") or [], "date", CONTEXT_WINDOW_DAYS)

    # checkins/workout_logs come back newest-first from get_client_deep_dive.
    completed = [c for c in checkins if c.get("workout_completed") in ("yes", "modified")]
    on_plan = [c for c in checkins if c.get("nutrition_on_plan") in ("yes", "mostly")]
    recent7 = checkins[:7]
    prior7 = checkins[7:14]

    adherence = {
        "window_days": CONTEXT_WINDOW_DAYS,
        "checkins_logged": len(checkins),
        "workouts_completed_pct": _pct(len(completed), len(checkins)),
        "nutrition_on_plan_pct": _pct(len(on_plan), len(checkins)),
        "mood_avg_recent_7d": _avg([c.get("mood") for c in recent7]),
        "mood_avg_prior_7d": _avg([c.get("mood") for c in prior7]),
        "sleep_hours_avg_recent_7d": _avg([c.get("sleep_hours") for c in recent7]),
        "sleep_hours_avg_prior_7d": _avg([c.get("sleep_hours") for c in prior7]),
    }

    client = deep.get("client") or {}
    return {
        "client": {
            "id": client.get("id"),
            "name": client.get("preferred_name") or client.get("name"),
            "goal_statement": client.get("goal_statement"),
        },
        "window_days": CONTEXT_WINDOW_DAYS,
        "adherence": adherence,
        "recent_checkins": checkins,
        "recent_workouts": workouts,
        "recent_workout_logs": workout_logs[:120],
        "recent_nutrition": nutrition,
        "recent_cardio_logs": cardio_logs,
        "prs": deep.get("prs") or [],
        "weekly_check_ins": (deep.get("weekly_check_ins") or [])[:3],
        "last_session": _last_one_on_one_session(supa, coach["id"], client_id),
        "intake": deep.get("intake"),
    }


def build_precall_prompt(
    context: Dict[str, Any],
) -> List[Dict[str, str]]:
    system = (
        "You are preparing a fitness coach for an upcoming 1-on-1 call with a "
        "client. Write a concise, coach-facing recap, not a client-facing "
        "message. Use only the JSON data provided. Never invent numbers, "
        "workouts, targets, or events. Omit a point rather than guessing.\n\n"
        "Cover briefly:\n"
        "1. Adherence summary, including workout completion and nutrition "
        f"on-plan percentages over the last {context.get('window_days')} days\n"
        "2. Notable events, including missed workouts, PRs, mood, and sleep\n"
        "3. Macro and nutrition adherence compared with available targets\n"
        "4. Changes since the last call when last_session is available\n"
        "5. Two or three suggested talking points\n\n"
        "Use plain text, no markdown headers, and stay under 250 words."
    )

    # Compact serialization reduces request size without changing its data.
    context_json = json.dumps(
        context,
        default=str,
        ensure_ascii=False,
        separators=(",", ":"),
    )

    return [
        {
            "role": "system",
            "content": system,
        },
        {
            "role": "user",
            "content": f"Client activity data (JSON):\n{context_json}",
        },
    ]


async def stream_precall_summary(
    context: Dict[str, Any],
) -> AsyncIterator[str]:
    """Stream OpenAI output without duplicating partial generations.

    Connection/status failures are retried only before the first output token.
    Once output starts, any interruption is surfaced to the caller instead of
    restarting the generation and repeating its prefix.
    """

    headers = {
        "Authorization": f"Bearer {_openai_api_key()}",
        "Content-Type": "application/json",
        "Accept-Encoding": "gzip",
    }

    payload = {
        "model": _model(),
        "messages": build_precall_prompt(context),
        "temperature": 0.4,
        # A 250-word response generally needs far less than the previous 700.
        "max_tokens": 500,
        "stream": True,
    }

    timeout = httpx.Timeout(
        connect=15.0,
        read=120.0,
        write=30.0,
        pool=15.0,
    )

    output_started = False

    async with httpx.AsyncClient(timeout=timeout) as client:
        for attempt in range(1, _MAX_CONNECT_ATTEMPTS + 1):
            try:
                async with client.stream(
                    "POST",
                    OPENAI_CHAT_URL,
                    headers=headers,
                    json=payload,
                ) as response:
                    if response.status_code != 200:
                        response_body = await response.aread()

                        can_retry = (
                            not output_started
                            and response.status_code in RETRYABLE_STATUSES
                            and attempt < _MAX_CONNECT_ATTEMPTS
                        )

                        if can_retry:
                            delay = compute_backoff_delay(
                                attempt,
                                response,
                            )

                            _log.warning(
                                "precall_summary_stream "
                                "status=%s retry_in=%.2fs attempt=%s/%s",
                                response.status_code,
                                delay,
                                attempt,
                                _MAX_CONNECT_ATTEMPTS,
                            )

                            await asyncio.sleep(delay)
                            continue

                        raise RuntimeError(
                            "OpenAI summary request failed with "
                            f"HTTP {response.status_code}: "
                            f"{response_body[:500]!r}"
                        )

                    async for line in response.aiter_lines():
                        if not line or not line.startswith("data:"):
                            continue

                        data = line[len("data:"):].strip()

                        if data == "[DONE]":
                            return

                        try:
                            chunk = json.loads(data)
                        except ValueError:
                            continue

                        choices = chunk.get("choices") or []

                        if not choices:
                            continue

                        token = (
                            choices[0].get("delta") or {}
                        ).get("content")

                        if not isinstance(token, str) or not token:
                            continue

                        output_started = True
                        yield token

                    return

            except httpx.RequestError as exc:
                # Retrying after tokens were already yielded would duplicate
                # the beginning of the summary.
                if output_started:
                    raise RuntimeError(
                        "OpenAI stream was interrupted after output began."
                    ) from exc

                if attempt >= _MAX_CONNECT_ATTEMPTS:
                    raise RuntimeError(
                        "Could not connect to the OpenAI summary service."
                    ) from exc

                delay = compute_backoff_delay(attempt, None)

                _log.warning(
                    "precall_summary_stream "
                    "network_error=%s retry_in=%.2fs attempt=%s/%s",
                    exc,
                    delay,
                    attempt,
                    _MAX_CONNECT_ATTEMPTS,
                )

                await asyncio.sleep(delay)
