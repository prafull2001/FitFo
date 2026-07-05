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
        self._cursor_patch = unittest.mock.patch.object(apollo, "_CURSOR_PATH", self.cursor_path)
        self._cursor_patch.start()

    def tearDown(self):
        self._cursor_patch.stop()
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
        saved = json.loads(self.cursor_path.read_text(encoding="utf-8"))
        self.assertEqual(saved["next_page"], 2)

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
        saved = json.loads(self.cursor_path.read_text(encoding="utf-8"))
        self.assertEqual(saved["next_page"], 3)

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
        self.assertEqual(saved["next_page"], 2)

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


if __name__ == "__main__":
    unittest.main()
