from __future__ import annotations

import unittest
from datetime import date, datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

from app.services import streak_freeze


def _iso_noon(day: date) -> str:
    return datetime.combine(day, datetime.min.time()).replace(
        hour=12, tzinfo=timezone.utc
    ).isoformat()


def _ledger_supa(*, ledger_rows, updated_rows) -> MagicMock:
    """Build a get_supabase() double wired for consume_freeze's ledger reads
    and writes: a select().eq().is_().order().limit().execute() for the
    oldest-unconsumed lookup, and an update().eq().is_().execute() for
    marking a row consumed (or rolling it back).
    """
    supa = MagicMock()
    table = supa.table.return_value
    table.select.return_value.eq.return_value.is_.return_value.order.return_value.limit.return_value.execute.return_value.data = (
        ledger_rows
    )
    table.update.return_value.eq.return_value.is_.return_value.execute.return_value.data = (
        updated_rows
    )
    # The rollback path calls update().eq().execute() (no .is_()).
    table.update.return_value.eq.return_value.execute.return_value.data = updated_rows
    return supa


class BalanceAndGrantTests(unittest.TestCase):
    @patch("app.services.streak_freeze.get_supabase")
    def test_balance_counts_only_unconsumed_rows(self, get_supa) -> None:
        supa = MagicMock()
        chain = supa.table.return_value.select.return_value.eq.return_value.is_.return_value
        chain.execute.return_value.count = 2
        get_supa.return_value = supa

        balance = streak_freeze.get_balance("user-1")

        self.assertEqual(balance, 2)
        supa.table.return_value.select.assert_called_once_with("id", count="exact")
        supa.table.return_value.select.return_value.eq.assert_called_once_with(
            "profile_id", "user-1"
        )

    @patch("app.services.streak_freeze.get_supabase")
    def test_balance_falls_back_to_data_length_without_count(self, get_supa) -> None:
        supa = MagicMock()
        chain = supa.table.return_value.select.return_value.eq.return_value.is_.return_value
        chain.execute.return_value.count = None
        chain.execute.return_value.data = [{"id": "a"}, {"id": "b"}]
        get_supa.return_value = supa

        self.assertEqual(streak_freeze.get_balance("user-1"), 2)

    @patch("app.services.streak_freeze.get_supabase")
    @patch("app.services.streak_freeze.get_balance", return_value=0)
    def test_grant_freeze_inserts_a_ledger_row(self, _balance, get_supa) -> None:
        supa = MagicMock()
        supa.table.return_value.insert.return_value.execute.return_value.data = [
            {"id": "f1", "profile_id": "user-1", "earned_reason": "grant"}
        ]
        get_supa.return_value = supa

        row = streak_freeze.grant_freeze("user-1", reason="grant")

        self.assertEqual(row["id"], "f1")
        supa.table.return_value.insert.assert_called_once_with(
            {"profile_id": "user-1", "earned_reason": "grant"}
        )

    @patch("app.services.streak_freeze.get_supabase")
    @patch("app.services.streak_freeze.get_balance", return_value=streak_freeze.MAX_BALANCE)
    def test_grant_freeze_returns_none_at_cap(self, _balance, get_supa) -> None:
        supa = MagicMock()
        get_supa.return_value = supa

        row = streak_freeze.grant_freeze("user-1")

        self.assertIsNone(row)
        supa.table.return_value.insert.assert_not_called()

    @patch("app.services.streak_freeze.get_supabase")
    def test_grant_freeze_defaults_unknown_reason_to_grant(self, get_supa) -> None:
        supa = MagicMock()
        chain = supa.table.return_value.select.return_value.eq.return_value.is_.return_value
        chain.execute.return_value.count = 0
        supa.table.return_value.insert.return_value.execute.return_value.data = [{"id": "f2"}]
        get_supa.return_value = supa

        streak_freeze.grant_freeze("user-1", reason="not_a_real_reason")

        supa.table.return_value.insert.assert_called_once_with(
            {"profile_id": "user-1", "earned_reason": "grant"}
        )

    @patch("app.services.streak_freeze.get_supabase")
    def test_list_freezes_orders_newest_first(self, get_supa) -> None:
        supa = MagicMock()
        supa.table.return_value.select.return_value.eq.return_value.order.return_value.execute.return_value.data = [
            {"id": "f2"},
            {"id": "f1"},
        ]
        get_supa.return_value = supa

        rows = streak_freeze.list_freezes("user-1")

        self.assertEqual([r["id"] for r in rows], ["f2", "f1"])
        supa.table.return_value.select.return_value.eq.return_value.order.assert_called_once_with(
            "earned_at", desc=True
        )


class ConsumeFreezeRejectionTests(unittest.TestCase):
    @patch("app.services.streak_freeze.get_profile_timezone", return_value="UTC")
    def test_rejects_today(self, _tz) -> None:
        today = datetime.now(timezone.utc).date()
        with self.assertRaises(streak_freeze.StreakFreezeError) as ctx:
            streak_freeze.consume_freeze("user-1", local_date=today)
        self.assertEqual(ctx.exception.code, "not_a_past_day")

    @patch("app.services.streak_freeze.get_profile_timezone", return_value="UTC")
    def test_rejects_future_day(self, _tz) -> None:
        tomorrow = datetime.now(timezone.utc).date() + timedelta(days=1)
        with self.assertRaises(streak_freeze.StreakFreezeError) as ctx:
            streak_freeze.consume_freeze("user-1", local_date=tomorrow)
        self.assertEqual(ctx.exception.code, "not_a_past_day")

    @patch("app.services.streak_freeze.get_profile_timezone", return_value="UTC")
    def test_rejects_day_too_old(self, _tz) -> None:
        too_old = datetime.now(timezone.utc).date() - timedelta(days=8)
        with self.assertRaises(streak_freeze.StreakFreezeError) as ctx:
            streak_freeze.consume_freeze("user-1", local_date=too_old)
        self.assertEqual(ctx.exception.code, "too_old")

    @patch("app.services.streak_freeze.create_completed_workout")
    @patch("app.services.streak_freeze.list_completed_workouts")
    @patch("app.services.streak_freeze.get_profile_timezone", return_value="UTC")
    def test_rejects_when_real_workout_exists(self, _tz, list_cw, create_cw) -> None:
        target = datetime.now(timezone.utc).date() - timedelta(days=1)
        list_cw.return_value = [
            {
                "id": "w1",
                "tags": [],
                "workout_plan": {"workout_type": "strength"},
                "completed_at": _iso_noon(target),
            }
        ]
        with self.assertRaises(streak_freeze.StreakFreezeError) as ctx:
            streak_freeze.consume_freeze("user-1", local_date=target)
        self.assertEqual(ctx.exception.code, "real_workout_exists")
        create_cw.assert_not_called()

    @patch("app.services.streak_freeze.create_completed_workout")
    @patch("app.services.streak_freeze.list_completed_workouts")
    @patch("app.services.streak_freeze.get_profile_timezone", return_value="UTC")
    def test_rejects_when_already_covered_by_rest_day(self, _tz, list_cw, create_cw) -> None:
        target = datetime.now(timezone.utc).date() - timedelta(days=1)
        list_cw.return_value = [
            {
                "id": "r1",
                "tags": ["rest_day"],
                "workout_plan": {"workout_type": "rest_day"},
                "completed_at": _iso_noon(target),
            }
        ]
        with self.assertRaises(streak_freeze.StreakFreezeError) as ctx:
            streak_freeze.consume_freeze("user-1", local_date=target)
        self.assertEqual(ctx.exception.code, "already_covered")
        create_cw.assert_not_called()

    @patch("app.services.streak_freeze.get_supabase")
    @patch("app.services.streak_freeze.create_completed_workout")
    @patch("app.services.streak_freeze.list_completed_workouts")
    @patch("app.services.streak_freeze.get_profile_timezone", return_value="UTC")
    def test_rejects_when_no_freezes_available(
        self, _tz, list_cw, create_cw, get_supa
    ) -> None:
        target = datetime.now(timezone.utc).date() - timedelta(days=1)
        list_cw.return_value = []
        get_supa.return_value = _ledger_supa(ledger_rows=[], updated_rows=[])

        with self.assertRaises(streak_freeze.StreakFreezeError) as ctx:
            streak_freeze.consume_freeze("user-1", local_date=target)
        self.assertEqual(ctx.exception.code, "no_freezes")
        create_cw.assert_not_called()


class ConsumeFreezeSuccessTests(unittest.TestCase):
    @patch("app.services.streak_freeze.get_supabase")
    @patch("app.services.streak_freeze.create_completed_workout")
    @patch("app.services.streak_freeze.list_completed_workouts")
    @patch("app.services.streak_freeze.get_profile_timezone", return_value="America/New_York")
    def test_consumes_oldest_freeze_for_missed_yesterday(
        self, _tz, list_cw, create_cw, get_supa
    ) -> None:
        list_cw.return_value = []
        supa = _ledger_supa(
            ledger_rows=[{"id": "ledger-1", "earned_at": "2026-07-01T00:00:00Z"}],
            updated_rows=[{"id": "ledger-1"}],
        )
        get_supa.return_value = supa
        create_cw.return_value = {
            "id": "cw-freeze",
            "tags": [streak_freeze.FREEZE_TAG],
        }

        row = streak_freeze.consume_freeze("user-1")

        self.assertEqual(row["id"], "cw-freeze")
        create_cw.assert_called_once()
        kwargs = create_cw.call_args.kwargs
        self.assertEqual(kwargs["tags"], [streak_freeze.FREEZE_TAG])
        self.assertEqual(kwargs["workout_plan"]["workout_type"], streak_freeze.FREEZE_WORKOUT_TYPE)
        self.assertEqual(kwargs["started_at"], kwargs["completed_at"])

        # Anchored to local noon of yesterday (America/New_York).
        tz = streak_freeze._resolve_zone("America/New_York")
        yesterday = datetime.now(timezone.utc).astimezone(tz).date() - timedelta(days=1)
        completed_local_day = streak_freeze._local_day_from_completed_at(
            kwargs["completed_at"], tz
        )
        self.assertEqual(completed_local_day, yesterday)

        # The oldest unconsumed ledger row was marked consumed for that date.
        update_call = supa.table.return_value.update.call_args
        self.assertEqual(update_call.args[0]["consumed_for_local_date"], yesterday.isoformat())

    @patch("app.services.streak_freeze.get_supabase")
    @patch("app.services.streak_freeze.create_completed_workout")
    @patch("app.services.streak_freeze.list_completed_workouts")
    @patch("app.services.streak_freeze.get_profile_timezone", return_value="UTC")
    def test_explicit_local_date_within_window(self, _tz, list_cw, create_cw, get_supa) -> None:
        target = datetime.now(timezone.utc).date() - timedelta(days=6)
        list_cw.return_value = []
        get_supa.return_value = _ledger_supa(
            ledger_rows=[{"id": "ledger-2", "earned_at": "2026-01-01T00:00:00Z"}],
            updated_rows=[{"id": "ledger-2"}],
        )
        create_cw.return_value = {"id": "cw-2", "tags": [streak_freeze.FREEZE_TAG]}

        row = streak_freeze.consume_freeze("user-1", local_date=target)

        self.assertEqual(row["id"], "cw-2")


class ConsumeFreezeRollbackTests(unittest.TestCase):
    @patch("app.services.streak_freeze.get_supabase")
    @patch("app.services.streak_freeze.create_completed_workout")
    @patch("app.services.streak_freeze.list_completed_workouts")
    @patch("app.services.streak_freeze.get_profile_timezone", return_value="UTC")
    def test_rolls_back_ledger_row_when_workout_insert_fails(
        self, _tz, list_cw, create_cw, get_supa
    ) -> None:
        target = datetime.now(timezone.utc).date() - timedelta(days=1)
        list_cw.return_value = []
        supa = _ledger_supa(
            ledger_rows=[{"id": "ledger-3", "earned_at": "2026-01-01T00:00:00Z"}],
            updated_rows=[{"id": "ledger-3"}],
        )
        get_supa.return_value = supa
        create_cw.side_effect = RuntimeError("supabase insert exploded")

        with self.assertRaises(streak_freeze.StreakFreezeError) as ctx:
            streak_freeze.consume_freeze("user-1", local_date=target)

        self.assertEqual(ctx.exception.code, "workout_insert_failed")

        # The ledger row must be restored to unconsumed, not left burned.
        rollback_call = supa.table.return_value.update.call_args
        self.assertEqual(
            rollback_call.args[0],
            {"consumed_at": None, "consumed_for_local_date": None},
        )

    @patch("app.services.streak_freeze.get_supabase")
    @patch("app.services.streak_freeze.create_completed_workout")
    @patch("app.services.streak_freeze.list_completed_workouts")
    @patch("app.services.streak_freeze.get_profile_timezone", return_value="UTC")
    def test_double_consumption_via_unique_violation_is_already_covered(
        self, _tz, list_cw, create_cw, get_supa
    ) -> None:
        target = datetime.now(timezone.utc).date() - timedelta(days=1)
        list_cw.return_value = []
        supa = _ledger_supa(
            ledger_rows=[{"id": "ledger-4", "earned_at": "2026-01-01T00:00:00Z"}],
            updated_rows=[{"id": "ledger-4"}],
        )
        supa.table.return_value.update.return_value.eq.return_value.is_.return_value.execute.side_effect = Exception(
            'duplicate key value violates unique constraint '
            '"profile_streak_freezes_consumed_date_key"'
        )
        get_supa.return_value = supa

        with self.assertRaises(streak_freeze.StreakFreezeError) as ctx:
            streak_freeze.consume_freeze("user-1", local_date=target)

        self.assertEqual(ctx.exception.code, "already_covered")
        create_cw.assert_not_called()

    @patch("app.services.streak_freeze.get_supabase")
    @patch("app.services.streak_freeze.create_completed_workout")
    @patch("app.services.streak_freeze.list_completed_workouts")
    @patch("app.services.streak_freeze.get_profile_timezone", return_value="UTC")
    def test_idempotent_when_day_already_frozen(
        self, _tz, list_cw, create_cw, get_supa
    ) -> None:
        """A second consume for the same date, once the freeze row from the
        first call is visible in history, is rejected rather than spending a
        second freeze."""
        target = datetime.now(timezone.utc).date() - timedelta(days=1)
        freeze_row = {
            "id": "cw-freeze",
            "tags": [streak_freeze.FREEZE_TAG],
            "workout_plan": {"workout_type": streak_freeze.FREEZE_WORKOUT_TYPE},
            "completed_at": _iso_noon(target),
        }
        list_cw.side_effect = [[], [freeze_row]]
        get_supa.return_value = _ledger_supa(
            ledger_rows=[{"id": "ledger-5", "earned_at": "2026-01-01T00:00:00Z"}],
            updated_rows=[{"id": "ledger-5"}],
        )
        create_cw.return_value = {"id": "cw-freeze", "tags": [streak_freeze.FREEZE_TAG]}

        first = streak_freeze.consume_freeze("user-1", local_date=target)
        self.assertEqual(first["id"], "cw-freeze")
        create_cw.assert_called_once()

        with self.assertRaises(streak_freeze.StreakFreezeError) as ctx:
            streak_freeze.consume_freeze("user-1", local_date=target)
        self.assertEqual(ctx.exception.code, "already_covered")
        # Still only ever called once — the second attempt never burns another.
        create_cw.assert_called_once()


class FreezableDaysTests(unittest.TestCase):
    @patch("app.services.streak_freeze.list_completed_workouts")
    @patch("app.services.streak_freeze.get_profile_timezone", return_value="UTC")
    def test_returns_missed_days_in_window_excluding_today(self, _tz, list_cw) -> None:
        now = datetime(2026, 7, 29, 12, 0, tzinfo=timezone.utc)
        today = now.date()
        worked_out_two_days_ago = today - timedelta(days=2)
        list_cw.return_value = [
            {
                "id": "w1",
                "tags": [],
                "workout_plan": {"workout_type": "strength"},
                "completed_at": _iso_noon(worked_out_two_days_ago),
            },
            {
                # Today's workout must not affect yesterday..7-days-ago eligibility.
                "id": "w2",
                "tags": [],
                "workout_plan": {"workout_type": "strength"},
                "completed_at": _iso_noon(today),
            },
        ]

        days = streak_freeze.freezable_days("user-1", now=now)

        expected = sorted(
            today - timedelta(days=offset)
            for offset in range(1, 8)
            if offset != 2
        )
        self.assertEqual(days, expected)
        self.assertNotIn(today, days)
        self.assertNotIn(worked_out_two_days_ago, days)
        # Never reaches back further than 7 days.
        self.assertNotIn(today - timedelta(days=8), days)


def _earn_supa(*, any_rows, milestone_rows) -> MagicMock:
    """get_supabase() double for maybe_earn_freeze: the has-any-row probe is
    select().eq().limit().execute(), the latest-milestone probe is
    select().eq().eq().order().limit().execute().
    """
    supa = MagicMock()
    table = supa.table.return_value
    table.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = (
        any_rows
    )
    table.select.return_value.eq.return_value.eq.return_value.order.return_value.limit.return_value.execute.return_value.data = (
        milestone_rows
    )
    return supa


class MaybeEarnFreezeTests(unittest.TestCase):
    @patch("app.services.streak_freeze.grant_freeze")
    @patch("app.services.streak_freeze.fetch_streak_leaderboard")
    def test_no_streak_earns_nothing(self, fetch_lb, grant) -> None:
        fetch_lb.return_value = [{"user_id": "user-1", "current_streak_days": 0}]

        self.assertIsNone(streak_freeze.maybe_earn_freeze("user-1"))
        grant.assert_not_called()

    @patch("app.services.streak_freeze.grant_freeze")
    @patch("app.services.streak_freeze.get_supabase")
    @patch("app.services.streak_freeze.fetch_streak_leaderboard")
    def test_first_ever_earn_is_the_signup_starter(
        self, fetch_lb, get_supa, grant
    ) -> None:
        fetch_lb.return_value = [{"user_id": "user-1", "current_streak_days": 1}]
        get_supa.return_value = _earn_supa(any_rows=[], milestone_rows=[])
        grant.return_value = {"id": "f1", "earned_reason": "signup"}

        row = streak_freeze.maybe_earn_freeze("user-1")

        self.assertEqual(row["earned_reason"], "signup")
        grant.assert_called_once_with("user-1", reason="signup")

    @patch("app.services.streak_freeze.get_profile_timezone", return_value="UTC")
    @patch("app.services.streak_freeze.grant_freeze")
    @patch("app.services.streak_freeze.get_supabase")
    @patch("app.services.streak_freeze.fetch_streak_leaderboard")
    def test_seven_day_milestone_earns_one(
        self, fetch_lb, get_supa, grant, _tz
    ) -> None:
        fetch_lb.return_value = [{"user_id": "user-1", "current_streak_days": 7}]
        get_supa.return_value = _earn_supa(
            any_rows=[{"id": "old"}], milestone_rows=[]
        )
        grant.return_value = {"id": "f2", "earned_reason": "streak_milestone"}

        row = streak_freeze.maybe_earn_freeze("user-1")

        self.assertEqual(row["earned_reason"], "streak_milestone")
        grant.assert_called_once_with("user-1", reason="streak_milestone")

    @patch("app.services.streak_freeze.grant_freeze")
    @patch("app.services.streak_freeze.get_supabase")
    @patch("app.services.streak_freeze.fetch_streak_leaderboard")
    def test_non_milestone_day_earns_nothing(self, fetch_lb, get_supa, grant) -> None:
        fetch_lb.return_value = [{"user_id": "user-1", "current_streak_days": 8}]
        get_supa.return_value = _earn_supa(any_rows=[{"id": "old"}], milestone_rows=[])

        self.assertIsNone(streak_freeze.maybe_earn_freeze("user-1"))
        grant.assert_not_called()

    @patch("app.services.streak_freeze.get_profile_timezone", return_value="UTC")
    @patch("app.services.streak_freeze.grant_freeze")
    @patch("app.services.streak_freeze.get_supabase")
    @patch("app.services.streak_freeze.fetch_streak_leaderboard")
    def test_milestone_already_earned_today_is_deduped(
        self, fetch_lb, get_supa, grant, _tz
    ) -> None:
        fetch_lb.return_value = [{"user_id": "user-1", "current_streak_days": 14}]
        get_supa.return_value = _earn_supa(
            any_rows=[{"id": "old"}],
            milestone_rows=[
                {"earned_at": datetime.now(timezone.utc).isoformat()}
            ],
        )

        self.assertIsNone(streak_freeze.maybe_earn_freeze("user-1"))
        grant.assert_not_called()

    @patch("app.services.streak_freeze.get_profile_timezone", return_value="UTC")
    @patch("app.services.streak_freeze.grant_freeze")
    @patch("app.services.streak_freeze.get_supabase")
    @patch("app.services.streak_freeze.fetch_streak_leaderboard")
    def test_milestone_earned_on_a_prior_day_does_not_block(
        self, fetch_lb, get_supa, grant, _tz
    ) -> None:
        fetch_lb.return_value = [{"user_id": "user-1", "current_streak_days": 14}]
        last_week = datetime.now(timezone.utc) - timedelta(days=7)
        get_supa.return_value = _earn_supa(
            any_rows=[{"id": "old"}],
            milestone_rows=[{"earned_at": last_week.isoformat()}],
        )
        grant.return_value = {"id": "f3", "earned_reason": "streak_milestone"}

        row = streak_freeze.maybe_earn_freeze("user-1")

        self.assertEqual(row["earned_reason"], "streak_milestone")

    @patch("app.services.streak_freeze.fetch_streak_leaderboard")
    def test_never_raises_from_background_context(self, fetch_lb) -> None:
        fetch_lb.side_effect = RuntimeError("db down")
        # Must swallow, not propagate — it runs as a fire-and-forget task.
        self.assertIsNone(streak_freeze.maybe_earn_freeze("user-1"))


class StreakFreezeRowClassificationTests(unittest.TestCase):
    def test_freeze_row_is_not_a_real_workout(self) -> None:
        from app.services import rest_day_streak

        self.assertFalse(
            rest_day_streak.is_real_workout_row(
                {
                    "tags": [streak_freeze.FREEZE_TAG],
                    "workout_plan": {"workout_type": streak_freeze.FREEZE_WORKOUT_TYPE},
                }
            )
        )


# --------------------------------------------------------------------------
# Router tests
# --------------------------------------------------------------------------

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import completed_workouts
from app.routers.deps import require_profile_id


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(completed_workouts.router)
    app.dependency_overrides[require_profile_id] = lambda: "user-1"
    return TestClient(app)


class StreakFreezeRouterTests(unittest.TestCase):
    @patch("app.routers.completed_workouts.streak_freeze.freezable_days")
    @patch("app.routers.completed_workouts.streak_freeze.list_freezes")
    @patch("app.routers.completed_workouts.streak_freeze.get_balance")
    def test_get_streak_freezes_ok(self, get_balance, list_freezes, freezable) -> None:
        get_balance.return_value = 2
        list_freezes.return_value = [{"id": "f1", "earned_reason": "grant"}]
        freezable.return_value = [date(2026, 7, 27), date(2026, 7, 28)]

        res = _client().get("/completed-workouts/streak-freezes")

        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["balance"], 2)
        self.assertEqual(body["max_balance"], completed_workouts.streak_freeze.MAX_BALANCE)
        self.assertEqual(body["freezes"], [{"id": "f1", "earned_reason": "grant"}])
        self.assertEqual(body["freezable_days"], ["2026-07-27", "2026-07-28"])

    @patch("app.routers.completed_workouts.streak_freeze.consume_freeze")
    def test_consume_ok(self, consume_fn) -> None:
        consume_fn.return_value = {
            "id": "cw-freeze",
            "user_id": "user-1",
            "workout_id": None,
            "job_id": None,
            "source_url": None,
            "title": "Streak freeze",
            "description": None,
            "summary": "Streak freeze",
            "exercises": [],
            "workout_plan": {
                "title": "Streak freeze",
                "workout_type": "streak_freeze",
                "equipment": [],
                "blocks": [],
                "notes": None,
            },
            "notes": "streak_freeze",
            "calories": None,
            "difficulty": None,
            "tags": ["streak_freeze"],
            "average_rest_seconds": None,
            "started_at": "2026-07-28T16:00:00+00:00",
            "completed_at": "2026-07-28T16:00:00+00:00",
            "created_at": None,
            "updated_at": None,
        }
        res = _client().post(
            "/completed-workouts/streak-freezes/consume",
            json={"local_date": "2026-07-28"},
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["tags"], ["streak_freeze"])
        consume_fn.assert_called_once_with("user-1", local_date=date(2026, 7, 28))

    def test_consume_bad_date_returns_400(self) -> None:
        res = _client().post(
            "/completed-workouts/streak-freezes/consume",
            json={"local_date": "not-a-date"},
        )
        self.assertEqual(res.status_code, 400)

    @patch("app.routers.completed_workouts.streak_freeze.consume_freeze")
    def test_consume_no_body_defaults_to_yesterday(self, consume_fn) -> None:
        consume_fn.return_value = {
            "id": "cw-freeze",
            "user_id": "user-1",
            "title": "Streak freeze",
            "exercises": [],
            "tags": ["streak_freeze"],
            "completed_at": "2026-07-28T16:00:00+00:00",
        }
        res = _client().post("/completed-workouts/streak-freezes/consume")
        self.assertEqual(res.status_code, 200)
        consume_fn.assert_called_once_with("user-1", local_date=None)

    @patch("app.routers.completed_workouts.streak_freeze.consume_freeze")
    def test_error_status_mapping(self, consume_fn) -> None:
        from app.services.streak_freeze import StreakFreezeError

        cases = {
            "not_a_past_day": 400,
            "too_old": 400,
            "real_workout_exists": 409,
            "already_covered": 409,
            "no_freezes": 402,
        }
        for code, expected_status in cases.items():
            with self.subTest(code=code):
                consume_fn.side_effect = StreakFreezeError(code, "boom")
                res = _client().post("/completed-workouts/streak-freezes/consume")
                self.assertEqual(res.status_code, expected_status)


if __name__ == "__main__":
    unittest.main()
