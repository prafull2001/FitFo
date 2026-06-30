"""Tests for 2:1 Sendblue inbound classification rules."""

import unittest

from app.services.coaching_2on1_classify import classify_keywords
from app.services.coaching_2on1_inbound import (
    STATUS_NEEDS_HELP,
    STATUS_PAID,
    STATUS_READY,
    STATUS_SENT_LINK,
    STATUS_TEXTED_IN,
    advance_pipeline,
)


class TestAdvancePipeline(unittest.TestCase):
    def test_forward_only(self) -> None:
        self.assertEqual(advance_pipeline("", STATUS_TEXTED_IN), STATUS_TEXTED_IN)
        self.assertEqual(advance_pipeline(STATUS_TEXTED_IN, STATUS_SENT_LINK), STATUS_SENT_LINK)
        self.assertIsNone(advance_pipeline(STATUS_SENT_LINK, STATUS_TEXTED_IN))

    def test_needs_help_unless_paid(self) -> None:
        self.assertEqual(advance_pipeline(STATUS_SENT_LINK, STATUS_NEEDS_HELP), STATUS_NEEDS_HELP)
        self.assertIsNone(advance_pipeline(STATUS_PAID, STATUS_NEEDS_HELP))

    def test_ready_from_sent_link(self) -> None:
        self.assertEqual(advance_pipeline(STATUS_SENT_LINK, STATUS_READY), STATUS_READY)


class TestClassifyKeywords(unittest.TestCase):
    def test_opt_in(self) -> None:
        intent, pipeline = classify_keywords("FITFO!", is_opt_in=True, current_status="")
        self.assertEqual(intent, "opt_in")
        self.assertEqual(pipeline, STATUS_TEXTED_IN)

    def test_help(self) -> None:
        intent, pipeline = classify_keywords(
            "i'm stuck can you help", is_opt_in=False, current_status=STATUS_SENT_LINK
        )
        self.assertEqual(intent, "needs_help")
        self.assertEqual(pipeline, STATUS_NEEDS_HELP)

    def test_question_mark(self) -> None:
        intent, pipeline = classify_keywords(
            "how does this work?", is_opt_in=False, current_status=STATUS_SENT_LINK
        )
        self.assertEqual(intent, "question")
        self.assertEqual(pipeline, STATUS_NEEDS_HELP)

    def test_ready(self) -> None:
        intent, pipeline = classify_keywords(
            "locked in let's go", is_opt_in=False, current_status=STATUS_SENT_LINK
        )
        self.assertEqual(intent, "ready")
        self.assertEqual(pipeline, STATUS_READY)

    def test_thanks_no_pipeline(self) -> None:
        intent, pipeline = classify_keywords(
            "thanks!", is_opt_in=False, current_status=STATUS_SENT_LINK
        )
        self.assertEqual(intent, "thanks")
        self.assertIsNone(pipeline)

    def test_no_match(self) -> None:
        intent, pipeline = classify_keywords(
            "hey", is_opt_in=False, current_status=STATUS_TEXTED_IN
        )
        self.assertIsNone(intent)
        self.assertIsNone(pipeline)


if __name__ == "__main__":
    unittest.main()
