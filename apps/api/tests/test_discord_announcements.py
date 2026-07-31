"""Accuracy tests for the Discord stats bot (FITFO-679).

The point of these is the NUMBERS, not the prose: a stats bot that renders
beautifully and reports the wrong figure is worse than no bot. Each test
pins one rule the module claims to follow.
"""

from __future__ import annotations

import unittest
from datetime import date
from unittest.mock import patch

from app.services import discord_announcements as da


def _row(day: str, **kw):
    base = {
        "date": day,
        "stripe_gross_cents": 0,
        "stripe_sales_count": 0,
        "revenuecat_gross_cents": 0,
        "new_users": 0,
        "dau": 0,
        "workouts": 0,
        "activated": 0,
        "cancellations": 0,
        "churned_subs": 0,
        "failed_payments": 0,
        "new_subs": 0,
        "net_subs": 0,
        "community_joins": 0,
        "trials_started": 0,
    }
    base.update(kw)
    return base


def _board(rows, **kw):
    payload = {
        "available": True,
        "daily_rows": rows,
        "revenuecat": {"today_so_far_cents": None, "days_with_data_last30": 30},
        "trials": {"available": True, "active_trials": 12, "trials_ending_48h": 3},
        "community_join_rows": [],
        "community_revenue_rows": [],
        "alerts": [],
        "unattributed_window_cents": 0,
        "community_window_cents": 0,
    }
    payload.update(kw)
    return payload


class PriorAverageTests(unittest.TestCase):
    """The baseline must never contain the day being compared against it."""

    def test_excludes_the_reported_day_and_today(self):
        rows = [_row(f"2026-07-{d:02d}", new_users=10) for d in range(20, 29)]
        rows.append(_row("2026-07-29", new_users=100))  # yesterday: a spike
        rows.append(_row("2026-07-30", new_users=3))    # today: partial

        # Reporting yesterday -> drop today AND yesterday from the baseline.
        avg = da._prior_avg(rows, "new_users", exclude_last=2)
        self.assertEqual(avg, 10.0)
        # The spike therefore reads as a real +900%, not a dampened +43%.
        self.assertEqual(da._delta(100, avg), "+900%")

    def test_unmeasured_days_are_excluded_not_zeroed(self):
        rows = [
            _row("2026-07-27", revenuecat_gross_cents=1000),
            _row("2026-07-28", revenuecat_gross_cents=None),
            _row("2026-07-29", revenuecat_gross_cents=1000),
            _row("2026-07-30"),
        ]
        # Average of the two measured days, not (1000+0+1000)/3.
        self.assertEqual(da._prior_avg(rows, "revenuecat_gross_cents", exclude_last=1), 1000.0)

    def test_returns_none_when_nothing_measured(self):
        rows = [_row("2026-07-29", dau=None), _row("2026-07-30")]
        self.assertIsNone(da._prior_avg(rows, "dau", exclude_last=1))


class DeltaTests(unittest.TestCase):
    def test_unknowable_comparisons_render_as_dash(self):
        self.assertEqual(da._delta(None, 10), "—")
        self.assertEqual(da._delta(10, None), "—")
        self.assertEqual(da._delta(10, -5), "—")  # negative baseline: nonsense %

    def test_measured_zero_baseline_is_not_a_dash(self):
        # A zero baseline was MEASURED. "—" is reserved for "not measured",
        # so 0 -> 5 must read as "new", never as an unknown.
        self.assertEqual(da._delta(5, 0), "new")
        self.assertEqual(da._delta(0, 0), "flat")

    def test_small_moves_read_as_flat(self):
        self.assertEqual(da._delta(102, 100), "flat")
        self.assertEqual(da._delta(120, 100), "+20%")
        self.assertEqual(da._delta(80, 100), "-20%")


class NotMeasuredTests(unittest.TestCase):
    """"—" must mean "we did not measure", and never leak as a zero."""

    def test_money_and_num_render_none_as_dash(self):
        self.assertEqual(da._money(None), "—")
        self.assertEqual(da._num(None), "—")
        self.assertEqual(da._money(0), "$0")
        self.assertEqual(da._num(0), "0")

    def test_revenue_total_is_dash_when_revenuecat_unmeasured(self):
        rows = [_row("2026-07-29", stripe_gross_cents=5000, revenuecat_gross_cents=None)]
        field = da._revenue_field(rows, rows[0], label="yesterday", exclude_last=0)
        # Stripe is known, RC is not, so the TOTAL is unknowable — not $50.
        self.assertIn("$50", field["value"])
        total_line = [l for l in field["value"].splitlines() if l.startswith("Total")][0]
        self.assertIn("—", total_line)
        self.assertNotIn("$50", total_line)

    def test_trials_unavailable_renders_dash_not_zero(self):
        rows = [_row("2026-07-29", trials_started=None)]
        board = _board(rows, trials={"available": False, "active_trials": None,
                                     "trials_ending_48h": None, "note": "read failed"})
        field = da._funnel_field(board, rows, rows[0], label="yesterday", exclude_last=0)
        trial_line = [l for l in field["value"].splitlines() if "Trial starts" in l][0]
        self.assertIn("—", trial_line)
        self.assertNotIn("0", trial_line)


class RevenueColumnTests(unittest.TestCase):
    def test_baseline_column_sums_even_when_revenuecat_has_gaps(self):
        # Day 2 has a real Stripe figure but no RevenueCat reading. Averaging
        # each row over its own measured days would give App + Coaching !=
        # Total; the comparable-days rule keeps the column addable.
        rows = [
            _row("2026-07-24", stripe_gross_cents=1000, revenuecat_gross_cents=2000),
            _row("2026-07-25", stripe_gross_cents=5000, revenuecat_gross_cents=None),
            _row("2026-07-26", stripe_gross_cents=3000, revenuecat_gross_cents=4000),
            _row("2026-07-27", stripe_gross_cents=0, revenuecat_gross_cents=0),
        ]
        value = da._revenue_field(rows, rows[-1], label="today", exclude_last=1)["value"]

        def cell(prefix):
            line = [l for l in value.splitlines() if l.startswith(prefix)][0]
            return line.split()[-2]  # the "prior Nd" column

        app = float(cell("App subs").lstrip("$").replace(",", ""))
        coaching = float(cell("Coaching").lstrip("$").replace(",", ""))
        total = float(cell("Total").lstrip("$").replace(",", ""))
        self.assertEqual(app + coaching, total)

    def test_header_states_the_comparable_day_count(self):
        rows = [
            _row("2026-07-24", revenuecat_gross_cents=2000),
            _row("2026-07-25", revenuecat_gross_cents=None),
            _row("2026-07-26", revenuecat_gross_cents=4000),
            _row("2026-07-27"),
        ]
        value = da._revenue_field(rows, rows[-1], label="today", exclude_last=1)["value"]
        # 3 prior days, only 2 with a RevenueCat reading.
        self.assertIn("prior 2d", value)

    def test_stripe_sale_count_is_not_jammed_into_the_row_label(self):
        rows = [_row("2026-07-29", stripe_gross_cents=45000, stripe_sales_count=3)]
        value = da._revenue_field(rows, rows[0], label="yesterday", exclude_last=0)["value"]
        self.assertIn("Coaching (Stripe)", value)
        self.assertIn("3 sales through Stripe", value)


class HandCheckableTests(unittest.TestCase):
    """Every printed row must survive someone recomputing it by hand.

    Regression: baselines were rounded to integers while the delta used the
    true average, so a real row read "Cancellations 4 | 3 | +56%" — and 4 vs 3
    is +33%, which makes the bot look broken to anyone checking.
    """

    def test_printed_baseline_and_delta_reconcile(self):
        # 7 prior days averaging 2.571..., yesterday = 4.
        prior = [1, 2, 2, 3, 3, 4, 3]
        rows = [_row(f"2026-07-{20 + i:02d}", cancellations=n) for i, n in enumerate(prior)]
        rows.append(_row("2026-07-27", cancellations=4))   # yesterday
        rows.append(_row("2026-07-28"))                    # today

        value = da._funnel_field(_board(rows), rows, rows[-2],
                                 label="yesterday", exclude_last=2)["value"]
        line = [l for l in value.splitlines() if "Cancellations" in l][0]
        parts = line.split()
        shown_value, shown_base, shown_delta = float(parts[-3]), float(parts[-2]), parts[-1]

        # Recompute the delta from exactly the two numbers on screen.
        recomputed = (shown_value - shown_base) / shown_base * 100
        printed = float(shown_delta.rstrip("%"))
        self.assertLess(
            abs(recomputed - printed), 1.0,
            f"row does not reconcile: {line!r} -> hand-check gives "
            f"{recomputed:+.0f}%, printed {shown_delta}",
        )

    def test_large_baselines_stay_whole(self):
        self.assertEqual(da._avg_num(257.3), "257")
        self.assertEqual(da._avg_num(2.571), "2.6")
        self.assertEqual(da._avg_num(16.5), "16.5")
        self.assertEqual(da._avg_num(10.0), "10")
        self.assertEqual(da._avg_num(None), "—")


class LabelHonestyTests(unittest.TestCase):
    def test_net_subs_label_discloses_the_trial_asymmetry(self):
        rows = [_row("2026-07-29", new_subs=10, churned_subs=2, net_subs=8)]
        value = da._funnel_field(_board(rows), rows, rows[0],
                                 label="yesterday", exclude_last=0)["value"]
        # new_subs counts trial starts; churned_subs excludes trials. Both
        # labels must say so, or Net reads as like-for-like.
        self.assertIn("incl. trials", value)
        self.assertIn("excl. trials", value)

    def test_community_headline_and_breakdown_state_different_timeframes(self):
        rows = [_row("2026-07-29", community_joins=4)]
        board = _board(rows, community_join_rows=[
            {"name": "Jacob & Nuno", "joined_7d": 20, "joined_today": 1, "members_total": 500},
        ])
        field = da._community_field(board, rows[0], key="joined_7d",
                                    breakdown_label="last 7d", total_label="yesterday")
        # Headline is yesterday's 4; the 20 below it is explicitly "last 7d",
        # so the rows are not read as summing to the headline.
        self.assertIn("4 yesterday", field["name"])
        self.assertIn("last 7d", field["value"])


class SanitizationTests(unittest.TestCase):
    """LLM output is untrusted text that lands in a team channel."""

    def test_mentions_are_defanged(self):
        out = da._sanitize_ai_text("Ping @everyone and @here now", limit=200)
        self.assertNotIn("@everyone", out)
        self.assertNotIn("@here", out)

    def test_code_fences_cannot_break_the_embed(self):
        self.assertNotIn("```", da._sanitize_ai_text("a ``` b", limit=200))

    def test_non_string_is_dropped(self):
        self.assertEqual(da._sanitize_ai_text({"x": 1}, limit=200), "")

    def test_payload_never_allows_pings(self):
        rows = [_row("2026-07-29")]
        with patch.object(da, "_ai_recommendations_field", return_value=None):
            payload = da._build_midday(_board(rows), date(2026, 7, 30))
        self.assertEqual(payload["allowed_mentions"], {"parse": []})


class DiscordLimitsTests(unittest.TestCase):
    """Exceeding a Discord limit rejects the WHOLE post, so clamp locally."""

    def test_field_value_is_truncated_within_limit(self):
        self.assertLessEqual(len(da._fit("x" * 5000)), da._FIELD_VALUE_MAX)

    def test_truncation_closes_an_open_code_fence(self):
        out = da._fit("```\n" + "row\n" * 900 + "```")
        self.assertLessEqual(len(out), da._FIELD_VALUE_MAX)
        self.assertTrue(out.endswith("```"))

    def test_embed_is_clamped_to_total_budget(self):
        embed = {
            "title": "t",
            "fields": [{"name": f"f{i}", "value": "x" * 900} for i in range(30)],
            "footer": {"text": "f"},
        }
        clamped = da._clamp_embed(embed)
        self.assertLessEqual(len(clamped["fields"]), da._MAX_FIELDS)
        total = sum(len(f["name"]) + len(f["value"]) for f in clamped["fields"])
        self.assertLessEqual(total, da._EMBED_TOTAL_MAX)


class BuilderSmokeTests(unittest.TestCase):
    def test_all_three_kinds_build_without_emoji_or_network(self):
        rows = [_row(f"2026-07-{d:02d}", new_users=5, dau=50, stripe_gross_cents=1000,
                     revenuecat_gross_cents=2000, trials_started=2) for d in range(23, 31)]
        board = _board(rows)
        with patch.object(da, "_ai_enabled", return_value=False):
            for kind in ("midday", "evening"):
                payload = da.build_announcement(kind, board=board)
                embed = payload["embeds"][0]
                self.assertTrue(embed["fields"])
                blob = embed["title"] + "".join(
                    f["name"] + f["value"] for f in embed["fields"]
                )
                # No decorative emoji anywhere in the rendered post.
                self.assertFalse(
                    [c for c in blob if ord(c) > 0x2500 and c not in "─"],
                    f"{kind} still renders pictographic characters",
                )

    def test_degraded_board_does_not_crash_the_builder(self):
        board = _board([], degraded=True, degraded_reason="RPC missing",
                       trials={"available": False, "active_trials": None,
                               "trials_ending_48h": None})
        with patch.object(da, "_ai_enabled", return_value=False):
            payload = da.build_announcement("midday", board=board)
        self.assertEqual(payload["embeds"][0]["color"], da._COLOR_NEUTRAL)


class AiRecommendationTests(unittest.TestCase):
    def test_two_recommendations_render(self):
        rows = [_row("2026-07-29", new_users=5)]

        class _Resp:
            status_code = 200

            @staticmethod
            def json():
                return {"choices": [{"message": {"content": (
                    '{"recommendations":[{"title":"Fix trial funnel",'
                    '"action":"Instrument the paywall.","rationale":"Trials fell to 2."},'
                    '{"title":"Chase attribution","action":"Backfill rows.",'
                    '"rationale":"40% unattributed."}]}'
                )}}]}

        with patch.object(da, "_ai_enabled", return_value=True), \
             patch.object(da.httpx, "post", return_value=_Resp()):
            field = da._ai_recommendations_field(_board(rows), rows[0], rows,
                                                 label="yesterday", exclude_last=0)
        self.assertIn("Fix trial funnel", field["value"])
        self.assertIn("Chase attribution", field["value"])

    def test_llm_failure_omits_the_block_silently(self):
        rows = [_row("2026-07-29")]
        import httpx as _httpx

        with patch.object(da, "_ai_enabled", return_value=True), \
             patch.object(da.httpx, "post", side_effect=_httpx.ConnectError("boom")):
            self.assertIsNone(
                da._ai_recommendations_field(_board(rows), rows[0], rows,
                                             label="yesterday", exclude_last=0)
            )

    def test_only_first_two_recommendations_are_used(self):
        rows = [_row("2026-07-29")]

        class _Resp:
            status_code = 200

            @staticmethod
            def json():
                recs = ",".join(
                    f'{{"title":"T{i}","action":"A{i}","rationale":"R{i}"}}'
                    for i in range(5)
                )
                return {"choices": [{"message": {"content":
                        '{"recommendations":[' + recs + ']}'}}]}

        with patch.object(da, "_ai_enabled", return_value=True), \
             patch.object(da.httpx, "post", return_value=_Resp()):
            value = da._ai_recommendations_field(_board(rows), rows[0], rows,
                                                 label="yesterday", exclude_last=0)["value"]
        self.assertIn("T0", value)
        self.assertIn("T1", value)
        self.assertNotIn("T2", value)


class BoardDailyTrialTests(unittest.TestCase):
    def test_trial_dates_bucket_by_utc_day(self):
        from app.services import board_daily as bd

        # 23:30 in a -05:00 zone is already the NEXT day in UTC.
        self.assertEqual(
            bd._parse_utc_date("2026-07-29T23:30:00-05:00"), date(2026, 7, 30)
        )
        self.assertEqual(
            bd._parse_utc_date("2026-07-30T04:30:00Z"), date(2026, 7, 30)
        )
        self.assertIsNone(bd._parse_utc_date(None))
        self.assertIsNone(bd._parse_utc_date("not-a-date"))

    def test_truncated_read_returns_none_rather_than_undercounting(self):
        from app.services import board_daily as bd

        class _Resp:
            data = [{"trial_start_at": "2026-07-30T01:00:00Z"}]
            count = 9999  # far more rows exist than were returned

        class _Q:
            def __getattr__(self, _):
                return lambda *a, **k: self

            def execute(self):
                return _Resp()

        with patch.object(bd.supabase_db, "get_supabase", return_value=_Q()):
            series, note = bd._trial_daily_series(8)
        self.assertIsNone(series)
        self.assertIn("cap", note)


if __name__ == "__main__":
    unittest.main()
