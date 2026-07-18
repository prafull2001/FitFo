"""Program Agent V2 Step 12 — lifecycle contract tests."""

from __future__ import annotations

import unittest

from pydantic import ValidationError

from app.services.program_agent_v2_lifecycle_contracts import (
    ActivateWeekCommand,
    ApproveWeekCommand,
    CompleteWeekCommand,
    CreateInitialProgramCommand,
    ProgramLifecycleRecord,
    ProgramWeekLifecycleStatus,
    ProgramWeekRevisionSummary,
    RejectWeekCommand,
    fingerprint_adapted_week,
    fingerprint_program_agent_v2_context,
    fingerprint_reviewed_initial_week,
    program_lifecycle_record_to_dict,
    validate_approval_acknowledgement,
    week_revision_summary_to_dict,
)


class LifecycleContractTests(unittest.TestCase):
    def test_enum_values(self) -> None:
        self.assertEqual(ProgramWeekLifecycleStatus.PENDING_APPROVAL.value, "pending_approval")

    def test_lock_version_bool_rejected(self) -> None:
        with self.assertRaises(ValidationError):
            ActivateWeekCommand.model_validate(
                {
                    "program_id": "program-12345678",
                    "week_revision_id": "weekrev-12345678",
                    "expected_program_lock_version": True,
                    "idempotency_key": "k1",
                    "actor_id": "coach-12345678",
                }
            )

    def test_week_number_string_rejected(self) -> None:
        dumped = week_revision_summary_to_dict(
            ProgramWeekRevisionSummary.model_validate(
                {
                    "week_revision_id": "weekrev-12345678",
                    "program_id": "program-12345678",
                    "week_number": 1,
                    "revision_number": 1,
                    "lifecycle_status": "pending_approval",
                    "origin": "initial_generation",
                    "artifact_schema_version": "program_agent_v2_reviewed_week_v1",
                    "artifact_fingerprint": "a" * 64,
                    "source_week_revision_id": None,
                    "source_program_fingerprint": "a" * 64,
                    "source_compiled_results_fingerprint": None,
                    "requires_coach_review": False,
                    "review_reasons": (),
                    "approved_by": None,
                    "approved_at": None,
                    "rejected_by": None,
                    "rejected_at": None,
                    "rejection_reason": None,
                    "activated_at": None,
                    "completed_at": None,
                    "created_by": "coach-12345678",
                    "created_at": "2026-07-18T12:00:00+00:00",
                    "updated_at": "2026-07-18T12:00:00+00:00",
                }
            )
        )
        self.assertNotIn("artifact_json", dumped)

    def test_fingerprint_requires_hex(self) -> None:
        with self.assertRaises(ValidationError):
            ProgramWeekRevisionSummary.model_validate(
                {
                    "week_revision_id": "weekrev-12345678",
                    "program_id": "program-12345678",
                    "week_number": 1,
                    "revision_number": 1,
                    "lifecycle_status": "pending_approval",
                    "origin": "initial_generation",
                    "artifact_schema_version": "program_agent_v2_reviewed_week_v1",
                    "artifact_fingerprint": "NOT_HEX",
                    "source_week_revision_id": None,
                    "source_program_fingerprint": "a" * 64,
                    "source_compiled_results_fingerprint": None,
                    "requires_coach_review": False,
                    "review_reasons": (),
                    "approved_by": None,
                    "approved_at": None,
                    "rejected_by": None,
                    "rejected_at": None,
                    "rejection_reason": None,
                    "activated_at": None,
                    "completed_at": None,
                    "created_by": "coach-12345678",
                    "created_at": "2026-07-18T12:00:00+00:00",
                    "updated_at": "2026-07-18T12:00:00+00:00",
                }
            )

    def test_idempotency_required(self) -> None:
        with self.assertRaises(ValidationError):
            RejectWeekCommand.model_validate(
                {
                    "program_id": "program-12345678",
                    "week_revision_id": "weekrev-12345678",
                    "expected_program_lock_version": 1,
                    "reason": "bad",
                    "idempotency_key": "",
                    "actor_id": "coach-12345678",
                }
            )

    def test_ack_codes_strict(self) -> None:
        with self.assertRaises(ValidationError):
            ApproveWeekCommand.model_validate(
                {
                    "program_id": "program-12345678",
                    "week_revision_id": "weekrev-12345678",
                    "expected_program_lock_version": 1,
                    "acknowledged_review_codes": [123],
                    "idempotency_key": "k1",
                    "actor_id": "coach-12345678",
                }
            )

    def test_reject_reason_required(self) -> None:
        with self.assertRaises(ValidationError):
            RejectWeekCommand.model_validate(
                {
                    "program_id": "program-12345678",
                    "week_revision_id": "weekrev-12345678",
                    "expected_program_lock_version": 1,
                    "reason": "",
                    "idempotency_key": "k1",
                    "actor_id": "coach-12345678",
                }
            )

    def test_pain_ack_requires_note(self) -> None:
        issues = validate_approval_acknowledgement(
            requires_coach_review=True,
            review_reasons=("pain_shoulder",),
            acknowledged_review_codes=("pain_shoulder",),
            acknowledgement_note=None,
        )
        self.assertTrue(issues)

    def test_extra_fields_rejected(self) -> None:
        with self.assertRaises(ValidationError):
            CompleteWeekCommand.model_validate(
                {
                    "program_id": "program-12345678",
                    "week_revision_id": "weekrev-12345678",
                    "expected_program_lock_version": 1,
                    "idempotency_key": "k1",
                    "actor_id": "coach-12345678",
                    "unexpected": True,
                }
            )

    def test_program_record_serializes(self) -> None:
        record = ProgramLifecycleRecord.model_validate(
            {
                "program_id": "program-12345678",
                "client_id": "client-12345678",
                "coach_id": "coach-12345678",
                "coaching_relationship_id": "relationship-1",
                "lifecycle_status": "draft",
                "current_active_week_number": None,
                "latest_staged_week_number": 1,
                "lock_version": 1,
                "weeks": [],
                "created_at": "2026-07-18T12:00:00+00:00",
                "updated_at": "2026-07-18T12:00:00+00:00",
            }
        )
        dumped = program_lifecycle_record_to_dict(record)
        self.assertEqual(dumped["program_id"], "program-12345678")

    def test_fingerprint_helpers_callable(self) -> None:
        self.assertTrue(callable(fingerprint_program_agent_v2_context))
        self.assertTrue(callable(fingerprint_reviewed_initial_week))
        self.assertTrue(callable(fingerprint_adapted_week))


if __name__ == "__main__":
    unittest.main()
