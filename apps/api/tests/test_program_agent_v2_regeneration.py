"""Program Agent V2 regenerate product integration tests."""

from __future__ import annotations

import os
import unittest
import uuid
from unittest import mock

from app.services.program_agent_v2_program_adapter import (
    reviewed_week_to_coach_program_view,
    strip_internal_fields,
)
from app.services.program_agent_v2_regeneration import (
    ProgramAgentV2RegenerationFeatureDisabledError,
    PublishRegeneratedProgramV2Command,
    RegenerateClientProgramV2Command,
    get_current_coaching_program,
    publish_regenerated_program_v2,
    regenerate_client_program_v2,
    relationship_id_for_client,
)
from app.services.program_agent_v2_settings import regenerate_v2_pipeline_enabled

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_program_agent_v2_lifecycle import _ready_reviewed  # noqa: E402
from app.services.program_agent_v2_lifecycle import (  # noqa: E402
    create_program_from_reviewed_week,
)
from app.services.program_agent_v2_lifecycle_contracts import (  # noqa: E402
    CreateInitialProgramCommand,
    ProgramWeekLifecycleStatus,
)
from app.services.program_agent_v2_lifecycle_postgres import (  # noqa: E402
    PostgresProgramAgentV2LifecycleRepository,
)

_DB_URL = (
    os.environ.get("SUPABASE_DB_URL")
    or os.environ.get("DATABASE_URL")
    or os.environ.get("POSTGRES_URL")
)


class RegenerationSettingsTests(unittest.TestCase):
    def test_pipeline_requires_all_three_flags(self) -> None:
        with mock.patch.dict(
            os.environ,
            {
                "PROGRAM_AGENT_V2_PREVIEW_ENABLED": "1",
                "PROGRAM_AGENT_V2_LIFECYCLE_ENABLED": "1",
                "PROGRAM_AGENT_V2_REGENERATE_ENABLED": "0",
            },
            clear=False,
        ):
            self.assertFalse(regenerate_v2_pipeline_enabled())
        with mock.patch.dict(
            os.environ,
            {
                "PROGRAM_AGENT_V2_PREVIEW_ENABLED": "1",
                "PROGRAM_AGENT_V2_LIFECYCLE_ENABLED": "1",
                "PROGRAM_AGENT_V2_REGENERATE_ENABLED": "1",
            },
            clear=False,
        ):
            self.assertTrue(regenerate_v2_pipeline_enabled())

    def test_regenerate_disabled_raises(self) -> None:
        with mock.patch.dict(os.environ, {"PROGRAM_AGENT_V2_REGENERATE_ENABLED": "0"}, clear=False):
            with self.assertRaises(ProgramAgentV2RegenerationFeatureDisabledError):
                regenerate_client_program_v2(
                    RegenerateClientProgramV2Command(
                        client_id="client-12345678",
                        coaching_relationship_id="coaching_client:client-12345678",
                        idempotency_key="k1",
                        actor_id="coach-12345678",
                    ),
                    coach_id="coach-12345678",
                    lifecycle_repository=mock.Mock(),
                    model_client=mock.Mock(),
                    membership_checker=lambda *_: True,
                )


class ProgramAdapterTests(unittest.TestCase):
    def test_coach_view_preserves_binding_ids(self) -> None:
        _context, reviewed = _ready_reviewed()
        selected = reviewed.assembled.proposal.week.workouts[0].exercises[0]
        workout_id = reviewed.assembled.proposal.week.workouts[0].workout_id
        view = reviewed_week_to_coach_program_view(
            reviewed,
            lifecycle_program_id="prog-1",
            week_revision_id="rev-1",
            requires_coach_review=True,
            review_reasons=(
                "soft preference",
                f"candidate_warning: {workout_id}/{selected.slot_id}/"
                f"{selected.exercise_id}: pain_region_overlap: shoulder",
            ),
        )
        self.assertEqual(view["program_agent_version"], 2)
        self.assertTrue(view["requires_coach_review"])
        workout = view["weeks"][0]["workouts"][0]
        self.assertEqual(workout["lifecycle_program_id"], "prog-1")
        self.assertEqual(workout["week_revision_id"], "rev-1")
        self.assertIn("workout_id", workout)
        ex = workout["exercises"][0]
        self.assertIn("slot_id", ex)
        self.assertIn("exercise_id", ex)
        self.assertIn("role_id", ex)
        self.assertIn("Shoulder pain needs review", ex["coach_review_warning"])

        safe = strip_internal_fields(view)
        safe_ex = safe["weeks"][0]["workouts"][0]["exercises"][0]
        self.assertNotIn("coach_review_warning", safe_ex)

    def test_pain_limited_omission_becomes_blank_coach_substitute_row(self) -> None:
        _context, reviewed = _ready_reviewed()
        first_workout = reviewed.assembled.proposal.week.workouts[0]
        slot_id = "manual_pain_substitute"
        provenance = reviewed.assembled.provenance.model_copy(
            update={
                "omitted_slot_ids": (
                    *reviewed.assembled.provenance.omitted_slot_ids,
                    f"{first_workout.workout_id}/{slot_id}",
                )
            }
        )
        assembled = reviewed.assembled.model_copy(update={"provenance": provenance})
        reviewed = reviewed.model_copy(update={"assembled": assembled})

        view = reviewed_week_to_coach_program_view(
            reviewed,
            lifecycle_program_id="prog-1",
            week_revision_id="rev-1",
            requires_coach_review=True,
            review_reasons=(
                f"pain_limited_role_unavailable: "
                f"{slot_id}/primary_horizontal_press",
            ),
        )

        workout = view["weeks"][0]["workouts"][0]
        placeholder = next(
            exercise
            for exercise in workout["exercises"]
            if exercise.get("slot_id") == slot_id
        )
        self.assertEqual(placeholder["name"], "")
        self.assertIn("choose a substitute manually", placeholder["coach_review_warning"])

        safe = strip_internal_fields(view)
        safe_slots = {
            exercise.get("slot_id")
            for exercise in safe["weeks"][0]["workouts"][0]["exercises"]
        }
        self.assertNotIn(slot_id, safe_slots)

    def test_client_strip_removes_internals(self) -> None:
        view = {
            "name": "x",
            "coach_notes": "secret",
            "review_reasons": ["a"],
            "weeks": [
                {
                    "workouts": [
                        {
                            "note": "internal",
                            "exercises": [
                                {"name": "Bench", "selection_reason": "why", "slot_id": "s1"}
                            ],
                        }
                    ]
                }
            ],
        }
        safe = strip_internal_fields(view)
        self.assertNotIn("coach_notes", safe)
        self.assertIsNone(safe["weeks"][0]["workouts"][0]["note"])
        self.assertNotIn("selection_reason", safe["weeks"][0]["workouts"][0]["exercises"][0])


@unittest.skipUnless(_DB_URL, "SUPABASE_DB_URL not set")
class RegenerationPostgresTests(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = PostgresProgramAgentV2LifecycleRepository(
            _DB_URL,
            membership_checker=lambda coach, client: coach == "coach-12345678",
        )
        self.client_id = f"client-e2e-{uuid.uuid4().hex[:10]}"
        self.relationship = relationship_id_for_client(self.client_id)
        self.addCleanup(self._cleanup)

    def _cleanup(self) -> None:
        import psycopg

        with psycopg.connect(_DB_URL, autocommit=True) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "delete from program_agent_v2_client_pointers where client_id = %s",
                    (self.client_id,),
                )
                cur.execute(
                    "delete from program_agent_v2_programs where coaching_relationship_id = %s",
                    (self.relationship,),
                )

    def test_publish_switches_pointer_and_hides_pending_from_client(self) -> None:
        context, reviewed = _ready_reviewed()
        record = create_program_from_reviewed_week(
            CreateInitialProgramCommand(
                context=context,
                reviewed_week=reviewed,
                client_id=self.client_id,
                coach_id="coach-12345678",
                coaching_relationship_id=self.relationship,
                idempotency_key=f"create-{uuid.uuid4().hex[:8]}",
                actor_id="coach-12345678",
            ),
            repository=self.repo,
            lifecycle_enabled=True,
        )
        week = record.weeks[0]
        self.assertEqual(week.lifecycle_status, ProgramWeekLifecycleStatus.PENDING_APPROVAL)

        from app.services.program_agent_v2_regeneration import upsert_client_pointer

        upsert_client_pointer(
            client_id=self.client_id,
            coaching_relationship_id=self.relationship,
            pending_lifecycle_program_id=record.program_id,
            pending_week_revision_id=week.week_revision_id,
            legacy_program_id="legacy-1",
        )

        client_before = get_current_coaching_program(
            client_id=self.client_id,
            lifecycle_repository=self.repo,
            for_client=True,
        )
        # Pending must not surface as active V2 to the client.
        if client_before is not None:
            self.assertNotEqual(client_before.get("lifecycle_status"), "pending_approval")

        with mock.patch.dict(
            os.environ,
            {
                "PROGRAM_AGENT_V2_PREVIEW_ENABLED": "1",
                "PROGRAM_AGENT_V2_LIFECYCLE_ENABLED": "1",
                "PROGRAM_AGENT_V2_REGENERATE_ENABLED": "1",
            },
            clear=False,
        ):
            with mock.patch(
                "app.services.program_agent_v2_regeneration._archive_legacy_program"
            ) as archive:
                published = publish_regenerated_program_v2(
                    PublishRegeneratedProgramV2Command(
                        client_id=self.client_id,
                        lifecycle_program_id=record.program_id,
                        week_revision_id=week.week_revision_id,
                        expected_program_lock_version=record.lock_version,
                        idempotency_key=f"pub-{uuid.uuid4().hex[:8]}",
                        actor_id="coach-12345678",
                        acknowledged_review_codes=tuple(week.review_reasons),
                    ),
                    coach_id="coach-12345678",
                    lifecycle_repository=self.repo,
                    membership_checker=lambda c, cl: c == "coach-12345678",
                )
                archive.assert_called_once()

        self.assertEqual(published.program_view.get("lifecycle_status"), "active")
        client_after = get_current_coaching_program(
            client_id=self.client_id,
            lifecycle_repository=self.repo,
            for_client=True,
        )
        self.assertIsNotNone(client_after)
        assert client_after is not None
        self.assertEqual(client_after.get("program_agent_version"), 2)
        self.assertEqual(client_after.get("status"), "active")
        self.assertNotIn("coach_notes", client_after)


if __name__ == "__main__":
    unittest.main()
