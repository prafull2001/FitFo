#!/usr/bin/env python3
"""Run the real API locally against an in-memory database, for UI verification.

Why this exists: the campaigns dashboard cannot be trusted until somebody has
actually clicked through it, and the only database this project has is
production. Pointing a dev server at production to "just look" is how a test
send reaches a real customer.

This boots the genuine FastAPI app — real routers, real services, real engine
logic — with ``get_supabase`` swapped for the in-memory fake from the test
suite and both senders replaced by recorders. Nothing can reach Resend, Telnyx,
or Supabase. The data below is shaped like the real thing (five creators, a
31-day drip, an evergreen rotation, a webinar funnel, delivery and engagement
events) so every screen has something to render.

    cd apps/api && .venv/bin/python scripts/run_local_marketing_demo.py

Then point the web app at it:

    cd apps/web && API_INTERNAL_URL=http://127.0.0.1:8899 \
      ADMIN_API_TOKEN=local-demo ADMIN_USERS_ENABLED=1 \
      ADMIN_DASHBOARD_PASSWORD= npx next dev -p 3010
"""

from __future__ import annotations

import os
import random
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(_ROOT))
sys.path.insert(0, str(_ROOT / "tests"))

# Must be set before the app imports anything that reads them.
os.environ.setdefault("ADMIN_USERS_ENABLED", "1")
os.environ.setdefault("ADMIN_API_TOKEN", "local-demo")
os.environ.setdefault("DISABLE_NOTIFICATION_SCHEDULER", "1")
os.environ.setdefault("DISABLE_MARKETING_ENGINE", "1")
os.environ.setdefault("PUBLIC_API_URL", "http://127.0.0.1:8899")

from marketing_fakes import FakeSupabase, _PATCH_TARGETS  # noqa: E402

FAKE = FakeSupabase()
NOW = datetime(2026, 8, 3, 15, 0, tzinfo=timezone.utc)


def _iso(moment: datetime) -> str:
    return moment.isoformat()


def _install_fake() -> None:
    """Point every module's ``get_supabase`` at the fake, and gag the senders."""
    import importlib

    for target in _PATCH_TARGETS:
        try:
            module = importlib.import_module(target)
        except ImportError:
            continue
        if hasattr(module, "get_supabase"):
            module.get_supabase = lambda: FAKE  # type: ignore[assignment]

    from app.services import email_send, telnyx_sms

    def _blocked_email(**kwargs):
        raise RuntimeError(
            "Local demo: outbound email is disabled. Nothing here can reach a real inbox."
        )

    def _blocked_sms(**kwargs):
        raise RuntimeError(
            "Local demo: outbound SMS is disabled. Nothing here can reach a real phone."
        )

    email_send.send_email = _blocked_email  # type: ignore[assignment]
    telnyx_sms.send_sms = _blocked_sms  # type: ignore[assignment]
    email_send.email_configured = lambda: True  # type: ignore[assignment]
    telnyx_sms.sms_configured = lambda: True  # type: ignore[assignment]


CREATORS = [
    ("Jacob Oestreicher", "jacoboestreichercoaching"),
    ("Nuno", "nunoliftz"),
    ("Jesse Wilson", "jesse"),
    ("Gabe Oreki", "gabeoreki"),
    ("Nirv Swim School", "nirv"),
]


def _seed() -> None:
    from app.services import marketing_templates as templates

    coaches = []
    for name, handle in CREATORS:
        row = {
            "id": str(uuid.uuid4()),
            "name": name,
            "brand_name": name,
            "handle": handle,
            "active": True,
        }
        FAKE.seed("coaching_coaches", [row])
        coaches.append(row)

    FAKE.seed(
        "marketing_settings",
        [{"key": "global", "value": {"engine_enabled": False, "sms_daily_segment_cap": 2000}}],
    )

    rng = random.Random(7)
    contact_ids: list[str] = []
    for index in range(140):
        coach = coaches[index % len(coaches)] if index % 3 else None
        contact = {
            "id": str(uuid.uuid4()),
            "email": f"lead{index}@example.com",
            "phone": f"+1914555{index:04d}",
            "first_name": rng.choice(["Alex", "Sam", "Jordan", "Riley", "Casey", "Morgan"]),
            "full_name": f"Lead {index}",
            "country": rng.choice(["US", "US", "US", "CA", "GB"]),
            "source": "coaching_presale_leads",
            "coach_id": coach["id"] if coach else None,
            "coach_source": "lead_source:coaching_presale_leads" if coach else None,
            "email_status": "unsubscribed" if index % 23 == 0 else "subscribed",
            "sms_status": "subscribed" if index % 4 == 0 else "unknown",
            "tags": ["warm"] if index % 5 == 0 else [],
            "created_at": _iso(NOW - timedelta(days=rng.randint(1, 90))),
        }
        FAKE.seed("marketing_contacts", [contact])
        contact_ids.append(contact["id"])

    plans = [
        ("nurture-jesse", "Jesse — 31-day lead nurture", coaches[2], "sequence", "active"),
        ("nurture-gabe", "Gabe — 31-day lead nurture", coaches[3], "sequence", "active"),
        ("nurture-nirv", "Nirv — 31-day lead nurture", coaches[4], "sequence", "paused"),
        ("nurture-jacob-and-nuno", "Jacob & Nuno — 31-day lead nurture", coaches[0], "sequence", "active"),
        ("evergreen-nurture", "Evergreen nurture — never-converted leads", None, "evergreen", "active"),
        ("webinar-funnel", "Webinar funnel — reminders + replay", coaches[2], "event", "draft"),
    ]

    for offset, (key, name, coach, mode, status) in enumerate(plans):
        campaign_id = str(uuid.uuid4())
        FAKE.seed(
            "marketing_campaigns",
            [
                {
                    "id": campaign_id,
                    "key": key,
                    "name": name,
                    "channel": "multi" if mode == "evergreen" else "email",
                    "schedule_mode": mode,
                    "status": status,
                    "coach_id": coach["id"] if coach else None,
                    "daily_budget_usd": 30 if mode == "evergreen" else 0,
                    "event_at": _iso(NOW + timedelta(days=6)) if mode == "event" else None,
                    "created_at": _iso(NOW - timedelta(days=40 - offset)),
                }
            ],
        )

        if mode == "event":
            step_specs = templates.webinar_steps()
        elif mode == "evergreen":
            step_specs = templates.evergreen_steps()
        else:
            step_specs = templates.email_steps()

        step_ids = []
        for spec in step_specs:
            step_id = str(uuid.uuid4())
            FAKE.seed("marketing_campaign_steps", [{**spec, "id": step_id, "campaign_id": campaign_id}])
            step_ids.append(step_id)

        list_id = str(uuid.uuid4())
        FAKE.seed(
            "marketing_lists",
            [
                {
                    "id": list_id,
                    "key": f"{key}-leads",
                    "name": f"{name} leads",
                    "campaign_id": campaign_id,
                    "auto_sources": ["coaching_presale_leads"],
                }
            ],
        )

        members = contact_ids[offset * 12 : offset * 12 + 34]
        for contact_id in members:
            FAKE.seed(
                "marketing_list_members",
                [{"id": str(uuid.uuid4()), "list_id": list_id, "contact_id": contact_id, "status": "active"}],
            )

        # Enrollments plus a plausible send/engagement history, so the
        # analytics screens render real distributions rather than zeroes.
        for position, contact_id in enumerate(members):
            enrollment_id = str(uuid.uuid4())
            cursor = rng.randint(0, min(6, len(step_ids)))
            FAKE.seed(
                "marketing_enrollments",
                [
                    {
                        "id": enrollment_id,
                        "campaign_id": campaign_id,
                        "contact_id": contact_id,
                        "status": "active" if position % 9 else "completed",
                        "step_cursor": cursor,
                        "enrolled_at": _iso(NOW - timedelta(days=rng.randint(2, 30))),
                        "next_due_at": _iso(NOW + timedelta(hours=rng.randint(1, 40))),
                    }
                ],
            )
            for step_position in range(cursor):
                send_id = str(uuid.uuid4())
                sent_at = NOW - timedelta(days=cursor - step_position, hours=rng.randint(0, 9))
                opened = rng.random() < 0.42
                clicked = opened and rng.random() < 0.28
                proxy = opened and rng.random() < 0.35
                FAKE.seed(
                    "marketing_sends",
                    [
                        {
                            "id": send_id,
                            "campaign_id": campaign_id,
                            "step_id": step_ids[step_position],
                            "enrollment_id": enrollment_id,
                            "contact_id": contact_id,
                            "step_index": step_position + 1,
                            "channel": "email",
                            "recipient": f"lead{position}@example.com",
                            "subject": f"Day {step_position + 1}",
                            "status": "delivered" if rng.random() > 0.03 else "bounced",
                            "open_count": 1 if opened else 0,
                            "click_count": 1 if clicked else 0,
                            "cost_usd": 0.0004,
                            "country": "US",
                            "sent_at": _iso(sent_at),
                            "created_at": _iso(sent_at),
                        }
                    ],
                )
                events = [("sent", False), ("delivered", False)]
                if opened:
                    events.append(("open", proxy))
                if clicked:
                    events.append(("click", False))
                for event_type, is_proxy in events:
                    FAKE.seed(
                        "marketing_events",
                        [
                            {
                                "id": str(uuid.uuid4()),
                                "send_id": send_id,
                                "campaign_id": campaign_id,
                                "step_id": step_ids[step_position],
                                "contact_id": contact_id,
                                "channel": "email",
                                "type": event_type,
                                "is_proxy": is_proxy,
                                "country": rng.choice(["US", "US", "CA", "GB"]),
                                "city": rng.choice(["New York", "Austin", "Toronto", "London"]),
                                "device_type": rng.choice(["mobile", "desktop", "tablet"]),
                                "client_name": rng.choice(["Apple Mail", "Gmail", "Outlook"]),
                                "dwell_ms": rng.randint(2000, 26000) if event_type == "open" and not is_proxy else None,
                                "occurred_at": _iso(sent_at + timedelta(minutes=rng.randint(3, 400))),
                            }
                        ],
                    )

    for index in range(9):
        FAKE.seed(
            "marketing_inbound",
            [
                {
                    "id": str(uuid.uuid4()),
                    "channel": "sms" if index % 2 else "email",
                    "from_address": f"+1914555{index:04d}" if index % 2 else f"lead{index}@example.com",
                    "body": rng.choice(
                        [
                            "how much is it a month?",
                            "can I start next week?",
                            "STOP",
                            "do you do swim programmes?",
                        ]
                    ),
                    "keyword": "stop" if index == 4 else None,
                    "forward_status": "forwarded" if index % 3 else "pending",
                    "handled_status": "open",
                    "received_at": _iso(NOW - timedelta(hours=index * 5)),
                }
            ],
        )

    FAKE.seed(
        "marketing_test_recipients",
        [{"id": str(uuid.uuid4()), "label": "Vivaan", "email": "vivaan@fitfo.app", "phone": "+19145550100"}],
    )

    print(
        "Seeded: "
        f"{len(FAKE.rows('marketing_campaigns'))} campaigns, "
        f"{len(FAKE.rows('marketing_campaign_steps'))} steps, "
        f"{len(FAKE.rows('marketing_contacts'))} contacts, "
        f"{len(FAKE.rows('marketing_sends'))} sends, "
        f"{len(FAKE.rows('marketing_events'))} events, "
        f"{len(FAKE.rows('marketing_inbound'))} inbound"
    )


def main() -> int:
    _install_fake()
    _seed()

    import uvicorn

    from app.main import app

    print("\nLocal marketing demo on http://127.0.0.1:8899")
    print("Outbound email and SMS are hard-disabled. No production data is reachable.\n")
    uvicorn.run(app, host="127.0.0.1", port=8899, log_level="warning")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
