from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from app.services import coaching_client
from app.services.coaching_auth import require_coach


class _Result:
    def __init__(self, data):
        self.data = data


class _UpdateQuery:
    def __init__(self, store):
        self.store = store

    def update(self, patch):
        self.store["last_update"] = patch
        return self

    def eq(self, *_a, **_k):
        return self

    def execute(self):
        return _Result([{"id": "c1"}])


class _Supabase:
    def __init__(self, store):
        self.store = store

    def table(self, _name):
        return _UpdateQuery(self.store)


# ── Client (mobile) API ─────────────────────────────────────────────────
class ClientApiTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_profile_id] = lambda: "prof-1"

    def tearDown(self):
        app.dependency_overrides.pop(require_profile_id, None)

    def test_me_unlinked(self):
        with patch(
            "app.routers.coaching_client.supabase_db.get_profile_by_id",
            return_value={"username": "arjun"},
        ), patch(
            "app.routers.coaching_client.coaching_client.get_me",
            return_value={"linked": False, "my_username": "arjun"},
        ):
            resp = self.client.get("/coaching/client/me")
        self.assertEqual(resp.status_code, 200)
        self.assertFalse(resp.json()["linked"])
        self.assertEqual(resp.json()["my_username"], "arjun")

    def test_me_linked(self):
        payload = {"linked": True, "coach": {"id": "co"}, "program": {"id": "p1"}}
        with patch(
            "app.routers.coaching_client.supabase_db.get_profile_by_id",
            return_value={"username": "arjun"},
        ), patch(
            "app.routers.coaching_client.coaching_client.get_me", return_value=payload
        ):
            resp = self.client.get("/coaching/client/me")
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["linked"])

    def test_workout_complete(self):
        with patch(
            "app.routers.coaching_client.coaching_client.complete_workout",
            return_value={"id": "s1"},
        ):
            resp = self.client.post("/coaching/client/workout-complete", json={"day": 1})
        self.assertEqual(resp.status_code, 200)

    def test_workout_complete_not_linked(self):
        with patch(
            "app.routers.coaching_client.coaching_client.complete_workout",
            side_effect=PermissionError("not_linked"),
        ):
            resp = self.client.post("/coaching/client/workout-complete", json={})
        self.assertEqual(resp.status_code, 403)

    def test_checkin(self):
        with patch(
            "app.routers.coaching_client.coaching_client.submit_checkin",
            return_value={"id": "ci1"},
        ):
            resp = self.client.post(
                "/coaching/client/checkin", json={"workout_completed": "yes", "mood": 4}
            )
        self.assertEqual(resp.status_code, 200)

    def test_daily_pulse_checkin(self):
        with patch(
            "app.routers.coaching_client.coaching_client.submit_checkin",
            return_value={"id": "ci2", "soreness": 3, "bored": "a_bit"},
        ) as submit:
            resp = self.client.post(
                "/coaching/client/checkin",
                json={
                    "soreness": 3,
                    "nutrition_on_plan": "mostly",
                    "hunger": 2,
                    "workout_hardness": 4,
                    "bored": "a_bit",
                },
            )
        self.assertEqual(resp.status_code, 200)
        submit.assert_called_once()
        body = submit.call_args.args[1]
        self.assertEqual(body["soreness"], 3)
        self.assertEqual(body["nutrition_on_plan"], "mostly")
        self.assertEqual(body["bored"], "a_bit")

    def test_daily_checkin_today(self):
        with patch(
            "app.routers.coaching_client.coaching_client.get_today_checkin",
            return_value={
                "date": "2026-07-18",
                "questions": [{"id": "w_hard", "section": "workout", "prompt": "Hard?"}],
                "answers": {"w_hard": 4},
                "checkin": {"id": "ci3"},
                "completed": True,
            },
        ):
            resp = self.client.get("/coaching/client/checkin/today")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["answers"]["w_hard"], 4)
        self.assertEqual(len(resp.json()["questions"]), 1)

    def test_daily_pulse_answers_submit(self):
        with patch(
            "app.routers.coaching_client.coaching_client.submit_checkin",
            return_value={"id": "ci4"},
        ) as submit:
            resp = self.client.post(
                "/coaching/client/checkin",
                json={"pulse_answers": {"w_hard": 5, "n_plan": 3}},
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(submit.call_args.args[1]["pulse_answers"]["w_hard"], 5)

    def test_submit_intake(self):
        payload = {
            "primary_goal": "muscle",
            "goal_detail": "Build muscle and feel more confident in the gym.",
            "goal_timeframe": "3_6_months",
            "experience_level": "intermediate",
            "training_days": ["mon", "wed", "fri"],
            "time_per_session": 45,
            "equipment": ["full_gym"],
            "nutrition_support": "nutrition_plan",
            "photos": [
                {"angle": "front", "url": "https://cdn/front.jpg"},
                {"angle": "side", "url": "https://cdn/side.jpg"},
                {"angle": "back", "url": "https://cdn/back.jpg"},
            ],
        }
        with patch(
            "app.routers.coaching_client.coaching_client.submit_intake",
            return_value={"intake_completed": True},
        ) as submit, patch(
            "app.routers.coaching_client.coaching_plan_delivery.process_due_plan_jobs",
        ):
            resp = self.client.post("/coaching/client/intake", json=payload)
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["intake_completed"])
        self.assertEqual(submit.call_args.args[0], "prof-1")
        self.assertEqual(submit.call_args.args[1]["primary_goal"], "muscle")
        self.assertEqual(len(submit.call_args.kwargs.get("angled_photos") or []), 0)
        self.assertEqual(len(submit.call_args.args[1]["retained_photos"]), 3)

    def test_submit_intake_rejects_missing_front_photo(self):
        payload = {
            "primary_goal": "muscle",
            "goal_detail": "Build muscle and feel more confident in the gym.",
            "goal_timeframe": "3_6_months",
            "experience_level": "intermediate",
            "training_days": ["mon", "wed", "fri"],
            "time_per_session": 45,
            "equipment": ["full_gym"],
            "nutrition_support": "nutrition_plan",
        }
        with patch(
            "app.routers.coaching_client.coaching_client.submit_intake",
            side_effect=coaching_client.MissingIntakePhotosError("Front photo is required."),
        ), patch(
            "app.routers.coaching_client.coaching_plan_delivery.process_due_plan_jobs",
        ):
            resp = self.client.post("/coaching/client/intake", json=payload)
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.json()["detail"], "Front photo is required.")

    def test_submit_intake_derives_detail_for_short_community_quiz(self):
        payload = {
            "primary_goal": "lose_fat_keep_muscle",
            "goal_detail": "",
            "goal_timeframe": "no_deadline",
            "experience_level": "one_to_three_years",
            "training_days": ["mon", "wed", "fri"],
            "time_per_session": 60,
            "equipment": ["full_commercial_gym"],
            "nutrition_support": "nutrition_plan",
        }
        with patch(
            "app.routers.coaching_client.coaching_client.submit_intake",
            return_value={"intake_completed": True},
        ) as submit, patch(
            "app.routers.coaching_client.coaching_plan_delivery.process_due_plan_jobs",
        ):
            resp = self.client.post("/coaching/client/intake", json=payload)

        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["intake_completed"])
        self.assertEqual(
            submit.call_args.args[1]["goal_detail"],
            "lose fat keep muscle",
        )

    def test_dislike_exercise_endpoint(self):
        with patch(
            "app.routers.coaching_client.coaching_client.add_disliked_exercise",
            return_value={"ok": True, "disliked_exercises": ["Leg Press"], "stored": "intake"},
        ) as dislike:
            resp = self.client.post(
                "/coaching/client/exercise-preferences/dislike",
                json={"exercise_name": "Leg Press"},
            )
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["ok"])
        self.assertEqual(dislike.call_args.args[0], "prof-1")
        self.assertEqual(dislike.call_args.args[1], "Leg Press")

    def test_plan_change_request_queues_a_revision(self):
        with patch(
            "app.routers.coaching_client.coaching_plan_delivery.request_plan_change",
            return_value={"status": "queued", "deliver_at": "2026-06-26T12:00:00+00:00"},
        ) as queue, patch(
            # The route kicks the plan-job worker as a background task; keep the
            # test hermetic (TestClient runs background tasks synchronously).
            "app.routers.coaching_client.coaching_plan_delivery.process_due_plan_jobs",
            return_value=0,
        ) as worker:
            resp = self.client.post(
                "/coaching/client/plan/change-request",
                json={"request": "Please swap out knee-heavy movements."},
            )
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["ok"])
        self.assertEqual(queue.call_args.args[0], "prof-1")
        worker.assert_called_once()

    def test_nutrition_download_returns_an_attachment(self):
        with patch(
            "app.routers.coaching_client.coaching_client.get_client_by_profile",
            return_value={"id": "client-1"},
        ), patch(
            "app.routers.coaching_client.coaching_plan_delivery.nutrition_download",
            return_value="# Nutrition\nProtein first.",
        ):
            resp = self.client.get("/coaching/client/plan/nutrition-download")
        self.assertEqual(resp.status_code, 200)
        self.assertIn("attachment", resp.headers["content-disposition"])
        self.assertIn("Protein first", resp.text)


# ── Coach-side link + search ────────────────────────────────────────────
class CoachLinkTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_coach] = lambda: {"id": "coach-1", "handle": "jacob"}

    def tearDown(self):
        app.dependency_overrides.pop(require_coach, None)

    def test_search(self):
        with patch(
            "app.routers.coaching_coach.coaching_client.search_profiles",
            return_value=[{"id": "p1", "username": "arjun", "full_name": "Arjun K"}],
        ):
            resp = self.client.get("/coaching/profiles/search?q=arj")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["results"][0]["username"], "arjun")

    def test_link_by_username(self):
        with patch(
            "app.routers.coaching_coach.coaching_client.link_profile_to_client",
            return_value={"id": "c1", "profile_id": "p9", "linked_username": "arjun"},
        ):
            resp = self.client.post("/coaching/clients/c1/link", json={"username": "arjun"})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["linked_username"], "arjun")

    def test_link_requires_input(self):
        resp = self.client.post("/coaching/clients/c1/link", json={})
        self.assertEqual(resp.status_code, 400)

    def test_create_client(self):
        with patch(
            "app.routers.coaching_coach.coaching_client.create_client_for_coach",
            return_value={"id": "c2", "profile_id": "p1", "linked_username": "arjun"},
        ):
            resp = self.client.post("/coaching/clients", json={"profile_id": "p1"})
        self.assertEqual(resp.status_code, 201)
        self.assertEqual(resp.json()["linked_username"], "arjun")

    def test_create_client_requires_input(self):
        resp = self.client.post("/coaching/clients", json={})
        self.assertEqual(resp.status_code, 400)


class SearchProfilesServiceTests(unittest.TestCase):
    def test_empty_query_returns_no_results(self):
        from app.services import coaching_client as svc

        self.assertEqual(svc.search_profiles(""), [])
        self.assertEqual(svc.search_profiles("   "), [])

    def test_single_character_uses_db_rpc(self):
        from app.services import coaching_client as svc

        class _Rpc:
            def __init__(self):
                self.kwargs = None

            def execute(self):
                return type("R", (), {"data": [{"id": "p1", "username": "a", "full_name": "Alex", "avatar_url": None, "rank": 90}]})()

        class _Supa:
            def rpc(self, name, kwargs):
                self.last = (name, kwargs)
                return _Rpc()

        supa = _Supa()
        with patch("app.services.supabase_db.get_supabase", return_value=supa):
            out = svc.search_profiles("a", limit=5)
        self.assertEqual(supa.last[0], "search_fitfo_profiles")
        self.assertEqual(supa.last[1]["search_query"], "a")
        self.assertEqual(out[0]["username"], "a")


# ── Link resolution service ─────────────────────────────────────────────
class LinkServiceTests(unittest.TestCase):
    def test_link_resolves_username_to_profile(self):
        from app.services import coaching_client as svc

        store: dict = {}
        with patch(
            "app.services.supabase_db.get_profile_by_username",
            return_value={"id": "prof-9", "username": "arjun"},
        ), patch(
            # Linking also copies the profile's full name onto the roster row.
            "app.services.supabase_db.get_profile_by_id",
            return_value={"id": "prof-9", "full_name": "Arjun K"},
        ), patch(
            "app.services.coaching_client.get_coaching_supabase",
            return_value=_Supabase(store),
        ):
            out = svc.link_profile_to_client("c1", username="arjun")
        self.assertEqual(out["profile_id"], "prof-9")
        self.assertEqual(out["linked_username"], "arjun")
        self.assertEqual(store["last_update"]["profile_id"], "prof-9")
        self.assertEqual(store["last_update"]["name"], "Arjun K")

    def test_paid_entitlement_creates_a_roster_row_for_each_coach(self):
        """A member may buy from another coach without stealing their first roster row."""
        from app.services import coaching_client as svc
        from tests.coaching_fakes import FakeSupabase

        db = FakeSupabase(
            {
                "coaching_clients": [
                    {
                        "id": "client-other-coach",
                        "coach_id": "coach-other",
                        "profile_id": "profile-1",
                        "email": "member@example.com",
                        "status": "active",
                    }
                ],
                "coaching_entitlements": [{"id": "ent-1"}],
            }
        )
        with patch(
            "app.services.coaching_client.get_coaching_supabase", return_value=db
        ), patch(
            "app.services.supabase_db.get_profile_by_id",
            return_value={"email": "member@example.com", "full_name": "Member"},
        ), patch(
            "app.services.coaching_notifications.notify_coach_new_client"
        ), patch(
            "app.services.coaching_community.ensure_default_community", return_value=None
        ):
            client_id = svc.attach_entitlement_to_profile(
                {"id": "ent-1", "coach_id": "coach-new", "email": "member@example.com"},
                "profile-1",
            )

        self.assertNotEqual(client_id, "client-other-coach")
        new_client = next(row for row in db.tables["coaching_clients"] if row["id"] == client_id)
        self.assertEqual(new_client["coach_id"], "coach-new")
        self.assertEqual(new_client["profile_id"], "profile-1")
        entitlement = db.tables["coaching_entitlements"][0]
        self.assertEqual(entitlement["client_id"], client_id)
        self.assertEqual(entitlement["profile_id"], "profile-1")

    def test_attach_reactivates_ghost_roster_row_with_same_email(self):
        """A churned/unlinked row with the same coach+email is reused on claim."""
        from app.services import coaching_client as svc
        from tests.coaching_fakes import FakeSupabase

        db = FakeSupabase(
            {
                "coaching_clients": [
                    {
                        "id": "ghost-client",
                        "coach_id": "coach-1",
                        "profile_id": None,
                        "email": "anburyse@gmail.com",
                        "name": "Old Name",
                        "status": "active",
                    }
                ],
                "coaching_entitlements": [{"id": "ent-1"}],
            }
        )
        with patch(
            "app.services.coaching_client.get_coaching_supabase", return_value=db
        ), patch(
            "app.services.supabase_db.get_profile_by_id",
            return_value={"email": "anburyse@gmail.com", "full_name": "RonK"},
        ), patch(
            "app.services.coaching_notifications.notify_coach_new_client"
        ), patch(
            "app.services.coaching_community.ensure_default_community", return_value=None
        ), patch(
            "app.services.coaching_client.sync_profile_intake_to_client"
        ):
            client_id = svc.attach_entitlement_to_profile(
                {"id": "ent-1", "coach_id": "coach-1", "email": "anburyse@gmail.com"},
                "profile-new",
            )

        self.assertEqual(client_id, "ghost-client")
        ghost = db.tables["coaching_clients"][0]
        self.assertEqual(ghost["profile_id"], "profile-new")
        self.assertEqual(ghost["email"], "anburyse@gmail.com")
        self.assertEqual(ghost["status"], "active")

    def test_release_client_frees_email_slot(self):
        from app.services import coaching_client as svc
        from tests.coaching_fakes import FakeSupabase

        db = FakeSupabase(
            {
                "coaching_clients": [
                    {
                        "id": "client-1",
                        "coach_id": "coach-1",
                        "profile_id": "profile-old",
                        "email": "anburyse@gmail.com",
                        "status": "active",
                    }
                ],
                "coaching_entitlements": [
                    {
                        "id": "ent-1",
                        "client_id": "client-1",
                        "profile_id": "profile-old",
                        "coach_id": "coach-1",
                        "access_active": True,
                        "status": "active",
                    }
                ],
                "coaching_communities": [
                    {"id": "comm-1", "coach_id": "coach-1", "name": "Coach Community"},
                ],
                "coaching_community_members": [
                    {
                        "id": "mem-1",
                        "community_id": "comm-1",
                        "coach_id": "coach-1",
                        "client_id": "client-1",
                        "profile_id": "profile-old",
                        "status": "active",
                    }
                ],
            }
        )
        with patch("app.services.coaching_client.get_coaching_supabase", return_value=db), patch(
            "app.services.coaching_community.get_coaching_supabase", return_value=db
        ):
            svc.release_client_roster_slot("client-1")

        row = db.tables["coaching_clients"][0]
        self.assertEqual(row["status"], "cancelled")
        self.assertIsNone(row["profile_id"])
        self.assertTrue(row["email"].endswith("@released.fitfo.local"))
        ent = db.tables["coaching_entitlements"][0]
        self.assertFalse(ent["access_active"])
        self.assertEqual(ent["status"], "cancelled")
        mem = db.tables["coaching_community_members"][0]
        self.assertEqual(mem["status"], "removed")

    def test_remove_client_cancels_even_if_archive_fails(self):
        """Delete must hide the client even when program archive blows up."""
        from app.services import coaching_client as svc
        from tests.coaching_fakes import FakeSupabase

        db = FakeSupabase(
            {
                "coaching_clients": [
                    {
                        "id": "client-1",
                        "coach_id": "coach-1",
                        "profile_id": "profile-1",
                        "email": "client@example.com",
                        "status": "active",
                    },
                    {
                        "id": "client-dup",
                        "coach_id": "coach-1",
                        "profile_id": "profile-1",
                        "email": "client@example.com",
                        "status": "active",
                    },
                ],
                "coaching_entitlements": [
                    {
                        "id": "ent-1",
                        "client_id": "client-1",
                        "profile_id": "profile-1",
                        "coach_id": "coach-1",
                        "access_active": True,
                        "status": "active",
                    }
                ],
                "coaching_programs": [
                    {"id": "prog-1", "client_id": "client-1", "status": "active"},
                ],
                "coaching_communities": [],
                "coaching_community_members": [],
                "coaching_coaches": [
                    {"id": "coach-1", "handle": "gabe", "email": "gabe@example.com"},
                ],
            }
        )

        def boom(*_a, **_k):
            raise RuntimeError("archive_failed")

        with patch("app.services.coaching_client.get_coaching_supabase", return_value=db), patch(
            "app.services.coaching_community.get_coaching_supabase", return_value=db
        ), patch(
            "app.services.coaching_plan_delivery.supersede_pending_plan_jobs",
            side_effect=boom,
        ):
            svc.remove_client_for_coach("coach-1", "client-1")

        primary = next(r for r in db.tables["coaching_clients"] if r["id"] == "client-1")
        twin = next(r for r in db.tables["coaching_clients"] if r["id"] == "client-dup")
        self.assertEqual(primary["status"], "cancelled")
        self.assertEqual(twin["status"], "cancelled")
        ent = db.tables["coaching_entitlements"][0]
        self.assertFalse(ent["access_active"])
        self.assertEqual(ent["status"], "cancelled")

    def test_claim_after_release_inserts_new_row(self):
        from app.services import coaching_client as svc
        from tests.coaching_fakes import FakeSupabase

        db = FakeSupabase(
            {
                "coaching_clients": [
                    {
                        "id": "client-1",
                        "coach_id": "coach-1",
                        "profile_id": None,
                        "email": "client-1@released.fitfo.local",
                        "status": "cancelled",
                    }
                ],
                "coaching_entitlements": [{"id": "ent-1", "profile_id": None}],
            }
        )
        with patch(
            "app.services.coaching_client.get_coaching_supabase", return_value=db
        ), patch(
            "app.services.supabase_db.get_profile_by_id",
            return_value={"email": "anburyse@gmail.com", "full_name": "RonK"},
        ), patch(
            "app.services.coaching_notifications.notify_coach_new_client"
        ), patch(
            "app.services.coaching_community.ensure_default_community", return_value=None
        ), patch(
            "app.services.coaching_client.sync_profile_intake_to_client"
        ):
            client_id = svc.attach_entitlement_to_profile(
                {"id": "ent-1", "coach_id": "coach-1", "email": "anburyse@gmail.com"},
                "profile-new",
            )

        self.assertNotEqual(client_id, "client-1")
        new_client = next(
            row for row in db.tables["coaching_clients"] if row["id"] == client_id
        )
        self.assertEqual(new_client["email"], "anburyse@gmail.com")
        self.assertEqual(new_client["profile_id"], "profile-new")

    def test_attach_reclaims_ghost_for_same_profile_id(self):
        """UUID/string profile_id mismatches must not block re-linking."""
        from app.services import coaching_client as svc
        from tests.coaching_fakes import FakeSupabase

        db = FakeSupabase(
            {
                "coaching_clients": [
                    {
                        "id": "ghost-client",
                        "coach_id": "coach-1",
                        "profile_id": "profile-new",
                        "email": "member@example.com",
                        "name": "Member",
                        "status": "active",
                    }
                ],
                "coaching_entitlements": [{"id": "ent-1"}],
            }
        )
        with patch(
            "app.services.coaching_client.get_coaching_supabase", return_value=db
        ), patch(
            "app.services.coaching_client.get_client_by_profile", return_value=None
        ), patch(
            "app.services.coaching_client._profile_exists", return_value=True
        ), patch(
            "app.services.supabase_db.get_profile_by_id",
            return_value={"email": "member@example.com", "full_name": "Member"},
        ), patch(
            "app.services.coaching_notifications.notify_coach_new_client"
        ), patch(
            "app.services.coaching_community.ensure_default_community", return_value=None
        ), patch(
            "app.services.coaching_client.sync_profile_intake_to_client"
        ):
            client_id = svc.attach_entitlement_to_profile(
                {"id": "ent-1", "coach_id": "coach-1", "email": "member@example.com"},
                "profile-new",
            )

        self.assertEqual(client_id, "ghost-client")
        ghost = db.tables["coaching_clients"][0]
        self.assertEqual(ghost["profile_id"], "profile-new")

    def test_attach_raises_when_email_belongs_to_live_profile(self):
        from app.services import coaching_client as svc
        from tests.coaching_fakes import FakeSupabase

        db = FakeSupabase(
            {
                "coaching_clients": [
                    {
                        "id": "ghost-client",
                        "coach_id": "coach-1",
                        "profile_id": "profile-other",
                        "email": "member@example.com",
                        "name": "Member",
                        "status": "active",
                    }
                ],
                "coaching_entitlements": [{"id": "ent-1"}],
            }
        )
        with patch(
            "app.services.coaching_client.get_coaching_supabase", return_value=db
        ), patch(
            "app.services.coaching_client.get_client_by_profile", return_value=None
        ), patch(
            "app.services.coaching_client._profile_exists", return_value=True
        ), patch(
            "app.services.supabase_db.get_profile_by_id",
            return_value={"email": "member@example.com", "full_name": "Member"},
        ):
            with self.assertRaises(PermissionError):
                svc.attach_entitlement_to_profile(
                    {"id": "ent-1", "coach_id": "coach-1", "email": "member@example.com"},
                    "profile-new",
                )


class EnsureClientForCoachTests(unittest.TestCase):
    def test_adopts_ghost_row_by_lead_email(self):
        from tests.coaching_fakes import FakeSupabase

        db = FakeSupabase(
            {
                "coaching_clients": [
                    {
                        "id": "ghost-client",
                        "coach_id": "coach-jacob",
                        "profile_id": None,
                        "email": "lead@example.com",
                        "name": "Lead Name",
                        "status": "active",
                    }
                ],
                "coaching_entitlements": [],
            }
        )
        with patch(
            "app.services.coaching_client.get_coaching_supabase", return_value=db
        ), patch(
            "app.services.supabase_db.get_profile_by_id",
            return_value={"email": "app@example.com", "full_name": "App User"},
        ), patch(
            "app.services.coaching_client.sync_profile_intake_to_client"
        ):
            client = coaching_client.ensure_client_for_coach(
                "profile-1",
                "coach-jacob",
                email="lead@example.com",
                name="App User",
            )

        self.assertEqual(client["id"], "ghost-client")
        row = db.tables["coaching_clients"][0]
        self.assertEqual(row["profile_id"], "profile-1")

    def test_mirrors_jacob_nuno_partner_roster_row(self):
        from tests.coaching_fakes import FakeSupabase

        db = FakeSupabase(
            {
                "coaching_clients": [
                    {
                        "id": "client-nuno",
                        "coach_id": "coach-nuno",
                        "profile_id": "profile-1",
                        "email": "member@example.com",
                        "name": "Member",
                        "status": "active",
                    }
                ],
                "coaching_entitlements": [],
            }
        )
        with patch(
            "app.services.coaching_client.get_coaching_supabase", return_value=db
        ), patch(
            "app.services.coaching_cohort._jacob_nuno_coach_ids",
            return_value=["coach-jacob", "coach-nuno"],
        ), patch(
            "app.services.supabase_db.get_profile_by_id",
            return_value={"email": "member@example.com", "full_name": "Member"},
        ), patch(
            "app.services.coaching_client.sync_profile_intake_to_client"
        ):
            client = coaching_client.ensure_client_for_coach(
                "profile-1",
                "coach-jacob",
            )

        self.assertIsNotNone(client)
        self.assertEqual(client["coach_id"], "coach-jacob")
        self.assertEqual(client["profile_id"], "profile-1")
        self.assertEqual(len(db.tables["coaching_clients"]), 2)


class ClientVisibleProgramTests(unittest.TestCase):
    def test_hides_program_while_pending_coach_review(self):
        active_program = {"id": "prog-1", "status": "active", "weeks": [{"week": 1, "workouts": []}]}
        with patch(
            "app.services.coaching_client.coaching_programs._active_program",
            return_value=active_program,
        ), patch(
            "app.services.coaching_client.coaching_plan_delivery.get_plan_delivery",
            return_value={"status": "pending_review", "change_pending": False},
        ):
            hidden = coaching_client._client_visible_program("client-1")
        self.assertIsNone(hidden)

    def test_keeps_program_visible_during_revision(self):
        active_program = {"id": "prog-1", "status": "active", "weeks": [{"week": 1, "workouts": []}]}
        with patch(
            "app.services.coaching_client.coaching_programs._active_program",
            return_value=active_program,
        ), patch(
            "app.services.coaching_client.coaching_plan_delivery.get_plan_delivery",
            return_value={"status": "pending_review", "change_pending": True},
        ):
            visible = coaching_client._client_visible_program("client-1")
        self.assertEqual(visible, active_program)


class ProfileIntakeSyncTests(unittest.TestCase):
    def test_profile_intake_completed_at_uses_any_coach_row(self):
        with patch(
            "app.services.coaching_client._clients_for_profile",
            return_value=[
                {"id": "c-jacob", "intake_completed_at": "2026-06-01T00:00:00+00:00"},
                {"id": "c-nuno", "intake_completed_at": None},
            ],
        ):
            completed = coaching_client._profile_intake_completed_at("profile-1")
        self.assertEqual(completed, "2026-06-01T00:00:00+00:00")

    def test_get_me_reports_profile_level_intake_completion(self):
        client_row = {
            "id": "c-nuno",
            "coach_id": "coach-nuno",
            "name": "Member",
            "status": "active",
            "tier": None,
            "intake_completed_at": None,
        }
        with patch.object(
            coaching_client, "_profile_has_paid_coaching", return_value=True
        ), patch.object(
            coaching_client, "ensure_client_for_profile", return_value=client_row
        ), patch(
            "app.services.coaching_client.get_client_by_profile",
            side_effect=[
                client_row,
                {
                    **client_row,
                    "intake_completed_at": "2026-06-01T00:00:00+00:00",
                },
            ],
        ), patch(
            "app.services.coaching_client.ensure_profile_intake_synced",
        ), patch(
            "app.services.coaching_client._profile_intake_completed_at",
            return_value="2026-06-01T00:00:00+00:00",
        ), patch(
            "app.services.coaching_client._coach_public",
            return_value={"id": "coach-nuno", "name": "Nuno"},
        ), patch(
            # get_me resolves the visible program via coaching_programs now.
            "app.services.coaching_programs._active_program",
            return_value=None,
        ), patch(
            "app.services.coaching_client.coaching_plan_delivery.get_plan_delivery",
            return_value=None,
        ), patch(
            "app.services.coaching_client.get_coaching_supabase",
        ) as mock_supa:
            mock_supa.return_value.table.return_value.select.return_value.eq.return_value.order.return_value.limit.return_value.execute.return_value.data = []
            payload = coaching_client.get_me("profile-1")

        self.assertTrue(payload["linked"])
        self.assertEqual(payload["client"]["intake_completed_at"], "2026-06-01T00:00:00+00:00")

    def test_get_me_unlinked_for_fitfo_pro_roster_without_entitlement(self):
        with patch.object(
            coaching_client, "_profile_has_paid_coaching", return_value=False
        ), patch.object(
            coaching_client, "ensure_client_for_profile"
        ) as ensure_client:
            payload = coaching_client.get_me("profile-1", my_username="arjun")

        self.assertFalse(payload["linked"])
        self.assertEqual(payload["my_username"], "arjun")
        ensure_client.assert_not_called()

    def test_get_client_by_profile_prefers_incomplete_intake_coach(self):
        class _Result:
            def __init__(self, data):
                self.data = data

        class _Query:
            def __init__(self, rows):
                self._rows = rows

            def select(self, *_a, **_k):
                return self

            def eq(self, *_a, **_k):
                return self

            def limit(self, *_a, **_k):
                return self

            def execute(self):
                return _Result(self._rows)

        class _Supabase:
            def __init__(self, rows):
                self._rows = rows

            def table(self, _name):
                return _Query(self._rows)

        rows = [
            {
                "id": "jesse-client",
                "coach_id": "jesse",
                "status": "active",
                "intake_completed_at": "2026-01-01T00:00:00+00:00",
                "profile_id": "profile-1",
            },
            {
                "id": "gabe-client",
                "coach_id": "gabe",
                "status": "active",
                "intake_completed_at": None,
                "profile_id": "profile-1",
            },
        ]
        with patch.object(
            coaching_client, "get_coaching_supabase", return_value=_Supabase(rows)
        ), patch(
            "app.services.coaching_cohort._jacob_nuno_coach_ids", return_value=set()
        ), patch(
            "app.services.coaching_entitlements.get_active_entitlements",
            return_value=[{"coach_id": "gabe"}, {"coach_id": "jesse"}],
        ):
            got = coaching_client.get_client_by_profile("profile-1")

        self.assertEqual(got["id"], "gabe-client")


class CompleteWorkoutIdempotentTests(unittest.TestCase):
    def test_second_complete_reuses_existing_session(self):
        existing = {
            "id": "sess-1",
            "day": 1,
            "completed_at": "2026-07-21T15:00:00+00:00",
            "notes": '{"week": 1, "day": 1, "name": "Upper A"}',
            "duration_min": 40,
        }
        inserts: list = []

        class _SessionsQuery:
            def __init__(self):
                self._op = None
                self._payload = None

            def select(self, *_a, **_k):
                self._op = "select"
                return self

            def insert(self, payload):
                self._op = "insert"
                self._payload = payload
                inserts.append(payload)
                return self

            def update(self, payload):
                self._op = "update"
                self._payload = payload
                return self

            def eq(self, *_a, **_k):
                return self

            def order(self, *_a, **_k):
                return self

            def limit(self, *_a, **_k):
                return self

            def execute(self):
                if self._op == "select":
                    return _Result([existing])
                if self._op == "insert":
                    return _Result([{**self._payload, "id": "sess-new"}])
                return _Result([existing])

        class _CheckinQuery:
            def upsert(self, *_a, **_k):
                return self

            def execute(self):
                return _Result([])

        class _Supa:
            def table(self, name):
                if name == "coaching_workout_sessions":
                    return _SessionsQuery()
                if name == "coaching_daily_checkins":
                    return _CheckinQuery()
                raise AssertionError(name)

        with patch.object(
            coaching_client,
            "get_client_by_profile",
            return_value={"id": "c1", "coach_id": "coach-1", "name": "A"},
        ), patch.object(
            coaching_client, "get_coaching_supabase", return_value=_Supa()
        ), patch(
            "app.services.coaching_notifications.notify_coach_workout_completed"
        ):
            first = coaching_client.complete_workout(
                "prof-1", week=1, day=1, name="Upper A"
            )
            second = coaching_client.complete_workout(
                "prof-1", week=1, day=1, name="Upper A"
            )

        self.assertEqual(first["id"], "sess-1")
        self.assertTrue(first.get("idempotent"))
        self.assertEqual(second["id"], "sess-1")
        self.assertTrue(second.get("idempotent"))
        self.assertEqual(inserts, [])


class IntakePhotoRequirementTests(unittest.TestCase):
    def test_require_front_photo(self):
        with self.assertRaises(coaching_client.MissingIntakePhotosError):
            coaching_client._require_intake_photos([])
        with self.assertRaises(coaching_client.MissingIntakePhotosError):
            coaching_client._require_intake_photos(
                [{"angle": "side", "url": "https://cdn/side.jpg"}]
            )

        front_only = coaching_client._require_intake_photos(
            [{"angle": "front", "url": "https://cdn/front.jpg"}]
        )
        self.assertEqual(front_only, [{"angle": "front", "url": "https://cdn/front.jpg"}])

        all_three = coaching_client._require_intake_photos(
            [
                {"angle": "back", "url": "https://cdn/back.jpg"},
                {"angle": "front", "url": "https://cdn/front.jpg"},
                {"angle": "side", "url": "https://cdn/side.jpg"},
            ]
        )
        self.assertEqual(
            [p["angle"] for p in all_three],
            ["front", "side", "back"],
        )


if __name__ == "__main__":
    unittest.main()
