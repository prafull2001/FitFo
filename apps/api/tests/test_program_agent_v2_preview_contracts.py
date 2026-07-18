"""Program Agent V2 Step 9 — preview contract tests."""

from __future__ import annotations

import json
import unittest

from pydantic import ValidationError

from app.services.program_agent_v2_preview_contracts import (
    CANONICAL_PREVIEW_STAGE_ORDER,
    PreviewErrorType,
    PreviewResultStatus,
    PreviewSideEffectSummary,
    PreviewStage,
    PreviewStageResult,
    PreviewStageStatus,
    ProgramAgentV2PreviewError,
    ProgramAgentV2PreviewRequest,
    ProgramAgentV2PreviewResponse,
)
from app.services.program_agent_v2_planner_contracts import InitialWeekPlanningBlocked
from app.services.program_agent_v2_quality_contracts import (
    CANONICAL_DIMENSION_ORDER,
    ProgramQualityReview,
    QualityDimension,
    QualityDimensionScore,
    QualityFinding,
    QualityFindingCategory,
    QualityFindingCode,
    QualityFindingSeverity,
    QualityReviewStatus,
    ReviewedInitialWeek,
)


def _stage(
    stage: PreviewStage,
    status: PreviewStageStatus = PreviewStageStatus.SUCCEEDED,
) -> PreviewStageResult:
    return PreviewStageResult(
        stage=stage,
        status=status,
        summary=f"{stage.value} {status.value}",
    )


def _all_stages(
    *,
    fail_at: PreviewStage | None = None,
    block_at: PreviewStage | None = None,
) -> tuple[PreviewStageResult, ...]:
    out: list[PreviewStageResult] = []
    seen_fail = False
    for name in CANONICAL_PREVIEW_STAGE_ORDER:
        stage = PreviewStage(name)
        if seen_fail:
            out.append(_stage(stage, PreviewStageStatus.NOT_RUN))
            continue
        if fail_at is not None and stage == fail_at:
            out.append(_stage(stage, PreviewStageStatus.FAILED))
            seen_fail = True
            continue
        if block_at is not None and stage == block_at:
            out.append(_stage(stage, PreviewStageStatus.BLOCKED))
            # later not_run for assembly/quality when planning blocked
            if stage in {PreviewStage.CONTEXT, PreviewStage.PLANNING, PreviewStage.CANDIDATES}:
                # keep filling; caller may override
                pass
            continue
        out.append(_stage(stage, PreviewStageStatus.SUCCEEDED))
    return tuple(out)


def _dims(score: int = 2) -> tuple[QualityDimensionScore, ...]:
    return tuple(
        QualityDimensionScore(
            dimension=QualityDimension(name),
            score=score,
            rationale=f"{name} ok",
            finding_codes=(),
        )
        for name in CANONICAL_DIMENSION_ORDER
    )


def _minimal_reviewed(status: QualityReviewStatus) -> ReviewedInitialWeek:
    # Build via model_construct to avoid assembling a full week in contract tests.
    from app.services.program_agent_v2_assembly_contracts import AssembledInitialWeek

    hard = ()
    review_findings = ()
    final_reasons: tuple[str, ...] = ()
    requires = False
    if status == QualityReviewStatus.NEEDS_REVIEW:
        f = QualityFinding(
            code=QualityFindingCode.UPSTREAM_REVIEW_REQUIRED,
            severity=QualityFindingSeverity.REVIEW,
            category=QualityFindingCategory.SCHEDULE,
            message="upstream review",
            requires_coach_review=True,
            auto_reject=False,
        )
        review_findings = (f,)
        final_reasons = ("upstream review",)
        requires = True
    elif status == QualityReviewStatus.REJECTED:
        f = QualityFinding(
            code=QualityFindingCode.EXPLICIT_AVOID_SELECTED,
            severity=QualityFindingSeverity.HARD_FAILURE,
            category=QualityFindingCategory.SAFETY,
            message="avoid",
            requires_coach_review=True,
            auto_reject=True,
        )
        hard = (f,)
        final_reasons = ("avoid",)
        requires = True

    findings = hard + review_findings
    total = 16 if status == QualityReviewStatus.PASS else 14
    dims = _dims(2)
    if status != QualityReviewStatus.PASS:
        dims = _dimensions_for_total(total)

    quality = ProgramQualityReview(
        status=status,
        total_score=sum(d.score for d in dims),
        dimensions=dims,
        findings=findings,
        hard_failure_count=len(hard),
        review_finding_count=len(review_findings),
        final_requires_coach_review=requires,
        final_review_reasons=final_reasons,
    )
    assembled = AssembledInitialWeek.model_construct(
        schema_version="program_agent_v2_assembled_week_v1",
        status="ready",
        proposal=None,  # type: ignore[arg-type]
        provenance=None,  # type: ignore[arg-type]
        upstream_requires_coach_review=False,
        upstream_review_reasons=(),
        assembly_warnings=(),
    )
    return ReviewedInitialWeek.model_construct(
        schema_version="program_agent_v2_reviewed_week_v1",
        status=status,
        assembled=assembled,
        quality_review=quality,
        final_requires_coach_review=requires,
        final_review_reasons=final_reasons,
    )


def _dimensions_for_total(total: int) -> tuple[QualityDimensionScore, ...]:
    # Distribute: first (total//2) dims get 2, rest get 1/0 as needed for exact total.
    scores = [2] * 8
    current = 16
    i = 7
    while current > total and i >= 0:
        if scores[i] > 0:
            scores[i] -= 1
            current -= 1
        else:
            i -= 1
    return tuple(
        QualityDimensionScore(
            dimension=QualityDimension(name),
            score=scores[idx],
            rationale=f"{name} scored",
            finding_codes=(),
        )
        for idx, name in enumerate(CANONICAL_DIMENSION_ORDER)
    )


class PreviewRequestContractTests(unittest.TestCase):
    def test_valid_request_parses(self):
        req = ProgramAgentV2PreviewRequest(snapshot={"intake": {"primary_goal": "build_muscle"}})
        self.assertEqual(req.limit_per_role, 5)
        self.assertTrue(req.include_diagnostics)

    def test_empty_snapshot_rejected(self):
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewRequest(snapshot={})

    def test_extra_request_field_rejected(self):
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewRequest.model_validate(
                {"snapshot": {"a": 1}, "save": True}
            )

    def test_strict_limit_per_role(self):
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewRequest(snapshot={"a": 1}, limit_per_role=True)  # type: ignore[arg-type]
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewRequest(snapshot={"a": 1}, limit_per_role=2)
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewRequest(snapshot={"a": 1}, limit_per_role=5.0)  # type: ignore[arg-type]


class PreviewResponseContractTests(unittest.TestCase):
    def test_stage_order_requires_seven(self):
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewResponse(
                status=PreviewResultStatus.ERROR,
                stages=(_stage(PreviewStage.CONTEXT, PreviewStageStatus.FAILED),),
                error=ProgramAgentV2PreviewError(
                    type=PreviewErrorType.CONTEXT_ERROR,
                    stage=PreviewStage.CONTEXT,
                    message="fail",
                    retryable=False,
                ),
            )

    def test_duplicate_stage_rejected(self):
        stages = list(_all_stages(fail_at=PreviewStage.CONTEXT))
        stages[1] = _stage(PreviewStage.CONTEXT, PreviewStageStatus.NOT_RUN)
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewResponse(
                status=PreviewResultStatus.ERROR,
                stages=tuple(stages),
                error=ProgramAgentV2PreviewError(
                    type=PreviewErrorType.CONTEXT_ERROR,
                    stage=PreviewStage.CONTEXT,
                    message="fail",
                    retryable=False,
                ),
            )

    def test_ready_requires_passing_reviewed_week(self):
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewResponse(
                status=PreviewResultStatus.READY,
                stages=_all_stages(),
                reviewed_week=None,
            )

    def test_needs_review_requires_reviewed_week(self):
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewResponse(
                status=PreviewResultStatus.NEEDS_REVIEW,
                stages=_all_stages(),
                reviewed_week=None,
                final_review_reasons=("x",),
            )

    def test_rejected_requires_reviewed_week(self):
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewResponse(
                status=PreviewResultStatus.REJECTED,
                stages=_all_stages(),
                reviewed_week=None,
                final_review_reasons=("x",),
            )

    def test_blocked_requires_block_reasons_and_blocked_stage(self):
        stages = list(_all_stages())
        stages[4] = _stage(PreviewStage.PLANNING, PreviewStageStatus.BLOCKED)
        stages[5] = _stage(PreviewStage.ASSEMBLY, PreviewStageStatus.NOT_RUN)
        stages[6] = _stage(PreviewStage.QUALITY, PreviewStageStatus.NOT_RUN)
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewResponse(
                status=PreviewResultStatus.BLOCKED,
                stages=tuple(stages),
                planning_decision=None,
                block_reasons=(),
                blocked_stage=PreviewStage.PLANNING,
            )
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewResponse(
                status=PreviewResultStatus.BLOCKED,
                stages=tuple(stages),
                planning_decision=InitialWeekPlanningBlocked(
                    block_reasons=("missing: equipment",)
                ),
                block_reasons=("missing: equipment",),
            )
        blocked = InitialWeekPlanningBlocked(block_reasons=("missing: equipment",))
        ok = ProgramAgentV2PreviewResponse(
            status=PreviewResultStatus.BLOCKED,
            stages=tuple(stages),
            planning_decision=blocked,
            block_reasons=("missing: equipment",),
            blocked_stage=PreviewStage.PLANNING,
        )
        self.assertEqual(ok.status, PreviewResultStatus.BLOCKED)

    def test_pre_planning_block_forbids_fabricated_decision(self):
        stages = list(_all_stages())
        stages[3] = _stage(PreviewStage.CANDIDATES, PreviewStageStatus.BLOCKED)
        stages[4] = _stage(PreviewStage.PLANNING, PreviewStageStatus.NOT_RUN)
        stages[5] = _stage(PreviewStage.ASSEMBLY, PreviewStageStatus.NOT_RUN)
        stages[6] = _stage(PreviewStage.QUALITY, PreviewStageStatus.NOT_RUN)
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewResponse(
                status=PreviewResultStatus.BLOCKED,
                stages=tuple(stages),
                planning_decision=InitialWeekPlanningBlocked(
                    block_reasons=("coverage blocked",)
                ),
                block_reasons=("coverage blocked",),
                blocked_stage=PreviewStage.CANDIDATES,
            )
        ok = ProgramAgentV2PreviewResponse(
            status=PreviewResultStatus.BLOCKED,
            stages=tuple(stages),
            planning_decision=None,
            block_reasons=("coverage blocked",),
            blocked_stage=PreviewStage.CANDIDATES,
        )
        self.assertIsNone(ok.planning_decision)

    def test_planning_blocked_allows_null_or_blocked_decision(self):
        stages = list(_all_stages())
        stages[4] = _stage(PreviewStage.PLANNING, PreviewStageStatus.BLOCKED)
        stages[5] = _stage(PreviewStage.ASSEMBLY, PreviewStageStatus.NOT_RUN)
        stages[6] = _stage(PreviewStage.QUALITY, PreviewStageStatus.NOT_RUN)
        ok_null = ProgramAgentV2PreviewResponse(
            status=PreviewResultStatus.BLOCKED,
            stages=tuple(stages),
            planning_decision=None,
            block_reasons=("missing: equipment",),
            blocked_stage=PreviewStage.PLANNING,
        )
        self.assertIsNone(ok_null.planning_decision)
        ok_blocked = ProgramAgentV2PreviewResponse(
            status=PreviewResultStatus.BLOCKED,
            stages=tuple(stages),
            planning_decision=InitialWeekPlanningBlocked(
                block_reasons=("missing: equipment",)
            ),
            block_reasons=("missing: equipment",),
            blocked_stage=PreviewStage.PLANNING,
        )
        self.assertIsInstance(ok_blocked.planning_decision, InitialWeekPlanningBlocked)

    def test_blocked_forbids_assembled_and_reviewed(self):
        stages = list(_all_stages())
        stages[4] = _stage(PreviewStage.PLANNING, PreviewStageStatus.BLOCKED)
        stages[5] = _stage(PreviewStage.ASSEMBLY, PreviewStageStatus.NOT_RUN)
        stages[6] = _stage(PreviewStage.QUALITY, PreviewStageStatus.NOT_RUN)
        reviewed = _minimal_reviewed(QualityReviewStatus.PASS)
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewResponse(
                status=PreviewResultStatus.BLOCKED,
                stages=tuple(stages),
                planning_decision=InitialWeekPlanningBlocked(
                    block_reasons=("missing: days_per_week",)
                ),
                block_reasons=("missing: days_per_week",),
                blocked_stage=PreviewStage.PLANNING,
                reviewed_week=reviewed,
            )

    def test_error_requires_error_payload_and_failed_stage(self):
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewResponse(
                status=PreviewResultStatus.ERROR,
                stages=_all_stages(fail_at=PreviewStage.PLANNING),
                error=None,
            )

    def test_later_stages_after_failure_must_be_not_run(self):
        stages = list(_all_stages(fail_at=PreviewStage.PLANNING))
        stages[5] = _stage(PreviewStage.ASSEMBLY, PreviewStageStatus.SUCCEEDED)
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewResponse(
                status=PreviewResultStatus.ERROR,
                stages=tuple(stages),
                error=ProgramAgentV2PreviewError(
                    type=PreviewErrorType.PLANNER_VALIDATION_ERROR,
                    stage=PreviewStage.PLANNING,
                    message="bad",
                    retryable=False,
                ),
            )

    def test_side_effect_counts_must_be_zero(self):
        with self.assertRaises(ValidationError):
            PreviewSideEffectSummary(database_writes=1)  # type: ignore[arg-type]

    def test_non_string_issues_rejected(self):
        with self.assertRaises(ValidationError):
            PreviewStageResult(
                stage=PreviewStage.CONTEXT,
                status=PreviewStageStatus.FAILED,
                summary="x",
                issues=[123],  # type: ignore[list-item]
            )

    def test_json_serialization(self):
        stages = list(_all_stages())
        stages[4] = _stage(PreviewStage.PLANNING, PreviewStageStatus.BLOCKED)
        stages[5] = _stage(PreviewStage.ASSEMBLY, PreviewStageStatus.NOT_RUN)
        stages[6] = _stage(PreviewStage.QUALITY, PreviewStageStatus.NOT_RUN)
        resp = ProgramAgentV2PreviewResponse(
            status=PreviewResultStatus.BLOCKED,
            stages=tuple(stages),
            planning_decision=InitialWeekPlanningBlocked(
                block_reasons=("missing: equipment",)
            ),
            block_reasons=("missing: equipment",),
            blocked_stage=PreviewStage.PLANNING,
        )
        json.dumps(resp.model_dump(mode="json"))

    def test_ready_requires_all_stages_succeeded(self):
        stages = list(_all_stages())
        stages[6] = _stage(PreviewStage.QUALITY, PreviewStageStatus.NOT_RUN)
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewResponse(
                status=PreviewResultStatus.READY,
                stages=tuple(stages),
                reviewed_week=_minimal_reviewed(QualityReviewStatus.PASS),
            )

    def test_error_forbids_blocked_stages(self):
        stages = list(_all_stages(fail_at=PreviewStage.PLANNING))
        stages[3] = _stage(PreviewStage.CANDIDATES, PreviewStageStatus.BLOCKED)
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewResponse(
                status=PreviewResultStatus.ERROR,
                stages=tuple(stages),
                error=ProgramAgentV2PreviewError(
                    type=PreviewErrorType.PLANNER_VALIDATION_ERROR,
                    stage=PreviewStage.PLANNING,
                    message="bad",
                    retryable=False,
                ),
            )

    def test_response_too_large_error_type_exists(self):
        self.assertEqual(
            PreviewErrorType.RESPONSE_TOO_LARGE.value, "response_too_large"
        )

    def test_nested_snapshot_is_deep_copied(self):
        nested = {"intake": {"primary_goal": "build_muscle", "tags": ["a"]}}
        req = ProgramAgentV2PreviewRequest(snapshot=nested)
        nested["intake"]["tags"].append("mutated")
        nested["intake"]["primary_goal"] = "changed"
        self.assertEqual(req.snapshot["intake"]["tags"], ["a"])
        self.assertEqual(req.snapshot["intake"]["primary_goal"], "build_muscle")

    def test_non_json_snapshot_rejected(self):
        with self.assertRaises(ValidationError):
            ProgramAgentV2PreviewRequest(
                snapshot={"intake": {"primary_goal": object()}}  # type: ignore[dict-item]
            )


if __name__ == "__main__":
    unittest.main()
