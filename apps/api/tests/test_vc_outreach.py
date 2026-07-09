import json
import os
import tempfile
import unittest
import unittest.mock
from pathlib import Path

from app.services import vc_outreach as vo

_LOGO_URL = vo._LOGO_URL


class VcOutreachTests(unittest.TestCase):
    def test_sanitize_email_fixes_doubled_local(self):
        self.assertEqual(
            vo._sanitize_email("danielledanielle@1517fund.com"),
            "danielle@1517fund.com",
        )

    def test_build_subject_is_raise_update(self):
        subject = vo.build_subject(vo.OutreachMetrics())
        self.assertIn("$500K committed", subject)
        self.assertIn("$1.5M left", subject)
        self.assertIn("$2M pre-seed", subject)

    def test_build_subject_includes_recipient_name(self):
        subject = vo.build_subject(vo.OutreachMetrics(), first_name="Francis")
        self.assertIn("FitFo update:", subject)
        self.assertTrue(subject.endswith(" - Francis"))

    def test_build_subject_unique_per_recipient(self):
        a = vo.build_subject(vo.OutreachMetrics(), first_name="Devon")
        b = vo.build_subject(vo.OutreachMetrics(), first_name="Francis")
        self.assertNotEqual(a, b)

    def test_email_html_matches_update_copy(self):
        html = vo.build_investor_email_html(
            first_name="Alex",
            fund_name="Accel",
            metrics=vo.OutreachMetrics(),
        )
        self.assertIn(_LOGO_URL, html)
        self.assertIn("https://fitfo.app", html)
        self.assertIn("$500K commitment", html)
        self.assertIn("$2M pre-seed", html)
        self.assertIn("$1.5M remaining", html)
        self.assertIn("$100K+ ARR", html)
        self.assertIn("20K+ users", html)
        self.assertNotIn("\u2014", html)

    def test_email_text_matches_update_copy(self):
        text = vo.build_investor_email_text(
            first_name="Alex",
            fund_name="Accel",
            metrics=vo.OutreachMetrics(),
        )
        self.assertIn("Hey Alex,", text)
        self.assertIn("Quick update on FitFo.", text)
        self.assertIn("$500K commitment", text)
        self.assertIn("$2M pre-seed", text)
        self.assertIn("$1.5M remaining", text)
        self.assertIn("- $100K+ ARR in ~6 weeks", text)
        self.assertIn("- 20K+ users", text)
        self.assertIn("- $0 CAC to date", text)
        self.assertIn("2M+ combined reach", text)
        self.assertIn("updated deck", text)
        self.assertIn("talk this week", text)
        self.assertIn("fitfo.app\n", text)
        self.assertNotIn("\u2014", text)

    def test_subject_has_no_em_dash(self):
        subject = vo.build_subject(vo.OutreachMetrics())
        self.assertNotIn("\u2014", subject)
        self.assertIn("FitFo update:", subject)

    def test_send_outreach_email_has_no_cc_or_bcc(self):
        with unittest.mock.patch("app.services.vc_outreach.email_send.send_email") as send:
            vo._send_outreach_email(
                to="investor@example.com",
                subject="FitFo update - Alex",
                html="<p>Hi</p>",
                text="Hi",
                reply_to="arjun@fitfo.app",
                from_email=vo.NIRVAAN_SENDER,
            )
        send.assert_called_once()
        kwargs = send.call_args.kwargs
        self.assertEqual(kwargs["to"], "investor@example.com")
        self.assertEqual(kwargs["subject"], "FitFo update - Alex")
        self.assertEqual(kwargs["from_email"], vo.NIRVAAN_SENDER)
        self.assertEqual(kwargs["reply_to"], "arjun@fitfo.app")
        self.assertNotIn("bcc", kwargs)
        self.assertNotIn("cc", kwargs)
        self.assertIn("X-Entity-Ref-ID", kwargs["headers"])
        self.assertTrue(kwargs["headers"]["X-Entity-Ref-ID"])

    def test_pick_sender_alternates_between_arjun_and_nirvaan(self):
        cfg = vo._send_config()
        state = {"date": vo._today_key(), "sent_today": 0, "by_sender": {}}
        first = vo._pick_sender(state, cfg)
        self.assertEqual(first, vo.ARJUN_SENDER)
        state = {
            "date": vo._today_key(),
            "sent_today": 1,
            "by_sender": {"arjun@fitfo.app": 1},
        }
        second = vo._pick_sender(state, cfg)
        self.assertEqual(second, vo.NIRVAAN_SENDER)

    def test_arjun_email_signs_off_as_arjun(self):
        text = vo.build_investor_email_text(
            first_name="Alex",
            fund_name="Accel",
            metrics=vo.OutreachMetrics(),
            from_email=vo.ARJUN_SENDER,
        )
        self.assertIn("Best,\nArjun", text)
        self.assertNotIn("Best,\nNirv", text)

    def test_nirv_email_signs_off_as_nirv(self):
        text = vo.build_investor_email_text(
            first_name="Alex",
            fund_name="Accel",
            metrics=vo.OutreachMetrics(),
            from_email=vo.NIRVAAN_SENDER,
        )
        self.assertIn("Best,\nNirv", text)
        self.assertNotIn("Best,\nArjun", text)

    def test_load_contacts_from_json(self):
        contacts = vo.load_contacts()
        self.assertGreater(len(contacts), 100)
        self.assertTrue(all("@" in c["email"] for c in contacts))
        alex = next(c for c in contacts if c["email"] == "alex.zubillaga@wmg.com")
        self.assertEqual(alex["first_name"], "Alex")
        # Every contact gets a segment + pipeline defaults.
        self.assertTrue(all(c["segment"] in vo.SEGMENTS for c in contacts))
        self.assertTrue(all(c["status"] in vo.PIPELINE_STATUSES for c in contacts))


class SegmentClassifierTests(unittest.TestCase):
    def test_brand_name_by_fund_name(self):
        self.assertEqual(
            vo.classify_segment({"fund_name": "Sequoia Capital"}),
            vo.SEGMENT_BRAND,
        )
        self.assertEqual(
            vo.classify_segment({"fund_website": "https://www.a16z.com/team"}),
            vo.SEGMENT_BRAND,
        )

    def test_brand_match_requires_whole_word(self):
        # "nea" must not match inside another word.
        self.assertNotEqual(
            vo.classify_segment({"fund_name": "Neandertal Capital", "fund_keywords": ["fintech"]}),
            vo.SEGMENT_BRAND,
        )

    def test_warm_from_angel_title(self):
        self.assertEqual(
            vo.classify_segment({"title": "Angel Investor", "fund_name": "Self-employed"}),
            vo.SEGMENT_WARM,
        )

    def test_micro_from_keywords_or_size(self):
        self.assertEqual(
            vo.classify_segment({"fund_name": "Tiny VC", "fund_keywords": ["pre-seed", "b2b"]}),
            vo.SEGMENT_MICRO,
        )
        self.assertEqual(
            vo.classify_segment(
                {"fund_name": "Small Fund", "fund_size": 4, "fund_keywords": ["software"]}
            ),
            vo.SEGMENT_MICRO,
        )

    def test_creator_consumer_from_keywords(self):
        self.assertEqual(
            vo.classify_segment(
                {"fund_name": "Culture Capital", "fund_keywords": ["creator economy"], "fund_size": 40}
            ),
            vo.SEGMENT_CREATOR,
        )

    def test_no_signal_returns_none(self):
        self.assertIsNone(vo.classify_segment({"fund_name": "", "title": ""}))


class SendPlanTests(unittest.TestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        data_path = Path(self._tmpdir.name) / "vc_investor_list.json"
        sent_path = Path(self._tmpdir.name) / "vc_outreach_sent.json"
        state_path = Path(self._tmpdir.name) / "vc_outreach_send_state.json"
        rows = []
        for i in range(5):
            rows.append(
                {
                    "email": f"person{i}@firm{i % 2}.com",
                    "first_name": f"P{i}",
                    "fund_name": f"Fund {i}",
                    "segment": vo.SEGMENT_WARM if i < 2 else vo.SEGMENT_MICRO,
                }
            )
        data_path.write_text(json.dumps(rows), encoding="utf-8")
        sent_path.write_text("[]", encoding="utf-8")
        self._patches = [
            unittest.mock.patch.object(vo, "_DATA_PATH", data_path),
            unittest.mock.patch.object(vo, "_SENT_LOG_PATH", sent_path),
            unittest.mock.patch.object(vo, "_SEND_STATE_PATH", state_path),
            unittest.mock.patch.dict(
                os.environ,
                {
                    "VC_OUTREACH_DAILY_CAP": "40",
                    "VC_OUTREACH_BATCH_CAP": "3",
                    "VC_OUTREACH_MIN_DELAY_SEC": "1",
                    "VC_OUTREACH_MAX_DELAY_SEC": "1",
                },
                clear=False,
            ),
        ]
        for p in self._patches:
            p.start()

    def tearDown(self):
        for p in self._patches:
            p.stop()
        self._tmpdir.cleanup()

    def test_plan_respects_batch_and_daily_caps(self):
        selected, meta = vo.plan_outreach_send()
        self.assertEqual(len(selected), 3)
        self.assertEqual(meta["planned"], 3)
        self.assertEqual(meta["deferred"], 2)

    def test_spread_by_domain_avoids_consecutive_same_domain(self):
        contacts = [
            {"email": "a@same.com"},
            {"email": "b@same.com"},
            {"email": "c@other.com"},
        ]
        ordered = vo._spread_by_domain(contacts)
        domains = [vo._email_domain(c["email"]) for c in ordered]
        for i in range(len(domains) - 1):
            if domains[i] == domains[i + 1]:
                self.fail("same domain sent back-to-back")

    def test_daily_cap_blocks_when_exhausted(self):
        vo._record_send_success(40)
        selected, meta = vo.plan_outreach_send()
        self.assertEqual(selected, [])
        self.assertEqual(meta["remaining_today"], 0)


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        data_path = Path(self._tmpdir.name) / "vc_investor_list.json"
        sent_path = Path(self._tmpdir.name) / "vc_outreach_sent.json"
        state_path = Path(self._tmpdir.name) / "vc_outreach_send_state.json"
        cancel_path = Path(self._tmpdir.name) / "vc_outreach_cancel.flag"
        data_path.write_text(
            json.dumps(
                [
                    {"email": "kai@seedvc.com", "first_name": "Kai", "fund_name": "Seed VC"},
                    {"email": "alex@a16z.com", "first_name": "Alex", "fund_name": "Andreessen Horowitz"},
                ]
            ),
            encoding="utf-8",
        )
        sent_path.write_text(json.dumps(["kai@seedvc.com"]), encoding="utf-8")
        self._patches = [
            unittest.mock.patch.object(vo, "_DATA_PATH", data_path),
            unittest.mock.patch.object(vo, "_SENT_LOG_PATH", sent_path),
            unittest.mock.patch.object(vo, "_SEND_STATE_PATH", state_path),
            unittest.mock.patch.object(vo, "_CANCEL_PATH", cancel_path),
            unittest.mock.patch.dict(
                os.environ,
                {
                    "VC_OUTREACH_BATCH_CAP": "50",
                    "VC_OUTREACH_DAILY_CAP": "50",
                    "VC_OUTREACH_MIN_DELAY_SEC": "0",
                    "VC_OUTREACH_MAX_DELAY_SEC": "0",
                },
                clear=False,
            ),
        ]
        for p in self._patches:
            p.start()
        vo.clear_outreach_cancel()

    def tearDown(self):
        vo.clear_outreach_cancel()
        for p in self._patches:
            p.stop()
        self._tmpdir.cleanup()

    def test_list_pipeline_derives_contacted_from_sent_log(self):
        rows = {c["email"]: c for c in vo.list_pipeline()}
        self.assertEqual(rows["kai@seedvc.com"]["status"], "contacted")
        self.assertEqual(rows["alex@a16z.com"]["status"], "not_contacted")
        self.assertEqual(rows["alex@a16z.com"]["segment"], vo.SEGMENT_BRAND)

    def test_update_contact_persists_pipeline_fields(self):
        updated = vo.update_contact(
            "kai@seedvc.com",
            {
                "status": "call_booked",
                "segment": "creator_consumer",
                "next_follow_up": "2026-07-10",
                "notes": "Intro via Nirv",
                "commitment_usd": 25_000,
                "bogus_field": "ignored",
                "status_invalid": None,
            },
        )
        self.assertIsNotNone(updated)
        rows = {c["email"]: c for c in vo.load_contacts()}
        kai = rows["kai@seedvc.com"]
        self.assertEqual(kai["status"], "call_booked")
        self.assertEqual(kai["segment"], "creator_consumer")
        self.assertEqual(kai["next_follow_up"], "2026-07-10")
        self.assertEqual(kai["notes"], "Intro via Nirv")
        self.assertEqual(kai["commitment_usd"], 25_000)
        self.assertNotIn("bogus_field", kai)

    def test_update_contact_edits_identity_fields(self):
        updated = vo.update_contact(
            "kai@seedvc.com",
            {
                "first_name": "Kai",
                "investor_name": "Kai Tan",
                "fund_name": "Seed Ventures",
                "title": "Partner",
                "last_touch": "2026-07-01",
            },
        )
        self.assertIsNotNone(updated)
        kai = {c["email"]: c for c in vo.load_contacts()}["kai@seedvc.com"]
        self.assertEqual(kai["investor_name"], "Kai Tan")
        self.assertEqual(kai["fund_name"], "Seed Ventures")
        self.assertEqual(kai["title"], "Partner")
        self.assertEqual(kai["last_touch"], "2026-07-01")

    def test_update_contact_renames_email(self):
        updated = vo.update_contact("alex@a16z.com", {"new_email": "alex.new@a16z.com"})
        self.assertIsNotNone(updated)
        rows = {c["email"]: c for c in vo.load_contacts()}
        self.assertIn("alex.new@a16z.com", rows)
        self.assertNotIn("alex@a16z.com", rows)

    def test_update_contact_rejects_duplicate_email(self):
        self.assertIsNone(
            vo.update_contact("alex@a16z.com", {"new_email": "kai@seedvc.com"}),
        )

    def test_create_and_delete_contact(self):
        created = vo.create_contact(
            {
                "email": "new@fund.com",
                "first_name": "Sam",
                "fund_name": "New Fund",
            }
        )
        self.assertIsNotNone(created)
        self.assertTrue(vo.delete_contact("new@fund.com"))
        self.assertNotIn("new@fund.com", {c["email"] for c in vo.load_contacts()})

    def test_update_contact_rejects_invalid_status(self):
        vo.update_contact("kai@seedvc.com", {"status": "ghosted"})
        rows = {c["email"]: c for c in vo.list_pipeline()}
        # Invalid status ignored; sent-log still implies contacted.
        self.assertEqual(rows["kai@seedvc.com"]["status"], "contacted")

    def test_update_contact_unknown_email(self):
        self.assertIsNone(vo.update_contact("nobody@nowhere.com", {"status": "replied"}))

    def test_blast_filters_by_segment_and_marks_contacted(self):
        sent: list[str] = []

        def fake_send(**kwargs):
            sent.append(kwargs["to"])

        with unittest.mock.patch(
            "app.services.vc_outreach.email_send.send_email", side_effect=fake_send
        ):
            with unittest.mock.patch("app.services.vc_outreach.time.sleep"):
                result = vo.run_outreach_blast(
                    metrics=vo.OutreachMetrics(),
                    dry_run=False,
                    segment=vo.SEGMENT_BRAND,
                    skip_already_sent=True,
                )

        self.assertEqual(sent, ["alex@a16z.com"])
        self.assertEqual(result.sent, 1)
        rows = {c["email"]: c for c in vo.load_contacts()}
        self.assertEqual(rows["alex@a16z.com"]["status"], "contacted")
        self.assertTrue(rows["alex@a16z.com"]["last_touch"])

    def test_blast_stops_when_cancel_requested(self):
        sent: list[str] = []

        def fake_send(**kwargs):
            sent.append(kwargs["to"])
            if len(sent) == 1:
                vo.request_outreach_cancel()

        with unittest.mock.patch(
            "app.services.vc_outreach.email_send.send_email", side_effect=fake_send
        ):
            with unittest.mock.patch("app.services.vc_outreach.time.sleep"):
                with unittest.mock.patch.object(
                    vo,
                    "plan_outreach_send",
                    return_value=(
                        [
                            {"email": "a@firm.com", "first_name": "A"},
                            {"email": "b@firm.com", "first_name": "B"},
                        ],
                        {
                            "deferred": 0,
                            "pending_total": 2,
                            "daily_cap": 50,
                            "sent_today": 0,
                            "remaining_today": 50,
                            "estimated_minutes": 1,
                        },
                    ),
                ):
                    vo.clear_outreach_cancel()
                    result = vo.run_outreach_blast(
                        metrics=vo.OutreachMetrics(),
                        dry_run=False,
                        skip_already_sent=False,
                    )

        self.assertEqual(sent, ["a@firm.com"])
        self.assertEqual(result.sent, 1)
        self.assertEqual(result.skipped, 1)
        vo.clear_outreach_cancel()

    def test_status_includes_segment_counts(self):
        status = vo.get_outreach_status()
        self.assertEqual(status["segments"][vo.SEGMENT_BRAND]["total"], 1)
        self.assertEqual(status["segments"][vo.SEGMENT_BRAND]["target"], 50)
        self.assertEqual(status["pipeline"]["contacted"], 1)
        self.assertEqual(status["pipeline"]["not_contacted"], 1)


class ReplyTrackingTests(unittest.TestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        data_path = Path(self._tmpdir.name) / "vc_investor_list.json"
        sent_path = Path(self._tmpdir.name) / "vc_outreach_sent.json"
        data_path.write_text(
            json.dumps(
                [
                    {
                        "email": "alex@accel.com",
                        "first_name": "Alex",
                        "status": "contacted",
                    },
                    {
                        "email": "kai@seedvc.com",
                        "first_name": "Kai",
                        "status": "call_booked",
                    },
                    {
                        "email": "stranger@unknown.com",
                        "first_name": "Stranger",
                        "status": "not_contacted",
                    },
                ]
            ),
            encoding="utf-8",
        )
        sent_path.write_text(json.dumps(["alex@accel.com"]), encoding="utf-8")
        self._patches = [
            unittest.mock.patch.object(vo, "_DATA_PATH", data_path),
            unittest.mock.patch.object(vo, "_SENT_LOG_PATH", sent_path),
        ]
        for patch in self._patches:
            patch.start()

    def tearDown(self):
        for patch in self._patches:
            patch.stop()
        self._tmpdir.cleanup()

    def test_parse_from_address_with_display_name(self):
        self.assertEqual(
            vo._parse_from_address("Alex Zubillaga <alex@accel.com>"),
            "alex@accel.com",
        )

    def test_record_inbound_reply_marks_contacted_as_replied(self):
        updated = vo.record_inbound_reply(
            from_address="Alex Zubillaga <alex@accel.com>",
            subject="Re: FitFo intro",
            received_at="2026-07-05T12:00:00Z",
        )
        self.assertIsNotNone(updated)
        rows = {c["email"]: c for c in vo.load_contacts()}
        alex = rows["alex@accel.com"]
        self.assertEqual(alex["status"], "replied")
        self.assertEqual(alex["last_touch"], "2026-07-05")
        self.assertIn("Reply (2026-07-05): Re: FitFo intro", alex["notes"])

    def test_record_inbound_reply_keeps_advanced_status(self):
        updated = vo.record_inbound_reply(
            from_address="kai@seedvc.com",
            subject="See you Tuesday",
        )
        self.assertIsNotNone(updated)
        kai = {c["email"]: c for c in vo.load_contacts()}["kai@seedvc.com"]
        self.assertEqual(kai["status"], "call_booked")
        self.assertTrue(kai["last_touch"])

    def test_record_inbound_reply_ignores_unknown_contacts(self):
        self.assertIsNone(
            vo.record_inbound_reply(from_address="stranger@unknown.com", subject="Hello")
        )

    def test_record_inbound_reply_ignores_internal_sender(self):
        self.assertIsNone(
            vo.record_inbound_reply(from_address="arjun@fitfo.app", subject="Fwd")
        )


class AutopilotTests(unittest.TestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        base = Path(self._tmpdir.name)
        data_path = base / "vc_investor_list.json"
        data_path.write_text(
            json.dumps(
                [
                    {"email": "kai@seedvc.com", "first_name": "Kai", "fund_name": "Seed VC"},
                    {"email": "sam@microvc.com", "first_name": "Sam", "fund_name": "Micro VC"},
                ]
            ),
            encoding="utf-8",
        )
        sent_path = base / "vc_outreach_sent.json"
        sent_path.write_text("[]", encoding="utf-8")
        self._patches = [
            unittest.mock.patch.object(vo, "_DATA_PATH", data_path),
            unittest.mock.patch.object(vo, "_SENT_LOG_PATH", sent_path),
            unittest.mock.patch.object(
                vo, "_SEND_STATE_PATH", base / "vc_outreach_send_state.json"
            ),
            unittest.mock.patch.object(vo, "_CANCEL_PATH", base / "vc_outreach_cancel.flag"),
            unittest.mock.patch.object(
                vo, "_AUTOPILOT_STATE_PATH", base / "vc_outreach_autopilot.json"
            ),
            unittest.mock.patch.dict(
                os.environ,
                {
                    "VC_OUTREACH_DAILY_CAP": "50",
                    "VC_OUTREACH_BATCH_CAP": "50",
                    "VC_OUTREACH_MIN_DELAY_SEC": "0",
                    "VC_OUTREACH_MAX_DELAY_SEC": "0",
                },
                clear=False,
            ),
        ]
        for p in self._patches:
            p.start()
        vo.clear_outreach_cancel()

    def tearDown(self):
        vo.clear_outreach_cancel()
        for p in self._patches:
            p.stop()
        self._tmpdir.cleanup()

    def test_cycle_sends_everyone_then_scrapes_then_finishes(self):
        vo.enable_autopilot()
        sent: list[str] = []

        with unittest.mock.patch(
            "app.services.vc_outreach.email_send.send_email",
            side_effect=lambda **kwargs: sent.append(kwargs["to"]),
        ):
            with unittest.mock.patch("app.services.vc_outreach.time.sleep"):
                with unittest.mock.patch.object(
                    vo, "_autopilot_scrape", return_value=0
                ) as scrape:
                    vo.run_autopilot_cycle()

        self.assertEqual(sorted(sent), ["kai@seedvc.com", "sam@microvc.com"])
        scrape.assert_called_once()
        status = vo.get_autopilot_status()
        self.assertFalse(status["enabled"])
        self.assertEqual(status["finished_reason"], "all_done")
        self.assertEqual(status["sent_total"], 2)

    def test_cycle_keeps_sending_after_successful_scrape(self):
        vo.enable_autopilot()
        sent: list[str] = []

        def scrape_adds_one() -> int:
            # Simulate Apollo finding one new lead.
            raw = json.loads(vo._DATA_PATH.read_text(encoding="utf-8"))
            raw.append(
                {"email": "new@fund.com", "first_name": "New", "fund_name": "New Fund"}
            )
            vo._DATA_PATH.write_text(json.dumps(raw), encoding="utf-8")
            return 1

        scrape_calls = {"count": 0}

        def scrape() -> int:
            scrape_calls["count"] += 1
            return scrape_adds_one() if scrape_calls["count"] == 1 else 0

        with unittest.mock.patch(
            "app.services.vc_outreach.email_send.send_email",
            side_effect=lambda **kwargs: sent.append(kwargs["to"]),
        ):
            with unittest.mock.patch("app.services.vc_outreach.time.sleep"):
                with unittest.mock.patch.object(vo, "_autopilot_scrape", side_effect=scrape):
                    vo.run_autopilot_cycle()

        self.assertIn("new@fund.com", sent)
        self.assertEqual(len(sent), 3)
        status = vo.get_autopilot_status()
        self.assertFalse(status["enabled"])
        self.assertEqual(status["finished_reason"], "all_done")
        self.assertEqual(status["scraped_total"], 1)

    def test_cycle_pauses_at_daily_cap_and_stays_enabled(self):
        vo.enable_autopilot()
        vo._record_send_success(50)
        with unittest.mock.patch.object(vo, "_autopilot_scrape", return_value=0):
            vo.run_autopilot_cycle()
        status = vo.get_autopilot_status()
        self.assertTrue(status["enabled"])
        self.assertEqual(status["phase"], "paused_daily_cap")

    def test_cancel_disables_autopilot(self):
        vo.enable_autopilot()
        vo.request_outreach_cancel()
        vo.run_autopilot_cycle()
        status = vo.get_autopilot_status()
        self.assertFalse(status["enabled"])
        self.assertEqual(status["finished_reason"], "cancelled")

    def test_tick_is_noop_when_disabled(self):
        with unittest.mock.patch.object(vo, "run_autopilot_cycle") as run:
            vo.autopilot_tick()
        run.assert_not_called()

    def test_tick_skips_active_run_but_resumes_stale_one(self):
        vo.enable_autopilot()
        # Fresh heartbeat: another worker is mid-run, do not double-send.
        with unittest.mock.patch.object(vo, "run_autopilot_cycle") as run:
            vo.autopilot_tick()
        run.assert_not_called()

        # Stale heartbeat: the run died (deploy/restart); the tick resumes it.
        state = vo._load_autopilot_state()
        state["updated_epoch"] = 0
        vo._AUTOPILOT_STATE_PATH.write_text(json.dumps(state), encoding="utf-8")
        with unittest.mock.patch.object(vo, "run_autopilot_cycle") as run:
            vo.autopilot_tick()
        run.assert_called_once()


if __name__ == "__main__":
    unittest.main()
