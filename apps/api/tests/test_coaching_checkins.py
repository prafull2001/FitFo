from __future__ import annotations

import unittest
from datetime import date, timedelta
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from tests.coaching_fakes import FakeSupabase

TODAY = date(2026, 6, 24)  # a mid-week day (Wed)
MONDAY = date(2026, 6, 22)  # full questionnaire day for weekly cadence
WEEK_START = TODAY - timedelta(days=TODAY.weekday())  # Monday of that week

ANGLED_PHOTOS = [
    {"url": "https://x/front.jpg", "angle": "front"},
    {"url": "https://x/side.jpg", "angle": "side"},
    {"url": "https://x/back.jpg", "angle": "back"},
]


def _db(checkins=None, *, interval_days: int = 7, client_created_at: str | None = None):
    client_row = {"id": "client-1", "check_in_interval_days": interval_days}
    if client_created_at is not None:
        client_row["created_at"] = client_created_at
    return FakeSupabase(
        {
            "coaching_entitlements": [
                {
                    "id": "ent-1",
                    "profile_id": "prof-1",
                    "coach_id": "coach-1",
                    "offer_id": "offer-1",
                    "client_id": "client-1",
                    "access_active": True,
                }
            ],
            "coaching_clients": [client_row],
            "coaching_checkins": checkins or [],
        }
    )


def _patch_supa(db):
    # Both the checkins service and the shared entitlement helper resolve Supabase.
    return [
        patch("app.services.coaching_checkins.get_coaching_supabase", return_value=db),
        patch("app.services.coaching_entitlements.get_coaching_supabase", return_value=db),
    ]


class CheckinServiceTests(unittest.TestCase):
    def _run(self, db, fn):
        ps = _patch_supa(db)
        for p in ps:
            p.start()
        try:
            return fn()
        finally:
            for p in ps:
                p.stop()

    def test_status_not_submitted(self):
        from app.services import coaching_checkins as svc

        out = self._run(_db(), lambda: svc.get_status("prof-1", "coach-1", today=TODAY))
        self.assertFalse(out["submitted_this_week"])
        self.assertEqual(out["week_start_date"], WEEK_START.isoformat())
        self.assertEqual(out["days_left"], 7 - TODAY.weekday())
        self.assertIsNone(out["last_checkin"])

    def test_review_state_transitions(self):
        from app.services import coaching_checkins as svc

        self.assertEqual(
            svc.review_state({"submitted_at": "2026-07-15T12:00:00Z"}),
            "awaiting_coach_review",
        )
        self.assertEqual(
            svc.review_state(
                {"submitted_at": "x", "reviewed_at": "y", "coach_adjustments": {}}
            ),
            "reviewed",
        )
        self.assertEqual(
            svc.review_state(
                {
                    "submitted_at": "x",
                    "reviewed_at": "y",
                    "coach_adjustments": {"targets_updated": True},
                }
            ),
            "updated_plan_available",
        )
        self.assertEqual(
            svc.review_state(
                {
                    "submitted_at": "x",
                    "reviewed_at": "y",
                    "client_viewed_at": "z",
                    "coach_adjustments": {"targets_updated": True},
                }
            ),
            "viewed_by_client",
        )

    def test_coach_review_persists_feedback(self):
        from app.services import coaching_checkins as svc

        db = FakeSupabase(
            {
                "coaching_checkins": [
                    {
                        "id": "ci-1",
                        "coach_id": "coach-1",
                        "client_id": "client-1",
                        "profile_id": "prof-1",
                        "submitted_at": "2026-07-15T12:00:00+00:00",
                        "photo_urls": ANGLED_PHOTOS,
                        "questionnaire": {},
                    }
                ]
            }
        )
        with patch("app.services.coaching_checkins.get_coaching_supabase", return_value=db):
            out = svc.coach_review_checkin(
                "coach-1",
                "ci-1",
                coach_feedback="Great week — keep protein high.",
                coach_adjustments={"targets_updated": True, "changes_made": "Protein +10g"},
            )
        self.assertEqual(out["review_state"], "updated_plan_available")
        self.assertEqual(out["coach_feedback"], "Great week — keep protein high.")
        self.assertTrue(out["reviewed_at"])
        self.assertEqual(out["reviewed_by"], "coach-1")

    def test_week_prefill_objective_fields(self):
        from app.services import coaching_checkins as svc

        db = FakeSupabase(
            {
                "coaching_entitlements": [
                    {
                        "id": "ent-1",
                        "profile_id": "prof-1",
                        "coach_id": "coach-1",
                        "offer_id": "offer-1",
                        "client_id": "client-1",
                        "access_active": True,
                    }
                ],
                "coaching_clients": [{"id": "client-1", "check_in_interval_days": 7}],
                "coaching_checkins": [
                    {
                        "id": "ci-old",
                        "client_id": "client-1",
                        "weight": 182,
                        "week_start_date": (WEEK_START - timedelta(days=7)).isoformat(),
                        "submitted_at": f"{WEEK_START - timedelta(days=7)}T12:00:00+00:00",
                        "photo_urls": [],
                    }
                ],
                "coaching_workout_sessions": [
                    {
                        "id": "s1",
                        "client_id": "client-1",
                        "day": 1,
                        "completed_at": f"{TODAY.isoformat()}T12:00:00Z",
                        "notes": '{"week": 1, "day": 1}',
                    }
                ],
                "coaching_nutrition_targets": [
                    {"client_id": "client-1", "calories": 2000, "protein_g": 160, "steps": 10000}
                ],
                "coaching_nutrition_logs": [
                    {
                        "client_id": "client-1",
                        "date": TODAY.isoformat(),
                        "calories": 1900,
                        "protein_g": 150,
                    }
                ],
                "coaching_steps_logs": [
                    {"client_id": "client-1", "date": TODAY.isoformat(), "steps": 9000}
                ],
                "coaching_weight_logs": [
                    {"client_id": "client-1", "date": TODAY.isoformat(), "weight_lbs": 180}
                ],
                "coaching_intake_responses": [],
            }
        )
        program = {
            "weeks": [
                {
                    "workouts": [
                        {"day": 1, "exercises": [{"name": "A"}]},
                        {"day": 2, "exercises": [{"name": "B"}]},
                    ]
                }
            ]
        }
        with patch("app.services.coaching_checkins.get_coaching_supabase", return_value=db), patch(
            "app.services.coaching_entitlements.get_coaching_supabase", return_value=db
        ), patch(
            "app.services.coaching_daily_dashboard.get_coaching_supabase", return_value=db
        ), patch(
            "app.services.coaching_client._client_visible_program", return_value=program
        ), patch(
            "app.services.coaching_client._current_week", return_value=1
        ):
            prefill = svc.build_week_prefill("client-1", today=TODAY)
            merged = svc.merge_questionnaire_with_objective(
                {"energy_level": 4, "workouts_planned": 99},
                "client-1",
                today=TODAY,
            )

        self.assertEqual(prefill["workouts_planned"], 2)
        self.assertEqual(prefill["workouts_completed"], 1)
        self.assertEqual(prefill["latest_weight_lbs"], 180)
        self.assertEqual(prefill["weight_change_lbs"], -2.0)
        self.assertEqual(merged["energy_level"], 4)
        self.assertEqual(merged["workouts_planned"], 2)
        self.assertEqual(merged["workout_completion"], "missed_1")
        self.assertNotEqual(merged.get("workouts_planned"), 99)

    def test_status_submitted_this_week(self):
        from app.services import coaching_checkins as svc

        existing = [
            {
                "id": "ci-1",
                "client_id": "client-1",
                "coach_id": "coach-1",
                "profile_id": "prof-1",
                "week_start_date": WEEK_START.isoformat(),
                "weight": 180,
                "submitted_at": "2026-06-24T00:00:00Z",
            }
        ]
        out = self._run(
            _db(existing), lambda: svc.get_status("prof-1", "coach-1", today=TODAY)
        )
        self.assertTrue(out["submitted_this_week"])
        self.assertEqual(out["interval_days"], 7)
        self.assertIsNotNone(out["last_checkin"])

    def test_status_every_two_days(self):
        from app.services import coaching_checkins as svc

        out = self._run(
            _db(interval_days=2),
            lambda: svc.get_status("prof-1", "coach-1", today=TODAY),
        )
        self.assertFalse(out["submitted_this_week"])
        self.assertEqual(out["interval_days"], 2)
        self.assertEqual(out["week_start_date"], TODAY.isoformat())
        self.assertEqual(out["days_left"], 2)

    def test_status_never_checked_in_anchors_to_enrollment(self):
        # B26: a client who has never checked in should be nudged toward a real
        # deadline anchored to enrollment, not a window that resets to `today`
        # every call. Enrolled 5 days ago on a 2-day cadence, TODAY (06-24)
        # falls in the [06-23, 06-25) window.
        from app.services import coaching_checkins as svc

        out = self._run(
            _db(interval_days=2, client_created_at=(TODAY - timedelta(days=5)).isoformat()),
            lambda: svc.get_status("prof-1", "coach-1", today=TODAY),
        )
        self.assertFalse(out["submitted_this_week"])
        self.assertEqual(out["week_start_date"], (TODAY - timedelta(days=1)).isoformat())
        self.assertEqual(out["days_left"], 1)

    def test_status_every_two_days_after_submit(self):
        from app.services import coaching_checkins as svc

        existing = [
            {
                "id": "ci-1",
                "client_id": "client-1",
                "coach_id": "coach-1",
                "profile_id": "prof-1",
                "week_start_date": TODAY.isoformat(),
                "weight": 180,
                "submitted_at": "2026-06-24T12:00:00Z",
            }
        ]
        out = self._run(
            _db(existing, interval_days=2),
            lambda: svc.get_status("prof-1", "coach-1", today=TODAY),
        )
        self.assertTrue(out["submitted_this_week"])
        self.assertEqual(out["days_left"], 2)

    def test_submit_inserts_row(self):
        from app.services import coaching_checkins as svc

        db = _db()
        out = self._run(
            db,
            lambda: svc.submit(
                "prof-1",
                "coach-1",
                weight=181.5,
                notes="good week",
                photo_urls=ANGLED_PHOTOS,
                today=MONDAY,
            ),
        )
        self.assertEqual(out["week_start_date"], WEEK_START.isoformat())
        self.assertEqual(out["photo_urls"], ANGLED_PHOTOS)
        self.assertEqual(out["client_id"], "client-1")
        self.assertEqual(len(db.tables["coaching_checkins"]), 1)

    def test_submit_requires_angled_photos(self):
        from app.services import coaching_checkins as svc

        db = _db()
        with self.assertRaises(svc.MissingProgressPhotosError):
            self._run(
                db,
                lambda: svc.submit(
                    "prof-1",
                    "coach-1",
                    weight=180,
                    notes="",
                    photo_urls=[{"url": "https://x/front.jpg", "angle": "front"}],
                    today=MONDAY,
                ),
            )

    def test_weekly_status_stays_open_midweek(self):
        """Missing Monday must not lock the member out of this week's check-in."""
        from app.services import coaching_checkins as svc

        out = self._run(_db(), lambda: svc.get_status("prof-1", "coach-1", today=TODAY))
        self.assertTrue(out["can_submit_new"])
        self.assertTrue(out["full_checkin_open"])
        self.assertFalse(out["full_checkin_monday_only"])
        # Still anchored to this week's Monday — not next week's.
        self.assertEqual(out["week_start_date"], WEEK_START.isoformat())

    def test_normalize_legacy_photo_urls(self):
        from app.services import coaching_checkins as svc

        self.assertEqual(
            svc.normalize_photo_urls(["https://x/a.jpg"]),
            [{"url": "https://x/a.jpg", "angle": None}],
        )

    def test_submit_twice_same_day_raises(self):
        from app.services import coaching_checkins as svc

        db = _db()

        def go():
            svc.submit(
                "prof-1", "coach-1", weight=180, notes="", photo_urls=ANGLED_PHOTOS, today=MONDAY
            )
            # Align stored submitted_at with the frozen test day (service uses wall clock).
            db.tables["coaching_checkins"][0]["submitted_at"] = "2026-06-22T12:00:00Z"
            svc.submit(
                "prof-1", "coach-1", weight=181, notes="", photo_urls=ANGLED_PHOTOS, today=MONDAY
            )

        with self.assertRaises(svc.AlreadySubmittedTodayError):
            self._run(db, go)

    def test_weekly_submit_allowed_midweek_same_week(self):
        """Tue–Sun submissions still tag this week's Monday, not next week's."""
        from app.services import coaching_checkins as svc

        db = _db()
        out = self._run(
            db,
            lambda: svc.submit(
                "prof-1",
                "coach-1",
                weight=180,
                notes="",
                photo_urls=ANGLED_PHOTOS,
                today=TODAY,
            ),
        )
        self.assertEqual(out["week_start_date"], WEEK_START.isoformat())
        self.assertEqual(len(db.tables["coaching_checkins"]), 1)

    def test_shorter_cadence_allows_midweek_submit(self):
        from app.services import coaching_checkins as svc

        db = _db(interval_days=2)
        out = self._run(
            db,
            lambda: svc.submit(
                "prof-1",
                "coach-1",
                weight=181,
                notes="",
                photo_urls=ANGLED_PHOTOS,
                today=TODAY,
            ),
        )
        self.assertEqual(out["weight"], 181)
        self.assertEqual(len(db.tables["coaching_checkins"]), 1)

    def test_update_checkin(self):
        from app.services import coaching_checkins as svc

        existing = [
            {
                "id": "ci-1",
                "client_id": "client-1",
                "coach_id": "coach-1",
                "profile_id": "prof-1",
                "week_start_date": WEEK_START.isoformat(),
                "weight": 180,
                "notes": "old",
                "photo_urls": ["https://x/a.jpg"],
                "submitted_at": "2026-06-24T00:00:00Z",
            }
        ]
        db = _db(existing)
        out = self._run(
            db,
            lambda: svc.update("prof-1", "ci-1", weight=182, notes="updated", photo_urls=None),
        )
        self.assertEqual(out["weight"], 182)
        self.assertEqual(out["notes"], "updated")

    def test_submit_without_entitlement_raises(self):
        from app.services import coaching_checkins as svc

        db = FakeSupabase({"coaching_entitlements": [], "coaching_checkins": []})
        with self.assertRaises(PermissionError):
            self._run(
                db,
                lambda: svc.submit(
                    "prof-1", "coach-1", weight=1, notes="", photo_urls=ANGLED_PHOTOS, today=MONDAY
                ),
            )

    def test_get_detail_scopes_to_profile(self):
        from app.services import coaching_checkins as svc

        rows = [
            {"id": "ci-1", "profile_id": "prof-1", "client_id": "client-1"},
            {"id": "ci-2", "profile_id": "other", "client_id": "client-9"},
        ]
        db = _db(rows)
        out = self._run(db, lambda: svc.get_detail("prof-1", "ci-1"))
        self.assertEqual(out["id"], "ci-1")
        with self.assertRaises(LookupError):
            self._run(db, lambda: svc.get_detail("prof-1", "ci-2"))


class CheckinRouterTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_profile_id] = lambda: "prof-1"

    def tearDown(self):
        app.dependency_overrides.pop(require_profile_id, None)

    def test_status_endpoint(self):
        with patch(
            "app.routers.coaching_client.coaching_checkins.get_status",
            return_value={"submitted_this_week": False, "days_left": 5},
        ):
            resp = self.client.get("/coaching/client/checkins/status?coach_id=coach-1")
        self.assertEqual(resp.status_code, 200)
        self.assertFalse(resp.json()["submitted_this_week"])

    def test_status_requires_entitlement(self):
        with patch(
            "app.routers.coaching_client.coaching_checkins.get_status",
            side_effect=PermissionError("no_entitlement"),
        ):
            resp = self.client.get("/coaching/client/checkins/status?coach_id=coach-x")
        self.assertEqual(resp.status_code, 403)

    def test_submit_endpoint_uploads_and_creates(self):
        urls = iter(
            [
                "https://cdn/front.jpg",
                "https://cdn/side.jpg",
                "https://cdn/back.jpg",
            ]
        )
        with patch(
            "app.routers.coaching_client.supabase_db.upload_checkin_photo_bytes",
            side_effect=lambda *args, **kwargs: next(urls),
        ), patch(
            "app.routers.coaching_client.coaching_checkins.submit",
            return_value={
                "id": "ci-1",
                "photo_urls": [
                    {"url": "https://cdn/front.jpg", "angle": "front"},
                    {"url": "https://cdn/side.jpg", "angle": "side"},
                    {"url": "https://cdn/back.jpg", "angle": "back"},
                ],
            },
        ) as submit:
            resp = self.client.post(
                "/coaching/client/checkins",
                data={
                    "coach_id": "coach-1",
                    "weight": "181.2",
                    "notes": "solid",
                    "photo_angles": '["front","side","back"]',
                },
                files=[
                    ("photos", ("front.jpg", b"\xff\xd8front", "image/jpeg")),
                    ("photos", ("side.jpg", b"\xff\xd8side", "image/jpeg")),
                    ("photos", ("back.jpg", b"\xff\xd8back", "image/jpeg")),
                ],
            )
        self.assertEqual(resp.status_code, 201)
        self.assertEqual(
            submit.call_args.kwargs["photo_urls"],
            [
                {"url": "https://cdn/front.jpg", "angle": "front"},
                {"url": "https://cdn/side.jpg", "angle": "side"},
                {"url": "https://cdn/back.jpg", "angle": "back"},
            ],
        )
        self.assertEqual(submit.call_args.kwargs["weight"], 181.2)

    def test_submit_conflict_returns_409(self):
        from app.services import coaching_checkins as svc

        with patch(
            "app.routers.coaching_client.coaching_checkins.submit",
            side_effect=svc.AlreadySubmittedError(),
        ):
            resp = self.client.post(
                "/coaching/client/checkins", data={"coach_id": "coach-1", "weight": "180"}
            )
        self.assertEqual(resp.status_code, 409)

    def test_detail_endpoint(self):
        with patch(
            "app.routers.coaching_client.coaching_checkins.get_detail",
            return_value={"id": "ci-1", "weight": 180},
        ):
            resp = self.client.get("/coaching/client/checkins/ci-1")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["id"], "ci-1")


if __name__ == "__main__":
    unittest.main()
