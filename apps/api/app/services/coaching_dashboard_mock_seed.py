"""Wipe + reseed rich mock roster data for a test coach dashboard.

Used by ``python -m scripts.seed_coach_dashboard_mock``. All mock clients are
tagged ``is_test=true`` with emails ``mock+{slug}-{n}@fitfo.app`` so wipe stays
scoped to seed data.
"""

from __future__ import annotations

import logging
import random
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

DEFAULT_COACH_EMAIL = "prafull@fitfo.app"
DEFAULT_CLIENT_COUNT = 17

PERSONA_CRUSHING = "crushing"
PERSONA_ATTENTION = "attention"
PERSONA_QUIET = "quiet"
PERSONA_NEW = "new"

#: Seeded first and in order, so a small roster is always the same familiar
#: faces rather than three names drawn out of the shuffle.
_PINNED_NAMES = [
    ("LeBron James", "lebron"),
    ("Ronnie Coleman", "ronnie"),
    ("Kevin Hart", "kevin"),
]

_NAMES = [
    ("Casey Nguyen", "casey"),
    ("Riley Brooks", "riley"),
    ("Morgan Hayes", "morgan"),
    ("Taylor Quinn", "taylor"),
    ("Jamie Ortiz", "jamie"),
    ("Avery Kim", "avery"),
    ("Cameron Blake", "cameron"),
    ("Reese Dalton", "reese"),
    ("Drew Santos", "drew"),
    ("Parker Ellis", "parker"),
    ("Quinn Murphy", "quinn"),
    ("Skyler James", "skyler"),
    ("Harper Cole", "harper"),
    ("Logan Price", "logan"),
    ("Finley Shaw", "finley"),
    ("Rowan Cruz", "rowan"),
    ("Emery Wells", "emery"),
]


@dataclass
class SeedSummary:
    coach_id: str
    coach_email: str
    wiped_clients: int
    wiped_profiles: int
    created_clients: int
    created_profiles: int
    programs: int
    weekly_checkins: int
    daily_checkins: int
    messages: int
    workouts: int
    dry_run: bool


def mock_email_prefix(slug: str) -> str:
    return f"mock+{slug}-"


def mock_email_for(slug: str, index: int) -> str:
    return f"mock+{slug}-{index}@fitfo.app"


def mock_username_for(slug: str, index: int) -> str:
    return f"mock_{slug}_{index}"


def coach_slug_from_email(email: str) -> str:
    local = (email or "").strip().lower().split("@", 1)[0]
    cleaned = "".join(ch if ch.isalnum() else "_" for ch in local).strip("_")
    return cleaned or "coach"


def resolve_coach(email: str) -> Dict[str, Any]:
    clean = (email or "").strip().lower()
    if not clean:
        raise LookupError("coach_email_required")
    rows = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("id, name, handle, email, active")
        .eq("email", clean)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise LookupError(f"coach_not_found:{clean}")
    return rows[0]


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.isoformat()


def _week_start(d: date) -> date:
    return d - timedelta(days=d.weekday())  # Monday


def _persona_for_index(index: int, total: int) -> str:
    """Distribute ~5 crushing / ~5 attention / ~4 quiet / ~3 new for 17."""
    if total <= 0:
        return PERSONA_CRUSHING
    # Fixed buckets scaled to N
    crushing = max(1, round(total * 5 / 17))
    attention = max(1, round(total * 5 / 17))
    quiet = max(1, round(total * 4 / 17))
    if index < crushing:
        return PERSONA_CRUSHING
    if index < crushing + attention:
        return PERSONA_ATTENTION
    if index < crushing + attention + quiet:
        return PERSONA_QUIET
    return PERSONA_NEW


def _list_mock_clients(coach_id: str, slug: str) -> List[Dict[str, Any]]:
    prefix = mock_email_prefix(slug)
    rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, profile_id, email, is_test, name, status")
        .eq("coach_id", coach_id)
        .eq("is_test", True)
        .like("email", f"{prefix}%")
        .execute()
        .data
        or []
    )
    return rows


def wipe_mock_clients(
    coach_id: str,
    *,
    slug: str,
    dry_run: bool = False,
) -> Dict[str, int]:
    """Delete prior mock seed clients + their linked mock profiles."""
    supa = get_coaching_supabase()
    clients = _list_mock_clients(coach_id, slug)
    client_ids = [str(c["id"]) for c in clients if c.get("id")]
    profile_ids = [
        str(c["profile_id"]) for c in clients if c.get("profile_id")
    ]

    counts = {
        "clients": len(client_ids),
        "profiles": len(profile_ids),
        "messages": 0,
        "programs": 0,
    }
    if not client_ids:
        return counts

    if dry_run:
        return counts

    # Chat messages reference clients; delete explicitly for clarity.
    msg = (
        supa.table("coaching_chat_messages")
        .delete()
        .eq("coach_id", coach_id)
        .eq("chat_kind", "direct")
        .in_("client_id", client_ids)
        .execute()
    )
    counts["messages"] = len(msg.data or [])

    # Legacy inbox table still powers analytics "questions_needing_attention".
    try:
        legacy = (
            supa.table("coaching_messages")
            .delete()
            .or_(
                f"from_client_id.in.({','.join(client_ids)}),"
                f"to_client_id.in.({','.join(client_ids)})"
            )
            .execute()
        )
        counts["messages"] += len(legacy.data or [])
    except Exception as exc:  # noqa: BLE001
        _LOG.info("legacy coaching_messages wipe skipped: %s", exc)

    prog = (
        supa.table("coaching_programs")
        .delete()
        .eq("coach_id", coach_id)
        .eq("is_template", False)
        .in_("client_id", client_ids)
        .execute()
    )
    counts["programs"] = len(prog.data or [])

    # Entitlements / check-ins / workouts / memberships typically cascade, but
    # delete entitlements first when cascade is missing.
    try:
        supa.table("coaching_entitlements").delete().in_(
            "client_id", client_ids
        ).execute()
    except Exception as exc:  # noqa: BLE001
        _LOG.info("entitlement wipe skipped: %s", exc)

    try:
        supa.table("coaching_community_members").delete().in_(
            "client_id", client_ids
        ).execute()
    except Exception as exc:  # noqa: BLE001
        _LOG.info("community member wipe skipped: %s", exc)

    for table in (
        "coaching_workout_sessions",
        "coaching_daily_checkins",
        "coaching_checkins",
    ):
        try:
            supa.table(table).delete().in_("client_id", client_ids).execute()
        except Exception as exc:  # noqa: BLE001
            _LOG.info("%s wipe skipped: %s", table, exc)

    supa.table("coaching_clients").delete().in_("id", client_ids).execute()

    # Only delete profiles that still match the mock email prefix.
    prefix = mock_email_prefix(slug)
    for pid in profile_ids:
        try:
            prof = (
                supa.table("profiles")
                .select("id, email")
                .eq("id", pid)
                .limit(1)
                .execute()
                .data
                or []
            )
            if not prof:
                continue
            email = str(prof[0].get("email") or "").lower()
            if email.startswith(prefix) and email.endswith("@fitfo.app"):
                supa.table("profiles").delete().eq("id", pid).execute()
        except Exception as exc:  # noqa: BLE001
            _LOG.warning("profile wipe failed %s: %s", pid, exc)

    return counts


def _pick_templates(coach_id: str) -> List[Dict[str, Any]]:
    from app.services import coaching_programs

    templates = coaching_programs.list_templates(coach_id)
    if not templates:
        raise RuntimeError("no_program_templates")
    return templates


def _create_profile(full_name: str, email: str, username: str) -> Dict[str, Any]:
    from app.services.supabase_db import create_profile_with_email, get_supabase

    existing = (
        get_supabase()
        .table("profiles")
        .select("id, full_name, email, username")
        .eq("email", email)
        .limit(1)
        .execute()
        .data
        or []
    )
    if existing:
        return existing[0]

    profile = create_profile_with_email(full_name=full_name, email=email)
    try:
        get_supabase().table("profiles").update({"username": username}).eq(
            "id", profile["id"]
        ).execute()
        profile["username"] = username
    except Exception as exc:  # noqa: BLE001
        _LOG.info("username set skipped for %s: %s", email, exc)
    return profile


def _create_client_row(
    *,
    coach_id: str,
    profile_id: str,
    email: str,
    name: str,
    status: str,
    linked_days_ago: int,
) -> Dict[str, Any]:
    now = _now()
    linked_at = now - timedelta(days=linked_days_ago)
    payload = {
        "coach_id": coach_id,
        "profile_id": profile_id,
        "email": email,
        "name": name,
        "status": status,
        "is_test": True,
        "linked_at": _iso(linked_at),
        "intake_completed_at": _iso(linked_at + timedelta(hours=2)),
    }
    rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .insert(payload)
        .execute()
        .data
        or []
    )
    if not rows:
        raise RuntimeError(f"client_create_failed:{email}")
    return rows[0]


def _create_entitlement(
    *,
    coach_id: str,
    client_id: str,
    profile_id: str,
    email: str,
) -> Dict[str, Any]:
    payload = {
        "coach_id": coach_id,
        "client_id": client_id,
        "profile_id": profile_id,
        "email": email,
        "access_active": True,
        "status": "active",
        "granted_at": _iso(_now()),
        "claimed_at": _iso(_now()),
    }
    rows = (
        get_coaching_supabase()
        .table("coaching_entitlements")
        .insert(payload)
        .execute()
        .data
        or []
    )
    if not rows:
        raise RuntimeError(f"entitlement_create_failed:{email}")
    return rows[0]


def _seed_weekly_checkins(
    *,
    coach_id: str,
    client_id: str,
    profile_id: str,
    entitlement_id: str,
    persona: str,
    base_weight: float,
    rng: random.Random,
) -> int:
    today = _now().date()
    weeks = 3 if persona == PERSONA_NEW else (5 if persona != PERSONA_QUIET else 4)
    count = 0
    for i in range(weeks):
        ws = _week_start(today) - timedelta(weeks=i)
        # Newest week unreplied for attention personas
        reviewed = True
        if persona == PERSONA_ATTENTION and i == 0:
            reviewed = False
        if persona == PERSONA_QUIET and i == 0:
            reviewed = False
        if persona == PERSONA_NEW and i > 1:
            continue
        weight = round(base_weight - (weeks - i) * 0.4 + rng.uniform(-0.6, 0.6), 1)
        submitted = datetime.combine(
            ws + timedelta(days=6), datetime.min.time(), tzinfo=timezone.utc
        ) + timedelta(hours=18)
        if submitted > _now():
            submitted = _now() - timedelta(hours=6 + i)
        payload: Dict[str, Any] = {
            "entitlement_id": entitlement_id,
            "client_id": client_id,
            "coach_id": coach_id,
            "profile_id": profile_id,
            "weight": weight,
            "notes": _weekly_note(persona, i, rng),
            "week_start_date": ws.isoformat(),
            "submitted_at": _iso(submitted),
            "photo_urls": [],
        }
        if reviewed:
            payload["coach_feedback"] = "Solid week — keep protein high and sleep 7+."
            payload["reviewed_at"] = _iso(submitted + timedelta(hours=20))
            payload["reviewed_by"] = coach_id
        get_coaching_supabase().table("coaching_checkins").insert(payload).execute()
        count += 1
    return count


def _weekly_note(persona: str, week_offset: int, rng: random.Random) -> str:
    options = {
        PERSONA_CRUSHING: [
            "Hit all lifts. Energy high. Down 0.5 lb.",
            "PRs on squat. Sleeping well. Hungry but on plan.",
            "Travel week but still trained 4x. Feeling leaner.",
        ],
        PERSONA_ATTENTION: [
            "Knee flared mid-week — modified lunges. Want form check?",
            "Stuck on calories. Cravings at night. Advice?",
            "Stressful work week. Missed two sessions. Need a reset plan.",
        ],
        PERSONA_QUIET: [
            "Quiet week. Did what I could.",
            "Not much to report.",
            "Low motivation this week.",
        ],
        PERSONA_NEW: [
            "First full week. Sorness is real but excited.",
            "Still learning the app. Workouts feel hard in a good way.",
        ],
    }
    pool = options.get(persona) or options[PERSONA_CRUSHING]
    return pool[week_offset % len(pool)]


def _seed_daily_checkins(
    *,
    client_id: str,
    persona: str,
    base_weight: float,
    rng: random.Random,
) -> int:
    today = _now().date()
    days = 14 if persona != PERSONA_NEW else 7
    count = 0
    for i in range(days):
        d = today - timedelta(days=i)
        # Miss patterns
        if persona == PERSONA_QUIET and i in (1, 2, 5, 8, 9):
            continue
        if persona == PERSONA_ATTENTION and i in (3, 6):
            continue
        if persona == PERSONA_NEW and i > 5 and rng.random() < 0.3:
            continue
        if persona == PERSONA_CRUSHING and i == 4 and rng.random() < 0.2:
            continue

        workout = "yes"
        if d.weekday() >= 5:
            workout = "rest_day" if rng.random() < 0.5 else "yes"
        if persona == PERSONA_QUIET and rng.random() < 0.35:
            workout = "skipped"
        nutrition = "yes" if persona == PERSONA_CRUSHING else (
            "mostly" if persona != PERSONA_QUIET else "no"
        )
        payload = {
            "client_id": client_id,
            "date": d.isoformat(),
            "workout_completed": workout,
            "nutrition_on_plan": nutrition,
            "weight": round(base_weight + rng.uniform(-1.2, 0.4), 1),
            "mood": 4 if persona == PERSONA_CRUSHING else (3 if persona != PERSONA_QUIET else 2),
            "sleep_hours": round(rng.uniform(6.0, 8.5), 1),
            "energy": 4 if persona == PERSONA_CRUSHING else 3,
            "daily_steps": int(rng.uniform(6500, 12000) if persona != PERSONA_QUIET else rng.uniform(2500, 6000)),
            "water_oz": int(rng.uniform(60, 110)),
            "submitted_at": _iso(
                datetime.combine(d, datetime.min.time(), tzinfo=timezone.utc)
                + timedelta(hours=21)
            ),
            "notes": "Feeling good." if persona == PERSONA_CRUSHING else None,
        }
        try:
            get_coaching_supabase().table("coaching_daily_checkins").insert(
                payload
            ).execute()
            count += 1
        except Exception as exc:  # noqa: BLE001
            _LOG.info("daily checkin skip %s %s: %s", client_id, d, exc)
    return count


def _seed_workouts(
    *,
    client_id: str,
    persona: str,
    rng: random.Random,
) -> int:
    today = _now().date()
    if persona == PERSONA_CRUSHING:
        n = 5
    elif persona == PERSONA_ATTENTION:
        n = 3
    elif persona == PERSONA_NEW:
        n = 2
    else:
        n = 1
    count = 0
    for i in range(n):
        day = today - timedelta(days=i * 2 + rng.randint(0, 1))
        completed = datetime.combine(
            day, datetime.min.time(), tzinfo=timezone.utc
        ) + timedelta(hours=17, minutes=rng.randint(0, 90))
        payload = {
            "client_id": client_id,
            "day": (i % 4) + 1,
            "notes": f"Mock workout day {(i % 4) + 1}",
            "completed_at": _iso(completed),
            "duration_min": int(rng.uniform(35, 70)),
            "rating": 4 if persona == PERSONA_CRUSHING else 3,
        }
        get_coaching_supabase().table("coaching_workout_sessions").insert(
            payload
        ).execute()
        count += 1
    return count


def _seed_dm_thread(
    *,
    coach_id: str,
    client_id: str,
    persona: str,
    client_name: str,
    rng: random.Random,
) -> int:
    from app.services import coaching_chat_store

    now = _now()
    messages: List[tuple[bool, str, int]] = []
    # (sender_is_coach, content, hours_ago)
    if persona == PERSONA_CRUSHING:
        # End on a coach reply so these don't clog the unread/attention queue.
        messages = [
            (True, f"Hey {client_name.split()[0]} — great check-in. Keep it up!", 72),
            (False, "Thanks! Feeling strong this week.", 70),
            (True, "Love it. Lock in protein on travel days.", 68),
            (False, "Will do 💪", 66),
            (True, "Perfect — talk after next check-in.", 64),
        ]
    elif persona == PERSONA_ATTENTION:
        messages = [
            (True, "How's the knee after yesterday?", 48),
            (False, "Still a bit tender on lunges.", 36),
            (True, "Swap to step-ups for now.", 30),
            (
                False,
                "Quick question — can we drop volume this week? Work is crazy and I'm fried.",
                4,
            ),
        ]
    elif persona == PERSONA_QUIET:
        messages = [
            (True, "Hey — haven't seen you train much. Everything ok?", 96),
            (False, "Yeah just busy. I'll try to get back on track.", 90),
        ]
    else:  # new
        messages = [
            (True, f"Welcome {client_name.split()[0]}! Excited to coach you.", 120),
            (False, "Thanks! Where do I find this week's workouts?", 118),
            (True, "Coach Hub → Today. Start with Day 1 Full Body.", 116),
            (False, "Got it — starting tonight!", 10),
        ]

    count = 0
    last_from_client: Optional[str] = None
    last_created: Optional[datetime] = None
    for sender_is_coach, content, hours_ago in messages:
        created = now - timedelta(hours=hours_ago, minutes=rng.randint(0, 40))
        row = coaching_chat_store.insert_message(
            coach_id=coach_id,
            kind="direct",
            client_id=client_id,
            sender_is_coach=sender_is_coach,
            sender_client_id=None if sender_is_coach else client_id,
            content=content,
        )
        # Backdate for realistic inbox ordering.
        if row.get("id"):
            try:
                get_coaching_supabase().table("coaching_chat_messages").update(
                    {"created_at": _iso(created)}
                ).eq("id", row["id"]).execute()
            except Exception as exc:  # noqa: BLE001
                _LOG.info("message backdate skipped: %s", exc)
        if not sender_is_coach:
            last_from_client = content
            last_created = created
        count += 1

    # Mirror latest client→coach note into legacy coaching_messages so the
    # analytics attention queue / unread badge lights up.
    if last_from_client and persona in (PERSONA_ATTENTION, PERSONA_NEW, PERSONA_QUIET):
        try:
            legacy = {
                "from_client_id": client_id,
                "to_coach_id": coach_id,
                "body": last_from_client,
                "created_at": _iso(last_created or now),
            }
            get_coaching_supabase().table("coaching_messages").insert(legacy).execute()
            count += 1
        except Exception as exc:  # noqa: BLE001
            _LOG.info("legacy message seed skipped: %s", exc)

    return count


def _ensure_live_session(coach_id: str) -> None:
    from app.services import coaching_live

    supa = get_coaching_supabase()
    existing = (
        supa.table("coaching_live_sessions")
        .select("id")
        .eq("coach_id", coach_id)
        .in_("status", ["scheduled", "live"])
        .limit(1)
        .execute()
        .data
        or []
    )
    if existing:
        return
    start = _now() + timedelta(days=2, hours=2)
    coaching_live.create_session(
        coach_id,
        title="Weekly Q&A (mock seed)",
        description="Sample live session for dashboard demo.",
        scheduled_start_at=_iso(start),
        scheduled_end_at=_iso(start + timedelta(hours=1)),
        status="scheduled",
    )


def seed_mock_dashboard(
    *,
    email: str = DEFAULT_COACH_EMAIL,
    client_count: int = DEFAULT_CLIENT_COUNT,
    wipe: bool = True,
    dry_run: bool = False,
) -> SeedSummary:
    """Wipe (optional) and seed mock clients for a coach dashboard."""
    from app.services import coaching_community, coaching_programs

    coach = resolve_coach(email)
    coach_id = str(coach["id"])
    slug = coach_slug_from_email(str(coach.get("email") or email))
    handle = str(coach.get("handle") or slug)

    wiped_clients = 0
    wiped_profiles = 0
    if wipe:
        wipe_counts = wipe_mock_clients(coach_id, slug=slug, dry_run=dry_run)
        wiped_clients = wipe_counts["clients"]
        wiped_profiles = wipe_counts["profiles"]

    if dry_run:
        return SeedSummary(
            coach_id=coach_id,
            coach_email=str(coach.get("email") or email),
            wiped_clients=wiped_clients,
            wiped_profiles=wiped_profiles,
            created_clients=client_count,
            created_profiles=client_count,
            programs=client_count,
            weekly_checkins=0,
            daily_checkins=0,
            messages=0,
            workouts=0,
            dry_run=True,
        )

    templates = _pick_templates(coach_id)
    community = coaching_community.ensure_default_community(coach_id)
    _ensure_live_session(coach_id)

    rng = random.Random(f"{coach_id}:{client_count}")
    pool = list(_NAMES)
    rng.shuffle(pool)
    names = list(_PINNED_NAMES) + pool
    while len(names) < client_count:
        names.extend(_PINNED_NAMES + _NAMES)

    created_clients = 0
    created_profiles = 0
    programs = 0
    weekly_checkins = 0
    daily_checkins = 0
    messages = 0
    workouts = 0

    for i in range(client_count):
        index = i + 1
        persona = _persona_for_index(i, client_count)
        full_name, _nick = names[i]
        client_email = mock_email_for(slug, index)
        username = mock_username_for(slug, index)
        status = "paused" if persona == PERSONA_QUIET and i % 7 == 0 else "active"
        linked_days = {
            PERSONA_CRUSHING: rng.randint(40, 120),
            PERSONA_ATTENTION: rng.randint(25, 90),
            PERSONA_QUIET: rng.randint(30, 100),
            PERSONA_NEW: rng.randint(3, 14),
        }[persona]
        base_weight = rng.uniform(145, 205)

        profile = _create_profile(full_name, client_email, username)
        created_profiles += 1
        profile_id = str(profile["id"])

        client = _create_client_row(
            coach_id=coach_id,
            profile_id=profile_id,
            email=client_email,
            name=full_name,
            status=status,
            linked_days_ago=linked_days,
        )
        created_clients += 1
        client_id = str(client["id"])

        ent = _create_entitlement(
            coach_id=coach_id,
            client_id=client_id,
            profile_id=profile_id,
            email=client_email,
        )
        entitlement_id = str(ent["id"])

        if community:
            try:
                coaching_community.add_member(
                    str(community["id"]),
                    client_id=client_id,
                    profile_id=profile_id,
                    role="client",
                    status="active",
                )
            except Exception as exc:  # noqa: BLE001
                _LOG.info("community add skipped: %s", exc)

        template = templates[i % len(templates)]
        start = (_now().date() - timedelta(days=linked_days)).isoformat()
        try:
            coaching_programs.assign_template_to_client(
                coach_id,
                template_id=str(template["id"]),
                client_id=client_id,
                start_date=start,
            )
            programs += 1
        except Exception as exc:  # noqa: BLE001
            _LOG.warning("program assign failed for %s: %s", client_email, exc)

        weekly_checkins += _seed_weekly_checkins(
            coach_id=coach_id,
            client_id=client_id,
            profile_id=profile_id,
            entitlement_id=entitlement_id,
            persona=persona,
            base_weight=base_weight,
            rng=rng,
        )
        daily_checkins += _seed_daily_checkins(
            client_id=client_id,
            persona=persona,
            base_weight=base_weight,
            rng=rng,
        )
        workouts += _seed_workouts(client_id=client_id, persona=persona, rng=rng)
        messages += _seed_dm_thread(
            coach_id=coach_id,
            client_id=client_id,
            persona=persona,
            client_name=full_name,
            rng=rng,
        )

    _LOG.info(
        "seeded mock dashboard coach=%s handle=%s clients=%s",
        coach_id,
        handle,
        created_clients,
    )
    return SeedSummary(
        coach_id=coach_id,
        coach_email=str(coach.get("email") or email),
        wiped_clients=wiped_clients,
        wiped_profiles=wiped_profiles,
        created_clients=created_clients,
        created_profiles=created_profiles,
        programs=programs,
        weekly_checkins=weekly_checkins,
        daily_checkins=daily_checkins,
        messages=messages,
        workouts=workouts,
        dry_run=False,
    )


def summarize(summary: SeedSummary) -> str:
    mode = "DRY RUN" if summary.dry_run else "DONE"
    return (
        f"[{mode}] coach={summary.coach_email} ({summary.coach_id})\n"
        f"  wiped: {summary.wiped_clients} clients, {summary.wiped_profiles} profiles\n"
        f"  created: {summary.created_clients} clients, {summary.created_profiles} profiles\n"
        f"  programs={summary.programs} weekly_checkins={summary.weekly_checkins} "
        f"daily_checkins={summary.daily_checkins} messages={summary.messages} "
        f"workouts={summary.workouts}"
    )


__all__ = [
    "DEFAULT_CLIENT_COUNT",
    "DEFAULT_COACH_EMAIL",
    "SeedSummary",
    "resolve_coach",
    "seed_mock_dashboard",
    "summarize",
    "wipe_mock_clients",
]
