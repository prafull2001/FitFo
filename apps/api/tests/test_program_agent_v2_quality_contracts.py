"""Program Agent V2 Step 8 — quality contract tests."""

from __future__ import annotations

import json
import unittest

from pydantic import ValidationError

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
    program_quality_review_to_dict,
)


def _finding(**overrides) -> QualityFinding:
    base = dict(
        code=QualityFindingCode.ACTIVE_PAIN_REQUIRES_REVIEW,
        severity=QualityFindingSeverity.REVIEW,
        category=QualityFindingCategory.SAFETY,
        message="active pain requires review",
        requires_coach_review=True,
        auto_reject=False,
        evidence=("knee",),
    )
    base.update(overrides)
    return QualityFinding(**base)


def _dimension(dim: QualityDimension, score: int = 2) -> QualityDimensionScore:
    return QualityDimensionScore(
        dimension=dim,
        score=score,
        rationale=f"{dim.value} scored {score}",
        finding_codes=(),
    )


def _dimensions(scores: list[int] | None = None) -> tuple[QualityDimensionScore, ...]:
    vals = scores or [2] * 8
    return tuple(
        _dimension(QualityDimension(name), score=vals[i])
        for i, name in enumerate(CANONICAL_DIMENSION_ORDER)
    )


def _review(**overrides) -> ProgramQualityReview:
    dims = _dimensions()
    findings = ()
    base = dict(
        status=QualityReviewStatus.PASS,
        total_score=16,
        dimensions=dims,
        findings=findings,
        hard_failure_count=0,
        review_finding_count=0,
        final_requires_coach_review=False,
        final_review_reasons=(),
    )
    base.update(overrides)
    return ProgramQualityReview(**base)


class QualityContractTests(unittest.TestCase):
    def test_valid_finding_parses(self):
        f = _finding()
        self.assertEqual(f.severity, QualityFindingSeverity.REVIEW)
        self.assertTrue(f.requires_coach_review)

    def test_hard_failure_requires_auto_reject(self):
        with self.assertRaises(ValidationError):
            _finding(
                code=QualityFindingCode.PAIN_TRIGGER_CONFLICT,
                severity=QualityFindingSeverity.HARD_FAILURE,
                auto_reject=False,
                requires_coach_review=True,
            )

    def test_hard_failure_requires_coach_review(self):
        with self.assertRaises(ValidationError):
            _finding(
                code=QualityFindingCode.PAIN_TRIGGER_CONFLICT,
                severity=QualityFindingSeverity.HARD_FAILURE,
                auto_reject=True,
                requires_coach_review=False,
            )

    def test_review_requires_coach_review(self):
        with self.assertRaises(ValidationError):
            _finding(requires_coach_review=False)

    def test_review_forbids_auto_reject(self):
        with self.assertRaises(ValidationError):
            _finding(auto_reject=True)

    def test_info_forbids_coach_review(self):
        with self.assertRaises(ValidationError):
            _finding(
                severity=QualityFindingSeverity.INFO,
                requires_coach_review=True,
                auto_reject=False,
            )

    def test_info_forbids_auto_reject(self):
        with self.assertRaises(ValidationError):
            _finding(
                severity=QualityFindingSeverity.INFO,
                requires_coach_review=False,
                auto_reject=True,
            )

    def test_info_valid(self):
        f = _finding(
            severity=QualityFindingSeverity.INFO,
            requires_coach_review=False,
            auto_reject=False,
            code=QualityFindingCode.REGISTRY_CATEGORY_MISSING,
            message="info note",
        )
        self.assertFalse(f.requires_coach_review)
        self.assertFalse(f.auto_reject)

    def test_non_string_evidence_rejected(self):
        with self.assertRaises(ValidationError):
            _finding(evidence=[123])  # type: ignore[list-item]

    def test_eight_dimensions_required(self):
        with self.assertRaises(ValidationError):
            _review(dimensions=_dimensions()[:7], total_score=14)

    def test_canonical_dimension_order_required(self):
        dims = list(_dimensions())
        dims[0], dims[1] = dims[1], dims[0]
        with self.assertRaises(ValidationError):
            _review(dimensions=tuple(dims), total_score=16)

    def test_total_score_must_equal_sum(self):
        with self.assertRaises(ValidationError):
            _review(total_score=10)

    def test_maximum_score_is_16(self):
        r = _review()
        self.assertEqual(r.maximum_score, 16)

    def test_pass_forbids_review_reasons(self):
        with self.assertRaises(ValidationError):
            _review(final_review_reasons=("x",))

    def test_pass_forbids_coach_review(self):
        with self.assertRaises(ValidationError):
            _review(final_requires_coach_review=True)

    def test_pass_forbids_review_findings(self):
        f = _finding()
        with self.assertRaises(ValidationError):
            _review(
                findings=(f,),
                review_finding_count=1,
                final_requires_coach_review=False,
                final_review_reasons=(),
            )

    def test_pass_forbids_low_score(self):
        with self.assertRaises(ValidationError):
            _review(
                total_score=11,
                dimensions=_dimensions([2, 2, 2, 1, 1, 1, 1, 1]),
            )

    def test_needs_review_requires_reasons(self):
        f = _finding()
        with self.assertRaises(ValidationError):
            _review(
                status=QualityReviewStatus.NEEDS_REVIEW,
                total_score=14,
                dimensions=_dimensions([2, 2, 2, 2, 2, 2, 1, 1]),
                findings=(f,),
                hard_failure_count=0,
                review_finding_count=1,
                final_requires_coach_review=True,
                final_review_reasons=(),
            )

    def test_needs_review_forbids_hard_failures(self):
        hard = _finding(
            code=QualityFindingCode.PAIN_TRIGGER_CONFLICT,
            severity=QualityFindingSeverity.HARD_FAILURE,
            auto_reject=True,
            requires_coach_review=True,
            message="pain conflict",
        )
        with self.assertRaises(ValidationError):
            _review(
                status=QualityReviewStatus.NEEDS_REVIEW,
                total_score=10,
                dimensions=_dimensions([0, 2, 2, 2, 2, 0, 1, 1]),
                findings=(hard,),
                hard_failure_count=1,
                review_finding_count=0,
                final_requires_coach_review=True,
                final_review_reasons=("pain conflict",),
            )

    def test_needs_review_requires_findings_or_low_score(self):
        with self.assertRaises(ValidationError):
            _review(
                status=QualityReviewStatus.NEEDS_REVIEW,
                total_score=14,
                dimensions=_dimensions([2, 2, 2, 2, 2, 2, 1, 1]),
                findings=(),
                hard_failure_count=0,
                review_finding_count=0,
                final_requires_coach_review=True,
                final_review_reasons=("upstream",),
            )

    def test_needs_review_allows_low_score_without_findings(self):
        r = _review(
            status=QualityReviewStatus.NEEDS_REVIEW,
            total_score=11,
            dimensions=_dimensions([2, 2, 2, 1, 1, 1, 1, 1]),
            findings=(),
            hard_failure_count=0,
            review_finding_count=0,
            final_requires_coach_review=True,
            final_review_reasons=("quality score below threshold: 11/16",),
        )
        self.assertEqual(r.status, QualityReviewStatus.NEEDS_REVIEW)

    def test_rejected_requires_hard_failure(self):
        f = _finding()
        with self.assertRaises(ValidationError):
            _review(
                status=QualityReviewStatus.REJECTED,
                total_score=14,
                dimensions=_dimensions([2, 2, 2, 2, 2, 2, 1, 1]),
                findings=(f,),
                hard_failure_count=0,
                review_finding_count=1,
                final_requires_coach_review=True,
                final_review_reasons=("active pain",),
            )

    def test_rejected_requires_review(self):
        f = _finding(
            code=QualityFindingCode.PAIN_TRIGGER_CONFLICT,
            severity=QualityFindingSeverity.HARD_FAILURE,
            auto_reject=True,
            requires_coach_review=True,
            message="pain conflict",
        )
        with self.assertRaises(ValidationError):
            _review(
                status=QualityReviewStatus.REJECTED,
                total_score=10,
                dimensions=_dimensions([0, 2, 2, 2, 2, 0, 1, 1]),
                findings=(f,),
                hard_failure_count=1,
                review_finding_count=0,
                final_requires_coach_review=False,
                final_review_reasons=("pain conflict",),
            )

    def test_rejected_requires_reasons(self):
        f = _finding(
            code=QualityFindingCode.PAIN_TRIGGER_CONFLICT,
            severity=QualityFindingSeverity.HARD_FAILURE,
            auto_reject=True,
            requires_coach_review=True,
            message="pain conflict",
        )
        with self.assertRaises(ValidationError):
            _review(
                status=QualityReviewStatus.REJECTED,
                total_score=10,
                dimensions=_dimensions([0, 2, 2, 2, 2, 0, 1, 1]),
                findings=(f,),
                hard_failure_count=1,
                review_finding_count=0,
                final_requires_coach_review=True,
                final_review_reasons=(),
            )

    def test_rejected_valid(self):
        f = _finding(
            code=QualityFindingCode.PAIN_TRIGGER_CONFLICT,
            severity=QualityFindingSeverity.HARD_FAILURE,
            auto_reject=True,
            requires_coach_review=True,
            message="pain conflict",
        )
        r = _review(
            status=QualityReviewStatus.REJECTED,
            total_score=10,
            dimensions=_dimensions([0, 2, 2, 2, 2, 0, 1, 1]),
            findings=(f,),
            hard_failure_count=1,
            review_finding_count=0,
            final_requires_coach_review=True,
            final_review_reasons=("pain conflict",),
        )
        self.assertEqual(r.status, QualityReviewStatus.REJECTED)

    def test_json_serialization(self):
        f = _finding()
        r = _review(
            status=QualityReviewStatus.NEEDS_REVIEW,
            total_score=14,
            dimensions=_dimensions([2, 2, 2, 2, 2, 2, 1, 1]),
            findings=(f,),
            hard_failure_count=0,
            review_finding_count=1,
            final_requires_coach_review=True,
            final_review_reasons=("active pain requires review",),
        )
        dumped = program_quality_review_to_dict(r)
        json.dumps(dumped)
        self.assertEqual(dumped["status"], "needs_review")


if __name__ == "__main__":
    unittest.main()
