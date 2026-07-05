import unittest
import unittest.mock

from app.services import apollo_investors as apollo


class ApolloInvestorsTests(unittest.TestCase):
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


if __name__ == "__main__":
    unittest.main()
