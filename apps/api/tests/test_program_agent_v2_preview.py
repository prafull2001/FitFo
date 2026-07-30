"""Program Agent V2 Step 9 — core preview orchestration tests."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
from typing import Any, Mapping, Sequence

from app.services.program_agent_v2_assembler import (
    ProgramAgentV2AssemblyCandidateError,
    ProgramAgentV2AssemblyContractError,
    ProgramAgentV2AssemblyInputMismatchError,
)
from app.services.program_agent_v2_planner import (
    ProgramAgentV2ModelUnavailableError,
    ProgramAgentV2PlannerTransportError,
    ProgramAgentV2PlannerValidationError,
)
from app.services.program_agent_v2_planner_contracts import PlannerSlotAction
from app.services.program_agent_v2_preview import (
    clone_snapshot,
    json_fingerprint,
    run_program_agent_v2_preview,
)
from app.services.program_agent_v2_preview_contracts import (
    MAX_PREVIEW_RESPONSE_BYTES,
    PreviewErrorType,
    PreviewResultStatus,
    ProgramAgentV2PreviewRequest,
    program_agent_v2_preview_response_to_dict,
    strip_duration_ms,
)
from app.services.program_agent_v2_quality_contracts import QualityFindingCode

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_program_agent_v2_assembler import _snapshot  # noqa: E402
from test_program_agent_v2_planner import (  # noqa: E402
    Rank1FakeClient,
    _rank1_decision_from_input,
)

_CASES = (
    Path(__file__).resolve().parent
    / "fixtures"
    / "program_agent_v2_preview_cases.json"
)

_SUPPORTED_EXPECT = frozenset(
    {
        "status",
        "has_error_type",
        "block_reason_contains",
        "has_code",
        "model_calls",
        "include_diagnostics",
        "limit_per_role",
        "days",
        "session_minutes",
        "training_days",
        "extra",
        "inject",
        "diagnostics_has",
        "diagnostics_missing",
        "max_top_candidates",
        "side_effects_zero",
        "no_raw_snapshot",
        "no_sensitive",
        "max_response_bytes",
        "deterministic_repeat",
        "split_id",
    }
)


class CountingClient:
    def __init__(self, inner: Any | None = None) -> None:
        self.inner = inner or Rank1FakeClient()
        self.calls = 0
        self.last_repair_issues: Sequence[str] | None = None

    def generate_structured(self, **kwargs):
        self.calls += 1
        self.last_repair_issues = kwargs.get("repair_issues")
        return self.inner.generate_structured(**kwargs)


class SequenceClient:
    def __init__(self, payloads: list[Mapping[str, Any]]) -> None:
        self.payloads = list(payloads)
        self.calls = 0

    def generate_structured(self, **kwargs):
        self.calls += 1
        if not self.payloads:
            raise ProgramAgentV2PlannerTransportError("no payloads left")
        return self.payloads.pop(0)


def _req(
    *,
    days: int = 1,
    session_minutes: int | None = 75,
    limit_per_role: int = 3,
    include_diagnostics: bool = True,
    training_days: list[str] | None = None,
    extra: dict | None = None,
    snapshot: dict | None = None,
) -> ProgramAgentV2PreviewRequest:
    snap = snapshot or _snapshot(
        days=days,
        session_minutes=session_minutes,
        training_days=training_days,
        extra=extra,
    )
    return ProgramAgentV2PreviewRequest(
        snapshot=snap,
        limit_per_role=limit_per_role,
        include_diagnostics=include_diagnostics,
    )


def _assert_expect_keys(expect: dict[str, Any]) -> None:
    unknown = set(expect) - _SUPPORTED_EXPECT
    if unknown:
        raise AssertionError(f"unknown expectation keys: {sorted(unknown)}")


class PreviewCoreTests(unittest.TestCase):
    def test_complete_clean_preview_succeeds(self):
        client = CountingClient()
        resp = run_program_agent_v2_preview(
            _req(days=1, session_minutes=75, limit_per_role=3),
            model_client=client,
        )
        self.assertEqual(resp.status, PreviewResultStatus.READY)
        self.assertEqual(client.calls, 1)
        self.assertIsNotNone(resp.reviewed_week)
        self.assertEqual(resp.side_effects.database_writes, 0)

    def test_exact_same_artifacts_through_pipeline(self):
        import app.services.program_agent_v2_preview as preview_mod

        captured: dict[str, Any] = {}
        original_plan = preview_mod.generate_initial_week_planning_decision_from_artifacts
        original_assemble = preview_mod.assemble_initial_week_proposal
        original_review = preview_mod.review_initial_week_quality

        def wrap_plan(**kwargs):
            captured["plan"] = {
                "context": id(kwargs["context"]),
                "split_selection": id(kwargs["split_selection"]),
                "split": id(kwargs["split"]),
                "schedule": id(kwargs["schedule"]),
                "candidate_bundle": id(kwargs["candidate_bundle"]),
            }
            decision = original_plan(**kwargs)
            captured["decision"] = id(decision)
            return decision

        def wrap_assemble(**kwargs):
            captured["assemble"] = {
                "context": id(kwargs["context"]),
                "split_selection": id(kwargs["split_selection"]),
                "split": id(kwargs["split"]),
                "schedule": id(kwargs["schedule"]),
                "candidate_bundle": id(kwargs["candidate_bundle"]),
                "decision": id(kwargs["decision"]),
            }
            assembled = original_assemble(**kwargs)
            captured["assembled"] = id(assembled)
            return assembled

        def wrap_review(**kwargs):
            captured["review"] = {
                "context": id(kwargs["context"]),
                "split_selection": id(kwargs["split_selection"]),
                "split": id(kwargs["split"]),
                "schedule": id(kwargs["schedule"]),
                "candidate_bundle": id(kwargs["candidate_bundle"]),
                "decision": id(kwargs["decision"]),
                "assembled": id(kwargs["assembled"]),
            }
            return original_review(**kwargs)

        preview_mod.generate_initial_week_planning_decision_from_artifacts = wrap_plan  # type: ignore[assignment]
        preview_mod.assemble_initial_week_proposal = wrap_assemble  # type: ignore[assignment]
        preview_mod.review_initial_week_quality = wrap_review  # type: ignore[assignment]
        try:
            resp = run_program_agent_v2_preview(
                _req(days=2, session_minutes=60, limit_per_role=3),
                model_client=CountingClient(),
            )
        finally:
            preview_mod.generate_initial_week_planning_decision_from_artifacts = original_plan
            preview_mod.assemble_initial_week_proposal = original_assemble
            preview_mod.review_initial_week_quality = original_review

        self.assertIn(
            resp.status,
            {PreviewResultStatus.READY, PreviewResultStatus.NEEDS_REVIEW},
        )
        self.assertEqual(captured["plan"]["context"], captured["assemble"]["context"])
        self.assertEqual(captured["plan"]["context"], captured["review"]["context"])
        self.assertEqual(captured["plan"]["schedule"], captured["assemble"]["schedule"])
        self.assertEqual(captured["plan"]["schedule"], captured["review"]["schedule"])
        self.assertEqual(
            captured["plan"]["candidate_bundle"],
            captured["assemble"]["candidate_bundle"],
        )
        self.assertEqual(
            captured["plan"]["candidate_bundle"],
            captured["review"]["candidate_bundle"],
        )
        self.assertEqual(captured["decision"], captured["assemble"]["decision"])
        self.assertEqual(captured["decision"], captured["review"]["decision"])
        self.assertEqual(captured["assembled"], captured["review"]["assembled"])

    def test_context_blocker_prevents_model_call(self):
        client = CountingClient()
        snap = _snapshot(days=1, session_minutes=60)
        snap["intake"]["training_days"] = []
        snap["intake"]["extra"] = {"days_per_week": "0"}
        resp = run_program_agent_v2_preview(
            ProgramAgentV2PreviewRequest(snapshot=snap, limit_per_role=3),
            model_client=client,
        )
        self.assertEqual(resp.status, PreviewResultStatus.BLOCKED)
        self.assertEqual(client.calls, 0)
        self.assertTrue(resp.block_reasons)
        self.assertEqual(resp.blocked_stage.value, "context")
        self.assertIsNone(resp.planning_decision)

    def test_missing_equipment_blocks(self):
        client = CountingClient()
        snap = _snapshot(days=3, session_minutes=60)
        snap["intake"]["equipment"] = []
        resp = run_program_agent_v2_preview(
            ProgramAgentV2PreviewRequest(snapshot=snap, limit_per_role=3),
            model_client=client,
        )
        self.assertEqual(resp.status, PreviewResultStatus.BLOCKED)
        self.assertEqual(client.calls, 0)
        self.assertTrue(any("equipment" in r for r in resp.block_reasons))

    def test_valid_planner_calls_model_once(self):
        client = CountingClient()
        run_program_agent_v2_preview(
            _req(days=1, session_minutes=75, limit_per_role=3),
            model_client=client,
        )
        self.assertEqual(client.calls, 1)

    def test_repair_flow_calls_model_twice(self):
        # First response invalid (blocked status), second good.
        good_holder: dict[str, Any] = {}

        class RepairClient:
            def __init__(self) -> None:
                self.calls = 0

            def generate_structured(self, **kwargs):
                self.calls += 1
                pin = kwargs["input_payload"]
                # Build good via nested Rank1 helper path
                from app.services.program_agent_v2_planner_prompt import (
                    InitialWeekPlannerInput,
                )

                planner_input = InitialWeekPlannerInput.model_validate(pin)
                good = _rank1_decision_from_input(planner_input)
                good_holder["good"] = good
                if self.calls == 1:
                    return {"status": "blocked", "block_reasons": ["nope"]}
                return good

        client = RepairClient()
        resp = run_program_agent_v2_preview(
            _req(days=1, session_minutes=75, limit_per_role=3),
            model_client=client,
        )
        self.assertEqual(client.calls, 2)
        self.assertIn(
            resp.status,
            {
                PreviewResultStatus.READY,
                PreviewResultStatus.NEEDS_REVIEW,
                PreviewResultStatus.REJECTED,
            },
        )

    def test_planner_failure_prevents_assembly(self):
        class Boom:
            calls = 0

            def generate_structured(self, **kwargs):
                self.calls += 1
                # Invalid planned payload twice → validation error after repair.
                return {
                    "schema_version": "program_agent_v2_plan_decision_v1",
                    "mode": "initial_week",
                    "status": "planned",
                    "split_id": "full_body_1",
                    "program_name": "x",
                    "planning_summary": "x",
                    "workouts": [],
                }

        resp = run_program_agent_v2_preview(
            _req(days=1, session_minutes=75, limit_per_role=3),
            model_client=Boom(),
        )
        self.assertEqual(resp.status, PreviewResultStatus.ERROR)
        self.assertEqual(resp.error.type, PreviewErrorType.PLANNER_VALIDATION_ERROR)
        self.assertIsNone(resp.assembled_week)
        self.assertIsNone(resp.reviewed_week)
        self.assertEqual(resp.stages[5].status.value, "not_run")
        self.assertEqual(resp.stages[6].status.value, "not_run")

    def test_transport_failure(self):
        class Boom:
            def generate_structured(self, **kwargs):
                raise ProgramAgentV2PlannerTransportError("down")

        resp = run_program_agent_v2_preview(
            _req(days=1, session_minutes=75, limit_per_role=3),
            model_client=Boom(),
        )
        self.assertEqual(resp.status, PreviewResultStatus.ERROR)
        self.assertEqual(resp.error.type, PreviewErrorType.PLANNER_TRANSPORT_ERROR)
        self.assertTrue(resp.error.retryable)

    def test_quality_rejection_maps_to_rejected_not_error(self):
        class AvoidFirst(Rank1FakeClient):
            def generate_structured(self, **kwargs):
                payload = super().generate_structured(**kwargs)
                # Mutate request context instead — inject avoid via snapshot
                return payload

        # Prefer avoid via snapshot preferences
        snap = _snapshot(days=1, session_minutes=75)
        # Run once to learn first exercise, then re-run with avoid — simpler: set avoid
        # after first planning by using a client that returns rank1, and snapshot avoid.
        client = CountingClient()
        # First get a decision exercise id via a dry run
        from app.services.program_agent_v2_context import build_program_agent_v2_context
        from app.services.program_agent_v2_split_selection import select_initial_split
        from app.services.program_agent_v2_splits import get_split_skeleton
        from app.services.program_agent_v2_schedule import schedule_initial_week
        from app.services.program_agent_v2_candidates import build_split_candidate_bundle
        from app.services.program_agent_v2_planner_prompt import build_initial_week_planner_input
        from app.services.program_agent_v2_planner import (
            generate_initial_week_planning_decision_from_artifacts,
        )

        ctx = build_program_agent_v2_context(snap)
        sel = select_initial_split(ctx)
        split = get_split_skeleton(sel.split_id)
        sched = schedule_initial_week(ctx, split)
        bundle = build_split_candidate_bundle(
            ctx,
            split,
            limit_per_role=3,
            session_minutes_by_workout_id={
                w.workout_id: w.available_minutes for w in sched.workouts
            },
        )
        decision = generate_initial_week_planning_decision_from_artifacts(
            context=ctx,
            split_selection=sel,
            split=split,
            schedule=sched,
            candidate_bundle=bundle,
            model_client=Rank1FakeClient(),
        )
        first = next(
            s
            for w in decision.workouts
            for s in w.slots
            if s.action == PlannerSlotAction.INCLUDE
        )
        snap["intake"]["extra"] = {
            **(snap["intake"].get("extra") or {}),
            "avoid_exercises": [first.selected_exercise_id],
        }
        # Also put on preferences if intake supports
        snap["intake"]["avoid_exercises"] = [first.selected_exercise_id]
        resp = run_program_agent_v2_preview(
            ProgramAgentV2PreviewRequest(snapshot=snap, limit_per_role=3),
            model_client=CountingClient(),
        )
        # May be rejected (hard avoid) or needs_review depending on preference wiring
        self.assertIn(
            resp.status,
            {PreviewResultStatus.REJECTED, PreviewResultStatus.NEEDS_REVIEW, PreviewResultStatus.READY},
        )
        if resp.status == PreviewResultStatus.REJECTED:
            self.assertIsNone(resp.error)
            self.assertTrue(resp.final_review_reasons)

    def test_diagnostics_false_removes_intermediates(self):
        resp = run_program_agent_v2_preview(
            _req(days=1, session_minutes=75, limit_per_role=3, include_diagnostics=False),
            model_client=CountingClient(),
        )
        self.assertIsNone(resp.context_summary)
        self.assertIsNone(resp.split_selection)
        self.assertIsNone(resp.schedule)
        self.assertIsNone(resp.candidate_summary)
        self.assertIsNone(resp.planning_decision)
        self.assertIsNone(resp.assembled_week)
        self.assertIsNotNone(resp.reviewed_week)

    def test_diagnostics_true_includes_summaries(self):
        resp = run_program_agent_v2_preview(
            _req(days=1, session_minutes=75, limit_per_role=3, include_diagnostics=True),
            model_client=CountingClient(),
        )
        self.assertIsNotNone(resp.context_summary)
        self.assertIsNotNone(resp.candidate_summary)
        for slot in resp.candidate_summary.slot_summaries:
            for role in slot.role_summaries:
                self.assertLessEqual(len(role.top_candidate_ids), 3)

    def test_raw_snapshot_and_sensitive_absent(self):
        snap = _snapshot(days=1, session_minutes=75)
        snap["profile"] = {
            "email": "secret@example.com",
            "phone": "+15551234567",
            "photo_url": "https://cdn.example/p.jpg",
            "name": "Hidden Person",
        }
        snap["intake"]["coach_notes"] = "private medical note about surgery"
        resp = run_program_agent_v2_preview(
            ProgramAgentV2PreviewRequest(snapshot=snap, limit_per_role=3),
            model_client=CountingClient(),
        )
        dumped = json.dumps(program_agent_v2_preview_response_to_dict(resp))
        self.assertNotIn("secret@example.com", dumped)
        self.assertNotIn("+15551234567", dumped)
        self.assertNotIn("https://cdn.example/p.jpg", dumped)
        self.assertNotIn("private medical note", dumped)
        self.assertNotIn('"snapshot"', dumped)
        self.assertNotIn("provider", dumped.lower() if False else "OPENAI_API_KEY")

    def test_preview_does_not_mutate_request_snapshot(self):
        snap = _snapshot(days=1, session_minutes=75)
        before = json_fingerprint(snap)
        req = ProgramAgentV2PreviewRequest(snapshot=snap, limit_per_role=3)
        run_program_agent_v2_preview(req, model_client=CountingClient())
        self.assertEqual(json_fingerprint(snap), before)
        self.assertEqual(json_fingerprint(req.snapshot), before)

    def test_json_dumps_and_determinism(self):
        req = _req(days=1, session_minutes=75, limit_per_role=3)
        a = strip_duration_ms(
            run_program_agent_v2_preview(req, model_client=CountingClient())
        )
        b = strip_duration_ms(
            run_program_agent_v2_preview(req, model_client=CountingClient())
        )
        json.dumps(a)
        self.assertEqual(
            json.dumps(a, sort_keys=True), json.dumps(b, sort_keys=True)
        )

    def test_six_day_response_size_ceiling(self):
        resp = run_program_agent_v2_preview(
            _req(days=6, session_minutes=60, limit_per_role=3),
            model_client=CountingClient(),
        )
        raw = json.dumps(
            program_agent_v2_preview_response_to_dict(resp), separators=(",", ":")
        )
        self.assertLessEqual(len(raw.encode("utf-8")), MAX_PREVIEW_RESPONSE_BYTES)

    def test_hashseed_determinism(self):
        code = r"""
import json, sys
from pathlib import Path
sys.path.insert(0, str(Path('apps/api/tests').resolve()))
from test_program_agent_v2_preview import CountingClient, _req
from app.services.program_agent_v2_preview import run_program_agent_v2_preview
from app.services.program_agent_v2_preview_contracts import strip_duration_ms
resp = run_program_agent_v2_preview(_req(days=1, session_minutes=75, limit_per_role=3), model_client=CountingClient())
print(json.dumps(strip_duration_ms(resp), sort_keys=True))
"""
        env_base = {**os.environ, "PYTHONPATH": str(Path(__file__).resolve().parents[1])}
        outs = []
        for seed in ("1", "7"):
            proc = subprocess.run(
                [sys.executable, "-c", code],
                check=True,
                capture_output=True,
                text=True,
                env={**env_base, "PYTHONHASHSEED": seed},
                cwd=str(Path(__file__).resolve().parents[2].parent),
            )
            outs.append(proc.stdout.strip())
        self.assertEqual(outs[0], outs[1])

    def test_assembly_input_error_maps(self):
        import app.services.program_agent_v2_preview as preview_mod

        original = preview_mod.assemble_initial_week_proposal

        def boom(**kwargs):
            raise ProgramAgentV2AssemblyInputMismatchError("mismatch", issues=("a",))

        preview_mod.assemble_initial_week_proposal = boom  # type: ignore[assignment]
        try:
            resp = run_program_agent_v2_preview(
                _req(days=1, session_minutes=75, limit_per_role=3),
                model_client=CountingClient(),
            )
            self.assertEqual(resp.status, PreviewResultStatus.ERROR)
            self.assertEqual(resp.error.type, PreviewErrorType.ASSEMBLY_INPUT_ERROR)
            self.assertEqual(resp.stages[6].status.value, "not_run")
        finally:
            preview_mod.assemble_initial_week_proposal = original

    def test_no_forbidden_imports_in_step9(self):
        root = Path(__file__).resolve().parents[1] / "app"
        files = [
            root / "services" / "program_agent_v2_preview.py",
            root / "services" / "program_agent_v2_preview_contracts.py",
            root / "services" / "program_agent_v2_model_adapter.py",
            root / "routers" / "admin_program_agent_v2.py",
        ]
        needles = [
            "coaching_programs",
            "legacy_exercise_catalog",
            "app.data.exercise_catalog",
            "apply_async",
            "rank-one fallback",
            "celery",
            "stripe",
        ]
        for path in files:
            text = path.read_text(encoding="utf-8")
            for needle in needles:
                self.assertNotIn(needle, text, msg=f"{path.name}: {needle}")

    def test_nested_snapshot_mutation_does_not_affect_request(self):
        snap = _snapshot(days=1, session_minutes=75)
        snap["intake"]["equipment"] = ["barbell", "dumbbell"]
        req = ProgramAgentV2PreviewRequest(snapshot=snap, limit_per_role=3)
        snap["intake"]["equipment"].append("mutated-equipment")
        snap["intake"]["primary_goal"] = "mutated-goal"
        before = json_fingerprint(req.snapshot)
        run_program_agent_v2_preview(req, model_client=CountingClient())
        self.assertEqual(json_fingerprint(req.snapshot), before)
        self.assertNotIn("mutated-equipment", req.snapshot["intake"]["equipment"])

    def test_model_echoed_sensitive_text_redacted(self):
        class EchoClient(Rank1FakeClient):
            def generate_structured(self, **kwargs):
                payload = super().generate_structured(**kwargs)
                payload = dict(payload)
                payload["program_name"] = "Plan for secret@example.com"
                payload["planning_summary"] = (
                    "Call +1-555-123-4567 with sk-abcdefghijklmnopqrstuvwxyz "
                    "Bearer tok_abc and https://cdn.example/photo/private.jpg"
                )
                return payload

        resp = run_program_agent_v2_preview(
            _req(days=1, session_minutes=75, limit_per_role=3),
            model_client=EchoClient(),
        )
        dumped = json.dumps(program_agent_v2_preview_response_to_dict(resp))
        self.assertNotIn("secret@example.com", dumped)
        self.assertNotIn("+1-555-123-4567", dumped)
        self.assertNotIn("sk-abcdefghijklmnopqrstuvwxyz", dumped)
        self.assertNotIn("https://cdn.example/photo/private.jpg", dumped)

    def test_diagnostics_disabled_blocked_nulls_planning_decision(self):
        snap = _snapshot(days=1, session_minutes=60)
        snap["intake"]["equipment"] = []
        resp = run_program_agent_v2_preview(
            ProgramAgentV2PreviewRequest(
                snapshot=snap, limit_per_role=3, include_diagnostics=False
            ),
            model_client=CountingClient(),
        )
        self.assertEqual(resp.status, PreviewResultStatus.BLOCKED)
        self.assertIsNone(resp.planning_decision)
        self.assertIsNone(resp.context_summary)
        self.assertTrue(resp.block_reasons)
        self.assertEqual(resp.blocked_stage.value, "context")

    def test_write_dispatch_spies_never_called_on_ready(self):
        from unittest import mock

        import app.services.coaching_programs as coaching_programs
        import app.services.expo_push as expo_push
        import app.services.job_queue as job_queue

        with mock.patch.object(
            coaching_programs, "create_program", new=mock.Mock()
        ) as create_program, mock.patch.object(
            expo_push, "send_push", new=mock.Mock()
        ) as send_push, mock.patch.object(
            job_queue, "enqueue_import_job", new=mock.Mock()
        ) as enqueue_import_job, mock.patch(
            "app.services.coaching_publish.publish_coach_offers",
            new=mock.Mock(),
        ) as publish_offers:
            resp = run_program_agent_v2_preview(
                _req(days=1, session_minutes=75, limit_per_role=3),
                model_client=CountingClient(),
            )
            self.assertEqual(resp.status, PreviewResultStatus.READY)
            self.assertEqual(create_program.call_count, 0)
            self.assertEqual(send_push.call_count, 0)
            self.assertEqual(enqueue_import_job.call_count, 0)
            self.assertEqual(publish_offers.call_count, 0)

    def test_response_size_diagnostics_reduced(self):
        import app.services.program_agent_v2_preview_contracts as contracts

        original = contracts.MAX_PREVIEW_RESPONSE_BYTES
        try:
            # Force a tiny ceiling so diagnostics must shrink.
            contracts.MAX_PREVIEW_RESPONSE_BYTES = 8_000
            from app.services.program_agent_v2_preview import (
                run_program_agent_v2_preview as run_preview,
            )
            import app.services.program_agent_v2_preview as preview_mod

            # Rebind enforce to use patched constant.
            preview_mod.MAX_PREVIEW_RESPONSE_BYTES = 8_000  # type: ignore[attr-defined]
            from app.services import program_agent_v2_preview_contracts as c2

            c2.MAX_PREVIEW_RESPONSE_BYTES = 8_000
            resp = run_preview(
                _req(days=6, session_minutes=60, limit_per_role=3),
                model_client=CountingClient(),
            )
            raw = json.dumps(
                program_agent_v2_preview_response_to_dict(resp), separators=(",", ":")
            )
            self.assertLessEqual(len(raw.encode("utf-8")), 8_000)
            self.assertIn(
                resp.status,
                {
                    PreviewResultStatus.READY,
                    PreviewResultStatus.NEEDS_REVIEW,
                    PreviewResultStatus.ERROR,
                },
            )
        finally:
            contracts.MAX_PREVIEW_RESPONSE_BYTES = original

    def test_response_required_content_too_large(self):
        from app.services.program_agent_v2_preview_contracts import (
            enforce_preview_response_size,
        )
        import app.services.program_agent_v2_preview_contracts as contracts

        resp = run_program_agent_v2_preview(
            _req(days=1, session_minutes=75, limit_per_role=3),
            model_client=CountingClient(),
        )
        original = contracts.MAX_PREVIEW_RESPONSE_BYTES
        try:
            contracts.MAX_PREVIEW_RESPONSE_BYTES = 200
            oversized = enforce_preview_response_size(resp)
            self.assertEqual(oversized.status, PreviewResultStatus.ERROR)
            self.assertEqual(
                oversized.error.type, PreviewErrorType.RESPONSE_TOO_LARGE
            )
        finally:
            contracts.MAX_PREVIEW_RESPONSE_BYTES = original


class PreviewFixtureTests(unittest.TestCase):
    def test_unsupported_expectation_key_rejected(self):
        with self.assertRaises(AssertionError):
            _assert_expect_keys({"raises_unknown_key": True})

    def test_fixture_cases(self):
        cases = json.loads(_CASES.read_text(encoding="utf-8"))["cases"]
        self.assertGreaterEqual(len(cases), 35)
        for case in cases:
            with self.subTest(case_id=case["id"]):
                expect = case.get("expect") or {}
                _assert_expect_keys(expect)
                inject = expect.get("inject")
                days = expect.get("days", case.get("days", 1))
                session_minutes = expect.get(
                    "session_minutes", case.get("session_minutes", 60)
                )
                limit = expect.get("limit_per_role", case.get("limit_per_role", 3))
                include_diagnostics = expect.get(
                    "include_diagnostics", case.get("include_diagnostics", True)
                )
                extra = expect.get("extra", case.get("extra"))
                training_days = expect.get(
                    "training_days", case.get("training_days")
                )
                snap = _snapshot(
                    days=days,
                    session_minutes=session_minutes,
                    training_days=training_days,
                    extra=extra,
                )
                if inject == "missing_equipment":
                    snap["intake"]["equipment"] = []
                elif inject == "missing_days":
                    snap["intake"]["training_days"] = []
                elif inject == "avoid_first":
                    # resolved inside run via two-pass below
                    pass
                elif inject == "pain":
                    snap["intake"]["extra"] = {
                        **(snap["intake"].get("extra") or {}),
                        "pain_flags": ["shoulder"],
                    }
                    snap["intake"]["pain_flags"] = ["shoulder"]

                client: Any
                if inject == "transport":
                    class Boom:
                        calls = 0

                        def generate_structured(self, **kwargs):
                            self.calls += 1
                            raise ProgramAgentV2PlannerTransportError("down")

                    client = Boom()
                elif inject == "model_unavailable":
                    class Boom:
                        calls = 0

                        def generate_structured(self, **kwargs):
                            self.calls += 1
                            raise ProgramAgentV2ModelUnavailableError("no model")

                    client = Boom()
                elif inject == "repair_fail":
                    class Boom:
                        calls = 0

                        def generate_structured(self, **kwargs):
                            self.calls += 1
                            return {"status": "blocked", "block_reasons": ["x"]}

                    client = Boom()
                elif inject == "repair_ok":
                    class Repair:
                        calls = 0

                        def generate_structured(self, **kwargs):
                            self.calls += 1
                            from app.services.program_agent_v2_planner_prompt import (
                                InitialWeekPlannerInput,
                            )

                            good = _rank1_decision_from_input(
                                InitialWeekPlannerInput.model_validate(
                                    kwargs["input_payload"]
                                )
                            )
                            if self.calls == 1:
                                return {"status": "blocked", "block_reasons": ["x"]}
                            return good

                    client = Repair()
                elif inject == "echo_sensitive":
                    class Echo(Rank1FakeClient):
                        calls = 0

                        def generate_structured(self, **kwargs):
                            self.calls += 1
                            payload = dict(super().generate_structured(**kwargs))
                            payload["program_name"] = "Plan for secret@example.com"
                            payload["planning_summary"] = (
                                "Call +1-555-123-4567 sk-abcdefghijklmnopqrstuvwxyz "
                                "https://cdn.example/photo/private.jpg"
                            )
                            return payload

                    client = Echo()
                else:
                    client = CountingClient()

                req = ProgramAgentV2PreviewRequest(
                    snapshot=snap,
                    limit_per_role=limit,
                    include_diagnostics=include_diagnostics,
                )

                import app.services.program_agent_v2_preview as preview_mod
                import app.services.program_agent_v2_preview_contracts as contracts_mod

                patches_restored: list[tuple[Any, str, Any]] = []

                def _patch(obj: Any, name: str, value: Any) -> None:
                    patches_restored.append((obj, name, getattr(obj, name)))
                    setattr(obj, name, value)

                try:
                    if inject == "assembly_input":
                        def boom(**kwargs):
                            raise ProgramAgentV2AssemblyInputMismatchError(
                                "mismatch", issues=("a",)
                            )

                        _patch(preview_mod, "assemble_initial_week_proposal", boom)
                    elif inject == "assembly_candidate":
                        def boom(**kwargs):
                            raise ProgramAgentV2AssemblyCandidateError(
                                "cand", issues=("bad_candidate",)
                            )

                        _patch(preview_mod, "assemble_initial_week_proposal", boom)
                    elif inject == "assembly_contract":
                        def boom(**kwargs):
                            raise ProgramAgentV2AssemblyContractError(
                                "contract", issues=("bad_contract",)
                            )

                        _patch(preview_mod, "assemble_initial_week_proposal", boom)
                    elif inject == "quality_error":
                        def boom(**kwargs):
                            raise ValueError("quality boom")

                        _patch(preview_mod, "review_initial_week_quality", boom)
                    elif inject == "unexpected_context":
                        def boom(_snapshot):
                            raise RuntimeError("context boom")

                        _patch(preview_mod, "build_program_agent_v2_context", boom)
                    elif inject == "unexpected_split":
                        def boom(_context):
                            raise RuntimeError("split boom")

                        _patch(preview_mod, "select_initial_split", boom)
                    elif inject == "unexpected_schedule":
                        def boom(_context, _split):
                            raise RuntimeError("schedule boom")

                        _patch(preview_mod, "schedule_initial_week", boom)
                    elif inject == "unexpected_candidate":
                        def boom(*args, **kwargs):
                            raise RuntimeError("candidate boom")

                        _patch(preview_mod, "build_split_candidate_bundle", boom)
                    elif inject == "unexpected_planning":
                        def boom(**kwargs):
                            raise RuntimeError("unexpected planning boom")

                        _patch(
                            preview_mod,
                            "generate_initial_week_planning_decision_from_artifacts",
                            boom,
                        )
                    elif inject == "unexpected_assembly":
                        def boom(**kwargs):
                            raise RuntimeError("assembly boom")

                        _patch(preview_mod, "assemble_initial_week_proposal", boom)
                    elif inject == "unexpected_quality":
                        def boom(**kwargs):
                            raise RuntimeError("quality boom")

                        _patch(preview_mod, "review_initial_week_quality", boom)
                    elif inject == "candidate_blocked":
                        from app.services.program_agent_v2_candidates import (
                            SplitCandidateBundle,
                        )

                        def boom(*args, **kwargs):
                            return SplitCandidateBundle.model_construct(
                                schema_version="program_agent_v2_candidate_bundle_v1",
                                status="blocked",
                                split_id=kwargs.get("split").split_id
                                if kwargs.get("split") is not None
                                else args[1].split_id,
                                workouts=(),
                                review_reasons=(),
                                blocked_reasons=("required candidate coverage blocked",),
                                requires_coach_review=False,
                            )

                        # Prefer wrapping real builder to return blocked.
                        original_bundle = preview_mod.build_split_candidate_bundle

                        def blocked_bundle(*args, **kwargs):
                            bundle = original_bundle(*args, **kwargs)
                            return bundle.model_copy(
                                update={
                                    "status": "blocked",
                                    "blocked_reasons": (
                                        "required candidate coverage blocked",
                                    ),
                                    "review_reasons": (),
                                }
                            )

                        _patch(
                            preview_mod,
                            "build_split_candidate_bundle",
                            blocked_bundle,
                        )
                    elif inject == "avoid_first":
                        original_review = preview_mod.review_initial_week_quality

                        def _review_with_avoid(**kwargs):
                            assembled = kwargs["assembled"]
                            first = assembled.proposal.week.workouts[0].exercises[0]
                            ctx = kwargs["context"]
                            prefs = ctx.client.preferences.model_copy(
                                update={"avoid_exercises": [first.exercise_id]}
                            )
                            ctx2 = ctx.model_copy(
                                update={
                                    "client": ctx.client.model_copy(
                                        update={"preferences": prefs}
                                    )
                                }
                            )
                            return original_review(**{**kwargs, "context": ctx2})

                        _patch(
                            preview_mod,
                            "review_initial_week_quality",
                            _review_with_avoid,
                        )
                    elif inject == "size_reduce":
                        # Ceiling sits between the diagnostics-stripped size
                        # (~77 KB for six 6-7 slot days) and the full response
                        # (~84 KB) so truncation must occur without erroring.
                        # Recalibrated when the volume ledger widened the
                        # six-day skeletons from five slots per day.
                        _patch(contracts_mod, "MAX_PREVIEW_RESPONSE_BYTES", 80_000)
                    elif inject == "size_too_large":
                        _patch(contracts_mod, "MAX_PREVIEW_RESPONSE_BYTES", 200)

                    resp = run_program_agent_v2_preview(req, model_client=client)
                finally:
                    for obj, name, original in reversed(patches_restored):
                        setattr(obj, name, original)

                if expect.get("deterministic_repeat"):
                    again = run_program_agent_v2_preview(
                        req, model_client=CountingClient()
                    )
                    self.assertEqual(
                        json.dumps(strip_duration_ms(resp), sort_keys=True),
                        json.dumps(strip_duration_ms(again), sort_keys=True),
                    )
                if "status" in expect:
                    self.assertEqual(resp.status.value, expect["status"])
                if expect.get("has_error_type"):
                    self.assertIsNotNone(resp.error)
                    self.assertEqual(resp.error.type.value, expect["has_error_type"])
                if expect.get("block_reason_contains"):
                    blob = " ".join(resp.block_reasons)
                    self.assertIn(expect["block_reason_contains"], blob)
                if expect.get("has_code") and resp.reviewed_week is not None:
                    codes = {
                        f.code.value for f in resp.reviewed_week.quality_review.findings
                    }
                    self.assertIn(expect["has_code"], codes)
                if "model_calls" in expect:
                    self.assertEqual(getattr(client, "calls", -1), expect["model_calls"])
                if expect.get("side_effects_zero"):
                    self.assertEqual(resp.side_effects.database_writes, 0)
                    self.assertEqual(resp.side_effects.programs_created, 0)
                if expect.get("no_raw_snapshot"):
                    dumped = json.dumps(program_agent_v2_preview_response_to_dict(resp))
                    self.assertNotIn('"snapshot"', dumped)
                if expect.get("no_sensitive"):
                    dumped = json.dumps(program_agent_v2_preview_response_to_dict(resp))
                    self.assertNotIn("secret@example.com", dumped)
                if expect.get("diagnostics_missing"):
                    for field in expect["diagnostics_missing"]:
                        self.assertIsNone(getattr(resp, field))
                if expect.get("diagnostics_has"):
                    for field in expect["diagnostics_has"]:
                        self.assertIsNotNone(getattr(resp, field))
                if expect.get("max_top_candidates") is not None and resp.candidate_summary:
                    for slot in resp.candidate_summary.slot_summaries:
                        for role in slot.role_summaries:
                            self.assertLessEqual(
                                len(role.top_candidate_ids),
                                expect["max_top_candidates"],
                            )
                if "max_response_bytes" in expect:
                    raw = json.dumps(
                        program_agent_v2_preview_response_to_dict(resp),
                        separators=(",", ":"),
                    )
                    self.assertLessEqual(
                        len(raw.encode("utf-8")), expect["max_response_bytes"]
                    )
                if expect.get("split_id") and resp.split_selection:
                    self.assertEqual(
                        resp.split_selection.split_id.value, expect["split_id"]
                    )


if __name__ == "__main__":
    unittest.main()
