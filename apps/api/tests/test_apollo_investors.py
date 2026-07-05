import json
import tempfile
import unittest
import unittest.mock
from pathlib import Path

from app.services import apollo_investors as apollo


class ApolloInvestorsTests(unittest.TestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        self.cursor_path = Path(self._tmpdir.name) / "apollo_lead_cursor.json"
        self.seen_path = Path(self._tmpdir.name) / "apollo_seen_leads.json"
        self._cursor_patch = unittest.mock.patch.object(apollo, "_CURSOR_PATH", self.cursor_path)
        self._seen_patch = unittest.mock.patch.object(apollo, "_SEEN_PATH", self.seen_path)
        self._cursor_patch.start()
        self._seen_patch.start()

    def tearDown(self):
        self._cursor_patch.stop()
        self._seen_patch.stop()
        self._tmpdir.cleanup()

    def test_import_dry_run_merges_without_persist(self):
        search_payload = {
            "people": [
                {"id": "p1", "has_email": True},
                {"id": "p2", "has_email": False},
            ],
            "pagination": {"total_pages": 1},
        }

        def fake_post(url, **kwargs):
            class Resp:
                status_code = 200

                @staticmethod
                def raise_for_status():
                    return None

                @staticmethod
                def json():
                    if "api_search" in url:
                        return search_payload
                    return {
                        "person": {
                            "email": "new.partner@seedvc.com",
                            "first_name": "Taylor",
                            "name": "Taylor Lee",
                            "organization": {"name": "Seed VC"},
                        }
                    }

            return Resp()

        with unittest.mock.patch("app.services.apollo_investors.httpx.post", side_effect=fake_post):
            with unittest.mock.patch("app.services.apollo_investors._api_key", return_value="test-key"):
                with unittest.mock.patch("app.services.apollo_investors.time.sleep"):
                    with unittest.mock.patch(
                        "app.services.apollo_investors.load_contacts",
                        return_value=[],
                    ):
                        with unittest.mock.patch(
                            "app.services.apollo_investors.merge_contacts",
                            return_value={"added": 1, "skipped": 0, "total": 203},
                        ) as merge:
                            result = apollo.import_investors_from_apollo(limit=5, dry_run=True)

        merge.assert_called_once()
        self.assertTrue(merge.call_args.kwargs["persist"] is False)
        self.assertEqual(result.enriched, 1)
        self.assertEqual(result.skipped_no_email, 1)
        self.assertEqual(result.added, 1)
        self.assertTrue(result.dry_run)
        self.assertEqual(result.next_page, 2)
        # Preview must not advance the cursor: import fetches the same people.
        self.assertFalse(self.cursor_path.exists())
        # But the paid enrichment is cached so import does not re-enrich.
        seen = json.loads(self.seen_path.read_text(encoding="utf-8"))
        self.assertEqual(seen["p1"]["email"], "new.partner@seedvc.com")
        self.assertIn("_raw", seen["p1"])

    def test_invalid_emails_do_not_block_page_advance(self):
        page_calls: list[int] = []

        def fake_search(**kwargs):
            page_calls.append(kwargs["page"])
            if kwargs["page"] == 1:
                return {
                    "people": [{"id": "p1", "has_email": True}],
                    "pagination": {"total_pages": 3},
                }
            return {
                "people": [{"id": "p2", "has_email": True}],
                "pagination": {"total_pages": 3},
            }

        def fake_enrich(apollo_id: str):
            if apollo_id == "p1":
                return {
                    "email": "hpowell@linkedin.com",
                    "first_name": "Hobson",
                    "investor_name": "Hobson",
                    "fund_name": "MOVE Venture Capital",
                }
            return {
                "email": "fresh@seedvc.com",
                "first_name": "Taylor",
                "investor_name": "Taylor Lee",
                "fund_name": "Seed VC",
            }

        with unittest.mock.patch("app.services.apollo_investors.search_people", side_effect=fake_search):
            with unittest.mock.patch("app.services.apollo_investors.enrich_person", side_effect=fake_enrich):
                with unittest.mock.patch("app.services.apollo_investors.load_contacts", return_value=[]):
                    with unittest.mock.patch(
                        "app.services.apollo_investors.merge_contacts",
                        return_value={"added": 1, "skipped": 0, "total": 1},
                    ):
                        result = apollo.import_investors_from_apollo(limit=1, dry_run=True)

        self.assertEqual(page_calls, [1, 2])
        self.assertEqual(result.start_page, 1)
        self.assertEqual(result.end_page, 2)
        self.assertEqual(result.added, 1)
        self.assertEqual(result.skipped_invalid, 1)
        self.assertEqual(result.next_page, 3)
        self.assertFalse(self.cursor_path.exists())

    def test_import_advances_cursor_after_persist(self):
        search_payload = {
            "people": [{"id": "p1", "has_email": True}],
            "pagination": {"total_pages": 3},
        }

        def fake_post(url, **kwargs):
            class Resp:
                status_code = 200

                @staticmethod
                def raise_for_status():
                    return None

                @staticmethod
                def json():
                    if "api_search" in url:
                        return search_payload
                    return {
                        "person": {
                            "email": "fresh@seedvc.com",
                            "first_name": "Taylor",
                            "name": "Taylor Lee",
                            "organization": {"name": "Seed VC"},
                        }
                    }

            return Resp()

        with unittest.mock.patch("app.services.apollo_investors.httpx.post", side_effect=fake_post):
            with unittest.mock.patch("app.services.apollo_investors._api_key", return_value="test-key"):
                with unittest.mock.patch("app.services.apollo_investors.time.sleep"):
                    with unittest.mock.patch("app.services.apollo_investors.load_contacts", return_value=[]):
                        with unittest.mock.patch(
                            "app.services.apollo_investors.merge_contacts",
                            return_value={"added": 1, "skipped": 0, "total": 1},
                        ):
                            result = apollo.import_investors_from_apollo(limit=1, dry_run=False)

        self.assertEqual(result.next_page, 2)
        saved = json.loads(self.cursor_path.read_text(encoding="utf-8"))
        self.assertEqual(saved["segments"][apollo.DEFAULT_SEGMENT], 2)

    def test_import_starts_from_saved_cursor(self):
        self.cursor_path.write_text(json.dumps({"next_page": 4}), encoding="utf-8")
        seen_pages: list[int] = []

        def fake_search(**kwargs):
            seen_pages.append(kwargs["page"])
            return {"people": [], "pagination": {"total_pages": 4}}

        with unittest.mock.patch("app.services.apollo_investors.search_people", side_effect=fake_search):
            with unittest.mock.patch("app.services.apollo_investors.load_contacts", return_value=[]):
                result = apollo.import_investors_from_apollo(limit=5, dry_run=True)

        self.assertEqual(seen_pages, [4])
        self.assertEqual(result.start_page, 4)
        # Empty page: cursor stays put instead of drifting forward.
        self.assertEqual(result.next_page, 4)

    def test_seen_cache_skips_paid_enrichment(self):
        self.seen_path.write_text(
            json.dumps(
                {
                    "p1": {
                        "email": "known@seedvc.com",
                        "first_name": "Kai",
                        "investor_name": "Kai Ford",
                        "fund_name": "Seed VC",
                    },
                    "p2": {"email": None},
                }
            ),
            encoding="utf-8",
        )

        def fake_search(**kwargs):
            return {
                "people": [
                    {"id": "p1", "has_email": True},
                    {"id": "p2", "has_email": True},
                ],
                "pagination": {"total_pages": 1},
            }

        with unittest.mock.patch("app.services.apollo_investors.search_people", side_effect=fake_search):
            with unittest.mock.patch("app.services.apollo_investors.enrich_person") as enrich:
                with unittest.mock.patch("app.services.apollo_investors.load_contacts", return_value=[]):
                    with unittest.mock.patch(
                        "app.services.apollo_investors.merge_contacts",
                        return_value={"added": 1, "skipped": 0, "total": 1},
                    ):
                        result = apollo.import_investors_from_apollo(limit=5, dry_run=True)

        enrich.assert_not_called()
        self.assertEqual(result.cached, 2)
        self.assertEqual(result.enriched, 1)
        self.assertEqual(result.failed_enrich, 1)

    def test_paginates_when_total_pages_missing(self):
        page_calls: list[int] = []

        def fake_search(**kwargs):
            page_calls.append(kwargs["page"])
            if kwargs["page"] <= 2:
                # Full page (per_page people) but Apollo omitted pagination.
                return {
                    "people": [
                        {"id": f"pg{kwargs['page']}-{i}", "has_email": False}
                        for i in range(kwargs["per_page"])
                    ]
                }
            return {"people": []}

        with unittest.mock.patch("app.services.apollo_investors.search_people", side_effect=fake_search):
            with unittest.mock.patch("app.services.apollo_investors.load_contacts", return_value=[]):
                with unittest.mock.patch(
                    "app.services.apollo_investors.merge_contacts",
                    return_value={"added": 0, "skipped": 0, "total": 0},
                ):
                    result = apollo.import_investors_from_apollo(limit=5, dry_run=True)

        self.assertEqual(page_calls, [1, 2, 3])
        self.assertEqual(result.end_page, 2)
        self.assertEqual(result.next_page, 3)

    def test_limit_mid_page_reruns_same_page(self):
        def fake_search(**kwargs):
            return {
                "people": [
                    {"id": "p1", "has_email": True},
                    {"id": "p2", "has_email": True},
                ],
                "pagination": {"total_pages": 5},
            }

        def fake_enrich(apollo_id: str):
            return {
                "email": f"{apollo_id}@seedvc.com",
                "first_name": "Kai",
                "investor_name": "Kai Ford",
                "fund_name": "Seed VC",
            }

        with unittest.mock.patch("app.services.apollo_investors.search_people", side_effect=fake_search):
            with unittest.mock.patch("app.services.apollo_investors.enrich_person", side_effect=fake_enrich):
                with unittest.mock.patch("app.services.apollo_investors.load_contacts", return_value=[]):
                    with unittest.mock.patch(
                        "app.services.apollo_investors.merge_contacts",
                        return_value={"added": 1, "skipped": 0, "total": 1},
                    ):
                        result = apollo.import_investors_from_apollo(limit=1, dry_run=False)

        # Page 1 was not fully processed, so the next run picks it back up;
        # the seen cache makes re-scanning it free.
        self.assertEqual(result.next_page, 1)
        saved = json.loads(self.cursor_path.read_text(encoding="utf-8"))
        self.assertEqual(saved["segments"][apollo.DEFAULT_SEGMENT], 1)


    def test_priority_import_tags_fund_targets(self):
        jobs_seen: list[str] = []

        def fake_search(**kwargs):
            domains = kwargs.get("organization_domains") or []
            jobs_seen.append(",".join(domains))
            if "nightventures.com" in domains:
                return {
                    "people": [{"id": "nv1", "has_email": True}],
                    "pagination": {"total_pages": 1},
                }
            return {"people": [], "pagination": {"total_pages": 1}}

        def fake_enrich(apollo_id: str):
            return {
                "email": "partner@nightventures.com",
                "first_name": "Alex",
                "investor_name": "Alex Chen",
                "fund_name": "Night Ventures",
                "fund_website": "https://nightventures.com",
            }

        with unittest.mock.patch("app.services.apollo_investors.search_people", side_effect=fake_search):
            with unittest.mock.patch("app.services.apollo_investors.enrich_person", side_effect=fake_enrich):
                with unittest.mock.patch("app.services.apollo_investors.load_contacts", return_value=[]):
                    with unittest.mock.patch("app.services.apollo_investors.time.sleep"):
                        with unittest.mock.patch(
                            "app.services.apollo_investors.merge_contacts",
                            return_value={"added": 1, "skipped": 0, "total": 1},
                        ) as merge:
                            result = apollo.import_fitfo_priority_targets(limit=1, dry_run=True)

        self.assertEqual(result.mode, "priority")
        self.assertGreater(result.jobs_scanned, 0)
        self.assertEqual(result.added, 1)
        sample = merge.call_args.args[0]
        self.assertEqual(sample[0]["fitfo_target_label"], "Night Ventures")
        self.assertEqual(sample[0]["fitfo_target_tier"], 1)
        self.assertIn("nightventures.com", jobs_seen[0])

    def test_foundersuite_saas_fund_import(self):
        from app.services import fitfo_investor_targets as targets

        self.assertEqual(len(targets.FOUNDERSUITE_SAAS_FUND_TARGETS), 17)
        jobs = targets.foundersuite_saas_fund_search_jobs()
        self.assertTrue(all(job.get("global_search") for job in jobs))

        def fake_search(**kwargs):
            domains = kwargs.get("organization_domains") or []
            if "jurassiccapital.com" in domains:
                return {
                    "people": [{"id": "jc1", "has_email": True}],
                    "pagination": {"total_pages": 1},
                }
            return {"people": [], "pagination": {"total_pages": 1}}

        def fake_enrich(apollo_id: str):
            return {
                "email": "joe@jurassiccapital.com",
                "first_name": "Joe",
                "investor_name": "Joe Colopy",
                "fund_name": "Jurassic Capital",
                "fund_website": "https://jurassiccapital.com",
            }

        with unittest.mock.patch("app.services.apollo_investors.search_people", side_effect=fake_search):
            with unittest.mock.patch("app.services.apollo_investors.enrich_person", side_effect=fake_enrich):
                with unittest.mock.patch("app.services.apollo_investors.load_contacts", return_value=[]):
                    with unittest.mock.patch("app.services.apollo_investors.time.sleep"):
                        with unittest.mock.patch(
                            "app.services.apollo_investors.merge_contacts",
                            return_value={"added": 1, "skipped": 0, "total": 1},
                        ) as merge:
                            result = apollo.import_foundersuite_saas_funds(limit=1, dry_run=True)

        self.assertEqual(result.mode, "saas_funds")
        self.assertGreater(result.jobs_scanned, 0)
        self.assertEqual(result.added, 1)
        sample = merge.call_args.args[0]
        self.assertEqual(sample[0]["fitfo_target_label"], "Jurassic Capital")

    def test_parse_named_targets(self):
        targets = apollo.parse_named_targets(
            "Megan Lightcap | Slow Creator\n"
            "Kevin Colleran, Slow Ventures\n"
            "Sam Lessin"
        )
        self.assertEqual(len(targets), 3)
        self.assertEqual(targets[0].first_name, "Megan")
        self.assertEqual(targets[0].last_name, "Lightcap")
        self.assertEqual(targets[0].company, "Slow Creator")
        self.assertEqual(targets[1].company, "Slow Ventures")

    def test_named_import_resolves_targets(self):
        def fake_match(**kwargs):
            if kwargs.get("first_name") == "Sam":
                return {
                    "id": "sam1",
                    "email": "sam@slow.co",
                    "first_name": "Sam",
                    "last_name": "Lessin",
                    "name": "Sam Lessin",
                    "title": "General Partner",
                    "organization": {"name": "Slow Ventures"},
                }
            return None

        with unittest.mock.patch(
            "app.services.apollo_investors.match_person_by_name",
            side_effect=fake_match,
        ):
            with unittest.mock.patch("app.services.apollo_investors.load_contacts", return_value=[]):
                with unittest.mock.patch("app.services.apollo_investors.time.sleep"):
                    with unittest.mock.patch(
                        "app.services.apollo_investors.merge_contacts",
                        return_value={"added": 1, "skipped": 0, "total": 1},
                    ) as merge:
                        result = apollo.import_named_targets(
                            targets_text="Sam Lessin | Slow Ventures\nNobody Fake | Nowhere",
                            dry_run=True,
                        )

        self.assertEqual(result.mode, "named")
        self.assertEqual(result.targets_requested, 2)
        self.assertEqual(result.targets_matched, 1)
        self.assertEqual(result.added, 1)
        self.assertIn("Nobody Fake | Nowhere", result.unmatched_targets or [])
        sample = merge.call_args.args[0]
        self.assertEqual(sample[0]["email"], "sam@slow.co")
        self.assertEqual(sample[0]["search_target"], "Sam Lessin | Slow Ventures")


if __name__ == "__main__":
    unittest.main()
