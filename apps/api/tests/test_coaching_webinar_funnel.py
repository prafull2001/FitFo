"""Tests for webinar signup vs attendance reconciliation."""

from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services import coaching_webinar_funnel


class CoachingWebinarFunnelTests(unittest.TestCase):
    def test_build_funnel_marks_attended_and_no_show(self) -> None:
        signups = [
            {
                "id": "lead-attended",
                "name": "Alex",
                "phone": "+15551110001",
                "email": None,
                "source": "webinar",
                "created_at": "2026-07-15T12:00:00Z",
                "notified_at": None,
            },
            {
                "id": "lead-no-show",
                "name": "Blake",
                "phone": "+15551110002",
                "email": None,
                "source": "webinar",
                "created_at": "2026-07-15T12:05:00Z",
                "notified_at": None,
            },
        ]
        attendees_payload = {
            "attendees": [
                {
                    "role": "audience",
                    "user_id": "profile-attended",
                    "guest_id": None,
                    "display_name": "Alex",
                    "joined_at": "2026-07-17T18:00:00Z",
                    "left_at": None,
                    "duration_seconds": 120,
                },
                {
                    "role": "audience",
                    "user_id": None,
                    "guest_id": "guest-abc",
                    "display_name": "Guest guest-ab",
                    "joined_at": "2026-07-17T18:01:00Z",
                    "left_at": None,
                    "duration_seconds": 60,
                },
            ]
        }

        def profile_by_phone(phone: str):
            if phone.endswith("0001"):
                return {"id": "profile-attended", "phone": phone}
            if phone.endswith("0002"):
                return {"id": "profile-no-show", "phone": phone}
            return None

        with (
            patch.object(
                coaching_webinar_funnel,
                "_webinar_signups",
                return_value=signups,
            ),
            patch.object(
                coaching_webinar_funnel,
                "_get_session",
                return_value={
                    "id": "session-1",
                    "coach_id": "coach-1",
                    "title": "Launch webinar",
                    "status": "ended",
                    "started_at": "2026-07-17T18:00:00Z",
                },
            ),
            patch.object(
                coaching_webinar_funnel,
                "community_member_coach_ids",
                return_value=["coach-1"],
            ),
            patch.object(
                coaching_webinar_funnel,
                "list_live_attendees",
                return_value=attendees_payload,
            ),
            patch.object(
                coaching_webinar_funnel,
                "get_profile_by_phone",
                side_effect=profile_by_phone,
            ),
            patch.object(
                coaching_webinar_funnel,
                "get_profile_by_id",
                return_value=None,
            ),
            patch.object(
                coaching_webinar_funnel,
                "derive_status",
                return_value="ended",
            ),
        ):
            funnel = coaching_webinar_funnel.build_webinar_funnel(
                coach_id="coach-1",
                session_id="session-1",
            )

        self.assertEqual(funnel["summary"]["signed_up"], 2)
        self.assertEqual(funnel["summary"]["attended"], 1)
        self.assertEqual(funnel["summary"]["no_show"], 1)
        self.assertEqual(funnel["summary"]["guest_viewers"], 1)
        self.assertEqual(funnel["attended"][0]["lead_id"], "lead-attended")
        self.assertEqual(funnel["no_show"][0]["lead_id"], "lead-no-show")

    def test_webinar_signups_include_live_and_webinar_sources(self) -> None:
        rows = [
            {"id": "a", "source": "live"},
            {"id": "b", "source": "webinar"},
            {"id": "c", "source": "storefront_reserve"},
            {"id": "d", "source": "LIVE_STREAM"},
        ]
        with patch(
            "app.services.coaching_webinar_funnel.fetch_community_presale_leads",
            return_value=rows,
        ):
            signups = coaching_webinar_funnel._webinar_signups("coach-1")
        self.assertEqual([r["id"] for r in signups], ["a", "b", "d"])

    def test_resolve_no_show_leads_for_blast(self) -> None:
        funnel = {
            "no_show": [{"lead_id": "lead-1"}, {"lead_id": "lead-2"}],
            "attended": [],
            "unmatched_signups": [],
        }
        signups = [
            {"id": "lead-1", "phone": "+1", "source": "webinar"},
            {"id": "lead-3", "phone": "+2", "source": "webinar"},
        ]
        with (
            patch.object(
                coaching_webinar_funnel,
                "build_webinar_funnel",
                return_value=funnel,
            ),
            patch.object(
                coaching_webinar_funnel,
                "_webinar_signups",
                return_value=signups,
            ),
        ):
            rows = coaching_webinar_funnel.resolve_webinar_blast_leads(
                coach_id="coach-1",
                session_id="session-1",
                audience="no_show",
            )
        self.assertEqual([r["id"] for r in rows], ["lead-1"])


if __name__ == "__main__":
    unittest.main()
