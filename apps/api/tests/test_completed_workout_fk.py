"""completed_workouts saves must not fail when source workout_id is missing."""

from __future__ import annotations

from unittest.mock import MagicMock, patch


def test_create_completed_workout_omits_missing_fk_in_payload():
    captured: dict = {}

    workouts_empty = MagicMock()
    workouts_empty.data = []

    class Table:
        def __init__(self, name: str):
            self.name = name

        def select(self, *_a, **_k):
            return self

        def eq(self, *_a, **_k):
            return self

        def limit(self, *_a, **_k):
            return self

        def execute(self):
            if self.name in {"workouts", "ingestion_jobs"}:
                return workouts_empty
            return MagicMock(data=[])

        def insert(self, payload):
            captured["payload"] = dict(payload)
            result = MagicMock()
            result.data = [{"id": "completed-1", **payload}]
            return MagicMock(execute=lambda: result)

    with patch(
        "app.services.supabase_db.get_supabase",
        return_value=MagicMock(table=lambda name: Table(name)),
    ):
        from app.services.supabase_db import create_completed_workout

        create_completed_workout(
            "user-1",
            workout_id="710fd215-991a-4693-84b8-20d5a6cb8ddd",
            job_id="also-missing",
            title="Upper",
            exercises=[{"name": "Bench"}],
            started_at="2026-07-17T19:00:00+00:00",
        )

    assert "workout_id" not in captured["payload"]
    assert "job_id" not in captured["payload"]
    assert captured["payload"]["title"] == "Upper"
    assert captured["payload"]["user_id"] == "user-1"


def test_create_completed_workout_retries_without_fk_on_23503():
    captured: list[dict] = []

    class Table:
        def __init__(self, name: str):
            self.name = name

        def select(self, *_a, **_k):
            return self

        def eq(self, *_a, **_k):
            return self

        def limit(self, *_a, **_k):
            return self

        def execute(self):
            # Pretend verify found the row so we exercise the retry path.
            if self.name in {"workouts", "ingestion_jobs"}:
                return MagicMock(data=[{"id": "x"}])
            return MagicMock(data=[])

        def insert(self, payload):
            captured.append(dict(payload))
            if "workout_id" in payload:

                class _Insert:
                    def execute(self_inner):
                        raise Exception(
                            "{'code': '23503', 'message': 'violates foreign key "
                            "constraint \"completed_workouts_workout_id_fkey\"'}"
                        )

                return _Insert()

            result = MagicMock()
            result.data = [{"id": "completed-1", **payload}]
            return MagicMock(execute=lambda: result)

    with patch(
        "app.services.supabase_db.get_supabase",
        return_value=MagicMock(table=lambda name: Table(name)),
    ):
        from app.services.supabase_db import create_completed_workout

        row = create_completed_workout(
            "user-1",
            workout_id="710fd215-991a-4693-84b8-20d5a6cb8ddd",
            title="Upper",
            exercises=[],
        )

    assert row["id"] == "completed-1"
    assert len(captured) == 2
    assert "workout_id" in captured[0]
    assert "workout_id" not in captured[1]
