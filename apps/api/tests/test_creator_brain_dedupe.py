"""Rule novelty and merge growth.

Two behaviours this locks down:

1. A rephrasing of an existing rule is not a new rule. Exact-string comparison
   let "Train each muscle 2x/week" and "Hit every muscle group twice weekly"
   both into the brain.
2. A new rule can never be silently dropped by the point cap. The old
   `(existing + new)[:limit]` took the FIRST limit items, and merges return
   existing points first — so once a section filled up it stopped learning.
"""

from __future__ import annotations

import asyncio
import unittest
from unittest.mock import patch

from app.services import creator_brain_dedupe as dedupe


class _Vec:
    """Stand-in embedding result."""

    def __init__(self, vector):
        self.vector = vector
        self.model = "text-embedding-3-small"


def _fake_embedder(mapping, default=None):
    """Return embeddings from a text->vector map."""

    async def embed_texts(texts):
        out = []
        for text in texts:
            key = " ".join(text.split()).strip().lower()
            vector = mapping.get(key)
            if vector is None:
                vector = default if default is not None else [0.0, 0.0, 1.0]
            out.append(_Vec(list(vector)))
        return out

    return embed_texts


class LexicalGateTests(unittest.TestCase):
    def test_overlap_ignores_stopwords_and_case(self):
        high = dedupe.lexical_overlap(
            "Train each muscle twice per week",
            "train EACH muscle TWICE per week",
        )
        self.assertGreaterEqual(high, 0.99)

    def test_unrelated_rules_have_low_overlap(self):
        low = dedupe.lexical_overlap(
            "Never use lifting straps on back day",
            "Eat 1.6 grams of protein per kilo",
        )
        self.assertLess(low, 0.2)

    def test_exact_duplicate_needs_no_embedding(self):
        called = {"n": 0}

        async def should_not_run(texts):
            called["n"] += 1
            return [_Vec([1.0, 0.0]) for _ in texts]

        with patch("app.services.embeddings.embed_texts", side_effect=should_not_run):
            result = asyncio.run(
                dedupe.filter_novel(["Never use straps."], ["Never use straps."])
            )
        self.assertEqual(result.novel, [])
        self.assertEqual(result.duplicates[0]["reason"], "exact")
        self.assertEqual(called["n"], 0)

    def test_whitespace_and_case_variants_are_caught_lexically(self):
        with patch(
            "app.services.embeddings.embed_texts",
            side_effect=_fake_embedder({}, default=[0.0, 1.0]),
        ):
            result = asyncio.run(
                dedupe.filter_novel(
                    ["  never USE straps on back day  "],
                    ["Never use straps on back day"],
                )
            )
        self.assertEqual(result.novel, [])


class SemanticGateTests(unittest.TestCase):
    def test_paraphrase_is_rejected_as_a_duplicate(self):
        existing = "Train each muscle 2x/week"
        candidate = "Hit every muscle group twice weekly"
        # Near-parallel vectors → cosine ≈ 0.999
        vectors = {
            candidate.lower(): [1.0, 0.02],
            existing.lower(): [1.0, 0.0],
        }
        with patch(
            "app.services.embeddings.embed_texts", side_effect=_fake_embedder(vectors)
        ):
            result = asyncio.run(dedupe.filter_novel([candidate], [existing]))

        self.assertEqual(result.novel, [])
        self.assertEqual(len(result.duplicates), 1)
        self.assertEqual(result.duplicates[0]["reason"], "semantic")
        self.assertEqual(result.duplicates[0]["duplicate_of"], existing)

    def test_genuinely_different_rule_is_kept(self):
        existing = "Train each muscle 2x/week"
        candidate = "Bring a chair to support your friends mid-lift"
        vectors = {
            candidate.lower(): [0.0, 1.0],  # orthogonal → cosine 0
            existing.lower(): [1.0, 0.0],
        }
        with patch(
            "app.services.embeddings.embed_texts", side_effect=_fake_embedder(vectors)
        ):
            result = asyncio.run(dedupe.filter_novel([candidate], [existing]))
        self.assertEqual(result.novel, [candidate])
        self.assertEqual(result.duplicates, [])

    def test_two_phrasings_of_one_new_rule_collapse_to_one(self):
        a = "Push every set close to failure"
        b = "Take each set near muscular failure"
        vectors = {
            a.lower(): [1.0, 0.0],
            b.lower(): [1.0, 0.03],
        }
        with patch(
            "app.services.embeddings.embed_texts", side_effect=_fake_embedder(vectors)
        ):
            result = asyncio.run(dedupe.filter_novel([a, b], []))
        # One batch must not contribute the same rule twice.
        self.assertEqual(result.novel, [a])
        self.assertEqual(len(result.duplicates), 1)

    def test_threshold_is_configurable(self):
        a = "Rule one about squats"
        b = "Rule two about deadlifts"
        # cosine ≈ 0.8 — below the 0.88 default, above a 0.7 override.
        vectors = {a.lower(): [1.0, 0.0], b.lower(): [0.8, 0.6]}
        with patch(
            "app.services.embeddings.embed_texts", side_effect=_fake_embedder(vectors)
        ):
            lenient = asyncio.run(dedupe.filter_novel([b], [a], threshold=0.7))
            strict = asyncio.run(dedupe.filter_novel([b], [a], threshold=0.95))
        self.assertEqual(lenient.novel, [])
        self.assertEqual(strict.novel, [b])

    def test_embedding_failure_falls_back_to_lexical_not_silence(self):
        async def boom(texts):
            raise RuntimeError("embeddings down")

        with patch("app.services.embeddings.embed_texts", side_effect=boom):
            result = asyncio.run(
                dedupe.filter_novel(
                    ["Bring a chair to the gym"], ["Never use lifting straps"]
                )
            )
        # A provider outage must not drop every candidate rule.
        self.assertEqual(result.novel, ["Bring a chair to the gym"])

    def test_blank_candidates_are_dropped(self):
        result = asyncio.run(dedupe.filter_novel(["", "   ", None], []))  # type: ignore[list-item]
        self.assertEqual(result.novel, [])


class MergeGrowthTests(unittest.TestCase):
    def test_new_rules_survive_a_full_section(self):
        """The regression: a saturated section used to drop every new rule."""
        existing = [f"old rule {i}" for i in range(20)]
        merged = dedupe.merge_points(existing, ["brand new rule"], limit=20)

        self.assertIn("brand new rule", merged)
        self.assertEqual(len(merged), 20)
        # Oldest rule made way for the new one.
        self.assertNotIn("old rule 0", merged)
        self.assertIn("old rule 19", merged)

    def test_old_behaviour_would_have_dropped_it(self):
        """Documents precisely what was broken, so it can't quietly return."""
        existing = [f"old rule {i}" for i in range(20)]
        naive = (existing + ["brand new rule"])[:20]
        self.assertNotIn("brand new rule", naive)

        fixed = dedupe.merge_points(existing, ["brand new rule"], limit=20)
        self.assertIn("brand new rule", fixed)

    def test_room_below_the_cap_keeps_everything(self):
        merged = dedupe.merge_points(["a", "b"], ["c"], limit=20)
        self.assertEqual(merged, ["a", "b", "c"])

    def test_new_rules_are_appended_last(self):
        merged = dedupe.merge_points(["a", "b"], ["c", "d"], limit=10)
        self.assertEqual(merged[-2:], ["c", "d"])

    def test_batch_larger_than_the_whole_budget_keeps_newest(self):
        merged = dedupe.merge_points(
            ["old"], [f"new {i}" for i in range(25)], limit=20
        )
        self.assertEqual(len(merged), 20)
        self.assertNotIn("old", merged)
        self.assertIn("new 24", merged)
        self.assertNotIn("new 0", merged)

    def test_zero_limit_yields_nothing(self):
        self.assertEqual(dedupe.merge_points(["a"], ["b"], limit=0), [])

    def test_unlimited_keeps_everything(self):
        existing = [f"old rule {i}" for i in range(20)]
        merged = dedupe.merge_points(existing, ["brand new rule"], limit=None)
        self.assertEqual(len(merged), 21)
        self.assertIn("brand new rule", merged)
        self.assertIn("old rule 0", merged)

    def test_blank_entries_are_stripped_from_both_sides(self):
        merged = dedupe.merge_points(["a", "  "], ["", "b"], limit=10)
        self.assertEqual(merged, ["a", "b"])

    def test_merge_normalizes_whitespace(self):
        merged = dedupe.merge_points([], ["  spaced   out  rule "], limit=5)
        self.assertEqual(merged, ["spaced out rule"])


if __name__ == "__main__":
    unittest.main()
